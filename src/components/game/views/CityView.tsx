import React, { useState, useEffect, useRef } from 'react';
import { useGameStore } from '@stores/gameStore';
import { useUiHandoff, isOnMap, type MapFocusRequest } from '@stores/uiHandoffStore';
import { PixelCityMap } from '@/components/map/PixelCityMap';
import { venueShowStates } from '@/components/map/mapMarkers';
import { haptics } from '@utils/mobile';
import { DistrictViewBasic } from '../DistrictViewBasic';
import { ATTENDANCE_FREE_BELOW } from '@game/mechanics/GentrificationSystem';
import { DistrictInfo } from '@/game/generation/CityGenerator';
import { VenueUpgradeModal } from '@/components/venue/VenueUpgradeModal';
import { SnesModal } from '@/components/ui/SnesModal';
import { PixelIcon } from '@components/ui/PixelIcon';
import { MapTile, VenueData, WorkplaceData } from '@/components/map/MapTypes';
import { DistrictType as CoreDistrictType } from '@/game/types/core';
import { District, Venue } from '@game/types';
import { CityShop, SHOP_DEFS, getCityShops } from '@game/world/cityShops';
import { CityLandmark } from '@game/world/landmarks';
import { unlockedVenues } from '@game/world/venueProgression';
import { dayJobSystem } from '@game/mechanics/DayJobSystem';

// Maps store district ids onto the core DistrictType used by DistrictInfo.
const STORE_DISTRICT_TYPE: Record<string, CoreDistrictType> = {
  downtown: CoreDistrictType.DOWNTOWN,
  eastside: CoreDistrictType.ARTS,
  industrial: CoreDistrictType.WAREHOUSE,
  university: CoreDistrictType.COLLEGE,
};

// Buckets a 0-100 venue stat into a player-facing label.
const ratingLabel = (value: number): string =>
  value >= 80 ? 'Great' : value >= 60 ? 'Good' : value >= 40 ? 'Decent' : 'Rough';

// Countdowns come from the map's own venueShowStates (1 = tonight), so a sheet
// can never disagree with the pip on the plate.
const countdownLabel = (n: number): string => (n <= 1 ? 'Tonight' : `in ${n} turns`);

// Rent multipliers drift per turn; never print float dust like 1.1500000002x.
const fmtRent = (r: number): string => `${+r.toFixed(2)}x`;

/** Snapshot of a store district in the shape DistrictViewBasic reads. */
const toDistrictInfo = (d: District): DistrictInfo => ({
  id: d.id,
  name: d.name,
  type: STORE_DISTRICT_TYPE[d.id] ?? CoreDistrictType.DOWNTOWN,
  cells: [], // DistrictViewBasic expects these
  bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
  center: { x: d.bounds.x + d.bounds.width / 2, y: d.bounds.y + d.bounds.height / 2 },
  neighbors: [],
  color: d.color,
  sceneStrength: d.sceneStrength,
  rentMultiplier: d.rentMultiplier,
});

// The Around-town legend explains the MAP's plates, so it uses the map's own
// fixed inks (PixelCityMap MAP_INK) on the same dark plate — deliberately NOT the
// data-skin tokens, which would drop the marker contrast to ~2:1. `size` keeps
// every glyph on whole 2px cells.
const LEGEND_PLATE = 'rgba(10, 10, 14, 0.85)';
const LEGEND: { glyph: string; size: number; ink: string; label: string; underline?: boolean }[] = [
  { glyph: 'note', size: 18, ink: '#f72585', label: 'Venue' },
  { glyph: 'vinyl', size: 22, ink: '#4cc9f0', label: 'Shop' },
  { glyph: 'police', size: 22, ink: '#ffd23f', label: 'Civic' },
  { glyph: 'fame', size: 18, ink: '#ffd23f', label: 'Landmark' },
  { glyph: 'calendar', size: 18, ink: '#ffd23f', label: 'Booked' },
  { glyph: 'note', size: 18, ink: '#f72585', label: 'Tonight', underline: true },
  { glyph: 'briefcase', size: 18, ink: '#ffd23f', label: 'Hiring' },
];

/** Section label inside the city sheets. */
const SheetLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', margin: '0 0 6px', textTransform: 'uppercase' }}>
    {children}
  </div>
);

/** A 44px list row naming one place, with a "Show on map" hand-off. */
/** onShow is omitted for a place the map has no building for — the row still informs. */
const PlaceRow: React.FC<{ accent: string; name: string; meta: React.ReactNode; onShow?: () => void }> = ({ accent, name, meta, onShow }) => (
  <div
    className="snes-panel-inset"
    style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px', padding: '3px 4px 3px 10px', borderLeft: `4px solid ${accent}` }}
  >
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontFamily: "'Inter', system-ui, sans-serif", fontSize: '13px', fontWeight: 600, color: 'var(--snes-ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {name}
      </div>
      <div style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap', overflow: 'hidden' }}>
        {meta}
      </div>
    </div>
    {onShow ? (
      <button
        type="button"
        className="snes-btn snes-btn--ghost"
        onClick={onShow}
        style={{ minHeight: '36px', padding: '0 10px', gap: '6px', flexShrink: 0 }}
      >
        <PixelIcon name="pin" size={11} /> Show on map
      </button>
    ) : (
      <span style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', padding: '0 8px', flexShrink: 0 }}>No storefront yet</span>
    )}
  </div>
);

export const CityView: React.FC = () => {
  const gameStore = useGameStore();
  const [selectedTileData, setSelectedTileData] = useState<{ tile: MapTile; venue?: Venue } | null>(null);
  const [showVenueUpgrade, setShowVenueUpgrade] = useState(false);
  const [selectedShop, setSelectedShop] = useState<CityShop | null>(null);
  const [selectedLandmark, setSelectedLandmark] = useState<CityLandmark | null>(null);
  const [jobRefresh, setJobRefresh] = useState(0);
  // Tapping open ground names the district in a toast over the map (the map
  // never unmounts, so zoom/pan survive); "Details" opens the district sheet.
  // A fresh object per tap re-arms the auto-dismiss.
  const [districtToast, setDistrictToast] = useState<{ id: string } | null>(null);
  const [detailsDistrictId, setDetailsDistrictId] = useState<string | null>(null);
  const [showAroundTown, setShowAroundTown] = useState(false);
  // Tap-to-expand help rows — `title` tooltips are unreachable on touch devices.
  const [showDistrictStatHelp, setShowDistrictStatHelp] = useState(false);
  const [showSceneHelp, setShowSceneHelp] = useState(false);
  // Plain canvas taps (not pans/pinches) dismiss the toast — see the map wrapper.
  const tapRef = useRef<{ x: number; y: number } | null>(null);

  // Ensure initial data is loaded (run once on mount via getState to avoid
  // depending on the ever-changing store snapshot)
  useEffect(() => {
    const store = useGameStore.getState();
    if (store.venues.length === 0) {
      store.loadInitialGameData();
    }
  }, []);

  useEffect(() => {
    if (!districtToast) return;
    const t = setTimeout(() => setDistrictToast(null), 6000);
    return () => clearTimeout(t);
  }, [districtToast]);

  const round = gameStore.currentRound;
  const showStates = venueShowStates(gameStore.scheduledShows, round);
  const venueCountdown = (venueId: string): number | null => showStates.get(venueId)?.countdown ?? null;
  const themeKey = gameStore.cities.find((c) => c.id === gameStore.currentCityId)?.theme ?? 'home';
  const districtName = (id?: string) => gameStore.districts.find((d) => d.id === id)?.name;
  const openVenues = unlockedVenues(gameStore.venues, gameStore.peakReputation);
  // The same establishment set the map draws (its cityId is the theme key).
  const cityShops = () => getCityShops(gameStore.districts, { diyPoints: gameStore.diyPoints, cityId: themeKey });
  // Openings per establishment, joined the way the shop sheet matches jobs.
  const hiringCounts = () => {
    const counts = new Map<string, number>();
    for (const j of dayJobSystem.getAvailableJobs()) {
      const id = j.location?.shopId;
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  };

  const placedPlaces = useUiHandoff((s) => s.placedPlaces);
  /** The row's "Show on map" handler, or undefined when the map drew no building for it. */
  const showHandler = (kind: MapFocusRequest['kind'], id: string) =>
    isOnMap(placedPlaces, kind, id) ? () => showOnMap(kind, id) : undefined;

  // Close every sheet, then ask the map (via MainGameView) to frame the place.
  const showOnMap = (kind: MapFocusRequest['kind'], id: string) => {
    setDetailsDistrictId(null);
    setShowAroundTown(false);
    setSelectedShop(null);
    setSelectedLandmark(null);
    setSelectedTileData(null);
    useUiHandoff.getState().showOnMap(kind, id);
  };

  const toastDistrict = districtToast ? gameStore.districts.find((d) => d.id === districtToast.id) : undefined;
  const detailsDistrict = detailsDistrictId ? gameStore.districts.find((d) => d.id === detailsDistrictId) : undefined;
  const sceneAvg = Math.round(gameStore.districts.reduce((acc, d) => acc + d.sceneStrength, 0) / gameStore.districts.length);
  const chipBtn: React.CSSProperties = { background: 'transparent', border: 'none', padding: 0, minHeight: '36px', display: 'flex', alignItems: 'center', cursor: 'pointer' };

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      backgroundColor: 'var(--snes-void)',
      overflow: 'hidden'
    }}>
      {/* Map Content */}
      <div style={{
        flex: 1,
        position: 'relative',
        overflow: 'hidden',
        backgroundColor: 'var(--snes-void)'
      }}>
        {/* Full screen map — ends at the top of the fixed bottom nav, so the
            camera, recenter and zoom focus only count what you can see. */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 'calc(var(--nav-h, 42px) + env(safe-area-inset-bottom))',
            backgroundColor: 'var(--snes-void)'
          }}
          // Capture phase runs BEFORE the map resolves the tap, so tapping another
          // district swaps the toast instead of closing it. A second finger
          // (non-primary pointer) means a pinch, never a tap.
          onPointerDownCapture={(e) => {
            tapRef.current = e.isPrimary && e.target instanceof HTMLCanvasElement ? { x: e.clientX, y: e.clientY } : null;
          }}
          onPointerUpCapture={(e) => {
            const start = tapRef.current;
            if (!e.isPrimary || !start) return;
            tapRef.current = null;
            if (Math.abs(e.clientX - start.x) + Math.abs(e.clientY - start.y) <= 8) setDistrictToast(null);
          }}
          onPointerCancelCapture={() => { tapRef.current = null; }}
        >
          <PixelCityMap
            paused={!!(selectedTileData || selectedShop || selectedLandmark || showVenueUpgrade || detailsDistrictId || showAroundTown)}
            onDistrictClick={(district) => setDistrictToast({ id: district.id })}
            onVenueClick={(venue: Venue) => {
              setSelectedTileData({
                tile: {
                  x: 0,
                  y: 0,
                  type: 'venue',
                  district:
                    STORE_DISTRICT_TYPE[venue.location?.id ?? ''] ??
                    CoreDistrictType.DOWNTOWN,
                  spriteId: 'venue',
                  interactable: true,
                  data: {
                    id: venue.id,
                    name: venue.name,
                    capacity: venue.capacity,
                    venueType: venue.type,
                  },
                },
                venue,
              });
            }}
            onShopClick={(shop) => { setSelectedShop(shop); haptics.light(); }}
            onLandmarkClick={(lm) => { setSelectedLandmark(lm); haptics.light(); }}
          />
        </div>

        {/* Compact city-stats overlay — pinned top-left, just under the HUD.
            data-map-chrome: the map keeps its plates and name tags out from under
            anything carrying it. */}
        <div data-map-chrome style={{
          position: 'absolute',
          left: '12px',
          top: '12px',
          zIndex: 6,
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          alignItems: 'flex-start'
        }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => { setShowAroundTown(true); haptics.light(); }}
              aria-label={`Venues ${openVenues.length} — find places around town`}
              style={chipBtn}
            >
              <span className="snes-chip" style={{ height: '28px' }}>
                <PixelIcon name="building" size={12} style={{ color: 'var(--snes-magenta)' }} />
                <span style={{ color: 'var(--snes-ink-dim)' }}>Venues</span>
                <span style={{ color: 'var(--snes-ink)' }}>{openVenues.length}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => { setShowSceneHelp((v) => !v); haptics.light(); }}
              aria-expanded={showSceneHelp}
              aria-label="What is Scene strength?"
              style={chipBtn}
            >
              <span className="snes-chip" style={{ height: '28px' }}>
                <PixelIcon name="fire" size={12} style={{ color: 'var(--snes-green)' }} />
                <span style={{ color: 'var(--snes-ink-dim)' }}>Scene</span>
                <span style={{ color: 'var(--snes-ink)' }}>{sceneAvg}%</span>
              </span>
            </button>
          </div>
          {showSceneHelp && (
            <div className="snes-panel-inset" style={{ maxWidth: '300px', padding: '8px 10px', fontSize: '11px', color: 'var(--snes-ink-dim)', lineHeight: 1.5 }}>
              Scene strength (city average) — how established your underground scene is. Grows as you throw DIY shows; higher means bigger built-in crowds and unlocks more venues and landmarks.
            </div>
          )}
        </div>

        {/* District toast — a tap on open ground names the quarter without
            leaving the map. One 44px row, parked just above the nav. */}
        {toastDistrict && (() => {
          const gent = Math.round(toastDistrict.gentrificationLevel ?? 0);
          return (
            <div
              data-map-chrome
              role="status"
              className="snes-panel btb-pop"
              style={{
                position: 'absolute',
                left: '12px',
                bottom: 'calc(var(--nav-h, 42px) + env(safe-area-inset-bottom) + 8px)',
                zIndex: 6,
                maxWidth: 'min(460px, calc(100% - 24px))',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '2px 2px 2px 8px',
                borderLeft: `4px solid ${toastDistrict.color}`,
              }}
            >
              <PixelIcon name="pin" size={11} style={{ color: 'var(--snes-ink-dim)' }} />
              <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)', whiteSpace: 'nowrap' }}>{toastDistrict.name}</span>
              <span style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                Scene {Math.round(toastDistrict.sceneStrength)}% · Rent {fmtRent(toastDistrict.rentMultiplier)} ·{' '}
                {/* Red once gentrification starts thinning crowds, not just rent. */}
                <span style={{ color: gent >= ATTENDANCE_FREE_BELOW ? 'var(--snes-red)' : undefined }}>Condos {gent}%</span>
              </span>
              <button
                type="button"
                className="snes-btn snes-btn--ghost"
                onClick={() => { setDetailsDistrictId(toastDistrict.id); setDistrictToast(null); haptics.light(); }}
                style={{ minHeight: '36px', padding: '0 10px', flexShrink: 0 }}
              >
                Details
              </button>
              <button
                type="button"
                className="snes-close"
                aria-label="Dismiss"
                onClick={() => { setDistrictToast(null); haptics.light(); }}
                style={{ width: '36px', height: '36px' }}
              >
                <PixelIcon name="x" size={18} />
              </button>
            </div>
          );
        })()}
      </div>

      {/* District details sheet — opened from the toast; the map stays mounted. */}
      {detailsDistrict && (() => {
        const d = detailsDistrict;
        const gent = Math.round(d.gentrificationLevel ?? 0);
        const hiring = hiringCounts();
        const venuesHere = openVenues.filter((v) => v.location?.id === d.id);
        const shopsHere = cityShops()
          .filter((s) => s.districtId === d.id)
          .sort((a, b) => (hiring.has(b.id) ? 1 : 0) - (hiring.has(a.id) ? 1 : 0));
        return (
          <SnesModal variant="sheet" title={d.name} accent={d.color} onClose={() => setDetailsDistrictId(null)}>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '16px', alignItems: 'start' }}>
              <div>
                <DistrictViewBasic districtId={d.id} districtInfo={toDistrictInfo(d)} />
                <button
                  type="button"
                  className="snes-panel-inset"
                  onClick={() => { setShowDistrictStatHelp((v) => !v); haptics.light(); }}
                  aria-expanded={showDistrictStatHelp}
                  style={{ width: '100%', minHeight: '44px', marginTop: '10px', padding: '4px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', cursor: 'pointer', textAlign: 'left' }}
                >
                  {/* The stat quietly driving Rent. Turns red past the point where
                      it also starts thinning the crowd. */}
                  <span
                    className="snes-pixel"
                    style={{ fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px', color: gent >= ATTENDANCE_FREE_BELOW ? 'var(--snes-red)' : 'var(--snes-ink-dim)' }}
                  >
                    <PixelIcon name="building" size={12} /> Condos {gent}%
                  </span>
                  <span style={{ fontSize: '11px', color: 'var(--snes-ink-dim)' }}>
                    {showDistrictStatHelp ? 'Hide' : 'What do these mean?'}
                  </span>
                </button>
                {showDistrictStatHelp && (
                  <p style={{ fontSize: '11px', color: 'var(--snes-ink-dim)', margin: '6px 0 0', lineHeight: 1.5 }}>
                    Scene = how established the underground is here — grows as you throw DIY shows, bringing bigger built-in crowds and new unlocks. Rent = how pricey venues are vs. the city baseline. Condos = how far gentrification has got: it pushes Rent up the whole way, and past {ATTENDANCE_FREE_BELOW}% it starts thinning the crowds too.
                  </p>
                )}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <SheetLabel>Venues here</SheetLabel>
                {venuesHere.length === 0 && (
                  <div style={{ fontSize: '12px', color: 'var(--snes-ink-dim)', marginBottom: '4px' }}>No rooms open here yet — they unlock as your reputation climbs.</div>
                )}
                {venuesHere.map((v) => {
                  const n = venueCountdown(v.id);
                  return (
                    <PlaceRow
                      key={v.id}
                      accent="var(--snes-magenta)"
                      name={v.name}
                      meta={n === null ? <>Cap {v.capacity}</> : <><PixelIcon name="calendar" size={9} /> {countdownLabel(n)}</>}
                      onShow={showHandler('venue', v.id)}
                    />
                  );
                })}
                <div style={{ height: '4px' }} />
                <SheetLabel>Around the block</SheetLabel>
                {shopsHere.map((s) => {
                  const open = hiring.get(s.id) ?? 0;
                  return (
                    <PlaceRow
                      key={s.id}
                      accent={s.category === 'civic' ? 'var(--snes-gold)' : 'var(--snes-cyan)'}
                      name={s.name}
                      meta={open > 0
                        ? <>{SHOP_DEFS[s.kind].label} · <PixelIcon name="briefcase" size={9} /> Hiring {open}</>
                        : <>{SHOP_DEFS[s.kind].label} · no openings</>}
                      onShow={showHandler('shop', s.id)}
                    />
                  );
                })}
              </div>
            </div>
          </SnesModal>
        );
      })()}

      {/* Around town — the map's legend plus a find-list: every open venue with
          its show state, then every place that's hiring. */}
      {showAroundTown && (() => {
        const hiring = hiringCounts();
        const hiringShops = cityShops().filter((s) => hiring.has(s.id));
        const venues = openVenues
          .map((v) => ({ v, n: venueCountdown(v.id) }))
          .sort((a, b) => (a.n ?? Infinity) - (b.n ?? Infinity));
        return (
          <SnesModal variant="sheet" title="Around town" onClose={() => setShowAroundTown(false)}>
            <div data-legend style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', marginBottom: '12px' }}>
              {LEGEND.map((l) => (
                <span key={l.label} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span style={{ position: 'relative', width: '24px', height: '24px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: LEGEND_PLATE, border: `1px solid ${l.ink}` }}>
                    <PixelIcon name={l.glyph} size={l.size} color={l.ink} />
                    {l.underline && <span style={{ position: 'absolute', left: '-1px', right: '-1px', bottom: '-5px', height: '2px', background: l.ink }} />}
                  </span>
                  <span className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)' }}>{l.label}</span>
                </span>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '16px', alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <SheetLabel>Venues · {venues.length}</SheetLabel>
                {venues.map(({ v, n }) => (
                  <PlaceRow
                    key={v.id}
                    accent="var(--snes-magenta)"
                    name={v.name}
                    meta={<>
                      {districtName(v.location?.id) ?? 'Out of town'}
                      {n !== null && <> · <PixelIcon name="calendar" size={9} /> {countdownLabel(n)}</>}
                    </>}
                    onShow={showHandler('venue', v.id)}
                  />
                ))}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <SheetLabel>Hiring now · {hiringShops.length}</SheetLabel>
                {hiringShops.length === 0 && (
                  <div style={{ fontSize: '12px', color: 'var(--snes-ink-dim)' }}>Nobody&apos;s hiring right now. Check back next turn.</div>
                )}
                {hiringShops.map((s) => (
                  <PlaceRow
                    key={s.id}
                    accent={s.category === 'civic' ? 'var(--snes-gold)' : 'var(--snes-cyan)'}
                    name={s.name}
                    meta={<>{districtName(s.districtId) ?? '—'} · <PixelIcon name="briefcase" size={9} /> {hiring.get(s.id)} open</>}
                    onShow={showHandler('shop', s.id)}
                  />
                ))}
              </div>
            </div>
          </SnesModal>
        );
      })()}

      {/* Venue Modal */}
      {selectedTileData && selectedTileData.tile.type === 'venue' && (() => {
        const tileVenue = selectedTileData.tile.data as VenueData;
        const venue = selectedTileData.venue;
        const equipmentFlags = venue
          ? ([
              venue.allowsAllAges && 'All Ages',
              venue.hasBar && 'Bar',
              venue.hasSecurity && 'Security',
              venue.hasStage && 'Stage',
            ].filter(Boolean) as string[])
          : [];
        // Live from the store (not a tap-time snapshot): the soonest booked show here.
        const nextShow = venue ? venueCountdown(venue.id) : null;
        return (
          <SnesModal
            onClose={() => setSelectedTileData(null)}
            title={tileVenue.name}
            maxWidth={440}
            footer={venue ? (
              <div style={{ display: 'flex', gap: '10px' }}>
                {/* Book straight from the map: MainGameView switches to Shows and
                    the builder preselects this room. */}
                <button
                  type="button"
                  onClick={() => {
                    useUiHandoff.getState().bookAtVenue(venue.id);
                    setSelectedTileData(null);
                  }}
                  className="snes-btn"
                  style={{ flex: 2, minHeight: '44px', padding: '0 12px' }}
                >
                  <PixelIcon name="calendar" size={14} /> Book a show here
                </button>
                {/* Always open the gear/upgrades shop — this modal is where you BUY
                    a venue's first upgrades + equipment, so gating it on
                    already-applied upgrades made the whole system unreachable. */}
                <button
                  type="button"
                  onClick={() => {
                    setShowVenueUpgrade(true);
                    haptics.light();
                  }}
                  className="snes-btn snes-btn--ghost"
                  style={{ flex: 1, minHeight: '44px', padding: '0 10px' }}
                >
                  Gear &amp; Upgrades
                </button>
              </div>
            ) : (
              <div className="snes-panel-inset" style={{
                width: '100%',
                padding: '12px',
                textAlign: 'center'
              }}>
                <p style={{
                  fontSize: '13px',
                  color: 'var(--snes-ink-mute)',
                  margin: 0
                }}>Not currently managed</p>
              </div>
            )}
          >
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              margin: '0 0 12px'
            }}>
              <p style={{
                fontSize: '12px',
                color: 'var(--snes-ink-dim)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                margin: 0
              }}>
                <PixelIcon name="pin" size={11} style={{ color: 'var(--snes-magenta)' }} />
                <span>{districtName(venue?.location?.id) ?? 'Unknown District'}</span>
              </p>
              {nextShow !== null && (
                <span className="snes-pixel" style={{
                  fontSize: '11px',
                  color: nextShow <= 1 ? 'var(--snes-green)' : 'var(--snes-ink-dim)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  {nextShow <= 1
                    ? <><PixelIcon name="guitar" size={12} /> Show tonight</>
                    : <><PixelIcon name="calendar" size={12} /> Booked · in {nextShow} turns</>}
                </span>
              )}
            </div>

            {/* Stats */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px',
              marginBottom: '16px'
            }}>
              <div className="snes-panel-inset" style={{
                padding: '12px',
                textAlign: 'center'
              }}>
                <div className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink-dim)',
                  marginBottom: '8px',
                  textTransform: 'uppercase'
                }}>Capacity</div>
                <div className="snes-pixel" style={{
                  fontSize: '18px',
                  color: 'var(--snes-magenta)',
                  lineHeight: '1'
                }}>{tileVenue.capacity}</div>
                <div style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink-dim)',
                  marginTop: '6px'
                }}>people</div>
              </div>
              <div className="snes-panel-inset" style={{
                padding: '12px',
                textAlign: 'center'
              }}>
                <div className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink-dim)',
                  marginBottom: '8px',
                  textTransform: 'uppercase'
                }}>Type</div>
                <div className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-green)',
                  textTransform: 'uppercase',
                  lineHeight: '1.4'
                }}>{(tileVenue.venueType || 'Venue').replace(/_/g, ' ')}</div>
              </div>
            </div>

            {/* Venue traits — real data only; hidden when this tile has no managed venue */}
            {venue && (
              <div style={{ marginBottom: '16px' }}>
                <h4 className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink)',
                  marginBottom: '8px',
                  textTransform: 'uppercase'
                }}>Venue Traits</h4>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px',
                  marginBottom: equipmentFlags.length > 0 ? '8px' : 0
                }}>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Acoustics: </span>
                    <span style={{ color: 'var(--snes-magenta)', fontWeight: '600' }}>{ratingLabel(venue.acoustics)}</span>
                  </div>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Vibe: </span>
                    <span style={{ color: 'var(--snes-magenta)', fontWeight: '600' }}>{ratingLabel(venue.atmosphere)}</span>
                  </div>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Rent: </span>
                    <span style={{ color: 'var(--snes-gold)', fontWeight: '600' }}>${venue.rent}/show</span>
                  </div>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Authenticity: </span>
                    <span style={{ color: 'var(--snes-magenta)', fontWeight: '600' }}>{ratingLabel(venue.authenticity)}</span>
                  </div>
                </div>
                {equipmentFlags.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {equipmentFlags.map((flag) => (
                      <span key={flag} className="snes-chip" style={{ color: 'var(--snes-ink-dim)' }}>{flag}</span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </SnesModal>
        );
      })()}

      {/* Workplace Modal */}
      {selectedTileData && selectedTileData.tile.type === 'workplace' && (
        <SnesModal
          onClose={() => setSelectedTileData(null)}
          title={(selectedTileData.tile.data as WorkplaceData).name}
          maxWidth={440}
          accent="var(--snes-cyan)"
        >
            <p style={{
              fontSize: '12px',
              color: 'var(--snes-ink-dim)',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              margin: '0 0 12px'
            }}>
              <PixelIcon name="pin" size={11} style={{ color: 'var(--snes-cyan)' }} />
              <span>{selectedTileData.tile.district?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) || 'Unknown District'}</span>
            </p>

            {/* Job Type Display */}
            <div className="snes-panel-inset" style={{
              padding: '8px',
              marginBottom: '10px',
              textAlign: 'center'
            }}>
              <div className="snes-pixel" style={{
                fontSize: '11px',
                color: 'var(--snes-cyan)',
                textTransform: 'uppercase'
              }}>{(selectedTileData.tile.data as WorkplaceData).jobType}</div>
            </div>

            {/* Job Details */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px',
              marginBottom: '16px'
            }}>
              <div className="snes-panel-inset" style={{
                padding: '10px',
                textAlign: 'center'
              }}>
                <div className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink-dim)',
                  marginBottom: '6px',
                  textTransform: 'uppercase'
                }}>Hourly Wage</div>
                <div className="snes-pixel" style={{
                  fontSize: '16px',
                  color: 'var(--snes-green)',
                  lineHeight: '1'
                }}>${(selectedTileData.tile.data as WorkplaceData).wage}</div>
                <div style={{
                  fontSize: '10px',
                  color: 'var(--snes-ink-dim)',
                  marginTop: '4px'
                }}>per turn</div>
              </div>
              <div className="snes-panel-inset" style={{
                padding: '10px',
                textAlign: 'center'
              }}>
                <div className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink-dim)',
                  marginBottom: '6px',
                  textTransform: 'uppercase'
                }}>Stress Level</div>
                <div className="snes-pixel" style={{
                  fontSize: '16px',
                  color: (selectedTileData.tile.data as WorkplaceData).stress > 30 ? 'var(--snes-red)' : 'var(--snes-gold)',
                  lineHeight: '1'
                }}>{(selectedTileData.tile.data as WorkplaceData).stress}%</div>
                <div style={{
                  fontSize: '10px',
                  color: 'var(--snes-ink-dim)',
                  marginTop: '4px'
                }}>{(selectedTileData.tile.data as WorkplaceData).stress > 30 ? 'high' : 'moderate'}</div>
              </div>
            </div>

            {/* Modifiers and Synergies */}
            <div style={{
              marginTop: '12px',
              paddingTop: '12px',
              borderTop: '2px solid var(--snes-line)'
            }}>
              {/* Job Modifiers */}
              <div style={{
                marginBottom: '12px'
              }}>
                <h4 className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink)',
                  marginBottom: '8px',
                  textTransform: 'uppercase'
                }}>Modifiers</h4>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px'
                }}>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Creativity: </span>
                    <span style={{ color: 'var(--snes-green)', fontWeight: '600' }}>+2</span>
                  </div>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Network: </span>
                    <span style={{ color: 'var(--snes-green)', fontWeight: '600' }}>+1</span>
                  </div>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Time: </span>
                    <span style={{ color: 'var(--snes-red)', fontWeight: '600' }}>-3</span>
                  </div>
                  <div className="snes-panel-inset" style={{
                    padding: '8px 12px',
                    fontSize: '11px'
                  }}>
                    <span style={{ color: 'var(--snes-ink-dim)' }}>Energy: </span>
                    <span style={{ color: 'var(--snes-red)', fontWeight: '600' }}>-2</span>
                  </div>
                </div>
              </div>

              {/* Synergies */}
              <div className="snes-panel-inset" style={{
                padding: '12px',
                marginBottom: '12px'
              }}>
                <h4 className="snes-pixel" style={{
                  fontSize: '11px',
                  color: 'var(--snes-ink)',
                  marginBottom: '8px',
                  textTransform: 'uppercase'
                }}>Synergies</h4>
                <p style={{
                  fontSize: '12px',
                  color: 'var(--snes-ink-dim)',
                  margin: 0,
                  lineHeight: '1.5'
                }}>
                  • +1 Creativity when working with other musicians<br/>
                  • Unlocks "Studio Access" perk at level 3
                </p>
              </div>
            </div>
        </SnesModal>
      )}

      {/* Shop Jobs Modal — commerce buildings are the city's day-job sources */}
      {selectedShop && (() => {
        const jobs = dayJobSystem.getAvailableJobs().filter((j) => j.location?.shopId === selectedShop.id);
        const currentJob = dayJobSystem.getCurrentJob();
        const chip = (label: string, color: string) => (
          <span className="snes-pixel" style={{ fontSize: '11px', color, backgroundColor: 'var(--snes-bg-2)', border: '2px solid var(--snes-void)', boxShadow: 'inset 1px 1px 0 0 var(--snes-line)', borderRadius: '0', padding: '4px 7px', whiteSpace: 'nowrap' }}>{label}</span>
        );
        const accent = selectedShop.category === 'civic' ? 'var(--snes-gold)' : 'var(--snes-cyan)';
        // An empty shop points somewhere that IS hiring — nearest district first.
        const elsewhere = jobs.length > 0 ? [] : (() => {
          const hiring = hiringCounts();
          return cityShops()
            .filter((s) => s.id !== selectedShop.id && hiring.has(s.id) && isOnMap(placedPlaces, 'shop', s.id))
            .sort((a, b) => (b.districtId === selectedShop.districtId ? 1 : 0) - (a.districtId === selectedShop.districtId ? 1 : 0))
            .slice(0, 2);
        })();
        return (
          <SnesModal variant="sheet" accent={accent} onClose={() => setSelectedShop(null)} title={selectedShop.name}>
              <p style={{ fontSize: '12px', color: 'var(--snes-ink-dim)', margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <PixelIcon name="pin" size={11} style={{ color: accent }} />
                <span>{districtName(selectedShop.districtId) ?? 'Around town'} · {SHOP_DEFS[selectedShop.kind].label} · Day Jobs</span>
              </p>
              {currentJob && (
                <div style={{ backgroundColor: 'var(--snes-bg-2)', border: '2px solid var(--snes-cyan)', borderRadius: '0', padding: '8px 12px', marginBottom: '12px', fontSize: '12px', color: 'var(--snes-cyan)' }}>
                  Currently working: <span style={{ fontWeight: 700, color: 'var(--snes-ink)' }}>{currentJob.name}</span>
                </div>
              )}
              <div key={jobRefresh} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {jobs.length === 0 && (
                  <div className="snes-panel-inset" style={{ padding: '12px 16px', fontSize: '13px', color: 'var(--snes-ink-mute)' }}>
                    <div style={{ textAlign: 'center' }}>No openings here right now.</div>
                    {elsewhere.length > 0 && (
                      <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink-dim)' }}>Hiring now:</div>
                        {elsewhere.map((s) => (
                          <div key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <span style={{ fontSize: '12px', color: 'var(--snes-ink)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {s.name} <span style={{ color: 'var(--snes-ink-dim)' }}>· {districtName(s.districtId) ?? '—'}</span>
                            </span>
                            <button
                              type="button"
                              className="snes-btn snes-btn--ghost"
                              onClick={() => showOnMap('shop', s.id)}
                              style={{ minHeight: '36px', padding: '0 10px', gap: '6px', flexShrink: 0 }}
                            >
                              <PixelIcon name="pin" size={11} /> Show on map
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {jobs.map((job) => {
                  const isCurrent = currentJob?.id === job.id || (!!currentJob && currentJob.name === job.name);
                  return (
                    <div key={job.id} className="snes-panel-inset" style={{ padding: '12px' }}>
                      <div className="snes-pixel" style={{ fontSize: '11px', color: 'var(--snes-ink)', marginBottom: '6px', lineHeight: 1.4 }}>{job.name}</div>
                      <div style={{ fontSize: '12px', color: 'var(--snes-ink-dim)', fontStyle: 'italic', marginBottom: '8px', lineHeight: 1.5 }}>{job.satiricalFlavor}</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                        {chip(`+$${job.moneyPerTurn}/turn`, 'var(--snes-green)')}
                        {job.reputationChange !== 0 && chip(`${job.reputationChange > 0 ? '+' : ''}${job.reputationChange} rep`, job.reputationChange > 0 ? 'var(--snes-green)' : 'var(--snes-red)')}
                        {job.fanChange !== 0 && chip(`${job.fanChange > 0 ? '+' : ''}${job.fanChange} fans`, job.fanChange > 0 ? 'var(--snes-green)' : 'var(--snes-red)')}
                        {chip(`+${job.stressGain} stress`, 'var(--snes-gold)')}
                        {!!job.connectionGain && chip(`+${job.connectionGain} conn`, 'var(--snes-cyan)')}
                      </div>
                      <button
                        disabled={isCurrent}
                        onClick={() => { if (dayJobSystem.setJob(job)) haptics.light(); setJobRefresh((n) => n + 1); }}
                        className={isCurrent ? 'snes-btn snes-btn--ghost' : 'snes-btn snes-btn--cyan'}
                        style={{ width: '100%', minHeight: '44px' }}
                      >{isCurrent ? '✓ Current job' : 'Take this job'}</button>
                    </div>
                  );
                })}
              </div>
          </SnesModal>
        );
      })()}

      {/* Landmark info modal (Pillar B) */}
      {selectedLandmark && (() => {
        const accent = selectedLandmark.alignment === 'diy' ? 'var(--snes-gold)' : selectedLandmark.alignment === 'corporate' ? 'var(--snes-red)' : 'var(--snes-ink-dim)';
        const tag = selectedLandmark.alignment === 'diy' ? 'DIY Scene Anchor' : selectedLandmark.alignment === 'corporate' ? 'Sellout Monument' : 'Scene History';
        const fx: string[] = [];
        if (selectedLandmark.effect.creepMult != null) fx.push(`Slows gentrification here (×${selectedLandmark.effect.creepMult})`);
        if (selectedLandmark.effect.sceneFloor != null) fx.push(`Holds scene strength ≥ ${selectedLandmark.effect.sceneFloor}`);
        if (selectedLandmark.effect.passiveMoney != null) fx.push(`+$${selectedLandmark.effect.passiveMoney}/turn passive income`);
        return (
          <SnesModal
            variant="sheet"
            accent={accent}
            onClose={() => setSelectedLandmark(null)}
            title={<><PixelIcon name="fame" size={14} /> {selectedLandmark.name}</>}
            ariaLabel={selectedLandmark.name}
          >
              <p style={{ fontSize: '12px', color: 'var(--snes-ink-dim)', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <PixelIcon name="pin" size={11} style={{ color: accent }} />
                <span>{districtName(selectedLandmark.districtId) ?? 'Around town'}</span>
              </p>
              <p className="snes-pixel" style={{ fontSize: '11px', color: accent, margin: '0 0 10px', letterSpacing: 0 }}>{tag}</p>
              <p style={{ fontSize: '13px', color: 'var(--snes-ink-dim)', fontStyle: 'italic', lineHeight: 1.5, margin: '0 0 12px' }}>{selectedLandmark.blurb}</p>
              {fx.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {fx.map((f, i) => (
                    <div key={i} style={{ fontSize: '12px', color: 'var(--snes-ink)', backgroundColor: 'var(--snes-bg-2)', border: `2px solid ${accent}`, borderRadius: '0', padding: '8px 12px' }}>{f}</div>
                  ))}
                </div>
              ) : (
                <div className="snes-panel-inset" style={{ fontSize: '12px', color: 'var(--snes-ink-mute)', padding: '8px 12px' }}>A monument to how far you&apos;ve come. No mechanical effect.</div>
              )}
          </SnesModal>
        );
      })()}

      {/* Venue Upgrade Modal */}
      {selectedTileData?.venue && showVenueUpgrade && (() => {
        // Re-read the venue from the store: selectedTileData is a snapshot taken
        // when the tile was tapped, and the shop computes its available-upgrade
        // list + CAP/Owned readouts from the venue it is handed. Passing the
        // stale copy let an already-purchased upgrade stay on the shelf and be
        // bought (and charged for) again.
        const liveVenue =
          gameStore.venues.find((v) => v.id === selectedTileData.venue!.id) ??
          selectedTileData.venue;
        return (
          <VenueUpgradeModal
            venue={liveVenue}
            isOpen={true}
            onClose={() => {
              setShowVenueUpgrade(false);
            }}
          />
        );
      })()}
    </div>
  );
};
