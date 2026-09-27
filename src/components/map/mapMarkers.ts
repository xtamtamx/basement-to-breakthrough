/**
 * mapMarkers - pure geometry + glyph helpers for the city map's screen-space
 * wayfinding layer (plates, name tags, district labels, off-screen chevrons).
 *
 * This is the ONE source of "where is this drawn" for both the renderer and the
 * tap resolver, so they can't drift apart again (the old world-space markers
 * were hit-tested with a separate footprint + 1.5-tile box and opened the
 * building to the north). Everything here is side-effect free.
 */
import type { Show } from '@game/types';
import { ShopKind } from '@game/world/cityShops';
import { TILE } from './townAtlas';

/** Sprite draw-scale into the world (sprites are pre-downsampled to this once). */
export const SPR = 0.6;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const rectContains = (r: Rect, p: Pt): boolean =>
  p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
export const rectInside = (inner: Rect, outer: Rect): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
export function intersectRect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
}

// --- Buildings ---------------------------------------------------------------

interface SpriteBuilding { sprite: { rect: { w: number; h: number } }; tx: number; ty: number; tw: number; th: number }

/** A building's drawn sprite rect in WORLD px — exactly the spriteBlit /
 *  drawBuildingObj maths (foot-centred, pre-downsampled to SPR, rounded). */
export function spriteRectWorld(b: SpriteBuilding): Rect {
  const w = Math.max(1, Math.round(b.sprite.rect.w * SPR));
  const h = Math.max(1, Math.round(b.sprite.rect.h * SPR));
  const footCx = (b.tx + b.tw / 2) * TILE;
  const footY = (b.ty + b.th) * TILE;
  return { x: Math.round(footCx - w / 2), y: Math.round(footY - h), w, h };
}

/** Plate rect (size×size) sat on its OWN roof: centred on the sprite, centre at
 *  20% of the sprite height, kept inside the sprite's top 40%. Screen space. */
export function plateAnchor(sprite: Rect, size: number): Rect {
  let cy = sprite.y + sprite.h * 0.2;
  cy = Math.max(cy, sprite.y + size / 2); // don't poke above the roofline…
  cy = Math.min(cy, sprite.y + sprite.h * 0.4); // …but never slide off the top 40%
  return { x: sprite.x + sprite.w / 2 - size / 2, y: cy - size / 2, w: size, h: size };
}

// --- Names -------------------------------------------------------------------

/** Map-tag form of a venue (or landmark) name: drop ONE trailing parenthetical joke
 *  so the 160px tag never truncates mid-joke ('All-Ages Annex (BYO Ch…').
 *  'Metro Bowl-A-Rama (Lanes 7-12 Are 'The Stage')' → 'Metro Bowl-A-Rama'. */
export function shortVenueName(name: string): string {
  const short = name.replace(/\s*\([^()]*\)\s*$/, '').trim();
  return short || name.trim();
}

// --- Glyphs ------------------------------------------------------------------

/** PixelIcon glyph per establishment kind (every ShopKind — the map must never
 *  fall back to one shared "bag" that reads as a padlock). */
export const SHOP_GLYPH: Record<ShopKind, string> = {
  [ShopKind.RECORD_STORE]: 'vinyl',
  [ShopKind.MUSIC_STORE]: 'mixer',
  [ShopKind.INSTRUMENT_SHOP]: 'guitar',
  [ShopKind.COFFEE_SHOP]: 'croissant',
  [ShopKind.BOOKSTORE]: 'zine',
  [ShopKind.THRIFT_STORE]: 'tshirt',
  [ShopKind.CORNER_STORE]: 'shop',
  [ShopKind.CHAIN_STORE]: 'tie',
  [ShopKind.POLICE_STATION]: 'police',
  [ShopKind.FIRE_STATION]: 'siren',
  [ShopKind.HOSPITAL]: 'medic',
  [ShopKind.POST_OFFICE]: 'envelope',
  [ShopKind.SCHOOL]: 'bell',
  [ShopKind.LIBRARY]: 'book',
};
export const VENUE_GLYPH = 'note';
export const LANDMARK_GLYPH = 'fame';

/** Trim empty edge rows/cols, then crop symmetric pairs of edge columns/rows
 *  until the glyph fits `maxCells` (only the 12-wide croissant/mixer need it). */
export function fitGlyph(rows: readonly string[], maxCells: number): string[] {
  let r = rows.slice();
  const colFilled = (c: number) => r.some((row) => row[c] === '#');
  while (r.length && !r[0].includes('#')) r.shift();
  while (r.length && !r[r.length - 1].includes('#')) r.pop();
  const width = Math.max(0, ...r.map((row) => row.length));
  r = r.map((row) => row.padEnd(width, '.'));
  let c0 = 0, c1 = width - 1;
  while (c0 <= c1 && !colFilled(c0)) c0++;
  while (c1 >= c0 && !colFilled(c1)) c1--;
  while (c1 - c0 + 1 > maxCells) { c0++; c1--; }
  while (r.length > maxCells) { r.shift(); r.pop(); }
  return r.map((row) => row.slice(c0, c1 + 1));
}

/** Draw a PixelIcon bitmap: one fillRect per '#' cell. Callers pass a device-
 *  pixel-snapped origin and an integer CSS-px cell, so every cell is crisp. */
export function drawPixelGlyph(ctx: CanvasRenderingContext2D, rows: readonly string[], x: number, y: number, cell: number, color: string): void {
  ctx.fillStyle = color;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) if (row[c] === '#') ctx.fillRect(x + c * cell, y + r * cell, cell, cell);
  }
}

const ARROW_UP = ['...#...', '..###..', '.#####.', '#######'];
const transpose = (rows: string[]) => [...rows[0]].map((_, c) => rows.map((row) => row[c]).join(''));
export type ChevronDir = 'up' | 'down' | 'left' | 'right';
/** Pixel arrows for the off-screen venue chevrons. */
export const CHEVRON_ROWS: Record<ChevronDir, string[]> = {
  up: ARROW_UP,
  down: [...ARROW_UP].reverse(),
  left: transpose(ARROW_UP),
  right: transpose(ARROW_UP).map((row) => [...row].reverse().join('')),
};

// --- Show state --------------------------------------------------------------

/** Turns until a booked show plays (1 = it resolves on the next NEXT TURN). */
export const showCountdown = (show: Pick<Show, 'scheduledTurn'>, round: number): number =>
  (show.scheduledTurn ?? round + 1) - round;
/** 'Tonight' = resolves on the next NEXT TURN — the Shows tab's 'next turn' label. */
export const isShowTonight = (show: Pick<Show, 'status' | 'scheduledTurn'>, round: number): boolean =>
  show.status === 'SCHEDULED' && showCountdown(show, round) <= 1;

export interface VenueShowState { state: 'tonight' | 'booked'; countdown: number }
/** Per-venue show state; tonight wins, otherwise the soonest booked show. */
export function venueShowStates(shows: readonly Show[], round: number): Map<string, VenueShowState> {
  const out = new Map<string, VenueShowState>();
  for (const s of shows) {
    if (s.status !== 'SCHEDULED') continue;
    const countdown = showCountdown(s, round);
    const next: VenueShowState = { state: countdown <= 1 ? 'tonight' : 'booked', countdown };
    const cur = out.get(s.venueId);
    if (!cur || next.countdown < cur.countdown) out.set(s.venueId, next);
  }
  return out;
}

// --- Tap resolution ----------------------------------------------------------

export type TapKind = 'venue' | 'shop' | 'landmark' | 'district' | 'chevron';
export interface TapTarget { kind: TapKind; id: string }
export interface TapLayout {
  /** Off-screen venue chevrons (drawn box; the hit is padded to ≥40×40). */
  chevrons: Array<{ rect: Rect; target: TapTarget }>;
  /** Everything drawn in the overlay (plates, pips, name tags, district labels)
   *  in DRAW order — the last entry is on top. */
  drawn: Array<{ rect: Rect; target: TapTarget }>;
  /** Plate rects alone, for the padded bare-ground fallback. */
  plates: Array<{ rect: Rect; target: TapTarget }>;
  /** Every building's exact sprite rect; target null = a plain (non-tappable) building. */
  sprites: Array<{ rect: Rect; footY: number; target: TapTarget | null }>;
  /** District quarters (today's ±1-tile rule), screen space. */
  quarters: Array<{ rect: Rect; target: TapTarget }>;
}

/** Tap floor for map controls (canon: 40px). */
export const MIN_TAP = 40;
export const padRect = (r: Rect, min = MIN_TAP): Rect => {
  const w = Math.max(r.w, min), h = Math.max(r.h, min);
  return { x: r.x + r.w / 2 - w / 2, y: r.y + r.h / 2 - h / 2, w, h };
};
const centreDist = (r: Rect, p: Pt) => Math.hypot(r.x + r.w / 2 - p.x, r.y + r.h / 2 - p.y);
const nearest = <T extends { rect: Rect }>(items: T[], p: Pt): T | undefined =>
  items.reduce<T | undefined>((best, it) => (!best || centreDist(it.rect, p) < centreDist(best.rect, p) ? it : best), undefined);

/**
 * Resolve a tap (canvas CSS px) to what the player actually touched:
 *  1. an off-screen chevron: its drawn box, then (after exact plates, so the
 *     padding never steals a neighbouring plate) its ≥40×40 hit
 *  2. the EXACT drawn plate / tag / label → its owner
 *  3. the exact sprite rects; the front-most (larger footY) wins
 *  4. a plate padded to ≥40×40 — ONLY on bare ground (no sprite under the tap)
 *  5. the district quarter
 */
export function resolveTap(pt: Pt, layout: TapLayout): TapTarget | null {
  const onChevron = layout.chevrons.find((c) => rectContains(c.rect, pt));
  if (onChevron) return onChevron.target;
  for (let i = layout.drawn.length - 1; i >= 0; i--) if (rectContains(layout.drawn[i].rect, pt)) return layout.drawn[i].target;
  const chev = nearest(layout.chevrons.filter((c) => rectContains(padRect(c.rect), pt)), pt);
  if (chev) return chev.target;
  let front: TapLayout['sprites'][number] | undefined;
  for (const s of layout.sprites) if (rectContains(s.rect, pt) && (!front || s.footY >= front.footY)) front = s;
  if (front?.target) return front.target;
  if (!front) {
    const plate = nearest(layout.plates.filter((p) => rectContains(padRect(p.rect), pt)), pt);
    if (plate) return plate.target;
  }
  return layout.quarters.find((q) => rectContains(q.rect, pt))?.target ?? null;
}

// --- Placement ---------------------------------------------------------------

const offsetCache = new Map<string, Array<[number, number]>>();
function nudgeOffsets(max: number, step: number, axis: 'x' | 'y' | 'xy'): Array<[number, number]> {
  const key = `${max}/${step}/${axis}`;
  let list = offsetCache.get(key);
  if (!list) {
    list = [];
    const n = Math.floor(max / step);
    const nx = axis === 'y' ? 0 : n, ny = axis === 'x' ? 0 : n;
    for (let i = -nx; i <= nx; i++)
      for (let j = -ny; j <= ny; j++) if (Math.hypot(i, j) * step <= max) list.push([i * step, j * step]);
    list.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    offsetCache.set(key, list);
  }
  return list;
}
/** Smallest shift (in `step` px, at most `max` px away) that makes `ok` pass, or null. */
export function nudgeRect(r: Rect, ok: (c: Rect) => boolean, max: number, step = 2, axis: 'x' | 'y' | 'xy' = 'xy'): Rect | null {
  for (const [dx, dy] of nudgeOffsets(max, step, axis)) {
    const c = { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h };
    if (ok(c)) return c;
  }
  return null;
}

export interface LabelRequest<K> { key: K; anchor: Rect; w: number; h: number }
/**
 * Greedy label placer: in the given priority order, try below / above / right /
 * left of each anchor and keep the first spot inside `bounds` that overlaps no
 * already-placed rect and no exclusion rect. Accepted rects are pushed onto
 * `placed` (so later groups avoid them). Labels that fit nowhere are dropped.
 */
export function placeLabels<K>(reqs: ReadonlyArray<LabelRequest<K>>, placed: Rect[], exclusions: readonly Rect[], bounds: Rect, gap = 2): Map<K, Rect> {
  const out = new Map<K, Rect>();
  for (const { key, anchor: a, w, h } of reqs) {
    const cx = a.x + Math.round((a.w - w) / 2), cy = a.y + Math.round((a.h - h) / 2);
    const cands: Rect[] = [
      { x: cx, y: a.y + a.h + gap, w, h },
      { x: cx, y: a.y - gap - h, w, h },
      { x: a.x + a.w + gap, y: cy, w, h },
      { x: a.x - gap - w, y: cy, w, h },
    ];
    const hit = cands.find((c) => rectInside(c, bounds) && !placed.some((p) => rectsOverlap(p, c)) && !exclusions.some((e) => rectsOverlap(e, c)));
    if (hit) { out.set(key, hit); placed.push(hit); }
  }
  return out;
}

/** Where a ray from the safe rect's centre toward `target` leaves the rect
 *  (pulled in by `inset`), and which edge it leaves through. */
export function edgePoint(safe: Rect, target: Pt, inset: number): Pt & { dir: ChevronDir } {
  const cx = safe.x + safe.w / 2, cy = safe.y + safe.h / 2;
  const dx = target.x - cx, dy = target.y - cy;
  const hx = Math.max(0, safe.w / 2 - inset), hy = Math.max(0, safe.h / 2 - inset);
  const tx = dx ? hx / Math.abs(dx) : Infinity, ty = dy ? hy / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty, 1);
  const dir: ChevronDir = tx < ty ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
  return { x: cx + dx * t, y: cy + dy * t, dir };
}
