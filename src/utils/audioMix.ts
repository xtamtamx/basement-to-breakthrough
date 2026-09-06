import { env } from "../config/env";
import { safeStorage } from "./safeStorage";

/**
 * The Settings screen has ONE sound toggle and ONE volume slider, persisted as
 * 'audioEnabled' / 'audioVolume'. Three separate audio paths read them:
 *   - simpleAudio   — oscillator SFX (tap/success/coin…), peak = slider × 0.3
 *   - gameAudio     — the music bed + the pathChoice stinger
 *   - SoundManager  — the .wav map-tap clicks (HTMLAudioElement)
 * Each path applies its own trim below so the DEFAULT mix (slider untouched)
 * sounds exactly as it did when the paths were tuned separately, and moving the
 * slider scales all of them together instead of only some.
 */

/** Where the slider sits on a fresh install (simpleAudio's historical default). */
export const SLIDER_DEFAULT = 0.7;
/** Music bed level at the default slider position. */
export const MUSIC_BED_TRIM = env.defaultMusicVolume;
/** SoundManager's historical global volume at the default slider position. */
export const CLICK_TRIM = 0.5;

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** 1.0 at the default slider position; scales linearly either side. */
export const mixFromSlider = (slider: number): number => clamp01(slider) / SLIDER_DEFAULT;

export const musicGainFor = (slider: number): number => clamp01(MUSIC_BED_TRIM * mixFromSlider(slider));
export const sfxGainFor = (slider: number): number => clamp01(mixFromSlider(slider));
export const clickGainFor = (slider: number): number => clamp01(CLICK_TRIM * mixFromSlider(slider));

/** The persisted slider value, or the default when unset / unparseable. */
export const readSavedSlider = (): number => {
  const raw = safeStorage.getItem("audioVolume");
  const v = raw == null ? NaN : parseFloat(raw);
  return Number.isNaN(v) ? SLIDER_DEFAULT : clamp01(v);
};

/** The persisted toggle. 'audioDisabled' is the AudioErrorBoundary's hard kill. */
export const readSavedEnabled = (): boolean => {
  if (safeStorage.getItem("audioDisabled") === "true") return false;
  return safeStorage.getItem("audioEnabled") !== "false";
};
