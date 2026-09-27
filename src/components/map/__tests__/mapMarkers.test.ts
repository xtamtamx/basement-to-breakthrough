import { describe, it, expect } from 'vitest';
import { ShopKind } from '@game/world/cityShops';
import { getPixelGlyph } from '@components/ui/PixelIcon';
import {
  LANDMARK_GLYPH, SHOP_GLYPH, VENUE_GLYPH, edgePoint, fitGlyph, isShowTonight, placeLabels, plateAnchor,
  resolveTap, shortVenueName, showCountdown, spriteRectWorld, venueShowStates, type Rect, type TapLayout,
} from '../mapMarkers';
import type { Show } from '@game/types';

const layout = (over: Partial<TapLayout>): TapLayout => ({ chevrons: [], drawn: [], plates: [], sprites: [], quarters: [], ...over });

describe('resolveTap', () => {
  // Two packed rows: the south building's sprite overlaps the north facade
  // (a re-sprite can do this), and each has its plate on its own roof.
  const north = { rect: { x: 0, y: 0, w: 60, h: 60 }, footY: 60, target: { kind: 'venue' as const, id: 'north' } };
  const south = { rect: { x: 0, y: 50, w: 60, h: 60 }, footY: 110, target: { kind: 'shop' as const, id: 'south' } };
  const northPlate = { rect: { x: 19, y: 8, w: 22, h: 22 }, target: north.target };
  const southPlate = { rect: { x: 19, y: 56, w: 22, h: 22 }, target: south.target };
  const L = layout({
    sprites: [north, south],
    plates: [northPlate, southPlate],
    drawn: [northPlate, southPlate],
    quarters: [{ rect: { x: -100, y: -100, w: 600, h: 600 }, target: { kind: 'district', id: 'eastside' } }],
  });

  it('a tap on the north building facade opens the north building', () => {
    expect(resolveTap({ x: 30, y: 40 }, L)).toEqual(north.target);
    // …even right next to the south plate's padded 40×40 target
    expect(resolveTap({ x: 30, y: 48 }, L)).toEqual(north.target);
  });

  it('a tap on the south plate opens the south building, even over the north sprite', () => {
    expect(resolveTap({ x: 30, y: 57 }, L)).toEqual(south.target);
    expect(resolveTap({ x: 30, y: 67 }, L)).toEqual(south.target);
  });

  it('where sprites overlap, the front-most (larger footY) wins', () => {
    expect(resolveTap({ x: 5, y: 55 }, L)).toEqual(south.target);
  });

  it('bare ground next to a plate resolves to that plate (padded ≥40×40)', () => {
    const lone = { rect: { x: 200, y: 0, w: 40, h: 40 }, footY: 40, target: { kind: 'landmark' as const, id: 'lone' } };
    const plate = { rect: { x: 209, y: 2, w: 22, h: 22 }, target: lone.target };
    const L2 = layout({ ...L, sprites: [...L.sprites, lone], plates: [...L.plates, plate], drawn: [...L.drawn, plate] });
    expect(resolveTap({ x: 215, y: -4 }, L2)).toEqual(lone.target); // above the roof, on no sprite
    expect(resolveTap({ x: 300, y: 300 }, L2)).toEqual({ kind: 'district', id: 'eastside' });
  });

  it('a plain building under the tap suppresses the padded plate fallback', () => {
    const shop = { rect: { x: 200, y: 40, w: 40, h: 40 }, footY: 80, target: { kind: 'shop' as const, id: 'shop' } };
    const plate = { rect: { x: 209, y: 42, w: 22, h: 22 }, target: shop.target }; // padding reaches y 33
    const house = { rect: { x: 195, y: 0, w: 50, h: 38 }, footY: 38, target: null }; // the plain house north of it
    const L3 = layout({ ...L, sprites: [...L.sprites, shop, house], plates: [plate], drawn: [plate] });
    expect(resolveTap({ x: 220, y: 35 }, L3)).toEqual({ kind: 'district', id: 'eastside' }); // tapped the house
    expect(resolveTap({ x: 220, y: 39 }, L3)).toEqual(shop.target); // bare strip between them
  });

  it('chevrons: the drawn box wins, the ≥40×40 padding never steals a plate', () => {
    const chev = { rect: { x: 100, y: 100, w: 18, h: 12 }, target: { kind: 'chevron' as const, id: 'vfw' } };
    const plate = { rect: { x: 118, y: 96, w: 22, h: 22 }, target: { kind: 'venue' as const, id: 'next-door' } };
    const L4 = layout({ chevrons: [chev], drawn: [plate], plates: [plate] });
    expect(resolveTap({ x: 105, y: 105 }, L4)).toEqual(chev.target);
    expect(resolveTap({ x: 109, y: 90 }, L4)).toEqual(chev.target); // padding, open ground
    expect(resolveTap({ x: 125, y: 100 }, L4)).toEqual(plate.target);
  });

  it('returns null off the map', () => {
    expect(resolveTap({ x: 5, y: 5 }, layout({}))).toBeNull();
  });
});

describe('SHOP_GLYPH', () => {
  it('covers every ShopKind, and every glyph resolves via getPixelGlyph', () => {
    for (const kind of Object.values(ShopKind)) {
      const name = SHOP_GLYPH[kind];
      expect(name, kind).toBeTruthy();
      expect(getPixelGlyph(name), `${kind} → ${name}`).toBeDefined();
    }
    expect(getPixelGlyph(VENUE_GLYPH)).toBeDefined();
    expect(getPixelGlyph(LANDMARK_GLYPH)).toBeDefined();
  });

  it('gives each civic kind its own glyph and never the old padlock-like bag', () => {
    const civic = [ShopKind.POLICE_STATION, ShopKind.FIRE_STATION, ShopKind.HOSPITAL, ShopKind.POST_OFFICE, ShopKind.SCHOOL, ShopKind.LIBRARY];
    expect(new Set(civic.map((k) => SHOP_GLYPH[k])).size).toBe(civic.length);
    expect(Object.values(SHOP_GLYPH)).not.toContain('lock');
  });

  it('fits every plate glyph inside the 11-cell plate', () => {
    for (const name of [...Object.values(SHOP_GLYPH), VENUE_GLYPH, LANDMARK_GLYPH]) {
      const rows = fitGlyph(getPixelGlyph(name)!, 11);
      expect(rows.length, name).toBeLessThanOrEqual(11);
      expect(Math.max(...rows.map((r) => r.length)), name).toBeLessThanOrEqual(11);
      expect(rows.join('')).toContain('#');
    }
  });
});

describe('getPixelGlyph', () => {
  it('resolves aliases and the redrawn one-hole pin', () => {
    expect(getPixelGlyph('job')).toEqual(getPixelGlyph('briefcase'));
    expect(getPixelGlyph('cross')).toEqual(getPixelGlyph('x')); // 'medic' is its own glyph
    const pin = getPixelGlyph('pin')!;
    expect(pin.filter((r) => r === '###...###')).toHaveLength(3);
    expect(getPixelGlyph('no-such-glyph')).toBeUndefined();
  });
});

describe('shortVenueName', () => {
  it.each([
    ["Metro Bowl-A-Rama (Lanes 7-12 Are 'The Stage')", 'Metro Bowl-A-Rama'],
    ["Elks Lodge #420 (They Don't Ask Questions)", 'Elks Lodge #420'],
    ['The Basement', 'The Basement'],
    ['Club (A) (B)', 'Club (A)'], // only ONE trailing parenthetical
    ['(Just A Joke)', '(Just A Joke)'], // never collapses to nothing
    ['VFW Post 13 ', 'VFW Post 13'],
  ])('%s → %s', (name, want) => {
    expect(shortVenueName(name)).toBe(want);
  });
});

describe('geometry', () => {
  it('spriteRectWorld mirrors spriteBlit: foot-centred, SPR-scaled, rounded', () => {
    const r = spriteRectWorld({ sprite: { rect: { w: 101, h: 87 } }, tx: 10, ty: 5, tw: 4, th: 4 });
    expect(r).toEqual({ x: Math.round(12 * 16 - 61 / 2), y: 9 * 16 - 52, w: 61, h: 52 });
  });

  it('plateAnchor sits on the owner roof, inside its top 40%', () => {
    const sprite: Rect = { x: 100, y: 200, w: 60, h: 90 };
    const p = plateAnchor(sprite, 22);
    expect(p.x + p.w / 2).toBe(130);
    expect(p.y).toBeGreaterThanOrEqual(sprite.y);
    expect(p.y + p.h / 2).toBeLessThanOrEqual(sprite.y + sprite.h * 0.4);
  });

  it('edgePoint pins to the safe edge along the bearing', () => {
    const safe: Rect = { x: 0, y: 40, w: 800, h: 260 };
    const up = edgePoint(safe, { x: 400, y: -500 }, 10);
    expect(up.dir).toBe('up');
    expect(up.y).toBeCloseTo(50);
    const right = edgePoint(safe, { x: 2000, y: 170 }, 10);
    expect(right).toMatchObject({ dir: 'right', y: 170 });
    expect(right.x).toBeCloseTo(790);
  });
});

describe('placeLabels', () => {
  const bounds: Rect = { x: 0, y: 0, w: 400, h: 300 };
  const anchor: Rect = { x: 100, y: 100, w: 22, h: 22 };
  it('prefers below, then above, and drops a label that fits nowhere', () => {
    const placed: Rect[] = [anchor];
    const first = placeLabels([{ key: 'a', anchor, w: 60, h: 18 }], placed, [], bounds);
    expect(first.get('a')).toEqual({ x: 81, y: 124, w: 60, h: 18 });
    const second = placeLabels([{ key: 'b', anchor, w: 60, h: 18 }], placed, [], bounds);
    expect(second.get('b')!.y).toBe(80); // above — below is taken
    const blocked = placeLabels([{ key: 'c', anchor, w: 60, h: 18 }], placed, [{ x: 0, y: 0, w: 400, h: 300 }], bounds);
    expect(blocked.has('c')).toBe(false);
  });
});

describe('show countdown', () => {
  const show = (scheduledTurn: number | undefined, status: Show['status'] = 'SCHEDULED') =>
    ({ id: 's', venueId: 'v', bandId: 'b', date: new Date(), ticketPrice: 10, status, scheduledTurn }) as Show;
  it('matches the Shows tab: 1 = next turn = tonight', () => {
    expect(showCountdown(show(4), 1)).toBe(3);
    expect(isShowTonight(show(2), 1)).toBe(true);
    expect(isShowTonight(show(4), 1)).toBe(false);
    expect(isShowTonight(show(undefined), 1)).toBe(true); // pre-scheduledTurn saves
    expect(isShowTonight(show(2, 'COMPLETED'), 1)).toBe(false);
  });
  it('tonight beats a later booking at the same venue', () => {
    const states = venueShowStates([show(5), show(2)], 1);
    expect(states.get('v')).toEqual({ state: 'tonight', countdown: 1 });
  });
});
