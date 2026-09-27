import React from 'react';
import { X } from 'lucide-react';
import { PixelIcon } from '@components/ui/PixelIcon';
import { useGameStore } from '@stores/gameStore';
import { showPromotionSystem } from '@game/mechanics/ShowPromotionSystem';
import { progressionPathSystem } from '@game/mechanics/ProgressionPathSystem';
import { haptics } from '@utils/mobile';
import { TOURING_ENABLED } from '@/config/featureFlags';
import { useEscapeToClose } from '@hooks/useEscapeToClose';
import { useFocusTrap } from '@hooks/useAccessibility';
import { SceneIdentityMeter } from './SceneIdentityMeter';
import { FactionStandingsMeter } from './FactionStandingsMeter';

type ViewType = "city" | "bands" | "shows" | "promotion" | "synergies" | "jobs" | "progression" | "tour";

interface MobileBottomNavProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentView,
  onViewChange,
}) => {
  const { 
    scheduledShows,
    showHistory,
    fans,
    reputation,
  } = useGameStore();

  const progressionUnlocked = progressionPathSystem.isUnlocked({
    fans,
    reputation,
    totalShows: showHistory.length,
  });

  const handleViewChange = (view: ViewType) => {
    onViewChange(view);
    haptics.light();
  };

  const primaryViews = [
    {
      id: 'city' as ViewType,
      icon: <PixelIcon name="building" size={20} />,
      label: 'City'
    },
    {
      id: 'bands' as ViewType,
      icon: <PixelIcon name="person" size={20} />,
      label: 'Bands'
    },
    {
      id: 'shows' as ViewType,
      icon: <PixelIcon name="note" size={20} />,
      label: 'Shows',
      badge: scheduledShows.length > 0 ? scheduledShows.length : undefined
    },
    {
      id: 'promotion' as ViewType,
      icon: <PixelIcon name="megaphone" size={20} />,
      label: 'Promo',
      badge: showPromotionSystem.getScheduledShows().length
    },
    // Day jobs are a core between-shows income loop, so they get a permanent
    // tab (the unified "all available jobs" list) rather than hiding in More.
    {
      id: 'jobs' as ViewType,
      icon: <PixelIcon name="briefcase" size={20} />,
      label: 'Jobs'
    }
  ];

  const secondaryViews = [
    // Touring is gated for the single-city demo (Strong Island only).
    ...(TOURING_ENABLED ? [{
      id: 'tour' as ViewType,
      icon: <PixelIcon name="pin" size={18} />,
      label: 'Tour'
    }] : []),
    {
      id: 'synergies' as ViewType,
      icon: <PixelIcon name="energy" size={18} />,
      label: 'Synergies'
    },
    ...(progressionUnlocked ? [{
      id: 'progression' as ViewType,
      icon: <PixelIcon name="fire" size={18} />,
      label: 'Path',
      badge: !progressionPathSystem.getProgression().currentPath ? "!" : undefined
    }] : [])
  ];

  const [showMoreMenu, setShowMoreMenu] = React.useState(false);
  // Which scene meter is expanded inside the More menu (mutually exclusive, so
  // the two panels never overlap or steal each other's taps).
  const [openMeter, setOpenMeter] = React.useState<'scene' | 'factions' | null>(null);

  // The More sheet is a modal: Escape closes it, Tab stays inside it, and focus
  // goes back to the trigger on close (the same contract SnesModal gives).
  // Capture the trigger BEFORE the focus trap moves focus into the sheet.
  const closeMore = React.useCallback(() => setShowMoreMenu(false), []);
  const moreRestoreRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!showMoreMenu) return;
    moreRestoreRef.current = document.activeElement as HTMLElement | null;
    return () => { moreRestoreRef.current?.focus?.(); };
  }, [showMoreMenu]);
  const morePanelRef = useFocusTrap(showMoreMenu);
  useEscapeToClose(closeMore, showMoreMenu);

  return (
    <>
      {/* Main Bottom Navigation */}
      <nav className="mobile-bottom-nav" style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: 'var(--snes-bg)',
        borderTop: '2px solid var(--snes-magenta)',
        boxShadow: 'inset 0 -2px 0 0 var(--snes-void)',
        zIndex: 40,
        paddingBottom: 'env(safe-area-inset-bottom)',
        // Clear the home indicator + Dynamic Island, which sit on the SIDES in
        // landscape (the nav is full-width + fixed, so it needs its own insets).
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}>
        <div className="mobile-bottom-nav__row" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-around',
          height: '48px'
        }}>
          {primaryViews.map(view => (
            <button
              key={view.id}
              data-tut={`nav-${view.id}`}
              className="mobile-bottom-nav__btn btb-press"
              onClick={() => handleViewChange(view.id)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '2px 8px',
                flex: 1,
                minHeight: '44px',
                background: currentView === view.id ? 'var(--snes-bg-3)' : 'none',
                borderTop: currentView === view.id ? '2px solid var(--snes-magenta)' : '2px solid transparent',
                borderLeft: 'none',
                borderRight: 'none',
                borderBottom: 'none',
                color: currentView === view.id ? 'var(--snes-magenta)' : 'var(--snes-ink-dim)',
                cursor: 'pointer',
                transition: 'none',
                position: 'relative'
              }}
            >
              <div style={{ position: 'relative' }}>
                {React.cloneElement(view.icon, { size: 18 })}
                {view.badge !== undefined && view.badge > 0 && (
                  <span className="mobile-bottom-nav__badge snes-pixel" style={{
                    position: 'absolute',
                    // Hung off the icon's top-right corner: at the 16px / 11px floor
                    // size, -4/-6 covered most of the 18px Shows/Promo glyphs.
                    top: '-6px',
                    right: '-14px',
                    backgroundColor: 'var(--snes-magenta)',
                    color: 'var(--skin-on-accent, #f7efe0)',
                    fontSize: '11px',
                    lineHeight: 1,
                    borderRadius: '0',
                    border: '1px solid var(--snes-void)',
                    minWidth: '16px',
                    height: '16px',
                    padding: '0 3px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    {view.badge}
                  </span>
                )}
              </div>
              <span className="mobile-bottom-nav__label snes-pixel" style={{
                fontSize: '11px',
                letterSpacing: '0'
              }}>{view.label}</span>
            </button>
          ))}
          
          {/* More Menu */}
          <button
            className="mobile-bottom-nav__btn btb-press"
            aria-label="More"
            aria-haspopup="dialog"
            aria-expanded={showMoreMenu}
            onClick={() => {
              setShowMoreMenu(!showMoreMenu);
              haptics.light();
            }}
            style={{
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '3px',
              padding: '4px',
              flex: 1,
              minHeight: '44px',
              background: (showMoreMenu || secondaryViews.some(v => v.id === currentView)) ? 'var(--snes-bg-3)' : 'none',
              borderTop: (showMoreMenu || secondaryViews.some(v => v.id === currentView)) ? '2px solid var(--snes-magenta)' : '2px solid transparent',
              borderLeft: 'none',
              borderRight: 'none',
              borderBottom: 'none',
              color: showMoreMenu || secondaryViews.some(v => v.id === currentView)
                ? 'var(--snes-magenta)'
                : 'var(--snes-ink-dim)',
              cursor: 'pointer',
              transition: 'none'
            }}
          >
            <PixelIcon name="grid" size={18} />
            <span className="mobile-bottom-nav__label snes-pixel" style={{
              fontSize: '11px',
              letterSpacing: '0'
            }}>More</span>
            {/* Roll a dot up to the collapsed button when a hidden secondary view
                needs attention (e.g. an unmade progression-path choice), so the
                player sees there's something to act on without opening the menu. */}
            {!showMoreMenu && secondaryViews.some((v) => v.badge) && (
              <span
                aria-hidden
                style={{
                  position: 'absolute', top: '3px', right: 'calc(50% - 16px)',
                  width: '8px', height: '8px', borderRadius: '50%',
                  background: 'var(--snes-magenta)', boxShadow: '0 0 0 1px var(--snes-void)',
                }}
              />
            )}
          </button>
        </div>
      </nav>

      {/* More Menu Overlay */}
      {showMoreMenu && (
        <div 
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(8, 6, 18, 0.8)',
            zIndex: 50
          }}
          onClick={closeMore}
        >
          <div
            ref={morePanelRef}
            className="mobile-bottom-nav__more-panel"
            role="dialog"
            aria-modal="true"
            aria-label="More"
            style={{
              position: 'fixed',
              bottom: '56px',
              left: 0,
              right: 0,
              backgroundColor: 'var(--snes-bg)',
              borderTop: '2px solid var(--snes-magenta)',
              boxShadow: 'inset 0 2px 0 0 var(--snes-edge-lt)',
              paddingBottom: 'env(safe-area-inset-bottom)',
              paddingLeft: 'env(safe-area-inset-left)',
              paddingRight: 'env(safe-area-inset-right)',
              maxHeight: 'calc(100dvh - 64px)',
              overflowY: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Pinned header: names the sheet after its trigger + gives an explicit
                way out (the More trigger sits under the scrim). */}
            <div style={{
              position: 'sticky',
              top: 0,
              zIndex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px 0 16px',
              backgroundColor: 'var(--snes-bg)'
            }}>
              <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)' }}>More</span>
              <button
                type="button"
                className="snes-close"
                aria-label="Close"
                onClick={closeMore}
              >
                <X size={18} />
              </button>
            </div>
            {/* One row of equal columns on the wide-short screen: the two scene
                meters (info panels — tapping one expands it in place, mutually
                exclusive, without closing the sheet) beside the secondary views
                (nav — tapping one goes there). */}
            <div style={{ display: 'flex', gap: '10px', padding: '0 12px 10px', alignItems: 'stretch' }}>
              <div style={{ flex: '1 1 0', minWidth: 0 }}>
                <SceneIdentityMeter
                  inline
                  open={openMeter === 'scene'}
                  onToggle={() => setOpenMeter((m) => (m === 'scene' ? null : 'scene'))}
                />
              </div>
              <div style={{ flex: '1 1 0', minWidth: 0 }}>
                <FactionStandingsMeter
                  inline
                  open={openMeter === 'factions'}
                  onToggle={() => setOpenMeter((m) => (m === 'factions' ? null : 'factions'))}
                />
              </div>
              {secondaryViews.map(view => (
                // Wrapped like the meters so every column gets the same flex share
                // (a bare padded button's padding would add to its share).
                <div key={view.id} style={{ flex: '1 1 0', minWidth: 0, display: 'flex' }}>
                <button
                  onClick={() => {
                    handleViewChange(view.id);
                    setShowMoreMenu(false);
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    padding: '10px 12px',
                    borderRadius: '0',
                    backgroundColor: currentView === view.id ? 'var(--snes-magenta)' : 'var(--snes-bg-3)',
                    color: currentView === view.id ? 'var(--skin-on-accent, #f7efe0)' : 'var(--snes-ink-dim)',
                    border: '2px solid var(--snes-void)',
                    boxShadow: 'inset 2px 2px 0 0 rgba(255,255,255,0.12), inset -2px -2px 0 0 rgba(0,0,0,0.4)',
                    cursor: 'pointer',
                    transition: 'none',
                    position: 'relative'
                  }}
                >
                  <div style={{ position: 'relative' }}>
                    {view.icon}
                    {view.badge && (
                      <span className="snes-pixel" style={{
                        position: 'absolute',
                        top: '-6px',
                        right: '-8px',
                        backgroundColor: 'var(--snes-gold)',
                        color: 'var(--skin-on-gold, #f7efe0)',
                        fontSize: '11px',
                        lineHeight: 1,
                        borderRadius: '0',
                        border: '1px solid var(--snes-void)',
                        minWidth: '16px',
                        height: '16px',
                        padding: '0 3px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}>
                        {view.badge}
                      </span>
                    )}
                  </div>
                  <span className="snes-pixel" style={{
                    fontSize: '11px',
                    letterSpacing: '0'
                  }}>{view.label}</span>
                </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

    </>
  );
};
