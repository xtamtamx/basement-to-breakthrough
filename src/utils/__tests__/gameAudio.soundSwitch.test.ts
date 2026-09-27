import { describe, it, expect, vi, afterEach } from 'vitest';
import { gameAudio } from '../gameAudio';

// The Settings "Sound & Music" switch restarts whichever bed gameAudio thinks is
// current. While muted, the title/city/tier calls used to return before recording
// anything, so un-muting replayed a stale bed: the TITLE theme in the city, the
// old tier after a reputation change, or nothing at all after a muted launch.
// (The restart itself is stubbed: these assert which bed is asked for, not playback.)
describe('gameAudio — the Sound switch restarts the right bed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    gameAudio.setEnabled(false);
  });

  it('muted on the title, un-muted in the city → the city bed, not the title', () => {
    gameAudio.setEnabled(false);
    gameAudio.startBackgroundMusic('title'); // splash tap while muted
    gameAudio.startBackgroundMusic('chill'); // MainGameView mounts
    gameAudio.setMusicTrack('chill');
    const start = vi.spyOn(gameAudio, 'startBackgroundMusic').mockImplementation(() => {});
    gameAudio.setEnabled(true);
    expect(start).toHaveBeenCalledWith('chill');
  });

  it('a tier change while muted is what plays on un-mute', () => {
    gameAudio.setEnabled(false);
    gameAudio.startBackgroundMusic('chill');
    gameAudio.setMusicTrack('intense'); // reputation crossed 30 while muted
    const start = vi.spyOn(gameAudio, 'startBackgroundMusic').mockImplementation(() => {});
    gameAudio.setEnabled(true);
    expect(start).toHaveBeenCalledWith('intense');
  });

  it('launched muted: the first un-mute on the title starts the title bed', () => {
    gameAudio.setEnabled(false);
    gameAudio.startBackgroundMusic('title');
    const start = vi.spyOn(gameAudio, 'startBackgroundMusic').mockImplementation(() => {});
    gameAudio.setEnabled(true);
    expect(start).toHaveBeenCalledWith('title');
  });
});
