/**
 * EventCardModal — presents a drawn event card (band-drama / scene crisis) and
 * its choices. Blocks until the player picks. Mirrors SynergyAcquireModal chrome.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EventCard, EventChoice, EventEffect } from '@game/mechanics/EventCardSystem';
import { FACTION_SHORT_NAME } from '@game/world/factionDisplay';
import { useGameStore } from '@stores/gameStore';
import { SnesModal } from '@components/ui/SnesModal';
import { PixelIcon } from '@components/ui/PixelIcon';
import { audio } from '@utils/simpleAudio';
import { haptics } from '@utils/mobile';

interface EventCardModalProps {
  event: EventCard;
  onClose: () => void;
}

/** Event type → neon-punk SNES accent. */
const TYPE_COLOR: Record<EventCard['type'], string> = {
  opportunity: 'var(--snes-green)',
  crisis: 'var(--snes-red)',
  wildcard: 'var(--snes-gold)',
  legendary: 'var(--snes-purple)',
};

// Resource → PixelIcon glyph name (icon inherits currentColor from the delta pill).
const RES_ICON: Record<string, string> = { money: 'money', reputation: 'fame', fans: 'fans', stress: 'stress', connections: 'faction' };
// Band/venue stat → short pill label (must stay skimmable at the 11px pill size).
const STAT_LABEL: Record<string, string> = { popularity: 'POP', authenticity: 'AUTH', energy: 'NRG', technicalSkill: 'SKILL', capacity: 'VENUE CAP' };
// A delta helps the player if positive — except stress, where less is better.
const isGood = (res: string, delta: number) => (res === 'stress' ? delta < 0 : delta > 0);

interface PreviewPill {
  key: string;
  delta: number;
  good: boolean;
  icon?: string; // PixelIcon glyph (resources)
  label?: string; // text tag (stats, factions)
}
interface EffectPreview {
  pills: PreviewPill[];
  /** Dim sub-lines for consequences with no numeric pill (synergies, exposure,
   *  one-band scoping) — the effects' already-authored description strings. */
  notes: string[];
}

// EVERY consequence of an effect list, summed into typed pills — resource,
// band-stat, and faction deltas alike. Costs are already baked in as negatives
// (e.g. -$100), so this shows the WHOLE trade, and what's shown here is exactly
// what applyEventCardChoice commits (preview == resolution).
function previewEffects(effects: EventEffect[]): EffectPreview {
  const res: Record<string, number> = {};
  const stats: Record<string, number> = {};
  const factions: Record<string, number> = {};
  const notes: string[] = [];
  let oneBand = false;
  effects.forEach((e) => {
    switch (e.type) {
      case 'resource_change':
        Object.entries(e.value).forEach(([k, v]) => {
          if (typeof v === 'number' && v !== 0) res[k] = (res[k] || 0) + v;
        });
        break;
      case 'modify_stat':
        Object.entries(e.value).forEach(([k, v]) => {
          if (typeof v !== 'number' || v === 0) return;
          if (k === 'stress') res.stress = (res.stress || 0) + v; // stat `stress` routes to the player
          else stats[k] = (stats[k] || 0) + v;
        });
        if (e.target === 'random_band') oneBand = true;
        break;
      case 'faction_change':
        Object.entries(e.value).forEach(([fid, v]) => {
          if (v !== 0) factions[fid] = (factions[fid] || 0) + v;
        });
        break;
      default: // trigger_synergy / scene_change / spawn_card / transform_card
        if (e.description) notes.push(e.description);
    }
  });
  if (oneBand) notes.unshift('Band boost lands on one random band');
  return {
    pills: [
      ...Object.entries(res).map(([k, v]) => ({ key: `res-${k}`, delta: v, good: isGood(k, v), icon: RES_ICON[k], label: RES_ICON[k] ? undefined : k })),
      ...Object.entries(stats).map(([k, v]) => ({ key: `stat-${k}`, delta: v, good: v > 0, label: STAT_LABEL[k] ?? k })),
      ...Object.entries(factions).map(([k, v]) => ({ key: `fac-${k}`, delta: v, good: v > 0, label: FACTION_SHORT_NAME[k] ?? k })),
    ],
    notes,
  };
}

const PILL_STYLE: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '11px', letterSpacing: 0, lineHeight: 1.3 };

const Pill: React.FC<{ p: PreviewPill }> = ({ p }) => (
  <span className="snes-pixel" style={{ ...PILL_STYLE, color: p.good ? 'var(--snes-green)' : 'var(--snes-red)' }}>
    {p.delta > 0 ? '+' : ''}{p.delta}
    {p.icon ? <PixelIcon name={p.icon} size={12} /> : <span>{p.label}</span>}
  </span>
);

// DIY↔sellout axis pill — colors match the SceneIdentityMeter's pole gradient
// (green = DIY end, red = sellout end), so the trade reads in the same visual
// language as the meter it moves.
const DiyPill: React.FC<{ delta: number }> = ({ delta }) => (
  <span className="snes-pixel" style={{ ...PILL_STYLE, color: delta > 0 ? 'var(--snes-green)' : 'var(--snes-red)' }}>
    {delta > 0 ? `DIY +${delta}` : `SELLOUT ${delta}`}
  </span>
);

// Pills row + dim authored-description sub-lines for one effect list.
const EffectPreviewBlock: React.FC<{ preview: EffectPreview; diyDelta?: number }> = ({ preview, diyDelta }) => (
  <>
    {(preview.pills.length > 0 || diyDelta !== undefined) && (
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginTop: '4px' }}>
        {preview.pills.map((p) => <Pill key={p.key} p={p} />)}
        {diyDelta !== undefined && <DiyPill delta={diyDelta} />}
      </span>
    )}
    {preview.notes.map((note) => (
      <span key={note} style={{ display: 'block', marginTop: '3px', fontSize: '11px', fontStyle: 'italic', lineHeight: 1.35, color: 'var(--snes-ink-dim)' }}>
        {note}
      </span>
    ))}
  </>
);

export const EventCardModal: React.FC<EventCardModalProps> = ({ event, onClose }) => {
  const applyEventCardChoice = useGameStore((s) => s.applyEventCardChoice);
  const accent = TYPE_COLOR[event.type];
  const glow = event.type === 'legendary' ? '0 0 10px 0 rgba(199, 125, 255, 0.6)' : '';

  // Ring the card in by type the moment it's drawn — crises sting, opportunities
  // chime, legendaries blare. Fires once on mount.
  useEffect(() => {
    switch (event.type) {
      case 'crisis':
        audio.error();
        haptics.heavy();
        break;
      case 'opportunity':
        audio.coin();
        haptics.success();
        break;
      case 'legendary':
        audio.achievement();
        haptics.heavy();
        break;
      default: // wildcard
        audio.synergy();
        haptics.medium();
    }
  }, [event.type]);

  const pick = (choiceId: string | null) => {
    applyEventCardChoice(choiceId);
    onClose();
  };

  // The pinned title row ellipsizes long card names to one line; when it had to
  // cut, the body repeats the full name above the description so it's never lost.
  const nameRef = useRef<HTMLSpanElement>(null);
  const [nameClipped, setNameClipped] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      const el = nameRef.current;
      if (el) setNameClipped(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [event.name]);

  // The card's base effects apply on EVERY resolution — on top of whichever
  // choice is picked, or behind the bare OK on choiceless cards. Surface them
  // in the card body so nothing lands invisibly.
  const basePreview = previewEffects(event.effects || []);
  const hasBase = basePreview.pills.length > 0 || basePreview.notes.length > 0;
  const choiceCount = event.choices?.length ?? 0;
  const hasChoices = choiceCount > 0;

  // Choices (or a single OK when the card has none) — rendered via SnesModal's
  // pinned footer so the buttons never scroll below the fold on the short
  // landscape screen (the card cannot be dismissed any other way). The strip
  // keeps its own bg-2 + border-top so it still reads as part of the card.
  // Each choice is a paper card (ghost key + accent edge), not an accent fill:
  // the green/red consequence pills must read on it, and the cards sit side by side
  // so the strip stays short enough to leave the description in view.
  const choicesStrip = (
    <div
      style={{
        padding: '8px 12px',
        borderTop: '2px solid var(--snes-void)',
        backgroundColor: 'var(--snes-bg-2)',
        display: 'grid',
        gridTemplateColumns: hasChoices ? `repeat(${Math.min(choiceCount, 3)}, minmax(0, 1fr))` : '1fr',
        gap: '6px',
      }}
    >
      {event.choices && event.choices.length > 0 ? (
        event.choices.map((choice: EventChoice) => {
          const preview = previewEffects(choice.effects);
          const hasAny = preview.pills.length > 0 || preview.notes.length > 0 || choice.diyDelta !== undefined;
          return (
            <button
              key={choice.id}
              onClick={() => pick(choice.id)}
              className="snes-btn snes-btn--ghost"
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '8px 12px',
                // Lighter paper than the bg-2 strip, so the pills clear 4.5:1.
                background: 'var(--snes-bg)',
                borderLeft: `4px solid ${accent}`,
                flexDirection: 'column',
                alignItems: 'flex-start',
                justifyContent: 'flex-start',
                gap: 0,
                fontSize: '12px',
                textAlign: 'left',
                textTransform: 'none',
                lineHeight: 1.35,
                cursor: 'pointer',
                whiteSpace: 'normal',
              }}
            >
              <span>{choice.text}</span>
              {hasAny ? (
                <EffectPreviewBlock preview={preview} diyDelta={choice.diyDelta} />
              ) : choice.cost ? (
                // Fallback: a gate-only cost with no effects to display.
                <span style={{ color: 'var(--snes-red)', marginTop: '4px' }}>(−{choice.cost.amount} {choice.cost.type})</span>
              ) : null}
            </button>
          );
        })
      ) : (
        <button
          onClick={() => pick(null)}
          className="snes-btn snes-btn--green"
          style={{ width: '100%', minHeight: '44px', padding: '8px 12px', fontSize: '11px', cursor: 'pointer' }}
        >
          OK
        </button>
      )}
    </div>
  );

  // One-row pinned title: glyph, card type, then the name clamped to a single
  // line (line-clamp, not nowrap, so the heading can shrink inside the header).
  const titleRow = (
    <span style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, fontSize: '13px', lineHeight: 1.3 }}>
      <PixelIcon name={event.icon} size={20} style={{ flexShrink: 0, color: accent }} />
      <span className="snes-pixel" style={{ flexShrink: 0, fontSize: '11px', color: 'var(--snes-ink-dim)', letterSpacing: 0, textTransform: 'uppercase', textShadow: 'none' }}>
        {event.type} ·
      </span>
      <span
        ref={nameRef}
        style={{ minWidth: 0, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', wordBreak: 'break-word' }}
      >
        {event.name}
      </span>
    </span>
  );

  return (
    <SnesModal
      onClose={onClose}
      ariaLabel={event.name}
      title={titleRow}
      accent={accent}
      maxWidth={640}
      hideClose
      closeOnBackdrop={false}
      footer={choicesStrip}
      className={`btb-pop ${event.type === 'crisis' ? 'btb-shake' : ''} ${event.type === 'legendary' ? 'btb-glow' : ''}`}
    >
      <div
        style={{
          backgroundColor: 'var(--snes-bg)',
          overflow: 'hidden',
          boxShadow: glow
            ? `inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void), ${glow}`
            : 'inset 2px 2px 0 0 var(--snes-edge-lt), inset -2px -2px 0 0 var(--snes-void)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Content — scrolls via the SnesModal body; the title row and the
            choices stay pinned, so the description is the first thing here. */}
        <div style={{ padding: '10px 14px 12px' }}>
          {nameClipped && (
            <p className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)', margin: '0 0 6px', letterSpacing: 0, lineHeight: 1.4 }}>
              {event.name}
            </p>
          )}
          <p style={{ color: 'var(--snes-ink-dim)', fontSize: '13px', lineHeight: 1.5, margin: 0 }}>
            {event.description}
          </p>
          {hasBase && (
            <div style={{ marginTop: '10px', padding: '8px 10px', backgroundColor: 'var(--snes-bg-2)', boxShadow: 'inset 0 0 0 2px var(--snes-void)', borderLeft: `4px solid ${accent}` }}>
              <span className="snes-pixel" style={{ display: 'block', fontSize: '11px', letterSpacing: 0, color: 'var(--snes-ink-dim)', textTransform: 'uppercase' }}>
                {hasChoices ? 'Either way' : 'Effect'}
              </span>
              <EffectPreviewBlock preview={basePreview} />
            </div>
          )}
          {event.flavorText && (
            <p style={{ color: 'var(--snes-ink-dim)', fontSize: '12px', fontStyle: 'italic', lineHeight: 1.5, margin: '10px 0 0' }}>
              {event.flavorText}
            </p>
          )}
        </div>
      </div>
    </SnesModal>
  );
};

export default EventCardModal;
