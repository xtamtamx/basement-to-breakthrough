/**
 * MetaProgressionShop - spend banked fame on permanent run-start upgrades.
 *
 * Closes the roguelike meta loop: a run's ceremony banks fame, and here you
 * spend it so every future run starts stronger. The manager is a plain
 * singleton (not reactive), so a local refresh counter re-reads it after each
 * purchase.
 */

import React, { useState } from 'react';
import { metaProgressionManager } from '@game/mechanics/MetaProgressionManager';
import { haptics } from '@utils/mobile';
import { soundManager } from '@/game/audio/SoundManager';
import { SnesModal } from '@components/ui/SnesModal';
import { PixelIcon } from '@components/ui/PixelIcon';

interface MetaProgressionShopProps {
  onClose: () => void;
}

export const MetaProgressionShop: React.FC<MetaProgressionShopProps> = ({
  onClose,
}) => {
  const [, setRefresh] = useState(0);
  const progression = metaProgressionManager.getProgression();
  const fame = progression.currency.fame;

  const handleBuy = (upgradeId: string) => {
    const result = metaProgressionManager.purchaseUpgrade(upgradeId);
    if (result.success) {
      haptics.success();
      soundManager.playClick();
      setRefresh((n) => n + 1);
    } else {
      haptics.error();
    }
  };

  // Cost of an upgrade's next level (mirrors purchaseUpgrade's escalation)
  const nextCost = (baseFame: number, currentLevel: number) =>
    baseFame * (currentLevel + 1);

  const fameChip = (
    <span className="snes-chip">
      <PixelIcon name="fame" size={12} color="var(--snes-gold)" />
      {fame.toLocaleString()}
    </span>
  );

  // At a balance below every buyable level, say how points are EARNED (every
  // buy key is disabled then, and nothing else on the sheet explains it).
  const openCosts = progression.upgrades
    .filter((u) => u.currentLevel < u.maxLevel)
    .map((u) => nextCost(u.cost.fame || 0, u.currentLevel));
  const cantAffordAny = openCosts.length > 0 && fame < Math.min(...openCosts);

  return (
    <SnesModal
      onClose={onClose}
      title="Scene Points"
      ariaLabel="Scene Points shop"
      maxWidth={720}
      headerRight={fameChip}
    >
      <p
        className="snes-pixel"
        style={{
          fontSize: '11px',
          color: 'var(--snes-ink-dim)',
          margin: cantAffordAny ? '0 0 2px' : '0 0 10px',
        }}
      >
        Spend Scene Points — every run starts stronger.
      </p>
      {cantAffordAny && (
        <p style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', margin: '0 0 10px' }}>
          Earn Scene Points by finishing runs and clearing Challenges.
        </p>
      )}

      {/* Upgrade grid — two compact cards per row on the wide-short sheet */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '8px' }}>
        {progression.upgrades.map((upgrade) => {
          const maxed = upgrade.currentLevel >= upgrade.maxLevel;
          const cost = nextCost(upgrade.cost.fame || 0, upgrade.currentLevel);
          const affordable = fame >= cost;
          const canBuy = !maxed && affordable;

          return (
            <div
              key={upgrade.id}
              className="snes-panel"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '8px 10px',
                minWidth: 0,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    flexWrap: 'wrap',
                    marginBottom: '2px',
                  }}
                >
                  <span
                    className="snes-pixel"
                    style={{ color: 'var(--snes-ink)', fontSize: '11px' }}
                  >
                    {upgrade.name}
                  </span>
                  <LevelPips
                    level={upgrade.currentLevel}
                    max={upgrade.maxLevel}
                  />
                </div>
                <div style={{ fontSize: '12px', lineHeight: 1.35, color: 'var(--snes-ink-dim)' }}>
                  {upgrade.description}
                </div>
                <div style={{ fontSize: '11px', lineHeight: 1.35, color: 'var(--snes-ink-dim)', marginTop: '2px' }}>
                  {upgrade.effects[0]?.description}
                </div>
              </div>
              <button
                onClick={() => handleBuy(upgrade.id)}
                disabled={!canBuy}
                className={`snes-btn${canBuy ? ' snes-btn--gold' : ''}`}
                style={{
                  flexShrink: 0,
                  minWidth: '80px',
                  minHeight: '44px',
                  padding: '8px 10px',
                }}
              >
                {maxed ? (
                  'MAX'
                ) : (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <PixelIcon name="fame" size={12} />
                    {cost.toLocaleString()}
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </SnesModal>
  );
};

// Shape carries the level, not just hue: filled = solid gold, empty = an
// outlined square (the old gold-vs-mute fill pair was only 1.38:1).
const LevelPips: React.FC<{ level: number; max: number }> = ({ level, max }) => (
  <span style={{ display: 'inline-flex', gap: '3px' }} aria-label={`Level ${level} of ${max}`}>
    {Array.from({ length: max }).map((_, i) => (
      <span
        key={i}
        style={{
          width: '8px',
          height: '8px',
          boxSizing: 'border-box',
          borderRadius: 0,
          border: '1px solid var(--snes-ink)',
          backgroundColor: i < level ? 'var(--snes-gold)' : 'transparent',
        }}
      />
    ))}
  </span>
);

export default MetaProgressionShop;
