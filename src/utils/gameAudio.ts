// Enhanced audio manager for game sounds and music
import { audio as baseAudio } from "./simpleAudio";
import { env } from "../config/env";
import { SLIDER_DEFAULT, musicGainFor, sfxGainFor, readSavedSlider, readSavedEnabled } from "./audioMix";

import { devLog } from "./devLogger";

/** A drum hit on a given step, fired to visual listeners in time with the audio. */
import { COMPOSED_TRACKS, MusicTrackType } from "./musicManifest";

export interface MusicBeat {
  kick: boolean;
  snare: boolean;
  hat: boolean;
}

interface MusicTrack {
  bpm: number;
  lead: OscillatorType; // arp/melody waveform
  leadGain: number;
  bright: number; // arp low-pass cutoff (Hz)
  hatGain: number;
  chords: number[][]; // [root, third, fifth] (Hz) per bar, looped; arp plays these an octave up
}

// Tiny looping chiptune beds — bass + octave-up arp + kick/hat over a 4-bar
// chord loop, synthesized live (no audio files). Roots voiced low (~A2–C3).
const MUSIC_TRACKS: Record<"chill" | "intense" | "festival", MusicTrack> = {
  // Am–F–C–G: wistful, easy basement vibe
  chill: {
    bpm: 96, lead: "triangle", leadGain: 0.12, bright: 2600, hatGain: 0.05,
    chords: [
      [110.0, 130.81, 164.81], // Am
      [87.31, 110.0, 130.81], // F
      [130.81, 164.81, 196.0], // C
      [98.0, 123.47, 146.83], // G
    ],
  },
  // Em–C–G–D: driving punk
  intense: {
    bpm: 142, lead: "square", leadGain: 0.1, bright: 3400, hatGain: 0.06,
    chords: [
      [82.41, 98.0, 123.47], // Em
      [130.81, 164.81, 196.0], // C
      [98.0, 123.47, 146.83], // G
      [73.42, 92.5, 110.0], // D
    ],
  },
  // C–G–Am–F: bright festival singalong
  festival: {
    bpm: 124, lead: "square", leadGain: 0.13, bright: 3200, hatGain: 0.06,
    chords: [
      [130.81, 164.81, 196.0], // C
      [98.0, 123.47, 146.83], // G
      [110.0, 130.81, 164.81], // Am
      [87.31, 110.0, 130.81], // F
    ],
  },
};

class GameAudioManager {
  private context: AudioContext | null = null;
  private musicGainNode: GainNode | null = null;
  /** The pathChoice stinger's bus — scaled by the same Settings slider as the bed. */
  private sfxGainNode: GainNode | null = null;
  private musicScheduler: NodeJS.Timeout | null = null;
  private musicVoices = new Set<AudioScheduledSourceNode>();
  private nextStepTime = 0;
  private stepIndex = 0;
  private isPlayingMusic = false;
  private currentTrackType: MusicTrackType | null = null;
  // Composed-score playback (the authored .m4a tracks). The procedural synth
  // below stays as the instant-start voice and the fallback: composed audio
  // begins only after its buffer decodes, and any failure leaves the synth
  // playing exactly as the game always sounded.
  private composedBuffers = new Map<MusicTrackType, AudioBuffer>();
  private composedLoads = new Map<MusicTrackType, Promise<AudioBuffer | null>>();
  private composedSource: AudioBufferSourceNode | null = null;
  private composedSourceType: MusicTrackType | null = null;
  private composedTrim: GainNode | null = null;
  private composedSources = new Set<AudioBufferSourceNode>();
  private composedBeatTimer: NodeJS.Timeout | null = null;
  // Guards every async continuation: bumped on start/stop/switch, so a decode
  // finishing after the player changed tracks cannot start a stale loop.
  private musicGeneration = 0;
  /** The Settings slider (0–1); per-path trims live in audioMix. */
  private sliderLevel = SLIDER_DEFAULT;
  private enabled = env.enableAudio;
  // Visual beat sync (e.g. the title-screen drummer): each scheduled drum step
  // fires these listeners AT the audio-clock time it sounds, so visuals lock to
  // the actual music. Empty by default → zero cost when nobody is watching.
  private beatListeners = new Set<(hit: MusicBeat) => void>();

  constructor() {
    this.init();
  }

  private async init() {
    try {
      // Respect the player's saved audio settings (shared with simpleAudio):
      // 'audioDisabled' is the AudioErrorBoundary's hard kill (no context at all);
      // 'audioEnabled' is the Settings toggle (default on); 'audioVolume' drives
      // the music bed. We still build the context when soft-disabled so re-enabling
      // from Settings works without a reload.
      if (window.localStorage?.getItem("audioDisabled") === "true") {
        this.enabled = false;
        return;
      }
      this.enabled = env.enableAudio && readSavedEnabled();
      this.sliderLevel = readSavedSlider();

      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        this.context = new AudioContextClass();
      } else {
        throw new Error("AudioContext not supported");
      }
      this.musicGainNode = this.context.createGain();
      this.musicGainNode.connect(this.context.destination);
      this.musicGainNode.gain.value = musicGainFor(this.sliderLevel);
      this.sfxGainNode = this.context.createGain();
      this.sfxGainNode.connect(this.context.destination);
      this.sfxGainNode.gain.value = sfxGainFor(this.sliderLevel);

      // Browsers with an autoplay gate (desktop Chrome) start the context 'suspended'
      // until a user gesture. (The Capacitor shell allows playback without one, so on
      // the phone the context is already running here.) This is a SEPARATE context from
      // simpleAudio's, so it needs its OWN resume on first interaction.
      const resumeOnGesture = () => {
        this.resume();
        document.removeEventListener("pointerdown", resumeOnGesture);
        document.removeEventListener("keydown", resumeOnGesture);
      };
      document.addEventListener("pointerdown", resumeOnGesture);
      document.addEventListener("keydown", resumeOnGesture);
    } catch (error) {
      devLog.warn("Game audio initialization failed:", error);
      this.enabled = false;
      // Dispatch event for UI to handle
      window.dispatchEvent(
        new CustomEvent("audio-error", {
          detail: { error: "Audio initialization failed" },
        }),
      );
    }
  }

  // Safe wrapper for audio operations
  private safePlay(audioFn: () => void) {
    if (!this.enabled) return;
    try {
      audioFn();
    } catch (error) {
      devLog.warn("Audio playback error:", error);
      // Don't disable audio for individual playback errors
    }
  }

  // Game-specific sound effects
  venueClick() {
    this.safePlay(() => baseAudio.tap());
  }

  bookShow() {
    this.safePlay(() => baseAudio.pickup());
  }

  showSuccess() {
    this.safePlay(() => baseAudio.success());
  }

  showFailure() {
    this.safePlay(() => baseAudio.error());
  }

  moneyGain() {
    this.safePlay(() => baseAudio.coin());
  }

  synergyDiscovered() {
    this.safePlay(() => baseAudio.achievement());
  }

  pathChoice() {
    // Decision sound - two notes
    if (!this.context || !this.enabled) return;

    const playNote = (freq: number, delay: number) => {
      const oscillator = this.context!.createOscillator();
      const gainNode = this.context!.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(this.sfxGainNode ?? this.context!.destination);

      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(
        freq,
        this.context!.currentTime + delay,
      );

      gainNode.gain.setValueAtTime(0, this.context!.currentTime + delay);
      gainNode.gain.linearRampToValueAtTime(
        0.3,
        this.context!.currentTime + delay + 0.01,
      );
      gainNode.gain.exponentialRampToValueAtTime(
        0.01,
        this.context!.currentTime + delay + 0.2,
      );

      oscillator.start(this.context!.currentTime + delay);
      oscillator.stop(this.context!.currentTime + delay + 0.2);
    };

    playNote(440, 0); // A4
    playNote(554.37, 0.15); // C#5
  }

  // Background music: a small looping chiptune (bass + octave-up arp + kick/hat
  // over a 4-bar chord progression), synthesized live and scheduled on the
  // audio clock with a look-ahead so loops stay tight and seamless.
  startBackgroundMusic(type: MusicTrackType = "chill") {
    // Muted: remember which bed SHOULD be playing, so switching Sound back on
    // starts it — not whatever was playing when Sound was switched off.
    if (!this.enabled) {
      this.currentTrackType = type;
      return;
    }
    if (!this.context || this.isPlayingMusic) return;

    this.isPlayingMusic = true;
    this.currentTrackType = type;
    const generation = ++this.musicGeneration;

    // The composed score, if we already have it decoded: start it immediately
    // and skip the synth entirely.
    const cached = this.composedBuffers.get(type);
    if (cached) {
      this.playComposedBuffer(type, cached);
      return;
    }

    const fallbackTimer = type === "title" ? setTimeout(() => {
      if (generation === this.musicGeneration && this.isPlayingMusic && !this.composedSource) {
        this.startProceduralMusic(type);
      }
    }, 350) : null;
    if (type !== "title") this.startProceduralMusic(type);
    this.loadComposedBuffer(type)
      .then((buffer) => {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        if (generation !== this.musicGeneration || !this.isPlayingMusic) return;
        if (!buffer) {
          if (type === "title" && !this.musicScheduler) this.startProceduralMusic(type);
          return;
        }
        this.stopProceduralVoices();
        this.playComposedBuffer(type, buffer);
      })
      .catch(() => {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        if (type === "title" && generation === this.musicGeneration && this.isPlayingMusic && !this.musicScheduler) {
          this.startProceduralMusic(type);
        }
      });
  }

  preloadTrack(type: MusicTrackType) {
    if (!this.enabled) return;
    void this.loadComposedBuffer(type).catch(() => {});
  }

  private async loadComposedBuffer(type: MusicTrackType): Promise<AudioBuffer | null> {
    if (!this.context) return null;
    const cached = this.composedBuffers.get(type);
    if (cached) return cached;
    const pending = this.composedLoads.get(type);
    if (pending) return pending;
    const meta = COMPOSED_TRACKS[type];
    if (!meta) return null;
    const load = (async () => {
      const res = await fetch(meta.src);
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      const buffer = await this.context!.decodeAudioData(bytes);
      this.composedBuffers.set(type, buffer);
      return buffer;
    })();
    this.composedLoads.set(type, load);
    try { return await load; }
    finally { this.composedLoads.delete(type); }
  }

  private playComposedBuffer(type: MusicTrackType, buffer: AudioBuffer) {
    if (!this.context || !this.musicGainNode) return;
    const meta = COMPOSED_TRACKS[type];
    const now = this.context.currentTime;
    const previousSource = this.composedSource;
    const previousTrim = this.composedTrim;
    const src = this.context.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = 0;
    // Loop the MUSICAL length, not the decoded length — AAC may pad the tail.
    src.loopEnd = Math.min(meta.loopEnd, buffer.duration);
    const trim = this.context.createGain();
    trim.gain.setValueAtTime(previousSource ? 0 : meta.gain, now);
    if (previousSource) {
      trim.gain.linearRampToValueAtTime(meta.gain, now + 0.3);
      if (previousTrim) {
        previousTrim.gain.cancelScheduledValues(now);
        previousTrim.gain.setValueAtTime(previousTrim.gain.value, now);
        previousTrim.gain.linearRampToValueAtTime(0, now + 0.3);
      }
      previousSource.stop(now + 0.32);
    }
    src.connect(trim);
    trim.connect(this.musicGainNode);
    src.start();
    this.composedSource = src;
    this.composedSourceType = type;
    this.composedTrim = trim;
    this.composedSources.add(src);
    src.onended = () => this.composedSources.delete(src);
    this.startComposedBeatClock(meta.bpm, now);
  }

  /** The title drummer & co. sync to MusicBeat events the synth used to emit per
   *  scheduled step. A file can't emit those, so clock them: kick on the
   *  quarters, snare on 2 & 4, hats on the eighths. */
  private startComposedBeatClock(bpm: number, startedAt: number) {
    if (this.composedBeatTimer) clearInterval(this.composedBeatTimer);
    if (!this.beatListeners.size) {
      this.composedBeatTimer = setInterval(() => {
        if (this.beatListeners.size && this.isPlayingMusic) this.startComposedBeatClock(bpm, startedAt);
      }, 500);
      return;
    }
    const eighth = 30 / bpm;
    let lastStep = -1;
    this.composedBeatTimer = setInterval(() => {
      if (!this.context || !this.isPlayingMusic) return;
      if (!this.beatListeners.size) {
        this.startComposedBeatClock(bpm, startedAt);
        return;
      }
      const step = Math.max(0, Math.floor((this.context.currentTime - startedAt) / eighth));
      if (step === lastStep) return;
      lastStep = step;
      const beat = (step % 8) / 2;
      this.beatListeners.forEach((cb) =>
        cb({
          kick: beat % 1 === 0,
          snare: beat % 4 === 1 || beat % 4 === 3,
          hat: true,
        }),
      );
    }, Math.max(16, eighth * 250));
  }

  /** The old live-synthesized bed — now the instant-start voice + fallback. */
  private startProceduralMusic(type: MusicTrackType) {
    if (!this.context) return;
    // The synth has no authored title table; its chill bed is the closest room.
    const track = MUSIC_TRACKS[type === "title" ? "chill" : type];
    this.stepIndex = 0;
    this.nextStepTime = this.context.currentTime + 0.12;
    const secPerStep = 60 / track.bpm / 4; // 16th notes
    const LOOKAHEAD = 0.25; // seconds of notes to queue ahead each tick

    const tick = () => {
      if (!this.isPlayingMusic || !this.context) return;
      while (this.nextStepTime < this.context.currentTime + LOOKAHEAD) {
        this.scheduleStep(track, this.stepIndex, this.nextStepTime, secPerStep);
        this.nextStepTime += secPerStep;
        this.stepIndex = (this.stepIndex + 1) % (track.chords.length * 16);
      }
      this.musicScheduler = setTimeout(tick, 25);
    };
    tick();
  }

  // One 16th-note step: bass on the quarter notes, an octave-up arp on the even
  // subdivisions, a kick on beats 1 & 3, a snare backbeat on 2 & 4, and a hat on
  // the off-beats. Drum hits also fire visual beat listeners in time with the audio.
  private scheduleStep(track: MusicTrack, step: number, time: number, dur: number) {
    const inBar = step % 16;
    const chord = track.chords[Math.floor(step / 16) % track.chords.length];

    if (inBar % 4 === 0) this.musicTone(chord[0], time, dur * 3.4, "square", 0.22, 700);
    if (inBar % 2 === 0) {
      const arp = [chord[0] * 2, chord[1] * 2, chord[2] * 2, chord[1] * 2];
      this.musicTone(arp[(inBar / 2) % 4], time, dur * 1.5, track.lead, track.leadGain, track.bright);
    }
    const kick = inBar === 0 || inBar === 8;
    const snare = inBar === 4 || inBar === 12;
    const hat = inBar % 4 === 2;
    if (kick) this.musicKick(time);
    if (snare) this.musicSnare(time);
    if (hat) this.musicHat(time, track.hatGain);
    this.emitBeat(time, { kick, snare, hat });
  }

  // Fire visual beat listeners AT the moment the step sounds (audio-clock aligned).
  private emitBeat(time: number, hit: MusicBeat) {
    if (!this.beatListeners.size || (!hit.kick && !hit.snare && !hit.hat) || !this.context) return;
    const delayMs = Math.max(0, (time - this.context.currentTime) * 1000);
    setTimeout(() => this.beatListeners.forEach((cb) => cb(hit)), delayMs);
  }

  /** Subscribe to drum beats (kick/snare/hat) fired in time with the music bed.
   *  Returns an unsubscribe. Used by the title-screen drummer to play in sync. */
  onMusicBeat(cb: (hit: MusicBeat) => void): () => void {
    this.beatListeners.add(cb);
    return () => this.beatListeners.delete(cb);
  }

  /** Whether the music bed is currently scheduling. */
  get musicPlaying() {
    return this.isPlayingMusic;
  }

  private musicSnare(time: number) {
    if (!this.context || !this.musicGainNode) return;
    const buffer = this.context.createBuffer(1, Math.floor(this.context.sampleRate * 0.13), this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.context.createBufferSource();
    const env = this.context.createGain();
    const filter = this.context.createBiquadFilter();
    src.buffer = buffer;
    filter.type = "bandpass";
    filter.frequency.value = 1850;
    filter.Q.value = 0.6;
    env.gain.setValueAtTime(0.16, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.13);
    src.connect(filter);
    filter.connect(env);
    env.connect(this.musicGainNode);
    src.start(time);
    src.stop(time + 0.14);
    this.trackVoice(src);
  }

  private musicTone(freq: number, time: number, dur: number, type: OscillatorType, gain: number, cutoff: number) {
    if (!this.context || !this.musicGainNode) return;
    const osc = this.context.createOscillator();
    const env = this.context.createGain();
    const filter = this.context.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, time);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gain, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0008, time + dur);
    osc.connect(filter);
    filter.connect(env);
    env.connect(this.musicGainNode);
    osc.start(time);
    osc.stop(time + dur + 0.03);
    this.trackVoice(osc);
  }

  private musicKick(time: number) {
    if (!this.context || !this.musicGainNode) return;
    const osc = this.context.createOscillator();
    const env = this.context.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(140, time);
    osc.frequency.exponentialRampToValueAtTime(45, time + 0.12);
    env.gain.setValueAtTime(0.5, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    osc.connect(env);
    env.connect(this.musicGainNode);
    osc.start(time);
    osc.stop(time + 0.18);
    this.trackVoice(osc);
  }

  private musicHat(time: number, gain: number) {
    if (!this.context || !this.musicGainNode) return;
    const buffer = this.context.createBuffer(1, Math.floor(this.context.sampleRate * 0.05), this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.context.createBufferSource();
    const env = this.context.createGain();
    const filter = this.context.createBiquadFilter();
    src.buffer = buffer;
    filter.type = "highpass";
    filter.frequency.value = 7000;
    env.gain.setValueAtTime(gain, time);
    env.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
    src.connect(filter);
    filter.connect(env);
    env.connect(this.musicGainNode);
    src.start(time);
    src.stop(time + 0.05);
    this.trackVoice(src);
  }

  // Track live voices so stopBackgroundMusic can kill them; auto-prune on end.
  private trackVoice(node: AudioScheduledSourceNode) {
    this.musicVoices.add(node);
    node.onended = () => this.musicVoices.delete(node);
  }

  setMusicTrack(type: MusicTrackType) {
    if (!this.enabled) {
      this.currentTrackType = type; // tier moved while muted — play THIS on unmute
      return;
    }
    if (this.isPlayingMusic && this.currentTrackType === type) return;
    if (!this.isPlayingMusic || !this.composedSource) {
      this.stopBackgroundMusic();
      this.startBackgroundMusic(type);
      return;
    }
    this.currentTrackType = type;
    const generation = ++this.musicGeneration;
    if (this.composedSourceType === type) return;
    const switchToBuffer = (buffer: AudioBuffer | null) => {
      if (generation !== this.musicGeneration || !this.isPlayingMusic) return;
      if (buffer) {
        this.playComposedBuffer(type, buffer);
      } else {
        this.stopBackgroundMusic();
        this.startBackgroundMusic(type);
      }
    };
    const cached = this.composedBuffers.get(type);
    if (cached) switchToBuffer(cached);
    else this.loadComposedBuffer(type).then(switchToBuffer).catch(() => switchToBuffer(null));
  }

  stopBackgroundMusic() {
    this.isPlayingMusic = false;
    this.musicGeneration++;
    this.stopProceduralVoices();
    for (const source of this.composedSources) {
      try { source.stop(); } catch { continue; }
    }
    this.composedSources.clear();
    this.composedSource = null;
    this.composedSourceType = null;
    this.composedTrim = null;
    if (this.composedBeatTimer) {
      clearInterval(this.composedBeatTimer);
      this.composedBeatTimer = null;
    }
  }

  /** Silence the synth path only (scheduler + ringing voices). */
  private stopProceduralVoices() {
    if (this.musicScheduler) {
      clearTimeout(this.musicScheduler);
      this.musicScheduler = null;
    }
    this.musicVoices.forEach((v) => {
      try {
        v.stop();
      } catch {
        // already stopped
      }
    });
    this.musicVoices.clear();
  }

  setMusicVolume(volume: number) {
    this.sliderLevel = Math.max(0, Math.min(1, volume));
    if (this.musicGainNode) this.musicGainNode.gain.value = musicGainFor(this.sliderLevel);
    if (this.sfxGainNode) this.sfxGainNode.gain.value = sfxGainFor(this.sliderLevel);
  }

  /** Resume the (autoplay-policy-)suspended context. Safe to call repeatedly. */
  resume() {
    if (this.context && this.context.state === "suspended") {
      this.context
        .resume()
        .then(() => {
          // After a long suspension (e.g. the title screen before the first tap),
          // the music scheduler's nextStepTime is far in the past → re-anchor it so
          // it doesn't flood a catch-up burst of notes when the bed starts sounding.
          if (this.isPlayingMusic && this.context) {
            this.nextStepTime = this.context.currentTime + 0.1;
            this.stepIndex = 0;
          }
        })
        .catch(() => {});
    }
  }

  /** Settings toggle. Mutes the music bed immediately when turned off, and
   *  restarts it (resuming the context) when turned back on if a track was active
   *  this session — so the Sound switch actually controls the music + gameAudio SFX. */
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) {
      this.stopBackgroundMusic();
    } else {
      this.resume();
      if (this.currentTrackType) this.startBackgroundMusic(this.currentTrackType);
    }
  }
}

// Export singleton instance
export const gameAudio = new GameAudioManager();
