import React, { useEffect, useMemo, useState } from 'react';
import {
  COMBO_CATALOG,
  loadDiscoveredCombos,
  persistDiscoveredCombos,
} from '@game/mechanics/SynergyEngine';
import { synergyManager, EquippedSynergy } from '@game/mechanics/SynergyManager';
import { useGameStore } from '@stores/gameStore';
import { PixelIcon } from '@components/ui/PixelIcon';

type Tier = 'common' | 'rare' | 'legendary';

// View model for a band+venue COMBO synergy in the discovery codex.
interface ComboViewModel {
  id: string;
  name: string;
  description: string;
  tier: Tier;
  discovered: boolean;
  multiplier: number;
  reputationBonus: number;
  recipe: string;
}

/** Condition pill for an equipped instinct: LIVE / dormant-with-reason /
 *  expired / per-show. Stat gates go through synergyManager.checkCondition —
 *  the SAME switch triggerSynergies pays from, so this can't lie. */
const conditionPill = (
  eq: EquippedSynergy,
  stats: { currentTurn: number; reputation: number; fans: number; stress: number },
): { label: string; color: string } => {
  const c = eq.synergy.condition;
  if (!c) return { label: 'ALWAYS ON', color: 'var(--snes-green)' };
  // Booking gates have no answer outside a show — say what bill lights them up.
  if (c.type === 'VENUE_TYPE' || c.type === 'GENRE_MATCH') {
    return { label: c.description, color: 'var(--snes-cyan)' };
  }
  if (c.type === 'TURN_RANGE') {
    const [, end] = (c.value as string).split('-').map(Number);
    if (stats.currentTurn > end) return { label: `Ended turn ${end}`, color: 'var(--snes-red)' };
  }
  return synergyManager.checkCondition(c, stats)
    ? { label: 'LIVE', color: 'var(--snes-green)' }
    : { label: c.description, color: 'var(--snes-gold)' };
};

export const SynergyView: React.FC = () => {
  const [filter, setFilter] = useState<'all' | 'discovered'>('all');
  const [showInstincts, setShowInstincts] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null); // tap-to-reveal recipe
  // Run-scoped discovery namespace (recorded by TurnResolutionEngine.executeShow
  // as combos fire). The codex renders the UNION with the cross-run set below —
  // but the store copy must stay per-run (it feeds in-run balance gates).
  const runDiscovered = useGameStore((s) => s.discoveredSynergies);
  // Fold the live run's finds into the persistent codex (idempotent) so the
  // compendium survives "Play Again" instead of zeroing every run.
  useEffect(() => {
    persistDiscoveredCombos(runDiscovered);
  }, [runDiscovered]);
  const discoveredIds = useMemo(
    () => new Set([...loadDiscoveredCombos(), ...runDiscovered]),
    [runDiscovered],
  );

  // Equipped instincts — the build being piloted. Singleton read is fine here:
  // the view remounts on navigation and instincts only change via modals.
  const equipped = synergyManager.getEquippedSynergies();
  const maxSlots = synergyManager.getMaxSlots();
  const currentTurn = useGameStore((s) => s.currentRound);
  const reputation = useGameStore((s) => s.reputation);
  const fans = useGameStore((s) => s.fans);
  const stress = useGameStore((s) => s.stress);
  const pillStats = { currentTurn, reputation, fans, stress };

  const allSynergies: ComboViewModel[] = COMBO_CATALOG.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    tier: c.tier,
    discovered: discoveredIds.has(c.id),
    multiplier: c.multiplier,
    reputationBonus: c.reputationBonus,
    recipe: c.recipe,
  }));
  const discoveredSynergies = allSynergies.filter((s) => s.discovered);
  const undiscoveredCount = allSynergies.length - discoveredSynergies.length;

  // SNES neon-punk tier palette (legendary=purple, rare=cyan, common=lavender).
  const getTierHex = (tier: string): string => {
    switch (tier) {
      case 'legendary': return 'var(--snes-purple)';
      case 'rare': return 'var(--snes-cyan)';
      default: return 'var(--snes-ink-dim)';
    }
  };
  const tierIcon = (tier: string, size: number, color: string) => (
    <PixelIcon name={tier === 'legendary' ? 'trophy' : 'energy'} size={size} style={{ flexShrink: 0, color }} />
  );

  const filteredSynergies =
    filter === 'discovered' ? discoveredSynergies : allSynergies;

  const synergyByTier = filteredSynergies.reduce((acc, synergy) => {
    if (!acc[synergy.tier]) acc[synergy.tier] = [];
    acc[synergy.tier].push(synergy);
    return acc;
  }, {} as Record<string, ComboViewModel[]>);

  const tierOrder: Tier[] = ['legendary', 'rare', 'common'];
  // Guard against an empty denominator (0/0 -> NaN width).
  const pct = (found: number, total: number) => (total > 0 ? (found / total) * 100 : 0);

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      backgroundColor: 'var(--snes-void)',
      overflow: 'hidden'
    }}>
      {/* Header — one <=40px row: title, the All/Discovered filter, and the
          Hidden/Found counts (the filter used to be its own 50px band). */}
      <div className="snes-bar snes-bar--top" style={{ padding: '1px 12px', minHeight: '40px', boxSizing: 'border-box', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
        <h2 className="snes-pixel" style={{ fontSize: '12px', color: 'var(--snes-magenta)', margin: 0, flexShrink: 0 }}>
          Synergy Discovery
        </h2>
        <div role="group" aria-label="Filter synergies" style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
          {([
            ['all', 'All'],
            ['discovered', 'Discovered'],
          ] as const).map(([key, label]) => {
            const active = filter === key;
            // Both states are the same .snes-btn shape; only the fill changes.
            return (
              <button
                key={key}
                onClick={() => setFilter(key)}
                aria-pressed={active}
                className={active ? 'snes-btn snes-pixel' : 'snes-btn snes-btn--ghost snes-pixel'}
                style={{ minHeight: '36px', padding: '0 12px', fontSize: '11px', cursor: 'pointer', transition: 'none' }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div style={{ flex: 1 }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <span className="snes-chip snes-pixel" style={{ fontSize: '11px', minHeight: '36px', boxSizing: 'border-box', padding: '0 8px', alignItems: 'center', gap: '5px' }}>
            <PixelIcon name="lock" size={12} style={{ color: 'var(--snes-ink-mute)' }} />
            <span style={{ color: 'var(--snes-ink-dim)' }}>{undiscoveredCount} Hidden</span>
          </span>
          <span className="snes-chip snes-pixel" style={{ fontSize: '11px', minHeight: '36px', boxSizing: 'border-box', padding: '0 8px', alignItems: 'center', gap: '5px' }}>
            <PixelIcon name="energy" size={12} style={{ color: 'var(--snes-magenta)' }} />
            <span style={{ color: 'var(--snes-magenta)' }}>{discoveredSynergies.length} Found</span>
          </span>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 'calc(var(--nav-h, 42px) + 8px + env(safe-area-inset-bottom))' }}>
      <div style={{ padding: '0 12px', backgroundColor: 'var(--snes-bg)', borderBottom: '2px solid var(--snes-line)' }}>
        <button
          type="button"
          aria-expanded={showInstincts}
          onClick={() => setShowInstincts((open) => !open)}
          className="snes-pixel"
          style={{ width: '100%', minHeight: '40px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px', border: 0, background: 'transparent', color: 'var(--snes-purple)', fontSize: '11px', cursor: 'pointer' }}
        >
          <span>Your Instincts · {equipped.length}/{maxSlots}</span>
          <span>{showInstincts ? 'Hide ▲' : 'Show ▼'}</span>
        </button>
        {showInstincts && (
        <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '6px' }}>
          {equipped.map((eq) => {
            const pill = conditionPill(eq, pillStats);
            return (
              <div
                key={eq.synergy.id}
                className="snes-panel"
                style={{ minWidth: '200px', maxWidth: '240px', flexShrink: 0, padding: '8px 10px', borderColor: pill.color }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                  <PixelIcon name={eq.synergy.icon} size={14} style={{ flexShrink: 0, color: 'var(--snes-gold)' }} />
                  <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {eq.synergy.name}
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', lineHeight: 1.4, marginBottom: '6px' }}>
                  {eq.synergy.effects.map((e) => e.description).join(' · ')}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span className="snes-pixel" style={{ fontSize: '11px', color: pill.color, lineHeight: 1.3, textTransform: 'uppercase' }}>
                    {pill.label}
                  </span>
                  {eq.synergy.trigger !== 'PASSIVE' && (
                    <span style={{ fontSize: '11px', color: 'var(--snes-ink-mute)', flexShrink: 0 }} title="Times this instinct kicked in this run">
                      ×{eq.timesTriggered}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {Array.from({ length: Math.max(0, maxSlots - equipped.length) }).map((_, i) => (
            <div
              key={`empty-${i}`}
              className="snes-pixel"
              style={{
                minWidth: '110px',
                flexShrink: 0,
                border: '2px dashed var(--snes-line)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--snes-ink-mute)',
                fontSize: '11px',
              }}
            >
              OPEN SLOT
            </div>
          ))}
        </div>
        )}
      </div>

      {/* Content */}
      <div style={{ padding: '12px' }}>
        {filteredSynergies.length === 0 ? (
          <div className="snes-panel-inset" style={{ textAlign: 'center', padding: '40px 20px', margin: '8px 0' }}>
            <div style={{ marginBottom: '16px', color: 'var(--snes-magenta)' }}>
              <PixelIcon name="energy" size={40} />
            </div>
            <h3 className="snes-pixel" style={{ fontSize: '12px', color: 'var(--snes-ink)', marginBottom: '12px' }}>
              No Synergies Found
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--snes-ink-dim)', lineHeight: 1.5 }}>
              Book shows with different band + venue combinations to discover synergies!
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {tierOrder.map(tier => {
              const synergies = synergyByTier[tier];
              if (!synergies || synergies.length === 0) return null;
              const found = synergies.filter((sy) => sy.discovered);
              const locked = synergies.filter((sy) => !sy.discovered);

              return (
                <section key={tier}>
                  <h3 className="snes-pixel" style={{
                    fontSize: '11px',
                    margin: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    textTransform: 'uppercase',
                    color: 'var(--skin-on-void, var(--snes-ink))'
                  }}>
                    {tierIcon(tier, 14, 'var(--skin-on-void-dim, var(--snes-ink-dim))')}
                    {tier.charAt(0).toUpperCase() + tier.slice(1)} Tier
                  </h3>
                  {/* One shared hint per tier, instead of the same line on every blank. */}
                  {locked.length > 0 && (
                    <p style={{ fontSize: '11px', color: 'var(--skin-on-void-dim, var(--snes-ink-mute))', fontStyle: 'italic', margin: '4px 0 0' }}>
                      {locked.length} still hidden. Find the right band + venue pairing to discover them.
                    </p>
                  )}

                  {found.length > 0 && (
                  <div style={{ display: 'grid', gap: '8px', marginTop: '8px' }}>
                    {found.map(synergy => (
                        <div
                          key={synergy.id}
                          className="snes-panel"
                          onClick={() => setExpanded(expanded === synergy.id ? null : synergy.id)}
                          role="button"
                          aria-expanded={expanded === synergy.id}
                          style={{
                            borderColor: getTierHex(synergy.tier),
                            padding: '12px',
                            cursor: 'pointer',
                            transition: 'none'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'start', gap: '10px' }}>
                            {tierIcon(synergy.tier, 20, getTierHex(synergy.tier))}

                            <div style={{ flex: 1 }}>
                              <h4 className="snes-pixel" style={{
                                fontSize: '11px',
                                color: 'var(--snes-ink)',
                                marginBottom: '8px',
                                lineHeight: 1.4
                              }}>
                                {synergy.name}
                              </h4>
                              <p style={{ fontSize: '12px', color: 'var(--snes-ink-dim)', margin: 0, lineHeight: 1.5 }}>
                                {synergy.description}
                              </p>
                              {expanded === synergy.id && (
                                <div style={{ marginTop: '8px', fontSize: '11px', lineHeight: 1.6 }}>
                                  <div style={{ color: 'var(--snes-green)' }}>
                                    +{Math.round((synergy.multiplier - 1) * 100)}% crowd
                                    {synergy.reputationBonus > 0 && <span style={{ color: 'var(--snes-gold)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}> · +{synergy.reputationBonus} <PixelIcon name="fame" size={12} /> rep</span>}
                                  </div>
                                  <div style={{ color: 'var(--snes-ink-dim)', marginTop: '4px' }}><span style={{ color: 'var(--snes-ink-mute)' }}>How: </span>{synergy.recipe}</div>
                                </div>
                              )}
                              <div style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', marginTop: '6px' }}>
                                {expanded === synergy.id ? '▲ hide' : '▼ how it fires'}
                              </div>
                            </div>
                          </div>
                        </div>
                    ))}
                  </div>
                  )}

                  {/* Undiscovered: compact dashed teaser tiles (the Bands locked
                      pattern), several per row instead of a full-width blank each. */}
                  {locked.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(228px, 1fr))', gap: '8px', marginTop: '8px' }}>
                      {locked.map((synergy) => (
                        <div
                          key={synergy.id}
                          aria-label={`Undiscovered ${tier} synergy`}
                          style={{
                            backgroundColor: 'var(--snes-bg-2)',
                            border: `2px dashed ${getTierHex(synergy.tier)}`,
                            padding: '6px 10px',
                            minHeight: '36px',
                            boxSizing: 'border-box',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            color: 'var(--snes-ink-mute)',
                          }}
                        >
                          <PixelIcon name="lock" size={14} style={{ flexShrink: 0 }} />
                          <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', letterSpacing: 0 }}>???</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {/* Discovery Progress */}
        <div className="snes-panel snes-panel--magenta" style={{ marginTop: '24px', padding: '12px' }}>
          <h3 className="snes-pixel" style={{
            fontSize: '11px',
            color: 'var(--snes-ink)',
            marginBottom: '12px',
            textTransform: 'uppercase'
          }}>Discovery Progress</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)' }}>Overall</span>
                <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)' }}>
                  {discoveredSynergies.length}/{allSynergies.length}
                </span>
              </div>
              <div className="snes-progress" style={{ height: '10px' }}>
                <div
                  className="snes-progress__fill"
                  style={{ width: `${pct(discoveredSynergies.length, allSynergies.length)}%` }}
                />
              </div>
            </div>

            {tierOrder.map(tier => {
              const tierSynergies = allSynergies.filter(s => s.tier === tier);
              const discoveredInTier = tierSynergies.filter(s => s.discovered).length;
              if (tierSynergies.length === 0) return null;

              return (
                <div key={tier}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span className="snes-pixel" style={{ fontSize: '11px', color: getTierHex(tier) }}>
                      {tier.charAt(0).toUpperCase() + tier.slice(1)}
                    </span>
                    <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)' }}>
                      {discoveredInTier}/{tierSynergies.length}
                    </span>
                  </div>
                  <div className="snes-progress" style={{ height: '8px' }}>
                    <div
                      style={{
                        height: '100%',
                        backgroundColor: getTierHex(tier),
                        width: `${pct(discoveredInTier, tierSynergies.length)}%`,
                        boxShadow: 'inset 0 2px 0 0 rgba(255,255,255,0.3)',
                        transition: 'none'
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
