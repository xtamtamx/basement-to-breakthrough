import React from 'react';
import { useAudio } from '@utils/audio';
import { gameAudio } from '@utils/gameAudio';
import { soundManager } from '@game/audio/SoundManager';
import { useFxQuality } from '@utils/fxQuality';
import { haptics } from '@utils/mobile';
import { useGameStore } from '@stores/gameStore';
import { safeStorage } from '@utils/safeStorage';
import { tutorialManager } from '@game/tutorial/TutorialManager';
import { ColorblindMode } from '@game/types';
import { useColorblind } from '@hooks/useColorblind';
import { PixelIcon } from './PixelIcon';
import { APP_VERSION } from '@/config/version';
import { SnesModal } from './SnesModal';
import { useConfirm } from './ConfirmDialog';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Offer 'Abandon Run'. The title passes whether a resumable run exists;
   *  in-run callers leave the default. */
  hasActiveRun?: boolean;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, hasActiveRun = true }) => {
  const { enabled, volume, setEnabled, setVolume } = useAudio();
  const { quality: fxQuality, cycleQuality: cycleFx } = useFxQuality();
  const { resetGame, currentRound } = useGameStore();
  const { mode: colorblindMode, setMode: setColorblindMode } = useColorblind();
  const confirm = useConfirm();

  if (!isOpen) return null;

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVolume = parseFloat(e.target.value);
    setVolume(newVolume);              // simpleAudio SFX (persists 'audioVolume')
    gameAudio.setMusicVolume(newVolume); // music bed + pathChoice stinger
    soundManager.setLevel(newVolume);    // map-tap .wav clicks
    haptics.light();
  };

  const toggleSound = () => {
    setEnabled(!enabled);           // simpleAudio SFX (persists 'audioEnabled')
    gameAudio.setEnabled(!enabled);  // music bed + pathChoice stinger
    soundManager.setEnabled(!enabled); // map-tap .wav clicks
    haptics.light();
  };

  // Wipe everything back to a fresh-install state — so a playtester (or you, on a
  // dev device with every band long since unlocked) sees the locked roster + the
  // full progression drip from scratch. Clears progress only, not audio/a11y prefs.
  const handleResetProgress = async () => {
    const ok = await confirm({
      title: 'Reset all progress?',
      message: 'Wipes every unlocked band, run, high score, and meta-progression back to a fresh install — for a clean playtest. This cannot be undone.',
      confirmLabel: 'Reset everything',
      danger: true,
    });
    if (!ok) return;
    [
      'diy-indie-empire-storage', // active run (zustand persist)
      'btb-meta-progression',     // band unlocks + lifetime stats + Scene Points
      'btb-stakes-v1',            // stake-tier unlocks
      'btb-run-history',
      'btb-highscores',
      'btb-tutorial-v2',          // replay onboarding
      'btb-venue-intro-v1',
      'btb-combo-codex-v1',       // the cross-run synergy discovery codex
    ].forEach((k) => safeStorage.removeItem(k));
    haptics.success();
    window.location.reload();
  };

  const handleAbandonRun = async () => {
    const ok = await confirm({
      title: 'Abandon run?',
      message: `You're on turn ${currentRound}. Abandoning ends this run for good.`,
      confirmLabel: 'Abandon',
      danger: true,
    });
    if (ok) {
      resetGame();
      window.location.reload();
      haptics.success();
    }
  };

  // Reusable inline tokens for the SNES look
  const sectionHeader: React.CSSProperties = {
    fontSize: '11px',
    letterSpacing: 0,
    color: 'var(--snes-magenta)',
    marginTop: 0,
    marginBottom: '6px',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    textTransform: 'uppercase',
  };

  const insetCard: React.CSSProperties = {
    backgroundColor: 'var(--snes-bg-2)',
    border: '2px solid var(--snes-void)',
    boxShadow: 'inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void)',
    borderRadius: 0,
    padding: '6px 10px',
  };

  // One labelled control per row (label left, control right) — keeps the left
  // column to four short rows on the wide-short landscape sheet.
  const settingRow: React.CSSProperties = {
    ...insetCard,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
  };

  const rowLabel: React.CSSProperties = {
    fontSize: '11px',
    letterSpacing: 0,
    color: 'var(--snes-ink)',
    flexShrink: 0,
  };

  const section: React.CSSProperties = { marginBottom: '12px' };

  return (
    <SnesModal onClose={onClose} title="Settings" ariaLabel="Settings" maxWidth={720}>
        {/* Two columns on the landscape sheet: play settings left, meta right.
            auto-fit drops to one column if the sheet is ever narrow. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0 16px', alignItems: 'start' }}>
        <div>
          {/* Audio Settings */}
          <section style={section}>
            <h3 className="snes-pixel" style={sectionHeader}>
              <PixelIcon name="note" size={14} />
              Audio
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {/* Sound Toggle */}
              <div style={settingRow}>
                <span className="snes-pixel" style={rowLabel}>Sound & Music</span>
                {/* A switch, not a square key: 52x24 inked track + 20px knob inside
                    the 44px hit area. Visual/ARIA only — toggleSound is unchanged. */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label="Sound & Music"
                  onClick={toggleSound}
                  style={{
                    minWidth: '44px',
                    minHeight: '44px',
                    padding: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    transition: 'none'
                  }}
                >
                  <span aria-hidden className="snes-pixel" style={{
                    fontSize: '11px',
                    letterSpacing: 0,
                    minWidth: '26px',
                    textAlign: 'right',
                    color: 'var(--snes-ink)'
                  }}>{enabled ? 'ON' : 'OFF'}</span>
                  <span aria-hidden style={{
                    position: 'relative',
                    display: 'block',
                    width: '52px',
                    height: '24px',
                    boxSizing: 'border-box',
                    borderRadius: 0,
                    backgroundColor: enabled ? 'var(--snes-magenta)' : 'var(--snes-bg-3)',
                    border: '2px solid var(--snes-ink)',
                    boxShadow: 'inset 2px 2px 0 0 rgba(0,0,0,0.18)',
                  }}>
                    <span style={{
                      position: 'absolute',
                      top: 0,
                      left: enabled ? '28px' : 0,
                      width: '20px',
                      height: '20px',
                      boxSizing: 'border-box',
                      backgroundColor: 'var(--snes-bg)',
                      borderRadius: 0,
                      border: '2px solid var(--snes-ink)',
                      transition: 'none'
                    }} />
                  </span>
                </button>
              </div>

              {/* Volume Slider */}
              <div style={settingRow}>
                <span className="snes-pixel" style={{ ...rowLabel, color: 'var(--snes-ink-dim)' }}>Volume</span>
                <input
                  type="range"
                  className="snes-slider"
                  aria-label="Volume"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  onChange={handleVolumeChange}
                  disabled={!enabled}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    outline: 'none',
                    opacity: enabled ? 1 : 0.5,
                    cursor: enabled ? 'pointer' : 'default',
                    /* Dynamic fill painted on the .snes-slider track pseudo-elements
                       (the element box is the 44px hit strip, not the visual track). */
                    '--snes-slider-fill': `linear-gradient(to right, var(--snes-magenta) 0%, var(--snes-magenta) ${volume * 100}%, var(--snes-bg-3) ${volume * 100}%, var(--snes-bg-3) 100%)`
                  } as React.CSSProperties}
                />
                <span className="snes-pixel" style={{ ...rowLabel, minWidth: '36px', textAlign: 'right' }}>{Math.round(volume * 100)}%</span>
              </div>
            </div>
          </section>

          <section style={section}>
            <h3 className="snes-pixel" style={sectionHeader}>
              <PixelIcon name="sparkle" size={14} />
              Graphics
            </h3>
            <div style={settingRow}>
              <span className="snes-pixel" style={rowLabel}>Visual FX</span>
              <button
                onClick={() => { cycleFx(); haptics.light(); }}
                className="snes-pixel"
                style={{
                  minWidth: '64px', minHeight: '44px', padding: '0 14px', fontSize: '11px', textTransform: 'uppercase',
                  color: 'var(--snes-ink)',
                  backgroundColor: 'var(--snes-bg-3)', border: '2px solid var(--snes-ink)', borderRadius: 0,
                  boxShadow: 'inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-line)',
                  cursor: 'pointer', transition: 'none'
                }}
                aria-label={`Visual effects quality: ${fxQuality}. Tap to change.`}
              >{fxQuality}</button>
            </div>
          </section>

          {/* Accessibility */}
          <section style={{ ...section, marginBottom: 0 }}>
            <h3 className="snes-pixel" style={sectionHeader}>
              <PixelIcon name="person" size={14} />
              Accessibility
            </h3>

            <div style={settingRow}>
              <label htmlFor="settings-colorblind" className="snes-pixel" style={{ ...rowLabel, color: 'var(--snes-ink-dim)' }}>Colorblind</label>
              <select
                id="settings-colorblind"
                value={colorblindMode}
                onChange={(e) => {
                  setColorblindMode(e.target.value as ColorblindMode);
                  haptics.light();
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: '44px',
                  padding: '0 10px',
                  backgroundColor: 'var(--snes-bg-2)',
                  border: '2px solid var(--snes-ink)',
                  boxShadow: 'inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-line)',
                  borderRadius: 0,
                  color: 'var(--snes-ink)',
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                <option value={ColorblindMode.OFF}>Off</option>
                <option value={ColorblindMode.PROTANOPIA}>Protanopia (Red-Blind)</option>
                <option value={ColorblindMode.DEUTERANOPIA}>Deuteranopia (Green-Blind)</option>
                <option value={ColorblindMode.TRITANOPIA}>Tritanopia (Blue-Blind)</option>
              </select>
            </div>
          </section>
        </div>

        <div>
          {/* Tutorial + the one control worth knowing */}
          <section style={section}>
            <h3 className="snes-pixel" style={sectionHeader}>
              <PixelIcon name="clipboard" size={14} />
              Tutorial
            </h3>
            <button
              onClick={() => {
                tutorialManager.resetProgress();
                tutorialManager.startTutorial();
                onClose();
                haptics.success();
              }}
              className="snes-pixel"
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '8px 12px',
                backgroundColor: 'var(--snes-bg-3)',
                color: 'var(--snes-ink)',
                border: '2px solid var(--snes-void)',
                boxShadow: 'inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void)',
                borderRadius: 0,
                fontSize: '11px',
                letterSpacing: 0,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'none'
              }}
            >
              <PixelIcon name="play" size={12} />
              Restart Tutorial
            </button>
            <p style={{ fontSize: '12px', lineHeight: 1.45, color: 'var(--snes-ink-dim)', margin: '6px 2px 0' }}>
              Tap NEXT TURN in the top bar when your week is booked.
            </p>
          </section>

          {/* Game Info */}
          <section style={section}>
            <h3 className="snes-pixel" style={sectionHeader}>
              <PixelIcon name="ticket" size={14} />
              About
            </h3>
            <div style={{
              ...insetCard,
              padding: '8px 10px',
              fontSize: '12px',
              color: 'var(--snes-ink-dim)',
              lineHeight: '1.5'
            }}>
              <p style={{ margin: 0 }}>Settling Up v{APP_VERSION} · a roguelike underground music scene builder</p>
              <a
                href="/privacy.html"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--snes-cyan)', fontSize: '12px', textDecoration: 'underline' }}
              >
                Privacy Policy
              </a>
            </div>
          </section>

          {/* Danger Zone */}
          <section style={{
            borderTop: '2px solid var(--snes-line)',
            paddingTop: '10px'
          }}>
            <h3 className="snes-pixel" style={{ ...sectionHeader, color: 'var(--snes-red)' }}>
              <PixelIcon name="warning" size={14} />
              Danger Zone
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {hasActiveRun && (
                <button
                  type="button"
                  onClick={handleAbandonRun}
                  className="snes-btn snes-btn--danger"
                  style={{ width: '100%', minHeight: '44px' }}
                >
                  <PixelIcon name="warning" size={12} />
                  Abandon Run (Turn {currentRound})
                </button>
              )}
              <button
                type="button"
                onClick={handleResetProgress}
                className="snes-btn snes-btn--danger"
                style={{ width: '100%', minHeight: '44px' }}
              >
                <PixelIcon name="warning" size={12} />
                Reset All Progress
              </button>
            </div>
            <p className="snes-pixel" style={{ fontSize: '11px', lineHeight: 1.5, color: 'var(--snes-ink-dim)', margin: '8px 2px 0' }}>
              Burns the whole scene down: every unlock, every stake, every point.
            </p>
          </section>
        </div>
        </div>
    </SnesModal>
  );
};
