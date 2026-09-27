import React from 'react';
import { useGameStore } from '@stores/gameStore';
import { haptics } from '@utils/mobile';
import {
  getSceneIdentityTier,
  sceneIdentityPct,
  SCENE_IDENTITY_TIERS,
} from '@game/mechanics/sceneIdentity';

/**
 * Surfaces the sellout↔DIY spectrum the engine already tracks (`diyPoints`) as
 * a compact, tap-to-expand meter. Collapsed: the current archetype + a marker
 * on a sellout→DIY bar. Expanded: a flavor line + the full five-tier ladder.
 *
 * Pure read of store state — no gameplay effect. Surfaced in the "More" menu
 * (pass `inline`); the town still evolves along this same axis (DIY blooms indie
 * shops; a sellout invites the chains), so it reads as the legend for the
 * DIY↔sellout drift the player watches on the map.
 *
 * Expand state is lifted to the parent so this and the Faction meter (stacked
 * just below) are mutually exclusive — only one can be open, so they never
 * overlap or steal each other's taps.
 */
export const SceneIdentityMeter: React.FC<{ open: boolean; onToggle: () => void; inline?: boolean }> = ({ open, onToggle, inline = false }) => {
  const diyPoints = useGameStore((s) => s.diyPoints);

  const tier = getSceneIdentityTier(diyPoints);
  const pct = sceneIdentityPct(diyPoints);

  return (
    <button
      type="button"
      onClick={() => {
        onToggle();
        haptics.light();
      }}
      aria-expanded={open}
      aria-label={`Scene identity: ${tier.label}. Tap to ${open ? 'collapse' : 'expand'}.`}
      className="snes-panel"
      style={{
        ...(inline
          ? { position: 'relative', width: '100%', height: '100%' }
          : { position: 'absolute', top: '12px', left: '12px', width: open ? '212px' : '168px', zIndex: 5 }),
        // Top-aligned (a button centres its content) so the panel can stretch to
        // its row-mates in the More sheet without the content floating mid-panel.
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-start',
        padding: '8px 9px',
        border: '2px solid var(--snes-void)',
        boxShadow: 'inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void)',
        borderRadius: 0,
        textAlign: 'left',
        cursor: 'pointer',
        transition: 'none',
      }}
    >
      {/* Title row */}
      <div
        className="snes-pixel"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '11px',
          letterSpacing: 0,
          color: 'var(--snes-ink-dim)',
          marginBottom: '6px',
        }}
      >
        <span>SCENE IDENTITY</span>
        <span style={{ color: 'var(--snes-ink-mute)' }}>{open ? '▲' : '▼'}</span>
      </div>

      {/* Spectrum bar: sellout (left) → DIY (right) with a position marker */}
      <div
        style={{
          position: 'relative',
          height: '8px',
          borderRadius: 0,
          // Skin tokens, not the old neon hex (its #ffd23f midpoint was ~1:1 on paper).
          background: 'linear-gradient(90deg, var(--snes-red) 0%, var(--snes-gold) 50%, var(--snes-green) 100%)',
          boxShadow: 'inset 0 0 0 1px var(--snes-void)',
        }}
      >
        <div
          aria-hidden
          style={{
            position: 'absolute',
            top: '-3px',
            bottom: '-3px',
            left: `${pct * 100}%`,
            width: '3px',
            marginLeft: '-1.5px',
            background: 'var(--snes-ink)',
            boxShadow: '0 0 0 1px var(--snes-edge-lt)',
          }}
        />
      </div>

      {/* Pole labels */}
      <div
        className="snes-pixel"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '11px',
          color: 'var(--snes-ink-dim)',
          marginTop: '3px',
        }}
      >
        <span>SELLOUT</span>
        <span>DIY</span>
      </div>

      {/* Current archetype */}
      <div
        className="snes-pixel"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '5px',
          marginTop: '6px',
          fontSize: '11px',
          color: 'var(--snes-ink)',
        }}
      >
        <span
          aria-hidden
          style={{
            width: '6px',
            height: '6px',
            flexShrink: 0,
            background: tier.color,
            boxShadow: 'inset 0 0 0 1px var(--snes-void)',
          }}
        />
        <span>{tier.label}</span>
      </div>

      {open && (
        <>
          <p
            style={{
              fontSize: '11px',
              lineHeight: 1.4,
              color: 'var(--snes-ink-dim)',
              margin: '6px 0 8px',
              fontStyle: 'italic',
            }}
          >
            {tier.flavor}
          </p>

          {/* Full ladder, DIY → sellout, current tier highlighted */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            {SCENE_IDENTITY_TIERS.map((t) => {
              const current = t.key === tier.key;
              return (
                <div
                  key={t.key}
                  className="snes-pixel"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '11px',
                    // The other rungs are the legend, not disabled: readable ink-dim
                    // (the faded swatch + "you" marker carry the current tier).
                    color: current ? 'var(--snes-ink)' : 'var(--snes-ink-dim)',
                  }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      flexShrink: 0,
                      background: t.color,
                      opacity: current ? 1 : 0.45,
                      boxShadow: 'inset 0 0 0 1px var(--snes-void)',
                    }}
                  />
                  <span>{t.label}</span>
                  {current && <span style={{ color: 'var(--snes-ink-dim)' }}>◄ you</span>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </button>
  );
};
