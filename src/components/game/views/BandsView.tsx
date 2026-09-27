import React, { useEffect, useMemo, useState } from 'react';
import { Band } from '@game/types';
import { haptics } from '@utils/mobile';
import { audio } from '@utils/simpleAudio';
import { safeStorage } from '@utils/safeStorage';
import { useGameStore } from '@stores/gameStore';
import { runManager } from '@game/mechanics/RunManager';
import { bandRelationships } from '@game/mechanics/BandRelationships';
import { nextBookingManagerCost } from '@game/constants/runConstants';
import { UserPlus } from 'lucide-react';
import { bandFactionBadge } from '@game/world/factionDisplay';
import { BAND_TRAIT_CATALOG, CONDITION_LABEL, type CatalogEntry } from '@game/data/bandTraits';
import { metaSnapshot, bandLockInfo, isBandHidden, type BandLockInfo } from '@game/world/bandUnlocks';
import { SnesModal } from '@components/ui/SnesModal';
import { PixelIcon } from '@components/ui/PixelIcon';
import { BandLogo } from '@components/ui/BandLogo';
import { getCity } from '@/data/cities';
import { TOURING_ENABLED } from '@/config/featureFlags';

type Filter = 'all' | 'available' | 'roster';
type Sort = 'popularity' | 'authenticity' | 'name' | 'genre';

// Design-system tokens (src/styles/snes.css). Inline so this view stays one file
// but still speaks the shared palette instead of free-handed hex.
const C = {
  void: 'var(--snes-void)', bg: 'var(--snes-bg)', bg2: 'var(--snes-bg-2)',
  line: 'var(--snes-line)', edge: 'var(--snes-edge-lt)',
  ink: 'var(--snes-ink)', dim: 'var(--snes-ink-dim)', mute: 'var(--snes-ink-mute)',
  magenta: 'var(--snes-magenta)', gold: 'var(--snes-gold)',
  green: 'var(--snes-green)', red: 'var(--snes-red)', cyan: 'var(--snes-cyan)',
};
const SANS = "'Inter', system-ui, -apple-system, sans-serif";

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const fmtN = (n: number) => (n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : `${n}`);

// Unlocked band ids the player has already SEEN here — anything unlocked since
// the last visit gets a NEW badge, so the run-end "sign them next run!" beat has
// a landing spot in the grid.
const SEEN_KEY = 'btb-bands-seen-v1';

const SORTS: { id: Sort; label: string }[] = [
  { id: 'popularity', label: 'Top' },
  { id: 'authenticity', label: 'Cred' },
  { id: 'name', label: 'A–Z' },
  { id: 'genre', label: 'Genre' },
];

/** The catalogued (effect-carrying) traits of a band — flavor-only ids are skipped. */
const traitEntries = (b: Band): CatalogEntry[] =>
  (b.traits ?? []).map((t) => BAND_TRAIT_CATALOG[t.id]).filter(Boolean);

// Popularity is neutral ink: in the balanced skin magenta and the danger red are
// the same marker red (1.06:1), so a popularity number read like a loss.
const STAT_ROWS = (b: Band) => ([
  ['Popularity', b.popularity, C.ink],
  ['Energy', b.energy, C.gold],
  ['Authenticity', b.authenticity, C.green],
  ['Technical', b.technicalSkill, C.cyan],
] as const);

export const BandsView: React.FC = () => {
  const { allBands, rosterBandIds, maxRosterSize, hiredManagers, rosterSlotSources, money, currentCityId, addBandToRoster, removeBandFromRoster, hireBookingManager } = useGameStore();
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('popularity');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [showSlots, setShowSlots] = useState(false);

  const rosterSet = useMemo(() => new Set(rosterBandIds), [rosterBandIds]);
  const rosterFull = rosterBandIds.length >= maxRosterSize;

  // Lock state is a meta overlay (static within a run — unlocks fire at run end),
  // so compute it once per pool. Locked bands show as "???" teaser cards.
  const lockByBand = useMemo(() => {
    const snap = metaSnapshot();
    const m = new Map<string, BandLockInfo>();
    for (const b of allBands) m.set(b.id, bandLockInfo(b.id, snap));
    return m;
  }, [allBands]);
  const isUnlocked = (id: string) => lockByBand.get(id)?.unlocked ?? true;

  // NEW badges: bands unlocked since the last visit (first visit ever baselines
  // silently — badging the whole starter roster would be noise, not signal).
  const newIds = useMemo(() => {
    try {
      const raw = safeStorage.getItem(SEEN_KEY);
      if (!raw) return new Set<string>();
      const seen = new Set<string>(JSON.parse(raw) as string[]);
      return new Set(allBands.filter((b) => isUnlocked(b.id) && !seen.has(b.id)).map((b) => b.id));
    } catch {
      return new Set<string>();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allBands, lockByBand]);
  // Persist the full unlocked set once per mount, so badges clear on the NEXT
  // visit (they stay visible for this whole one — the player gets to find them).
  useEffect(() => {
    safeStorage.setItem(
      SEEN_KEY,
      JSON.stringify(allBands.filter((b) => isUnlocked(b.id)).map((b) => b.id)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const slotBreakdown: { label: string; value: number }[] = [
    { label: 'Base', value: rosterSlotSources.base },
  ];
  if (rosterSlotSources.mode !== 0)
    slotBreakdown.push({ label: runManager.getCurrentRun()?.config.name ?? 'Run mode', value: rosterSlotSources.mode });
  if (rosterSlotSources.meta > 0) slotBreakdown.push({ label: 'Scene Expansion', value: rosterSlotSources.meta });
  if (TOURING_ENABLED && rosterSlotSources.city > 0) slotBreakdown.push({ label: 'City unlocks', value: rosterSlotSources.city });
  if (hiredManagers > 0) slotBreakdown.push({ label: 'Booking Managers', value: hiredManagers });

  const managerCost = nextBookingManagerCost(hiredManagers);
  const atSlotCeiling = maxRosterSize >= allBands.length;
  const canAffordManager = money >= managerCost;

  const handleHireManager = () => {
    if (atSlotCeiling || !canAffordManager) { haptics.error(); return; }
    hireBookingManager();
    haptics.success();
  };
  const handleAdd = (id: string) => {
    if (rosterSet.has(id) || rosterFull) { haptics.error(); return; }
    addBandToRoster(id);
    haptics.success();
    audio.achievement();
  };
  const handleRemove = (id: string) => { removeBandFromRoster(id); haptics.light(); };

  // Unlocked, filtered + sorted (the signable bands).
  const visible = useMemo(() => {
    const base = allBands.filter((b) => {
      if (!isUnlocked(b.id)) return false;
      return filter === 'roster' ? rosterSet.has(b.id)
        : filter === 'available' ? !rosterSet.has(b.id)
        : true;
    });
    const byName = (a: Band, b: Band) => a.name.localeCompare(b.name);
    return [...base].sort((a, b) => {
      // Fresh unlocks float to the top regardless of sort — go find and sign them.
      const fresh = (newIds.has(b.id) ? 1 : 0) - (newIds.has(a.id) ? 1 : 0);
      if (fresh !== 0) return fresh;
      switch (sort) {
        case 'name': return byName(a, b);
        case 'authenticity': return b.authenticity - a.authenticity || byName(a, b);
        case 'genre': return a.genre.localeCompare(b.genre) || b.popularity - a.popularity;
        default: return b.popularity - a.popularity || byName(a, b);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allBands, filter, sort, rosterSet, lockByBand, newIds]);

  // Locked teasers — shown only in "All", closest-to-unlocking first (motivating).
  const lockedTeasers = useMemo(() => {
    if (filter !== 'all') return [];
    const ratio = (id: string) => {
      const p = lockByBand.get(id)?.progress;
      return p && p.target > 0 ? Math.min(1, p.current / p.target) : 0;
    };
    // Secret (Long Island) bands stay hidden until earned — no "???" teaser.
    return allBands.filter((b) => !isUnlocked(b.id) && !isBandHidden(b.id)).sort((a, b) => ratio(b.id) - ratio(a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allBands, filter, lockByBand]);

  // Hidden secret bands are excluded from every count so the Easter egg stays secret.
  const visibleTotal = allBands.filter((b) => !isBandHidden(b.id)).length;
  const unlockedCount = allBands.filter((b) => isUnlocked(b.id)).length;
  const availableCount = unlockedCount - rosterBandIds.length;
  const lockedCount = visibleTotal - unlockedCount;
  const filterTabs: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: visibleTotal },
    { id: 'roster', label: 'Roster', count: rosterBandIds.length },
    { id: 'available', label: 'Free', count: availableCount },
  ];

  const detailBand = detailId ? allBands.find((b) => b.id === detailId) ?? null : null;

  // Shared little segmented-control button
  const segBtn = (active: boolean, onClick: () => void, label: React.ReactNode, key: string, activeColor = C.magenta) => (
    <button
      key={key}
      onClick={() => { onClick(); haptics.light(); }}
      className="snes-pixel btb-press"
      style={{
        padding: '0 10px', minHeight: '36px',
        background: active ? activeColor : 'transparent',
        // On-accent text: cream on magenta (shared convention), per-skin token on
        // gold (golds are dark ochre on paper skins; fallback = base neon skin).
        color: active ? (activeColor === C.gold ? 'var(--skin-on-gold, #3a2e00)' : 'var(--skin-on-accent, #f7efe0)') : C.mute,
        border: active ? `2px solid ${activeColor}` : `2px solid transparent`,
        fontSize: '11px', letterSpacing: 0, cursor: 'pointer', whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: C.void, overflow: 'hidden' }}>
      {/* ── Thin landscape header: everything on one horizontal row ── */}
      <div className="snes-bar snes-bar--top" style={{
        flexShrink: 0,
        // One row, <=40px (canon): 36px segments + 1px padding + the 2px rule.
        padding: 'calc(1px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right)) 1px calc(12px + env(safe-area-inset-left))',
        display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'nowrap',
      }}>
        <h2 className="snes-pixel" style={{ fontSize: '12px', color: C.ink, margin: 0, letterSpacing: 0, flexShrink: 0 }}>Roster</h2>

        <button
          className="snes-chip btb-press"
          onClick={() => { setShowSlots(true); haptics.light(); }}
          title="Roster slots — tap for the breakdown"
          style={{ flexShrink: 0, minHeight: '36px', padding: '0 12px', fontSize: '11px', cursor: 'pointer', color: rosterFull ? C.red : C.green, borderColor: C.void, display: 'inline-flex', alignItems: 'center', gap: '5px' }}
        >
          <PixelIcon name="note" size={12} />{rosterBandIds.length}/{maxRosterSize}{rosterFull ? ' · FULL' : ''}
        </button>

        {/* Filter segmented (frame drawn as inset rings so the 36px segments fill it) */}
        <div style={{ display: 'flex', gap: '3px', background: C.bg2, boxShadow: `inset 0 0 0 2px ${C.void}, inset 3px 3px 0 0 ${C.edge}`, flexShrink: 0 }}>
          {filterTabs.map((tab) => segBtn(filter === tab.id, () => setFilter(tab.id),
            <>{tab.label} <span style={{ opacity: 0.75, fontSize: '11px' }}>{tab.count}</span></>, tab.id))}
        </div>

        <div style={{ flex: 1 }} />

        {/* Sort segmented */}
        <span className="snes-pixel" style={{ fontSize: '11px', color: C.mute, letterSpacing: 0, flexShrink: 0 }}>SORT</span>
        <div style={{ display: 'flex', gap: '3px', background: C.bg2, boxShadow: `inset 0 0 0 2px ${C.void}, inset 3px 3px 0 0 ${C.edge}`, flexShrink: 0 }}>
          {SORTS.map((s) => segBtn(sort === s.id, () => setSort(s.id), s.label, s.id, C.gold))}
        </div>
      </div>

      {/* ── Card grid: fills the wide landscape space, many bands at once ── */}
      <div style={{
        flex: 1, overflowY: 'auto',
        padding: '10px calc(12px + env(safe-area-inset-right)) calc(var(--nav-h, 42px) + 8px + env(safe-area-inset-bottom)) calc(12px + env(safe-area-inset-left))',
      }}>
        {visible.length === 0 && lockedTeasers.length === 0 ? (
          <div className="snes-panel-inset" style={{ textAlign: 'center', padding: '36px 24px', border: `2px solid ${C.gold}`, color: C.dim }}>
            <div style={{ marginBottom: '10px', color: C.mute }}><PixelIcon name="guitar" size={40} /></div>
            <h3 className="snes-pixel" style={{ fontSize: '11px', color: C.ink, margin: '0 0 8px', letterSpacing: 0 }}>
              {filter === 'roster' ? 'Empty roster' : 'No bands here'}
            </h3>
            <p style={{ fontFamily: SANS, fontSize: '13px', margin: 0, lineHeight: 1.5 }}>
              {filter === 'roster' ? 'Sign some acts and start a scene worth bragging about.' : 'Nothing matches this filter — try another tab.'}
            </p>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(228px, 1fr))', gap: '8px', alignContent: 'start' }}>
            {visible.map((band) => {
              const isInRoster = rosterSet.has(band.id);
              const fb = bandFactionBadge(band);
              const lockedOut = !isInRoster && rosterFull;
              return (
                <div
                  key={band.id}
                  className="snes-panel"
                  onClick={() => { setDetailId(band.id); haptics.light(); }}
                  style={{
                    // The skin owns the card (paper / zine / print); only the
                    // signed-to-roster green left edge is layered on top.
                    borderLeftWidth: '4px',
                    ...(isInRoster ? { borderLeftColor: C.green } : {}),
                    padding: '8px 8px 8px 10px', cursor: 'pointer',
                    display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <BandLogo band={band} variant="card" style={{ color: C.ink }} />
                      {newIds.has(band.id) && (
                        <span className="snes-pixel" style={{ flexShrink: 0, padding: '0 4px', background: C.bg2, border: `2px solid ${C.gold}`, color: C.gold, fontSize: '11px', letterSpacing: 0 }}>NEW</span>
                      )}
                      {band.isRealArtist && (
                        <span className="snes-pixel" style={{ flexShrink: 0, padding: '0 4px', background: C.bg2, border: `2px solid ${C.magenta}`, color: C.magenta, fontSize: '11px', letterSpacing: 0 }}>REAL</span>
                      )}
                    </div>
                    <div style={{ fontFamily: SANS, fontSize: '11px', color: C.dim, margin: '2px 0 0', display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <span style={{ flexShrink: 0 }}>{titleCase(band.genre)}</span>
                      {fb && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: C.ink, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: fb.color, boxShadow: `0 0 0 1px ${C.void}`, flexShrink: 0 }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{fb.name}</span>
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '12px', marginTop: '4px', fontFamily: SANS }}>
                      <span title="Popularity" style={{ fontSize: '12px', fontWeight: 700, color: C.ink, display: 'inline-flex', alignItems: 'center', gap: '3px' }}><PixelIcon name="fame" size={11} style={{ color: C.magenta }} />{band.popularity}</span>
                      <span title="Energy" style={{ fontSize: '12px', fontWeight: 700, color: C.gold, display: 'inline-flex', alignItems: 'center', gap: '3px' }}><PixelIcon name="energy" size={11} />{band.energy}</span>
                      <span title="Authenticity" style={{ fontSize: '12px', fontWeight: 700, color: C.green, display: 'inline-flex', alignItems: 'center', gap: '3px' }}><PixelIcon name="sparkle" size={11} />{band.authenticity}</span>
                    </div>
                    {/* What this act is FOR — the one thing that separates it from the
                        other 37. Blurb truncates on a narrow card; the tooltip and the
                        detail modal carry the full line + when it fires. */}
                    {traitEntries(band).map((e) => (
                      <div
                        key={e.trait.id}
                        title={`${e.trait.name} (${CONDITION_LABEL[e.effect.when]}) — ${e.blurb}`}
                        style={{ display: 'flex', alignItems: 'baseline', gap: '5px', marginTop: '5px', minWidth: 0 }}
                      >
                        <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: C.cyan, flexShrink: 0 }}>{e.trait.name}</span>
                        <span style={{ fontFamily: SANS, fontSize: '11px', color: C.mute, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.blurb}</span>
                      </div>
                    ))}
                  </div>

                  <button
                    onClick={(e) => { e.stopPropagation(); if (isInRoster) handleRemove(band.id); else handleAdd(band.id); }}
                    disabled={lockedOut}
                    aria-label={isInRoster ? `Drop ${band.name}` : lockedOut ? 'Roster full' : `Sign ${band.name}`}
                    title={isInRoster ? 'Drop from roster' : lockedOut ? 'Roster full — drop one first' : 'Sign to roster'}
                    className="btb-press"
                    style={{
                      flexShrink: 0, width: '44px', height: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: isInRoster ? C.bg2 : lockedOut ? C.bg2 : C.green,
                      color: isInRoster ? C.red : lockedOut ? C.mute : C.void,
                      border: `2px solid ${isInRoster ? C.red : lockedOut ? C.line : C.void}`,
                      boxShadow: `inset 2px 2px 0 0 ${C.edge}, inset -2px -2px 0 0 ${C.void}`,
                      cursor: lockedOut ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {isInRoster ? <PixelIcon name="check" size={16} /> : <UserPlus size={18} />}
                  </button>
                </div>
              );
            })}

            {lockedTeasers.length > 0 && (
              <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px', margin: '8px 2px 2px' }}>
                <span className="snes-pixel" style={{ fontSize: '11px', color: C.mute, letterSpacing: 0, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <PixelIcon name="lock" size={11} /> Locked · {lockedCount}
                </span>
                <span style={{ flex: 1, height: '2px', background: C.line }} />
                <span className="snes-pixel" style={{ fontSize: '11px', color: C.mute, letterSpacing: 0 }}>keep playing to unlock</span>
              </div>
            )}

            {lockedTeasers.map((band) => {
              const lock = lockByBand.get(band.id)!;
              const pr = lock.progress;
              const pct = pr && pr.target > 0 ? Math.min(100, Math.round((pr.current / pr.target) * 100)) : 0;
              return (
                <div
                  key={band.id}
                  title={lock.hint ?? 'Locked'}
                  style={{
                    backgroundColor: C.bg2, border: `2px dashed ${C.line}`,
                    padding: '8px 8px 8px 10px', display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0, opacity: 0.9,
                  }}
                >
                  <div className="snes-panel-inset" style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '36px', height: '36px', color: C.mute }}>
                    <PixelIcon name="lock" size={16} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {/* The parody NAME is the tease — it's what makes you want the
                          unlock. Logo, stats, and bio stay hidden until it's earned. */}
                      <h3 style={{ fontFamily: SANS, fontWeight: 800, fontSize: '14px', color: C.dim, margin: 0, lineHeight: 1.2, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{band.name}</h3>
                      <span className="snes-pixel" style={{ flexShrink: 0, fontSize: '11px', color: C.mute, letterSpacing: 0 }}>{titleCase(band.genre)}</span>
                    </div>
                    <div style={{ fontFamily: SANS, fontSize: '11px', color: C.dim, margin: '3px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {lock.hint}
                    </div>
                    {pr && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '5px' }}>
                        <div className="snes-progress" style={{ flex: 1 }}>
                          <div className="snes-progress__fill" style={{ width: `${pct}%`, background: C.gold }} />
                        </div>
                        <span className="snes-pixel" style={{ fontSize: '11px', color: C.mute, letterSpacing: 0, flexShrink: 0 }}>
                          {fmtN(Math.min(pr.current, pr.target))}/{fmtN(pr.target)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Band detail modal ── */}
      {detailBand && (() => {
        const isInRoster = rosterSet.has(detailBand.id);
        const lockedOut = !isInRoster && rosterFull;
        const fb = bandFactionBadge(detailBand);
        // LIVE friendships/beefs from co-billed shows (BandRelationships drift) —
        // no authored band sets the static field, so this run's drama is the data.
        // |r| >= 30 keeps it to relationships the player actually built.
        const liveRels = bandRelationships
          .getBandRelationships(detailBand.id)
          .filter((r) => Math.abs(r.relationship) >= 30)
          .sort((a, b) => Math.abs(b.relationship) - Math.abs(a.relationship));
        // Sign/Drop is the sheet's primary CTA — pinned in the footer so it never
        // sits below the fold on the short landscape screen.
        const rosterCta = (
          <button
            onClick={() => { if (isInRoster) handleRemove(detailBand.id); else handleAdd(detailBand.id); }}
            disabled={lockedOut}
            className={`snes-btn snes-pixel ${isInRoster ? 'snes-btn--danger' : lockedOut ? 'snes-btn--ghost' : 'snes-btn--green'}`}
            style={{ width: '100%', minHeight: '44px', padding: '8px 12px', fontSize: '12px', letterSpacing: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: lockedOut ? 'not-allowed' : 'pointer' }}
          >
            {isInRoster ? <><PixelIcon name="check" size={14} /> Drop from roster</> : <><UserPlus size={16} /> {lockedOut ? 'Roster full — drop one first' : 'Sign to roster'}</>}
          </button>
        );
        return (
          // Title is the plain name: a BandLogo in the h2 would inherit the skin's
          // title font/shadow. The lockup stays the hero at the top of the body.
          <SnesModal onClose={() => setDetailId(null)} ariaLabel={detailBand.name} title={detailBand.name} maxWidth={460} footer={rosterCta}>
            <BandLogo band={detailBand} variant="hero" style={{ display: 'block', color: C.ink, margin: '0 0 4px' }} />
            <div style={{ fontFamily: SANS, fontSize: '13px', color: C.dim, margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span>{titleCase(detailBand.genre)}</span>
              {TOURING_ENABLED && detailBand.homeCity && (() => {
                const homeName = getCity(detailBand.homeCity)?.name ?? detailBand.homeCity;
                const atHome = detailBand.homeCity === currentCityId;
                return (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: atHome ? C.green : C.dim }}>
                    <PixelIcon name="home" size={12} /> {homeName}{atHome ? ' · home turf' : ''}
                  </span>
                );
              })()}
              {fb && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: C.ink }}>
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: fb.color, boxShadow: `0 0 0 1px ${C.void}` }} />{fb.name}
                </span>
              )}
              {isInRoster && <span className="snes-pixel" style={{ fontSize: '11px', color: C.green, letterSpacing: 0, border: `2px solid ${C.green}`, padding: '0 5px' }}>SIGNED</span>}
            </div>
            {TOURING_ENABLED && detailBand.homeCity && detailBand.homeCity !== currentCityId && (
              <p style={{ fontFamily: SANS, fontSize: '12px', color: C.cyan, margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <PixelIcon name="home" size={13} /> Draws a hometown crowd in {getCity(detailBand.homeCity)?.name ?? detailBand.homeCity} — tour there for a bigger show.
              </p>
            )}

            {detailBand.bio && <p style={{ fontFamily: SANS, fontSize: '13.5px', color: C.dim, margin: '0 0 14px', lineHeight: 1.55 }}>{detailBand.bio}</p>}

            {/* The trait in full — name, WHEN it pays off, and the line in the
                band's own voice. The card truncates the blurb; this doesn't. */}
            {traitEntries(detailBand).map((e) => (
              <div key={e.trait.id} className="snes-panel-inset" style={{ padding: '8px 10px', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' }}>
                  <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: C.cyan }}>{e.trait.name}</span>
                  <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: C.mute }}>{CONDITION_LABEL[e.effect.when]}</span>
                </div>
                <p style={{ fontFamily: SANS, fontSize: '12.5px', color: C.dim, margin: '5px 0 0', lineHeight: 1.5 }}>{e.blurb}</p>
              </div>
            ))}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px', marginBottom: liveRels.length ? '14px' : 0 }}>
              {STAT_ROWS(detailBand).map(([label, val, color]) => (
                <div key={label}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span className="snes-pixel" style={{ fontSize: '11px', color: C.dim, letterSpacing: 0 }}>{label}</span>
                    <span className="snes-pixel" style={{ fontSize: '11px', color, letterSpacing: 0 }}>{val}</span>
                  </div>
                  <div className="snes-progress"><div className="snes-progress__fill" style={{ width: `${val}%`, background: color }} /></div>
                </div>
              ))}
            </div>

            {liveRels.length > 0 && (
              <div>
                <h4 className="snes-pixel" style={{ fontSize: '11px', color: C.dim, margin: '0 0 8px', letterSpacing: 0 }}>Relationships</h4>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {liveRels.map((rel) => {
                    const friendly = rel.relationship >= 0;
                    return (
                      <span
                        key={rel.bandId}
                        title={friendly ? 'Tight from shared bills — chemistry bonus together' : 'Beef from shared bills — chemistry penalty together'}
                        style={{ fontFamily: SANS, fontSize: '12px', fontWeight: 600, padding: '5px 10px', background: C.bg2, border: `2px solid ${friendly ? C.green : C.red}`, color: friendly ? C.green : C.red, display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      >
                        <PixelIcon name={friendly ? 'fans' : 'warning'} size={12} /> {allBands.find((b) => b.id === rel.bandId)?.name ?? '???'}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </SnesModal>
        );
      })()}

      {/* ── Slots breakdown modal ── */}
      {showSlots && (
        <SnesModal onClose={() => setShowSlots(false)} title="Roster slots" maxWidth={340}>
          {slotBreakdown.map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', fontFamily: SANS, fontSize: '13px', color: C.dim, marginBottom: '6px' }}>
              <span>{row.label}</span>
              <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: row.value < 0 ? C.red : row.label === 'Base' ? C.dim : C.green }}>
                {row.label === 'Base' ? row.value : `${row.value > 0 ? '+' : ''}${row.value}`}
              </span>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', paddingTop: '8px', marginTop: '4px', borderTop: `2px solid ${C.line}` }}>
            <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: C.ink }}>Total</span>
            <span className="snes-pixel" style={{ fontSize: '11px', letterSpacing: 0, color: C.gold }}>{maxRosterSize}</span>
          </div>
          {!atSlotCeiling && (
            <button
              onClick={handleHireManager}
              disabled={!canAffordManager}
              className={`snes-btn snes-pixel ${canAffordManager ? 'snes-btn--gold' : 'snes-btn--ghost'}`}
              style={{ width: '100%', marginTop: '14px', minHeight: '44px', fontSize: '11px', letterSpacing: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: canAffordManager ? 'pointer' : 'not-allowed' }}
            >
              <PixelIcon name="briefcase" size={13} /> Hire manager · +1 slot · ${managerCost}
            </button>
          )}
        </SnesModal>
      )}
    </div>
  );
};
