import { describe, it, expect, beforeEach } from 'vitest';
import { useUiHandoff, isOnMap } from '../uiHandoffStore';

describe('uiHandoffStore', () => {
  beforeEach(() => {
    useUiHandoff.setState({ requestedView: null, pendingVenueId: null, mapFocus: null, placedPlaces: null });
  });

  it('bookAtVenue asks for the Shows view and parks the venue', () => {
    useUiHandoff.getState().bookAtVenue('venue-basement');
    expect(useUiHandoff.getState().requestedView).toBe('shows');
    expect(useUiHandoff.getState().pendingVenueId).toBe('venue-basement');
  });

  it('takePendingVenueId is read-once', () => {
    useUiHandoff.getState().bookAtVenue('venue-basement');
    expect(useUiHandoff.getState().takePendingVenueId()).toBe('venue-basement');
    expect(useUiHandoff.getState().takePendingVenueId()).toBeNull();
  });

  it('showOnMap asks for City and bumps the nonce for repeat requests', () => {
    useUiHandoff.getState().showOnMap('shop', 'shop_arts_0');
    const first = useUiHandoff.getState().mapFocus;
    expect(useUiHandoff.getState().requestedView).toBe('city');
    expect(first).toMatchObject({ kind: 'shop', id: 'shop_arts_0' });
    useUiHandoff.getState().showOnMap('shop', 'shop_arts_0');
    expect(useUiHandoff.getState().mapFocus!.nonce).toBeGreaterThan(first!.nonce);
  });

  it('clears view and focus independently', () => {
    useUiHandoff.getState().showOnMap('venue', 'v1');
    useUiHandoff.getState().clearRequestedView();
    expect(useUiHandoff.getState().requestedView).toBeNull();
    expect(useUiHandoff.getState().mapFocus).not.toBeNull();
    useUiHandoff.getState().clearMapFocus();
    expect(useUiHandoff.getState().mapFocus).toBeNull();
  });

  it('isOnMap trusts the map once it has published its placed buildings', () => {
    expect(isOnMap(useUiHandoff.getState().placedPlaces, 'shop', 's1')).toBe(true); // map not mounted yet
    useUiHandoff.getState().setPlacedPlaces(new Set(['venue:v1', 'shop:s1']));
    const placed = useUiHandoff.getState().placedPlaces;
    expect(isOnMap(placed, 'shop', 's1')).toBe(true);
    expect(isOnMap(placed, 'shop', 's2')).toBe(false);
    expect(isOnMap(placed, 'landmark', 'v1')).toBe(false);
  });
});
