import { create } from 'zustand';

/**
 * Cross-view UI hand-offs: "Book a show here" from the map, "Show on map" from
 * Shows/Jobs/sheets. Deliberately NOT persisted and NOT in gameStore — this is
 * transient navigation intent, never game state, so it can't leak into saves,
 * runtime snapshots or the balance sim.
 */
export type HandoffView = 'city' | 'shows';

export interface MapFocusRequest {
  kind: 'venue' | 'shop' | 'landmark';
  id: string;
  /** Increments per request, so asking for the same place twice still re-frames it. */
  nonce: number;
}

interface UiHandoffState {
  /** A view MainGameView should switch to, then clear. */
  requestedView: HandoffView | null;
  /** A venue the Shows view should preselect on its next mount. */
  pendingVenueId: string | null;
  /** A place the city map should frame + pulse, then clear. */
  mapFocus: MapFocusRequest | null;
  /**
   * `${kind}:${id}` of every place the map actually drew a building for, as of
   * its last plan (null until the map has mounted this session). A job can be
   * offered at a place with no storefront, so "Show on map" consults this.
   */
  placedPlaces: ReadonlySet<string> | null;
  bookAtVenue: (venueId: string) => void;
  showOnMap: (kind: MapFocusRequest['kind'], id: string) => void;
  /** Read-once: returns the pending venue and clears it. */
  takePendingVenueId: () => string | null;
  clearRequestedView: () => void;
  clearMapFocus: () => void;
  setPlacedPlaces: (places: ReadonlySet<string>) => void;
}

let focusNonce = 0;

export const useUiHandoff = create<UiHandoffState>()((set, get) => ({
  requestedView: null,
  pendingVenueId: null,
  mapFocus: null,
  placedPlaces: null,
  bookAtVenue: (venueId) => set({ pendingVenueId: venueId, requestedView: 'shows' }),
  showOnMap: (kind, id) => set({ mapFocus: { kind, id, nonce: ++focusNonce }, requestedView: 'city' }),
  takePendingVenueId: () => {
    const id = get().pendingVenueId;
    if (id !== null) set({ pendingVenueId: null });
    return id;
  },
  clearRequestedView: () => set({ requestedView: null }),
  clearMapFocus: () => set({ mapFocus: null }),
  setPlacedPlaces: (places) => set({ placedPlaces: places }),
}));

/** Whether "Show on map" can frame this place (unknown before the map mounts → assume yes). */
export const isOnMap = (placed: ReadonlySet<string> | null, kind: MapFocusRequest['kind'], id: string): boolean =>
  placed === null || placed.has(`${kind}:${id}`);
