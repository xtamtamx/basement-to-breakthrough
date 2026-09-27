/**
 * PixelCityMap - cozy SNES top-down TOWN renderer for the city overview.
 *
 * A street grid (dirt streets + a cobble town square) with COMPLETE SNES
 * buildings packed in rows along the streets — reads as a town, not buildings
 * on a lawn. Real pixel-art sprites (houses-sprite-sheet buildings, grasslands
 * trees; rects verified by bbox detection) composited over a procedural ground
 * in one per-city palette. Pinch / wheel / button ZOOM. The static world bakes
 * once to an offscreen canvas; only townsfolk + buildings + show crowds redraw.
 * Wayfinding (plates, names, district labels, off-screen chevrons) is a
 * screen-space overlay drawn after the post-FX — geometry lives in mapMarkers.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useGameStore } from '@stores/gameStore';
import { useUiHandoff } from '@stores/uiHandoffStore';
import { haptics } from '@utils/mobile';
import { soundManager } from '@/game/audio/SoundManager';
import { CityThemeKey, District, Venue, VenueType } from '@game/types';
import {
  AtlasSprite,
  BUILDINGS,
  BuildingKey,
  PROPS,
  SheetName,
  TERRAIN,
  TILE,
  loadAllSheets,
} from './townAtlas';
import { GENERATED_SPRITES } from './generatedAtlas';
import { MapFXLayer, type SurgePoint } from '@components/effects/MapFXLayer';
import { PixelIcon, getPixelGlyph } from '@components/ui/PixelIcon';
import { MapCompositor } from '@components/effects/MapCompositor';
import { useFxQuality } from '@utils/fxQuality';
import { getCityShops, CityShop, ShopKind } from '@game/world/cityShops';
import { getCityLandmarks, metaProgressValue, CityLandmark, LandmarkKind } from '@game/world/landmarks';
import { unlockedVenues } from '@game/world/venueProgression';
import { metaProgressionManager } from '@game/mechanics/MetaProgressionManager';
import { dayJobSystem } from '@game/mechanics/DayJobSystem';
import { runManager } from '@game/mechanics/RunManager';
import {
  CHEVRON_ROWS, type ChevronDir, LANDMARK_GLYPH, type Rect, SHOP_GLYPH, SPR, type TapLayout, type TapTarget, VENUE_GLYPH, type VenueShowState,
  drawPixelGlyph, edgePoint, fitGlyph, intersectRect, nudgeRect, placeLabels, plateAnchor, rectContains, rectInside,
  rectsOverlap, resolveTap, shortVenueName, spriteRectWorld, venueShowStates,
} from './mapMarkers';

interface PixelCityMapProps {
  onDistrictClick?: (district: District) => void;
  onVenueClick?: (venue: Venue) => void;
  onShopClick?: (shop: CityShop) => void;
  onLandmarkClick?: (landmark: CityLandmark) => void;
  /** Skip the per-frame render (depth sort + walker sim + bloom) while a blocking
   *  modal covers the map — no point burning the frame budget on hidden pixels. */
  paused?: boolean;
}

// --- Map ink (wayfinding overlay) -------------------------------------------
// Mirrors the snes.css BASE neon tokens (--snes-magenta / cyan / gold / red /
// ink). Deliberately NOT data-skin driven: the balanced skin's marker inks
// (#ac3423 / #285974 / #8a6012) would drop glyph contrast on the dark plate to
// about 2:1. One block, so a future skin decision is a one-place change.
const MAP_INK = {
  venue: '#f72585',
  commerce: '#4cc9f0',
  civic: '#ffd23f',
  landmark: { diy: '#ffd23f', corporate: '#ff5c57', history: '#ffffff' } as Record<CityLandmark['alignment'], string>,
  muted: '#6f6796', // border of an establishment with no openings
  dim: '#b9b3d6', // its glyph
  ink: '#ffffff',
  pip: '#ffd23f', // booked-calendar / hiring-briefcase badges
  plate: 'rgba(10, 10, 14, 0.85)',
  label: 'rgba(10, 10, 14, 0.82)',
} as const;
// Proper names are Inter (like band names); district labels keep the chip face.
const TAG_FONT = '700 11px Inter, system-ui, sans-serif';
const DISTRICT_FONT = '11px "Press Start 2P", ui-monospace, monospace';

// --- Post-FX ----------------------------------------------------------------
// Neon bloom: downsample factor (higher = softer/cheaper), additive mix amount,
// and a master toggle (perf escape hatch for low-end devices).
const BLOOM_ON = true;
const BLOOM_SCALE = 3;
// Subtle daytime glow only. The map is a BRIGHT cozy town, not a neon-night city —
// a strong additive bloom over bright grass/pavement hazes the whole scene out
// ("washed out"). Keep it low + use a tight bright-pass (scene^4) so only real
// lights/neon signs glow.
const BLOOM_STRENGTH = 0.34;

// --- World layout (in 16px tiles) -------------------------------------------
const WORLD_W = 60;
const WORLD_H = 46;
const ROAD_X = 30; // main vertical road (road 30,31; sidewalks 29,32)
const ROAD_Y = 27; // main horizontal road (road 27,28; sidewalks 26,29)
const PLAZA_R = 4; // roundabout footprint radius (tiles) around the crossroads

// Each street is a paved CORRIDOR: 1-tile flagstone sidewalk | 2-tile dirt road
// | 1-tile sidewalk. Townsfolk walk the sidewalks; the road centre is for looks.
// Spacing is deliberately IRREGULAR (varied gaps, not a uniform 12-tile grid) so
// the town reads hand-built, not graph paper. The central crossroads stays at
// ROAD_X/ROAD_Y; only the side streets shift, so the plaza + quarters + all
// venue/shop/landmark placement (which is plaza-relative, not grid-indexed) hold.
const STREET_V = [5, 19, ROAD_X, 43]; // gaps: 14 · 11 · 13 · 17
const STREET_H = [4, 17, ROAD_Y, 39]; // gaps: 13 · 10 · 12 · 7

const ZOOM_MIN = 1.3;
const ZOOM_MAX = 5;
const ZOOM_DEFAULT = 1.5;

const roadColSet = new Set<number>();
STREET_V.forEach((s) => { roadColSet.add(s); roadColSet.add(s + 1); });
const roadRowSet = new Set<number>();
STREET_H.forEach((s) => { roadRowSet.add(s); roadRowSet.add(s + 1); });
const swColSet = new Set<number>();
STREET_V.forEach((s) => { swColSet.add(s - 1); swColSet.add(s + 2); });
const swRowSet = new Set<number>();
STREET_H.forEach((s) => { swRowSet.add(s - 1); swRowSet.add(s + 2); });
const isRoad = (tx: number, ty: number) => roadColSet.has(tx) || roadRowSet.has(ty);
const isSidewalk = (tx: number, ty: number) => !isRoad(tx, ty) && (swColSet.has(tx) || swRowSet.has(ty));
const isStreet = (tx: number, ty: number) => isRoad(tx, ty) || isSidewalk(tx, ty); // whole corridor

function inPlaza(tx: number, ty: number): boolean {
  return Math.abs(tx - (ROAD_X + 0.5)) <= PLAZA_R && Math.abs(ty - (ROAD_Y + 0.5)) <= PLAZA_R;
}

// Central roundabout garden island (the decorative tree sits on it) plus the two
// benches + four lamps flanking it N/S. These are scenery, NOT pedestrian space —
// they're carved out of the walkable plaza so townsfolk circle the roundabout
// instead of strolling straight through the tree and the benches.
const ISLAND_X0 = 29, ISLAND_Y0 = 26, ISLAND_W = 4, ISLAND_H = 4;
function isPlazaScenery(tx: number, ty: number): boolean {
  if (tx >= ISLAND_X0 && tx < ISLAND_X0 + ISLAND_W && ty >= ISLAND_Y0 && ty < ISLAND_Y0 + ISLAND_H) return true; // garden island
  const flankRow = ty === ISLAND_Y0 - 1 || ty === ISLAND_Y0 + ISLAND_H; // the lamp/bench row N & S of the island
  const flankCol = tx === ISLAND_X0 - 1 || tx === ISLAND_X0 + ISLAND_W || tx === ISLAND_X0 + ISLAND_W / 2; // lamp cols + bench col
  return flankRow && flankCol;
}

interface TreePalette { bark: string; barkDark: string; leafDark: string; leaf: string; leafLight: string }
// Per-locale coastline character: a warm sand BEACH, a working wooden HARBOR
// wharf, a muddy RIVER bank, or landlocked NONE. Keeps Detroit off the ocean
// and gives Boston/Seattle/Brooklyn docks instead of a sunbathing beach.
type ShoreKind = 'none' | 'beach' | 'harbor' | 'river';
interface MapTheme {
  grass: string[]; grassBlade: string; grassShade: string;
  path: string; pathLight: string; pathSpeck: string; pathDark: string;
  cobble: string; cobbleLight: string; cobbleDark: string; cobbleGrout: string;
  soil: string; soilDark: string; gardenFlowers: string[]; wildFlowers: string[];
  tree: TreePalette; roofMix: BuildingKey[]; void: string;
  streetPaved: boolean; // cobblestone streets (urban) vs dirt
  shore: ShoreKind; // how the south-edge coast reads per locale (see ShoreKind)
  water: string; waterLight: string; waterDark: string; sand: string;
  dock: string; dockLight: string; dockDark: string; // wharf decking for shore: 'harbor'
  tint: string; // per-city wash over the real terrain tiles (rgba)
}

// Strong Island (home) — warm suburban green; the shared base every other
// city's palette derives from via mkTheme(overrides).
const baseTheme: MapTheme = {
  grass: ['#57933f', '#66a54c', '#77b65a', '#8ac66a'], grassBlade: '#9ad277', grassShade: '#3f7232',
  path: '#c79a5e', pathLight: '#d8ac6e', pathSpeck: '#a8814c', pathDark: '#a07843',
  cobble: '#c8ccd2', cobbleLight: '#dfe3e8', cobbleDark: '#9aa0aa', cobbleGrout: '#6f7480',
  soil: '#7a4d2d', soilDark: '#5f3c23',
  gardenFlowers: ['#ef5a8a', '#f4cf4f', '#ffffff', '#b072e0', '#ff8c4d'], wildFlowers: ['#f4d04f', '#ffffff', '#ef6f9c', '#9c7be0'],
  tree: { bark: '#6e4a2c', barkDark: '#4f3419', leafDark: '#2f7a38', leaf: '#46974c', leafLight: '#69bb60' },
  roofMix: ['tudor', 'cottage', 'townhouse', 'stone', 'manor', 'shopAwning', 'tudor', 'cottage'], void: '#21331f',
  streetPaved: false, shore: 'none', water: '#3f9bd6', waterLight: '#62b6e6', waterDark: '#2a7cb4', sand: '#e6d3a0',
  dock: '#6b4f34', dockLight: '#8a6743', dockDark: '#4a3520',
  tint: 'rgba(255,236,182,0.02)',
};
const mkTheme = (o: Partial<MapTheme>): MapTheme => ({ ...baseTheme, ...o });

// Per-city neon accent palettes for the Pixi mote overlay — each town's
// "scene energy" drifts in its own colours (newangeles magenta-purple, atlando
// candy-tropical, chicaustin gold, etc.) so the atmosphere reads per-place.
const CITY_ACCENTS: Record<CityThemeKey, number[]> = {
  home: [0xf72585, 0x4cc9f0, 0xffd23f, 0x3ad17e],
  bostland: [0x4cc9f0, 0xc4632e, 0xffd23f, 0x5a86a0],
  detroleans: [0xffd23f, 0xc49a4a, 0xff5c57, 0x6e9460],
  nasheattle: [0x4cc9f0, 0x447059, 0xb9b3d6, 0x557480],
  chicaustin: [0xffd23f, 0xa4bb52, 0xff8c4d, 0x54acc4],
  atlando: [0xff5ab0, 0x7ad0e6, 0xffd23f, 0x3ad17e],
  santampa: [0x4a814c, 0x6a8a4e, 0x4cc9f0, 0xb9b3d6],
  newangeles: [0xf72585, 0xc77dff, 0x4cc9f0, 0xffd23f],
};

// Each tour city gets a bespoke palette + terrain so it reads as its own place.
const THEMES: Record<CityThemeKey, MapTheme> = {
  home: baseTheme,
  // Boston × Portland — cool New England maritime, evergreen w/ autumn-orange tips, harbour.
  bostland: mkTheme({
    grass: ['#5a8a5e', '#4d7c54', '#41704a', '#355e3d'], grassBlade: '#7aa86c', grassShade: '#2a4d32',
    tree: { bark: '#6b4a2e', barkDark: '#48301a', leafDark: '#23533a', leaf: '#2f7048', leafLight: '#c4632e' },
    void: '#1a2630', water: '#39627a', waterLight: '#5a86a0', waterDark: '#284959', sand: '#cdbd9a',
    tint: 'rgba(108,134,158,0.13)', shore: 'harbor', streetPaved: true,
  }),
  // Detroit × New Orleans — muddy industrial olive, brass-warm wash, murky river.
  detroleans: mkTheme({
    grass: ['#779a73', '#668a66', '#577a5a', '#4a6b4e'], grassBlade: '#8aab7e', grassShade: '#384f3a',
    tree: { bark: '#6a5236', barkDark: '#473521', leafDark: '#2c5238', leaf: '#46714a', leafLight: '#6e9460' },
    void: '#1d2a1c', water: '#5a6e58', waterLight: '#76896c', waterDark: '#44543f', sand: '#9a8a64',
    tint: 'rgba(196,150,74,0.13)', shore: 'river', streetPaved: true,
  }),
  // Nashville × Seattle — rainy overcast grey-green, wet dark evergreen, Puget Sound piers.
  nasheattle: mkTheme({
    grass: ['#5f7d6a', '#52715f', '#456354', '#384f44'], grassBlade: '#6e8c79', grassShade: '#2c3e36',
    tree: { bark: '#4a3a2e', barkDark: '#332720', leafDark: '#1f3a30', leaf: '#2e5343', leafLight: '#447059' },
    void: '#1b2723', water: '#3a5560', waterLight: '#557480', waterDark: '#283d46', sand: '#9aa096',
    tint: 'rgba(118,134,150,0.16)', shore: 'harbor', streetPaved: false,
  }),
  // Chicago × Austin — golden prairie, big warm sky, Lake Michigan, paved urban core.
  chicaustin: mkTheme({
    grass: ['#8a9a3c', '#79892f', '#687726', '#56641e'], grassBlade: '#a8b84f', grassShade: '#454f16',
    tree: { bark: '#6f4a26', barkDark: '#4d3217', leafDark: '#5a7a2c', leaf: '#7c9a38', leafLight: '#a4bb52' },
    void: '#2a2410', water: '#2f8aa8', waterLight: '#54acc4', waterDark: '#1f6a86', sand: '#dcc486',
    tint: 'rgba(240,186,82,0.12)', shore: 'beach', streetPaved: true,
  }),
  // Atlanta × Orlando — bright tropical greens, candy-pink wash, beachy teal water.
  atlando: mkTheme({
    grass: ['#5fbf4a', '#74cf5a', '#8bdd6a', '#a3eb7c'], grassBlade: '#bcf590', grassShade: '#3f9636',
    tree: { bark: '#9a6a3c', barkDark: '#6e4724', leafDark: '#2f9a48', leaf: '#4fbf5e', leafLight: '#86e57f' },
    gardenFlowers: ['#ff5ab0', '#ffd23f', '#ffffff', '#7ad0e6', '#ff8c4d'],
    void: '#1a3a4a', water: '#22cbd6', waterLight: '#6fe6ec', waterDark: '#16a0b0', sand: '#f2e2b0',
    tint: 'rgba(255,138,196,0.12)', shore: 'beach', streetPaved: true,
  }),
  // Tampa × SF Bay — humid swamp, grey-green fog wash, murky gulf, dirt roads.
  santampa: mkTheme({
    grass: ['#4e6b3f', '#42603a', '#395433', '#2f482b'], grassBlade: '#6a8a4e', grassShade: '#243a22',
    tree: { bark: '#4a3a26', barkDark: '#31261a', leafDark: '#1f3f2a', leaf: '#2f5e3a', leafLight: '#4a814c' },
    void: '#16241c', water: '#2f6a5e', waterLight: '#4a8c7c', waterDark: '#1f4d44', sand: '#9aa07a',
    tint: 'rgba(110,134,118,0.15)', shore: 'beach', streetPaved: false,
  }),
  // NYC × LA — cool concrete megacity, neon magenta-purple wash, harbour docks, paved.
  newangeles: mkTheme({
    grass: ['#4a8f6e', '#3f7d62', '#346b55', '#295748'], grassBlade: '#5fa67e', grassShade: '#21443a',
    cobble: '#a8a6b0', cobbleLight: '#c0bec8', cobbleDark: '#88868f', cobbleGrout: '#54525c',
    tree: { bark: '#5a4763', barkDark: '#3a2c42', leafDark: '#2a6b58', leaf: '#3d8a6c', leafLight: '#5cab7e' },
    void: '#1a1226', water: '#2f8fb0', waterLight: '#54b4cf', waterDark: '#1e6a8a', sand: '#b8b0c4',
    tint: 'rgba(196,72,210,0.13)', shore: 'harbor', streetPaved: true,
  }),
};

const VENUE_BUILDINGS: Partial<Record<VenueType, BuildingKey>> = {
  [VenueType.BASEMENT]: 'tudor', [VenueType.HOUSE_SHOW]: 'tudor', [VenueType.GARAGE]: 'tudor',
  [VenueType.DIY_SPACE]: 'shopAwning', [VenueType.DIVE_BAR]: 'greyShop', [VenueType.PUNK_CLUB]: 'redClub',
  [VenueType.METAL_VENUE]: 'darkHall', [VenueType.WAREHOUSE]: 'glassHall', [VenueType.UNDERGROUND]: 'darkHall',
  [VenueType.THEATER]: 'civic', [VenueType.CONCERT_HALL]: 'glassHall', [VenueType.ARENA]: 'modern',
  [VenueType.FESTIVAL_GROUNDS]: 'rotunda',
};

// Commerce uses the storefront sprites; civic buildings use the grander civic
// sprites (columned hall, glass market, rotunda) so they read as institutions.
const SHOP_BUILDINGS: Record<ShopKind, BuildingKey> = {
  [ShopKind.RECORD_STORE]: 'teal', [ShopKind.MUSIC_STORE]: 'teal', [ShopKind.INSTRUMENT_SHOP]: 'teal',
  [ShopKind.COFFEE_SHOP]: 'shopAwning', [ShopKind.THRIFT_STORE]: 'shopAwning',
  [ShopKind.BOOKSTORE]: 'greyShop', [ShopKind.CORNER_STORE]: 'greyShop', [ShopKind.CHAIN_STORE]: 'modern',
  [ShopKind.POLICE_STATION]: 'stone', [ShopKind.FIRE_STATION]: 'redClub', [ShopKind.HOSPITAL]: 'glassHall',
  [ShopKind.POST_OFFICE]: 'civic', [ShopKind.SCHOOL]: 'arch', [ShopKind.LIBRARY]: 'rotunda',
};

// Landmarks (Pillar B) use the grandest sprites so they read as monuments.
const LANDMARK_BUILDINGS: Record<LandmarkKind, BuildingKey> = {
  [LandmarkKind.RECORD_SHRINE]: 'redClub', [LandmarkKind.ALLAGES_HALL]: 'darkHall', [LandmarkKind.ZINE_ARCHIVE]: 'arch',
  [LandmarkKind.LABEL_HQ]: 'modern', [LandmarkKind.SPONSOR_ARENA]: 'glassHall', [LandmarkKind.BRAND_TOWER]: 'rotunda',
  [LandmarkKind.FOUNDERS_PLAQUE]: 'manor', [LandmarkKind.FIRST_STAGE]: 'redClub',
};

// District "anchors" — promote ONE building in a flavor-named quarter to a wide,
// distinct sprite so the name actually reads on the map. e.g. the home city's
// "The Strip Mall" quarter gets a big-box anchor fronting its parking lot,
// instead of a cluster of identical small storefronts.
const DISTRICT_ANCHORS: Partial<Record<CityThemeKey, Record<string, BuildingKey>>> = {
  home: { downtown: 'glassHall' }, // glass-arch market hall — reads as a mall
};

// CEIL (not round): the footprint must fully contain the drawn sprite, else the
// sprite spills past its reserved tiles and overlaps the neighbouring building.
const fpW = (s: AtlasSprite) => Math.max(1, Math.ceil((s.rect.w * SPR) / TILE));
const fpH = (s: AtlasSprite) => Math.max(1, Math.ceil((s.rect.h * SPR) / TILE));

// Hand-authored live-music PROP sprites (art/sprites/town → generated atlas).
// Drawn FOOT-anchored at scale 1 (crisp, no resample) as venue-adjacent dressing.
const gp = (name: keyof typeof GENERATED_SPRITES): AtlasSprite => ({ sheet: 'generated', rect: GENERATED_SPRITES[name] });
const TOWN_PROPS = {
  pa: gp('town_pa_speaker_stack'),
  amp: gp('town_floor_amp'),
  mic: gp('town_mic_stand'),
  roadCase: gp('town_road_case'),
  cable: gp('town_cable_coil'),
  lights: gp('town_string_lights'),
  crate: gp('town_crate_stack'),
  keg: gp('town_keg_cooler'),
  guitar: gp('town_guitar_case'),
  riser: gp('town_stage_riser'),
  flyer: gp('town_flyer_pole'),
  flyerB: gp('town_flyer_pole_b'),
  board: gp('town_sandwich_board'),
  poster: gp('town_poster_wall'),
} as const;
// Gear clusters around venues; paper/board dressing along street shoulders.
const VENUE_GEAR = [
  TOWN_PROPS.pa, TOWN_PROPS.amp, TOWN_PROPS.mic, TOWN_PROPS.roadCase, TOWN_PROPS.cable,
  TOWN_PROPS.lights, TOWN_PROPS.crate, TOWN_PROPS.keg, TOWN_PROPS.guitar, TOWN_PROPS.riser,
];
const STREET_DRESS = [TOWN_PROPS.flyer, TOWN_PROPS.flyerB, TOWN_PROPS.board, TOWN_PROPS.poster];

function hash2(x: number, y: number): number {
  // Math.imul keeps the multiplies in 32-bit; the old plain `*` overflowed JS
  // float precision for larger inputs and biased the output into [0, 0.5],
  // which silently disabled every hash gate above ~0.5 (bushes, flowers, props).
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
function valueNoise(x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2(x0, y0), n10 = hash2(x0 + 1, y0), n01 = hash2(x0, y0 + 1), n11 = hash2(x0 + 1, y0 + 1);
  const a = n00 + (n10 - n00) * sx;
  const b = n01 + (n11 - n01) * sx;
  return a + (b - a) * sy;
}

// --- Dual-grid terrain transitions (rounded SNES-style seams) ---------------
// Materials, low→high priority. Each higher material is painted over the lower
// with rounded edges so two terrains never meet on a straight grid line.
const M_SIDEWALK = 1, M_ROAD = 2, M_SAND = 3, M_WATER = 4, M_DOCK = 5;

// The display grid is offset half a tile from the logical grid; each display
// tile reads the 4 logical cell-centres at its corners (bits TL=1 TR=2 BL=4
// BR=8 → 16 cases). Corner cases use a quarter-disc (radius = TILE/2) so the
// boundary curves through tile interiors. dgPath = the filled material shape;
// dgContour = just the grass-facing boundary curve (for the bevelled kerb).
const HT = TILE / 2;
const PI = Math.PI;
function dgPath(ctx: CanvasRenderingContext2D, key: number, ox: number, oy: number): void {
  const pie = (cx: number, cy: number, a0: number, a1: number) => { ctx.moveTo(ox + cx, oy + cy); ctx.arc(ox + cx, oy + cy, HT, a0, a1); ctx.closePath(); };
  const rect = (x: number, y: number, w: number, h: number) => ctx.rect(ox + x, oy + y, w, h);
  switch (key) {
    case 1: pie(0, 0, 0, PI / 2); break;
    case 2: pie(TILE, 0, PI / 2, PI); break;
    case 4: pie(0, TILE, -PI / 2, 0); break;
    case 8: pie(TILE, TILE, PI, 1.5 * PI); break;
    case 3: rect(0, 0, TILE, HT); break;
    case 12: rect(0, HT, TILE, HT); break;
    case 5: rect(0, 0, HT, TILE); break;
    case 10: rect(HT, 0, HT, TILE); break;
    case 6: pie(TILE, 0, PI / 2, PI); pie(0, TILE, -PI / 2, 0); break;
    case 9: pie(0, 0, 0, PI / 2); pie(TILE, TILE, PI, 1.5 * PI); break;
    case 7: rect(0, 0, TILE, TILE); pie(TILE, TILE, PI, 1.5 * PI); break;
    case 11: rect(0, 0, TILE, TILE); pie(0, TILE, -PI / 2, 0); break;
    case 13: rect(0, 0, TILE, TILE); pie(TILE, 0, PI / 2, PI); break;
    case 14: rect(0, 0, TILE, TILE); pie(0, 0, 0, PI / 2); break;
    case 15: rect(0, 0, TILE, TILE); break;
  }
}
function dgContour(ctx: CanvasRenderingContext2D, key: number, ox: number, oy: number): void {
  const arc = (cx: number, cy: number, a0: number, a1: number) => { ctx.moveTo(ox + cx + HT * Math.cos(a0), oy + cy + HT * Math.sin(a0)); ctx.arc(ox + cx, oy + cy, HT, a0, a1); };
  const line = (x0: number, y0: number, x1: number, y1: number) => { ctx.moveTo(ox + x0, oy + y0); ctx.lineTo(ox + x1, oy + y1); };
  switch (key) {
    case 1: case 14: arc(0, 0, 0, PI / 2); break;
    case 2: case 13: arc(TILE, 0, PI / 2, PI); break;
    case 4: case 11: arc(0, TILE, -PI / 2, 0); break;
    case 8: case 7: arc(TILE, TILE, PI, 1.5 * PI); break;
    case 3: case 12: line(0, HT, TILE, HT); break;
    case 5: case 10: line(HT, 0, HT, TILE); break;
    case 6: arc(TILE, 0, PI / 2, PI); arc(0, TILE, -PI / 2, 0); break;
    case 9: arc(0, 0, 0, PI / 2); arc(TILE, TILE, PI, 1.5 * PI); break;
  }
}

interface Quarter { district: District; tx: number; ty: number; tw: number; th: number }
// lot = `${tx},${footRow}`, fixed when placeRow creates the building — a stable
// key for "this spot on the street" that survives re-spriting (foot row is kept).
interface PlacedBuilding { sprite: AtlasSprite; tx: number; ty: number; tw: number; th: number; lot: string; venue?: Venue; shop?: CityShop; landmark?: CityLandmark; district?: District; mallAnchor?: boolean }
interface PlacedTree { sprite: AtlasSprite; tx: number; ty: number; th: number }
interface PlacedProp { sprite: AtlasSprite; tx: number; ty: number } // ty = foot row
interface PlacedBench { tx: number; ty: number; faceUp: boolean }
type FurnitureKind = 'lamp' | 'trashCan' | 'hydrant' | 'mailbox';
interface PlacedFurniture { tx: number; ty: number; kind: FurnitureKind }
interface ParkingLot { tx: number; ty: number; tw: number; th: number }
interface TownPlan {
  quarters: Quarter[];
  buildings: PlacedBuilding[];
  trees: PlacedTree[];
  props: PlacedProp[];
  benches: PlacedBench[];
  furniture: PlacedFurniture[];
  paving: { tx: number; ty: number }[];
  parkingLots: ParkingLot[];
}

// Per-district building pools — each neighbourhood draws from a cohesive set so
// regions read distinctly (grey/slate = industrial, bright = arts, tall/grand =
// downtown, brick/stone = college) instead of the same houses everywhere.
const DISTRICT_POOLS: Record<string, BuildingKey[]> = {
  ARTS: ['redClub', 'teal', 'arch', 'shopAwning', 'manor', 'cottageTan'],
  DOWNTOWN: ['townhouse', 'glassHall', 'rotunda', 'tower', 'grandHall', 'modern', 'civic'],
  WAREHOUSE: ['modern', 'darkHall', 'glassHall', 'greyShop', 'tower', 'stone'],
  COLLEGE: ['stone', 'manor', 'tudor', 'lodge', 'civic', 'arch'],
  RESIDENTIAL: ['cottage', 'tudor', 'townhouse', 'stone', 'manor', 'cottageTan', 'lodge'],
};
// Quarter ids are stable across every city (eastside/downtown/industrial/university).
const DISTRICT_KIND: Record<string, keyof typeof DISTRICT_POOLS> = {
  eastside: 'ARTS', downtown: 'DOWNTOWN', industrial: 'WAREHOUSE', university: 'COLLEGE',
};
// Per-CITY building pools (by district id) so each town's architecture differs,
// not just its palette — New Angeles glass towers, Nasheattle timber, San Tampa
// dark swamp wood, etc. Cities not listed fall back to the generic DISTRICT_POOLS
// (home keeps the verified look that way).
const CITY_ARCHITECTURE: Partial<Record<CityThemeKey, Record<string, BuildingKey[]>>> = {
  // Home: the downtown quarter is literally named "The Strip Mall", so give it
  // low retail storefronts. DISTRICT_ANCHORS then promotes one of them to a wide
  // big-box anchor fronting the parking lot so it reads as a strip mall, not a
  // cluster of glass high-rises. Other home quarters fall through to DISTRICT_POOLS.
  home: {
    downtown: ['greyShop', 'shopAwning', 'teal', 'greyShop', 'modern', 'shopAwning'],
  },
  bostland: {
    eastside: ['redClub', 'arch', 'teal', 'shopAwning', 'townhouse', 'manor'],
    downtown: ['townhouse', 'stone', 'glassHall', 'tower', 'civic', 'rotunda'],
    industrial: ['darkHall', 'modern', 'greyShop', 'stone', 'glassHall', 'lodge'],
    university: ['stone', 'manor', 'tudor', 'arch', 'civic', 'lodge'],
  },
  detroleans: {
    eastside: ['redClub', 'teal', 'arch', 'shopAwning', 'manor'],
    downtown: ['townhouse', 'tower', 'glassHall', 'modern', 'grandHall', 'civic'],
    industrial: ['modern', 'darkHall', 'greyShop', 'tower', 'stone'],
    university: ['stone', 'manor', 'tudor', 'lodge', 'arch'],
  },
  nasheattle: {
    eastside: ['redClub', 'teal', 'arch', 'shopAwning', 'manor', 'cottageTan'],
    downtown: ['townhouse', 'glassHall', 'tower', 'grandHall', 'modern', 'civic'],
    industrial: ['darkHall', 'modern', 'greyShop', 'stone', 'tower', 'glassHall'],
    university: ['stone', 'manor', 'tudor', 'lodge', 'civic', 'arch'],
  },
  chicaustin: {
    eastside: ['redClub', 'shopAwning', 'arch', 'teal', 'townhouse'],
    downtown: ['modern', 'tower', 'glassHall', 'arch', 'greyShop', 'civic'],
    industrial: ['darkHall', 'greyShop', 'lodge', 'modern', 'townhouse'],
    university: ['stone', 'manor', 'arch', 'rotunda', 'grandHall'],
  },
  atlando: {
    eastside: ['redClub', 'arch', 'teal', 'shopAwning', 'townhouse'],
    downtown: ['tower', 'modern', 'glassHall', 'greyShop', 'rotunda'],
    industrial: ['modern', 'darkHall', 'greyShop', 'lodge'],
    university: ['stone', 'civic', 'rotunda', 'grandHall', 'manor'],
  },
  santampa: {
    eastside: ['redClub', 'darkHall', 'teal', 'shopAwning', 'arch', 'lodge'],
    downtown: ['tower', 'glassHall', 'modern', 'townhouse', 'rotunda', 'grandHall'],
    industrial: ['modern', 'darkHall', 'greyShop', 'tower', 'stone', 'glassHall'],
    university: ['stone', 'arch', 'manor', 'civic', 'tudor', 'lodge'],
  },
  newangeles: {
    eastside: ['redClub', 'teal', 'arch', 'shopAwning', 'townhouse', 'modern'],
    downtown: ['tower', 'glassHall', 'modern', 'rotunda', 'grandHall', 'civic'],
    industrial: ['modern', 'greyShop', 'darkHall', 'tower', 'glassHall', 'stone'],
    university: ['stone', 'arch', 'manor', 'civic', 'rotunda', 'townhouse'],
  },
};
const poolFor = (d: District, themeKey: CityThemeKey, fallback: BuildingKey[]): BuildingKey[] => {
  const cityPool = CITY_ARCHITECTURE[themeKey]?.[d.id];
  if (cityPool && cityPool.length) return cityPool;
  const kind = DISTRICT_KIND[d.id] ?? (d.type as keyof typeof DISTRICT_POOLS | undefined);
  return (kind && DISTRICT_POOLS[kind]) || fallback;
};

/** Establishment → lot seats from the previous plan ('v:' / 'l:' / 's:' + id,
 *  plus 'a:' + districtId for a district anchor). See planTown. */
type LotMemo = Map<string, string>;

function planTown(districts: District[], venues: Venue[], roofMix: BuildingKey[], diyPoints: number, landmarks: CityLandmark[], themeKey: CityThemeKey, lotMemo?: LotMemo): TownPlan {
  // Quarters (for signposts + click hit-testing) — the four grid regions.
  const quarters: Quarter[] = districts.slice(0, 4).map((district) => {
    const east = district.bounds.x >= 4;
    const south = district.bounds.y >= 4;
    return {
      district,
      tx: east ? ROAD_X + 2 : 2,
      ty: south ? ROAD_Y + 2 : 2,
      tw: east ? WORLD_W - ROAD_X - 4 : ROAD_X - 3,
      th: south ? WORLD_H - ROAD_Y - 4 : ROAD_Y - 3,
    };
  });
  const districtAt = (tx: number, ty: number): District => {
    const east = tx >= ROAD_X;
    const south = ty >= ROAD_Y;
    return (
      districts.find((d) => (d.bounds.x >= 4) === east && (d.bounds.y >= 4) === south) ??
      districts[0]
    );
  };

  const buildings: PlacedBuilding[] = [];
  const trees: PlacedTree[] = [];
  const paving: { tx: number; ty: number }[] = [];
  const occ = (tx: number, ty: number) => isStreet(tx, ty) || inPlaza(tx, ty);
  const bocc = new Set<string>();
  const markB = (b: PlacedBuilding) => {
    for (let r = b.ty; r < b.ty + b.th; r++) for (let c = b.tx; c < b.tx + b.tw; c++) bocc.add(`${c},${r}`);
  };
  const fits = (tx: number, ty: number, tw: number, th: number) => {
    if (tx < 2 || tx + tw > WORLD_W - 2 || ty < 1 || ty + th > WORLD_H - 1) return false;
    for (let r = ty; r < ty + th; r++) for (let c = tx; c < tx + tw; c++) if (occ(c, r) || bocc.has(`${c},${r}`)) return false;
    return true;
  };

  // Pack a row of buildings along a street. mode 'bottom' = north side (feet at
  // the street, fronts facing it); 'top' = south side (roofs toward the street)
  // so both sides of every street are lined → dense blocks.
  const placeRow = (anchor: number, mode: 'bottom' | 'top') => {
    // Start each row at a varied offset so buildings DON'T line up in perfect
    // columns across rows (the biggest "graph paper" tell after the grid itself).
    let tx = 3 + ((Math.abs(anchor) * 2) % 5);
    while (tx < WORLD_W - 4) {
      const pool = poolFor(districtAt(tx, anchor), themeKey, roofMix);
      const key = pool[Math.floor(hash2(tx * 7, anchor * 17) * 997) % pool.length];
      const sprite = BUILDINGS[key];
      const tw = fpW(sprite);
      const th = fpH(sprite);
      const ty = mode === 'bottom' ? anchor - th + 1 : anchor;
      if (!fits(tx, ty, tw, th)) { tx++; continue; }
      if (hash2(tx * 13, anchor * 31) < 0.1) {
        trees.push({ sprite: PROPS.tree, tx, ty: Math.max(0, ty), th: fpH(PROPS.tree) });
        tx += 3;
        continue;
      }
      const b: PlacedBuilding = { sprite, tx, ty, tw, th, lot: `${tx},${ty + th}`, district: districtAt(tx + (tw >> 1), ty + th) };
      buildings.push(b);
      markB(b);
      if (mode === 'bottom') paving.push({ tx: tx + Math.floor(tw / 2), ty: anchor + 1 });
      // Vary the gap to the next building — usually 1 tile, sometimes a wider
      // yard/vacant lot — so blocks aren't an evenly-packed wall of facades.
      tx += tw + 1 + (hash2(tx * 3 + 1, anchor * 5 + 2) < 0.28 ? 1 + Math.floor(hash2(tx, anchor) * 2) : 0);
    }
  };
  // Reserve a parking lot fronting a central street in each quarter BEFORE
  // packing buildings, so they flow around it (open-area scans never fit a lot).
  const parkingLots: ParkingLot[] = [];
  quarters.forEach((q) => {
    const cyTile = q.ty + q.th / 2;
    const sy = STREET_H.filter((s) => s > q.ty + 2 && s < q.ty + q.th - 2)
      .sort((a, b) => Math.abs(a - cyTile) - Math.abs(b - cyTile))[0] ?? STREET_H[0];
    const lw = 5, lh = 3, ty0 = Math.max(1, sy - 2 - lh + 1);
    const clashes = (x: number) => {
      for (let c = x; c < x + lw; c++) for (let r = ty0; r < ty0 + lh; r++) if (isStreet(c, r) || inPlaza(c, r) || bocc.has(`${c},${r}`)) return true;
      return false;
    };
    let tx0 = q.tx + 2;
    while (tx0 < q.tx + q.tw - lw - 1 && clashes(tx0)) tx0++;
    if (clashes(tx0)) return;
    for (let r = ty0; r < ty0 + lh; r++) for (let c = tx0; c < tx0 + lw; c++) bocc.add(`${c},${r}`);
    parkingLots.push({ tx: tx0, ty: ty0, tw: lw, th: lh });
  });

  for (const sy of STREET_H) {
    if (sy - 2 >= 2) placeRow(sy - 2, 'bottom'); // north row, behind the north sidewalk
    if (sy + 3 < WORLD_H - 4) placeRow(sy + 3, 'top'); // south row, behind the south sidewalk
  }

  // Assign venues, then landmarks (Pillar B monuments), then shops (commerce /
  // day-job sources) to the buildings nearest the town square in their
  // district, re-spriting each so it reads as what it is. The building keeps its
  // foot row, so it stays on the same street frontage.
  //
  // Lot stability: with a lotMemo from the previous plan, everything already on
  // the map is re-seated on ITS lot first, so a newly unlocked venue takes a free
  // lot instead of reshuffling the street (and the facades with it). Only a
  // venue/landmark with nowhere to go bumps the newest-emerged shop in its
  // district. An EMPTY memo reproduces the plain nearest-to-plaza plan exactly.
  const cx = ROAD_X + 1;
  const cy = ROAD_Y + 1;
  const plazaDist = (b: PlacedBuilding) => Math.hypot(b.tx - cx, b.ty - cy);
  const resprite = (b: PlacedBuilding, sprite: AtlasSprite) => {
    b.sprite = sprite;
    const nw = fpW(sprite), nh = fpH(sprite);
    b.ty = b.ty + b.th - nh; // keep the same foot row
    b.tw = nw;
    b.th = nh;
  };
  const isFree = (b: PlacedBuilding) => !b.venue && !b.shop && !b.landmark;
  const byLot = new Map(buildings.map((b) => [b.lot, b]));
  // Lots a memoized district anchor holds: newcomers skip them while any other
  // lot is free, so the strip-mall big-box doesn't hop on every unlock.
  const anchorLots = new Set<string>();
  lotMemo?.forEach((lot, key) => { if (key.startsWith('a:')) anchorLots.add(lot); });
  const nearestFree = (districtId?: string) => {
    const cands = buildings.filter((b) => isFree(b) && b.district?.id === districtId).sort((a, z) => plazaDist(a) - plazaDist(z));
    return cands.find((b) => !anchorLots.has(b.lot)) ?? cands[0];
  };
  interface Est { key: string; districtId?: string; seat: (b: PlacedBuilding) => void }
  const venueEsts: Est[] = venues.map((v) => ({
    key: `v:${v.id}`, districtId: v.location?.id,
    seat: (b) => { b.venue = v; resprite(b, BUILDINGS[VENUE_BUILDINGS[v.type] ?? 'cottage']); },
  }));
  const landmarkEsts: Est[] = landmarks.map((lm) => ({
    key: `l:${lm.id}`, districtId: lm.districtId,
    seat: (b) => { b.landmark = lm; resprite(b, BUILDINGS[LANDMARK_BUILDINGS[lm.kind]]); },
  }));
  const shops = getCityShops(districts, { diyPoints, cityId: themeKey });
  const shopEsts: Est[] = shops.map((shop) => ({
    key: `s:${shop.id}`, districtId: shop.districtId,
    seat: (b) => { b.shop = shop; resprite(b, BUILDINGS[SHOP_BUILDINGS[shop.kind]]); },
  }));
  const tiers = [venueEsts, landmarkEsts, shopEsts];
  const seated = new Set<string>();
  // Pass 1 — everything the memo remembers goes back on its own lot.
  if (lotMemo?.size) {
    for (const tier of tiers)
      for (const e of tier) {
        const lot = lotMemo.get(e.key);
        const b = lot ? byLot.get(lot) : undefined;
        if (b && isFree(b) && b.district?.id === e.districtId) { e.seat(b); seated.add(e.key); }
      }
  }
  // A venue (or landmark) that finds no free lot evicts the newest shop in its
  // district (a venue may evict a landmark if no shop is left); the evicted
  // shop re-tries in the shop pass below, or drops off the map as it did before.
  const evictFor = (e: Est, tier: Est[]): PlacedBuilding | undefined => {
    const held = buildings.filter((b) => b.district?.id === e.districtId);
    const newest = (list: PlacedBuilding[], rank: (b: PlacedBuilding) => number) => list.sort((a, z) => rank(z) - rank(a))[0];
    let b = newest(held.filter((bd) => bd.shop), (bd) => shops.indexOf(bd.shop!));
    if (b) { seated.delete(`s:${b.shop!.id}`); b.shop = undefined; return b; }
    if (tier !== venueEsts) return undefined;
    b = newest(held.filter((bd) => bd.landmark), (bd) => landmarks.indexOf(bd.landmark!));
    if (b) { seated.delete(`l:${b.landmark!.id}`); b.landmark = undefined; }
    return b;
  };
  // Pass 2 — newcomers take the nearest free lot, in the original order.
  for (const tier of tiers)
    for (const e of tier) {
      if (seated.has(e.key)) continue;
      const b = nearestFree(e.districtId) ?? (lotMemo?.size && tier !== shopEsts ? evictFor(e, tier) : undefined);
      if (!b) continue;
      e.seat(b);
      seated.add(e.key);
    }

  // District anchors: give a flavor-named quarter one wide landmark building so
  // its name reads (e.g. "The Strip Mall" gets a big-box). Runs LAST so it only
  // claims a building no venue/landmark/shop wanted — never hijacks them.
  const anchors = DISTRICT_ANCHORS[themeKey];
  if (anchors) {
    for (const [districtId, key] of Object.entries(anchors)) {
      const memoB = byLot.get(lotMemo?.get(`a:${districtId}`) ?? '');
      const b = memoB && isFree(memoB) && memoB.district?.id === districtId ? memoB : nearestFree(districtId);
      if (!b) continue;
      resprite(b, BUILDINGS[key]);
      b.mallAnchor = true; // gets a neon marquee so it reads as THE mall
      lotMemo?.set(`a:${districtId}`, b.lot);
    }
  }

  // Record this plan's seats for the next recompute.
  if (lotMemo) {
    for (const k of [...lotMemo.keys()]) if (!k.startsWith('a:')) lotMemo.delete(k);
    for (const b of buildings) {
      if (b.venue) lotMemo.set(`v:${b.venue.id}`, b.lot);
      if (b.landmark) lotMemo.set(`l:${b.landmark.id}`, b.lot);
      if (b.shop) lotMemo.set(`s:${b.shop.id}`, b.lot);
    }
  }

  // Street trees on the grass shoulder south of each street — IRREGULARLY spaced
  // (varied gaps, two sizes, occasional clusters + bare stretches) so the shoulder
  // reads planted-by-hand, not a stamped row every 5 tiles.
  const overlapsBuilding = (tx: number, ty: number) =>
    buildings.some((b) => tx >= b.tx - 1 && tx <= b.tx + b.tw && ty >= b.ty && ty <= b.ty + b.th);
  const freeFor = (tx: number, ty: number) => !(isStreet(tx, ty) || inPlaza(tx, ty) || overlapsBuilding(tx, ty));
  for (const sy of STREET_H) {
    const row = sy + 2;
    if (row >= WORLD_H - 3) continue;
    let tx = 4 + (Math.abs(sy) % 3);
    while (tx < WORLD_W - 3) {
      const hv = hash2(tx * 9 + 1, sy * 7 + 3);
      if (hv > 0.24 && freeFor(tx, row)) {
        const big = hv > 0.55;
        const sprite = big ? PROPS.treeB : PROPS.tree;
        trees.push({ sprite, tx, ty: row, th: fpH(sprite) });
        // a big tree sometimes gets a smaller buddy beside it → a little cluster
        if (big && hv > 0.74 && freeFor(tx + 1, row))
          trees.push({ sprite: PROPS.tree, tx: tx + 1, ty: row - (hv > 0.88 ? 1 : 0), th: fpH(PROPS.tree) });
      }
      tx += 3 + Math.floor(hash2(tx * 5, sy * 3) * 4); // step 3–6
    }
  }

  // Live-music PROP dressing: gear clusters hug each venue's frontage, and a few
  // flyer poles / sandwich boards line the street shoulders — so the scene
  // clutter concentrates where shows happen and the rest of town stays cozy.
  const props: PlacedProp[] = [];
  const propOcc = new Set<string>(trees.map((t) => `${t.tx},${t.ty}`));
  const propFree = (tx: number, ty: number) =>
    tx > 1 && ty > 1 && tx < WORLD_W - 2 && ty < WORLD_H - 2 && freeFor(tx, ty) && !propOcc.has(`${tx},${ty}`);
  const placeProp = (sprite: AtlasSprite, tx: number, ty: number) => {
    props.push({ sprite, tx, ty });
    propOcc.add(`${tx},${ty}`);
    propOcc.add(`${tx + 1},${ty}`); // reserve a little elbow room
  };
  // venue gear: 2–3 pieces on the nearest free grass around each venue foot
  // (venues sit at the dense square, so search a small box, not just the ring).
  for (const b of buildings) {
    if (!b.venue) continue;
    const cx = b.tx + b.tw / 2;
    const fy = b.ty + b.th;
    const cands: [number, number, number][] = [];
    for (let dy = -2; dy <= 4; dy++)
      for (let dx = -3; dx <= b.tw + 2; dx++) {
        const tx = b.tx + dx;
        const ty = fy + dy;
        if (propFree(tx, ty)) cands.push([tx, ty, Math.hypot(tx + 0.5 - cx, ty + 0.5 - fy)]);
      }
    cands.sort((a, z) => a[2] - z[2]);
    const want = 2 + Math.floor(hash2(b.tx * 7, b.ty * 5) * 2); // 2–3
    let placed = 0;
    for (const [tx, ty] of cands) {
      if (placed >= want) break;
      // per-venue seed + placed*2 so a venue gets a VARIED cluster, not dupes
      if (propFree(tx, ty)) { placeProp(VENUE_GEAR[(b.tx * 3 + b.ty + placed * 2) % VENUE_GEAR.length], tx, ty); placed++; }
    }
  }
  // street-shoulder paper: flyer poles + boards along the grass verge
  for (const sy of STREET_H) {
    const row = sy + 3;
    if (row >= WORLD_H - 3) continue;
    let tx = 6 + (Math.abs(sy * 3) % 6);
    while (tx < WORLD_W - 3) {
      const hv = hash2(tx * 17 + 3, sy * 13 + 1);
      if (hv > 0.66 && propFree(tx, row)) placeProp(STREET_DRESS[Math.floor(hv * 97) % STREET_DRESS.length], tx, row);
      tx += 5 + Math.floor(hash2(tx * 7, sy * 5) * 4);
    }
  }

  // Park benches — set BACK on the grass VERGE (the tile just beyond the 1-wide
  // sidewalk, on the building line), never on the sidewalk lane itself. A bench
  // in a 1-tile walkway would wall off the single-file path; on the verge it
  // drops into the gaps BETWEEN buildings (propFree = open grass only) and faces
  // the road across the walkway. Because the verge is off the pedestrian network
  // already, benches need NOT block any walkable tile — walkers stroll the clear
  // sidewalk in front and depth-sort past the bench correctly.
  const benches: PlacedBench[] = [];
  const benchAt = new Set<string>();
  const benchNear = (tx: number, ty: number) => {
    for (let dy = -3; dy <= 3; dy++) for (let dx = -5; dx <= 5; dx++) if (benchAt.has(`${tx + dx},${ty + dy}`)) return true;
    return false;
  };
  for (const sy of STREET_H) {
    // north verge (sy-2) faces DOWN toward the road below; south verge (sy+3) faces UP.
    for (const [vy, faceUp] of [[sy - 2, false], [sy + 3, true]] as const) {
      if (vy < 2 || vy >= WORLD_H - 2) continue;
      for (let tx = 3; tx < WORLD_W - 3; tx++) {
        if (!propFree(tx, vy)) continue; // open grass gap between buildings only
        if (hash2(tx * 23 + 5, vy * 19 + 11) < 0.55) continue; // sparse
        if (benchNear(tx, vy)) continue;
        benches.push({ tx, ty: vy, faceUp });
        benchAt.add(`${tx},${vy}`);
      }
    }
  }

  // Street furniture (lamps / trash cans / hydrants / mailboxes) — SAME rule as
  // benches: on the grass VERGE beside every street (both the H-street rows and
  // the V-street columns), never on the 1-tile sidewalk lane, dropping into the
  // gaps between buildings. So no walker ever clips through a lamp or hydrant;
  // they depth-sort with the townsfolk at draw time.
  const furniture: PlacedFurniture[] = [];
  const furnAt = new Set<string>(benches.map((b) => `${b.tx},${b.ty}`));
  const furnNear = (tx: number, ty: number) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (furnAt.has(`${tx + dx},${ty + dy}`)) return true;
    return false;
  };
  const placeFurn = (tx: number, ty: number) => {
    if (!propFree(tx, ty) || furnNear(tx, ty)) return; // open grass gap, spaced out
    if (hash2(tx * 13 + 7, ty * 11 + 3) < 0.45) return; // sparse
    const t = Math.floor(hash2(tx * 17 + 9, ty * 5 + 1) * 100);
    const kind: FurnitureKind = t < 40 ? 'lamp' : t < 66 ? 'trashCan' : t < 88 ? 'hydrant' : 'mailbox';
    furniture.push({ tx, ty, kind });
    furnAt.add(`${tx},${ty}`);
  };
  for (const sy of STREET_H)
    for (const vy of [sy - 2, sy + 3])
      if (vy >= 2 && vy < WORLD_H - 2)
        for (let tx = 3; tx < WORLD_W - 3; tx++) placeFurn(tx, vy);
  for (const sx of STREET_V)
    for (const vx of [sx - 2, sx + 3])
      if (vx >= 2 && vx < WORLD_W - 2)
        for (let ty = 3; ty < WORLD_H - 3; ty++) placeFurn(vx, ty);

  return { quarters, buildings, trees, props, benches, furniture, paving, parkingLots };
}

// --- Wandering townsfolk -----------------------------------------------------
const WALKER_HAIR = ['#f72585', '#4cc9f0', '#7cf06a', '#ffd23f', '#b072e0', '#ff7a4d'];
const WALKER_SHIRT = ['#1f2430', '#2a2a35', '#3a2a3f', '#26303a', '#33283a'];
const WALKER_SKIN = ['#e0b58a', '#c98a5a', '#8a5a3a', '#f0c9a0'];
// Real townsfolk: a roster of Fantasy Dreamland characters (24x24 cells in a 96x96
// 4-dir x 4-frame walk sheet). Distinct, on-style picks; walkers cycle through them.
const WALKER_CHARS = ['001', '002', '004', '007', '009', '011', '012', '015', '016', '020', '022', '024'];
const CHAR_SRC = '/assets/sprites/characters';
const CHAR_CELL = 24;            // sheet cell size
const CHAR_DRAW = 30;            // on-map draw size (px) — visible, town-scaled
interface Walker { x: number; y: number; tx: number; ty: number; ptx: number; pty: number; ntx: number; nty: number; hair: string; shirt: string; skin: string; speed: number; phase: number; ci: number; dir: number }
function pickNextTile(w: Walker, walkable: Set<string>): void {
  const cands = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .map(([dx, dy]) => ({ tx: w.tx + dx, ty: w.ty + dy }))
    .filter((c) => walkable.has(`${c.tx},${c.ty}`));
  if (cands.length === 0) return;
  const fwd = cands.filter((c) => !(c.tx === w.ptx && c.ty === w.pty));
  const pool = fwd.length ? fwd : cands;
  // strongly prefer the sidewalk; only step onto the road to cross
  const sw = pool.filter((c) => isSidewalk(c.tx, c.ty));
  const finalPool = sw.length ? sw : pool;
  const next = finalPool[Math.floor(Math.random() * finalPool.length)];
  w.ptx = w.tx; w.pty = w.ty; w.ntx = next.tx; w.nty = next.ty;
}
function drawPerson(ctx: CanvasRenderingContext2D, w: Walker, imgs?: HTMLImageElement[]): void {
  const x = Math.round(w.x);
  const y = Math.round(w.y);
  // Real character sprite (once its sheet has loaded).
  const img = imgs && imgs[w.ci];
  if (img && img.complete && img.naturalWidth) {
    // soft contact shadow
    ctx.fillStyle = 'rgba(0,0,0,0.20)';
    ctx.beginPath();
    ctx.ellipse(x, y + 1, CHAR_DRAW * 0.22, CHAR_DRAW * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    // row = facing direction (down/left/right/up), col = walk frame from the cycle
    const row = w.dir & 3;
    const col = ((Math.floor(w.phase / 1.6) % 4) + 4) % 4;
    const prev = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, col * CHAR_CELL, row * CHAR_CELL, CHAR_CELL, CHAR_CELL,
      x - CHAR_DRAW / 2, y - CHAR_DRAW + 3, CHAR_DRAW, CHAR_DRAW);
    ctx.imageSmoothingEnabled = prev;
    return;
  }
  // Procedural fallback (rect person) until the sheet loads.
  const walk = Math.sin(w.phase);
  const bob = walk > 0 ? -1 : 0;
  const headTop = y - 9 + bob;
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(x, y + 1, 3.2, 1.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a2330';
  ctx.fillRect(x - 2 + (walk > 0 ? 1 : 0), y - 3, 1, 3);
  ctx.fillRect(x + 1 - (walk > 0 ? 1 : 0), y - 3, 1, 3);
  ctx.fillStyle = w.shirt;
  ctx.fillRect(x - 2, headTop + 3, 4, 4);
  ctx.fillStyle = w.skin;
  ctx.fillRect(x - 1, headTop, 3, 3);
  ctx.fillStyle = w.hair;
  ctx.fillRect(x - 1, headTop - 1, 3, 1);
  ctx.fillRect(x, headTop - 2, 1, 1);
}

// --- Per-frame object drawing (depth-sorted with walkers) -------------------
const VAN_COLORS = ['#b34a3a', '#3a6ab0', '#4a9a52', '#c9a13a', '#7a4ab0'];
const FLYER = ['#f4d04f', '#ef5a8a', '#4cc9f0', '#ffffff'];
type Sheets = Record<SheetName, HTMLImageElement>;

// Pre-downsample each sprite to its on-screen size ONCE, then blit it 1:1 so a
// building pixel == a terrain-tile pixel (same chunkiness). Drawing the full-res
// sprite scaled at paint time instead made buildings look higher-res than the
// 16px terrain ("terrain zoomed out compared to the houses").
const dsCache = new Map<string, HTMLCanvasElement>();
function getDS(img: HTMLImageElement, s: AtlasSprite, scale: number): HTMLCanvasElement {
  const w = Math.max(1, Math.round(s.rect.w * scale)), h = Math.max(1, Math.round(s.rect.h * scale));
  const key = `${s.sheet}:${s.rect.x},${s.rect.y},${s.rect.w},${s.rect.h}@${w}x${h}`;
  let cv = dsCache.get(key);
  if (!cv) {
    cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d')!;
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(img, s.rect.x, s.rect.y, s.rect.w, s.rect.h, 0, 0, w, h);
    dsCache.set(key, cv);
  }
  return cv;
}
function spriteBlit(ctx: CanvasRenderingContext2D, sheets: Sheets, s: AtlasSprite, footCx: number, footY: number, scale: number) {
  const ds = getDS(sheets[s.sheet], s, scale);
  ctx.drawImage(ds, Math.round(footCx - ds.width / 2), Math.round(footY - ds.height));
}
function drawVanM(ctx: CanvasRenderingContext2D, cx: number, foot: number, color: string) {
  cx = Math.round(cx); foot = Math.round(foot);
  ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.ellipse(cx, foot, 9, 1.6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = color; ctx.fillRect(cx - 9, foot - 8, 18, 7);
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(cx - 9, foot - 8, 18, 2);
  ctx.fillStyle = '#2a2a2a'; ctx.fillRect(cx - 9, foot - 2, 18, 1);
  ctx.fillStyle = '#bfe6f0'; ctx.fillRect(cx + 3, foot - 7, 5, 3);
  ctx.fillStyle = '#9fc8d8'; ctx.fillRect(cx - 6, foot - 7, 8, 3);
  ctx.fillStyle = '#15151a'; ctx.beginPath(); ctx.ellipse(cx - 6, foot - 1, 2, 2, 0, 0, Math.PI * 2); ctx.ellipse(cx + 5, foot - 1, 2, 2, 0, 0, Math.PI * 2); ctx.fill();
}
function drawAmpM(ctx: CanvasRenderingContext2D, x: number, foot: number) {
  x = Math.round(x); foot = Math.round(foot);
  ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.beginPath(); ctx.ellipse(x, foot, 4, 1.4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#15151a'; ctx.fillRect(x - 3, foot - 9, 7, 9);
  ctx.fillStyle = '#2a2a32'; ctx.fillRect(x - 2, foot - 8, 5, 4);
  ctx.fillStyle = '#3a3a44'; ctx.beginPath(); ctx.ellipse(x, foot - 6, 1.6, 1.6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#222'; ctx.fillRect(x - 2, foot - 3, 5, 2);
}
function drawBuildingObj(ctx: CanvasRenderingContext2D, sheets: Sheets, b: PlacedBuilding) {
  const footCx = (b.tx + b.tw / 2) * TILE, footY = (b.ty + b.th) * TILE;
  ctx.fillStyle = 'rgba(20,35,20,0.24)'; ctx.beginPath(); ctx.ellipse(footCx, footY - 2, (b.tw / 2) * TILE * 0.85, 4, 0, 0, Math.PI * 2); ctx.fill();
  spriteBlit(ctx, sheets, b.sprite, footCx, footY, SPR);
  if (hash2(b.tx * 9, b.ty * 7) > 0.66) {
    const side = hash2(b.tx, b.ty) > 0.5 ? 6 : -9;
    const fx = footCx + side, fy = footY - 9;
    ctx.fillStyle = FLYER[(b.tx + b.ty) % FLYER.length]; ctx.fillRect(fx, fy, 3, 4);
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(fx, fy, 3, 1);
  }
  if (b.mallAnchor) {
    // A neon marquee perched on the roof so the strip-mall anchor reads as THE
    // mall, not just a bigger building. Pure pixel fill, neon-punk SNES tone.
    const mw = Math.min(Math.max(20, b.tw * TILE - 10), 44);
    const mx = Math.round(footCx - mw / 2), my = b.ty * TILE + 3;
    ctx.fillStyle = 'rgba(247,37,133,0.22)'; ctx.fillRect(mx - 2, my - 2, mw + 4, 13); // glow
    ctx.fillStyle = '#1a0a14'; ctx.fillRect(mx, my, mw, 9); // sign body
    ctx.fillStyle = '#f72585'; ctx.fillRect(mx, my, mw, 2); // top neon bar
    ctx.fillStyle = '#4cc9f0'; ctx.fillRect(mx, my + 7, mw, 2); // bottom neon bar
    for (let i = 3; i < mw - 2; i += 4) { ctx.fillStyle = ((i >> 2) & 1) ? '#ffd23f' : '#ffffff'; ctx.fillRect(mx + i, my + 4, 1, 1); } // bulbs
  }
  if (b.venue) {
    // park the tour van on the nearest ROAD below the venue (never the sidewalk)
    const cxr = b.tx + (b.tw >> 1);
    let vy = -1;
    for (let r = b.ty + b.th; r <= b.ty + b.th + 3 && vy < 0; r++) if (isRoad(cxr, r)) vy = r;
    if (vy >= 0) drawVanM(ctx, footCx - 3, vy * TILE + 13, VAN_COLORS[(b.tx * 31 + b.ty * 17) % VAN_COLORS.length]);
    drawAmpM(ctx, footCx + (b.tw / 2) * TILE - 1, footY - 1);
  }
}
function drawTreeObj(ctx: CanvasRenderingContext2D, sheets: Sheets, t: PlacedTree) {
  spriteBlit(ctx, sheets, t.sprite, (t.tx + 1) * TILE, (t.ty + t.th) * TILE, SPR);
}
function drawPropObj(ctx: CanvasRenderingContext2D, sheets: Sheets, p: PlacedProp) {
  // scale 1 = crisp (no resample); sprite bakes its own ground shadow
  spriteBlit(ctx, sheets, p.sprite, (p.tx + 0.5) * TILE, (p.ty + 1) * TILE, 1);
}
// A little park bench, drawn PER-FRAME (depth-sorted) so townsfolk pass behind/in
// front of it correctly instead of clipping through a baked-in sprite. `faceUp`
// flips it to face the road it sits beside.
function drawBench(ctx: CanvasRenderingContext2D, x: number, y: number, faceUp: boolean) {
  const px = (px0: number, py0: number, w: number, h: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(Math.round(px0), Math.round(py0), w, h); };
  ctx.fillStyle = 'rgba(0,0,0,0.20)'; ctx.beginPath(); ctx.ellipse(Math.round(x), Math.round(y + 1), 8, 2, 0, 0, Math.PI * 2); ctx.fill();
  if (!faceUp) {
    px(x - 6, y - 2, 2, 3, '#4f3419'); px(x + 4, y - 2, 2, 3, '#4f3419'); // legs (front)
    px(x - 7, y - 5, 14, 3, '#8a6238'); px(x - 7, y - 5, 14, 1, '#a87a48'); // seat
    px(x - 7, y - 11, 14, 2, '#7a5530'); // backrest rail (back)
    px(x - 6, y - 9, 1, 4, '#6e4a2c'); px(x - 2, y - 9, 1, 4, '#6e4a2c');
    px(x + 2, y - 9, 1, 4, '#6e4a2c'); px(x + 5, y - 9, 1, 4, '#6e4a2c'); // slats
  } else {
    px(x - 7, y - 9, 14, 3, '#8a6238'); px(x - 7, y - 9, 14, 1, '#a87a48'); // seat (back)
    px(x - 6, y - 7, 1, 4, '#6e4a2c'); px(x - 2, y - 7, 1, 4, '#6e4a2c');
    px(x + 2, y - 7, 1, 4, '#6e4a2c'); px(x + 5, y - 7, 1, 4, '#6e4a2c'); // slats
    px(x - 7, y - 4, 14, 2, '#7a5530'); // backrest rail (front)
    px(x - 6, y - 3, 2, 2, '#4f3419'); px(x + 4, y - 3, 2, 2, '#4f3419'); // legs (back)
  }
}

// Street furniture — drawn PER-FRAME (depth-sorted) so townsfolk are occluded by
// anything standing in front of them, just like benches. Shared px/ell helpers
// keep the four little props terse. All sit on the grass verge (off the lane).
const fpx = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };
const fell = (ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, c: string) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(Math.round(x), Math.round(y), rx, ry, 0, 0, Math.PI * 2); ctx.fill(); };
function drawLampM(ctx: CanvasRenderingContext2D, x: number, y: number) {
  fell(ctx, x + 1, y + 1, 3, 1.4, 'rgba(20,30,18,0.25)');
  fpx(ctx, x, y - 12, 2, 12, '#2f271e');
  fpx(ctx, x - 1, y - 1, 4, 2, '#5a4a36');
  fell(ctx, x + 1, y - 13, 6, 6, 'rgba(255,227,154,0.22)');
  fpx(ctx, x - 1, y - 15, 4, 4, '#ffe39a');
}
function drawTrashCanM(ctx: CanvasRenderingContext2D, x: number, y: number) {
  fell(ctx, x, y + 1, 3, 1.2, 'rgba(0,0,0,0.2)');
  fpx(ctx, x - 3, y - 7, 6, 7, '#3a4a3a');
  fpx(ctx, x - 3, y - 8, 6, 2, '#2a352a');
  fpx(ctx, x - 1, y - 9, 2, 1, '#2a352a');
  fpx(ctx, x - 3, y - 7, 6, 1, '#586a55');
  fpx(ctx, x - 2, y - 5, 1, 4, 'rgba(255,255,255,0.08)');
}
function drawHydrantM(ctx: CanvasRenderingContext2D, x: number, y: number) {
  fell(ctx, x, y + 1, 2.4, 1, 'rgba(0,0,0,0.2)');
  fpx(ctx, x - 2, y - 6, 4, 6, '#c0392b');
  fpx(ctx, x - 2, y - 7, 4, 1, '#e05545');
  fpx(ctx, x - 3, y - 4, 1, 2, '#9a2b20'); fpx(ctx, x + 2, y - 4, 1, 2, '#9a2b20');
  fpx(ctx, x - 2, y - 6, 4, 1, 'rgba(255,255,255,0.18)');
}
function drawMailboxM(ctx: CanvasRenderingContext2D, x: number, y: number) {
  fell(ctx, x, y + 1, 2.4, 1, 'rgba(0,0,0,0.2)');
  fpx(ctx, x - 1, y - 6, 2, 6, '#2f271e');
  fpx(ctx, x - 3, y - 10, 6, 4, '#2a6ad0');
  fpx(ctx, x - 3, y - 10, 6, 1, '#4a8ae0');
  fpx(ctx, x + 3, y - 9, 1, 2, '#c0392b');
}
function drawFurnitureM(ctx: CanvasRenderingContext2D, f: PlacedFurniture) {
  const x = f.tx * TILE + 8, y = f.ty * TILE + 14;
  if (f.kind === 'lamp') drawLampM(ctx, x, y);
  else if (f.kind === 'trashCan') drawTrashCanM(ctx, x, y);
  else if (f.kind === 'hydrant') drawHydrantM(ctx, x, y);
  else drawMailboxM(ctx, x, y);
}

// --- Ground bake (terrain + streets + plaza + low props; NO buildings/trees) -
function buildGround(plan: TownPlan, sheets: Sheets, theme: MapTheme): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = WORLD_W * TILE;
  cv.height = WORLD_H * TILE;
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const px = (x: number, y: number, w: number, h: number, c: string) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const ell = (cx: number, cy: number, rx: number, ry: number, c: string) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); };
  const blitFoot = (s: AtlasSprite, footCx: number, footY: number, scale = SPR) => {
    const ds = getDS(sheets[s.sheet], s, scale);
    ctx.drawImage(ds, Math.round(footCx - ds.width / 2), Math.round(footY - ds.height));
  };

  // 16px tile → 16px world tile, 1:1 (crisp, no scaling)
  const tile = (s: AtlasSprite, tx: number, ty: number) =>
    ctx.drawImage(sheets[s.sheet], s.rect.x, s.rect.y, 16, 16, tx * TILE, ty * TILE, TILE, TILE);

  // 1. Grass ground — real seamless village grass tiles (variant by value-noise)
  for (let ty = 0; ty < WORLD_H; ty++)
    for (let tx = 0; tx < WORLD_W; tx++) {
      const n = valueNoise(tx / 5, ty / 5);
      tile(TERRAIN.grass[n < 0.5 ? 0 : 1], tx, ty);
      const x = tx * TILE, y = ty * TILE;
      // fine blade tufts at hashed positions (the variation lives in the 3 tile
      // variants + these blades, NOT a blocky tile-aligned tonal overlay).
      for (let k = 0; k < 4; k++) {
        const hk = hash2(tx * 7 + k * 31 + 5, ty * 11 + k * 17 + 3);
        if (hk > 0.62) px(x + (Math.floor(hk * 211) % 14) + 1, y + (Math.floor(hk * 307) % 13) + 1, 1, hk > 0.86 ? 2 : 1, hk > 0.93 ? theme.grassBlade : theme.grassShade);
      }
      const h = hash2(tx, ty);
      // occasional 3-blade clump for a bit of relief
      if (h > 0.9 && h <= 0.965) {
        const cx0 = x + 4 + (Math.floor(h * 90) % 7), cy0 = y + 9 + (Math.floor(h * 50) % 4);
        px(cx0, cy0, 1, 3, theme.grassShade); px(cx0 + 2, cy0 - 1, 1, 4, theme.grassShade); px(cx0 + 4, cy0, 1, 3, theme.grassShade); px(cx0 + 2, cy0 - 2, 1, 1, theme.grassBlade);
      }
      // wildflowers (small two-tone dots)
      if (h > 0.965) { const fc = theme.wildFlowers[Math.floor(h * 1000) % theme.wildFlowers.length]; px(x + 5, y + 7, 2, 2, fc); px(x + 5, y + 6, 1, 1, '#ffffff'); }
    }

  // 2. Logical terrain grid — the truth the dual-grid samples. Streets become a
  // SIDEWALK | ROAD | SIDEWALK corridor; the seaside south edge is SAND→WATER.
  const mat = new Uint8Array(WORLD_W * WORLD_H);
  const matAt = (tx: number, ty: number) => (tx >= 0 && ty >= 0 && tx < WORLD_W && ty < WORLD_H ? mat[ty * WORLD_W + tx] : 0);
  const setMat = (tx: number, ty: number, v: number) => { if (tx >= 0 && ty >= 0 && tx < WORLD_W && ty < WORLD_H) mat[ty * WORLD_W + tx] = v; };
  for (let ty = 0; ty < WORLD_H; ty++)
    for (let tx = 0; tx < WORLD_W; tx++) {
      if (isRoad(tx, ty)) setMat(tx, ty, M_ROAD);
      else if (isSidewalk(tx, ty)) setMat(tx, ty, M_SIDEWALK);
    }
  // South-edge coast, styled per locale (theme.shore). A beach or harbour gets a
  // 1-tile shore band (M_SAND = warm sand OR wharf decking, decided at paint) over
  // a 3-tile sea; a river is just the bank — water meets the land with no strip.
  if (theme.shore === 'beach' || theme.shore === 'harbor') {
    for (let tx = 0; tx < WORLD_W; tx++) setMat(tx, WORLD_H - 4, M_SAND);
    for (let ty = WORLD_H - 3; ty < WORLD_H; ty++)
      for (let tx = 0; tx < WORLD_W; tx++) setMat(tx, ty, M_WATER);
  } else if (theme.shore === 'river') {
    for (let ty = WORLD_H - 3; ty < WORLD_H; ty++)
      for (let tx = 0; tx < WORLD_W; tx++) setMat(tx, ty, M_WATER);
  }

  // Beach district: paint its quarter as sand, with ocean along the world-edge
  // sides it touches — so the south-shore quarter reads as a real coastline.
  const beachDist = plan.quarters.find((q) => q.district.isBeach)?.district;
  if (beachDist) {
    const east = beachDist.bounds.x >= 4;
    const south = beachDist.bounds.y >= 4;
    const x0 = east ? ROAD_X : 0, x1 = east ? WORLD_W : ROAD_X;
    const y0 = south ? ROAD_Y : 0, y1 = south ? WORLD_H : ROAD_Y;
    const built = new Set<string>();
    plan.buildings.forEach((b) => {
      for (let r = b.ty; r < b.ty + b.th; r++)
        for (let c = b.tx; c < b.tx + b.tw; c++) built.add(`${c},${r}`);
    });
    for (let ty = y0; ty < y1; ty++)
      for (let tx = x0; tx < x1; tx++) {
        if (isRoad(tx, ty) || isSidewalk(tx, ty)) continue; // keep the boardwalk streets
        const nearEdge =
          (east ? tx >= WORLD_W - 3 : tx < 3) ||
          (south ? ty >= WORLD_H - 3 : ty < 3);
        setMat(tx, ty, nearEdge && !built.has(`${tx},${ty}`) ? M_WATER : M_SAND);
      }
    // Lay a wood-plank promenade where the sand meets the surf — that's what makes
    // "The Boardwalk" an actual boardwalk and not just a beach. Any sand tile
    // touching water (not under a building) becomes decking.
    for (let ty = y0; ty < y1; ty++)
      for (let tx = x0; tx < x1; tx++) {
        if (matAt(tx, ty) !== M_SAND || built.has(`${tx},${ty}`)) continue;
        if (matAt(tx - 1, ty) === M_WATER || matAt(tx + 1, ty) === M_WATER ||
            matAt(tx, ty - 1) === M_WATER || matAt(tx, ty + 1) === M_WATER) {
          setMat(tx, ty, M_DOCK);
        }
      }
  }

  // Building front walks + venue driveways become sidewalk so they round & bevel
  // along with the corridor instead of being stamped squares.
  plan.buildings.forEach((b) => {
    const cxr = b.tx + (b.tw >> 1);
    const walk: number[] = [];
    let reached = false, roadR = -1;
    for (let r = b.ty + b.th; r <= b.ty + b.th + 3; r++) {
      if (inPlaza(cxr, r)) break;
      if (isRoad(cxr, r)) { reached = true; roadR = r; break; }
      if (isSidewalk(cxr, r)) { reached = true; break; }
      walk.push(r);
    }
    if (!reached) return;
    walk.forEach((r) => setMat(cxr, r, M_SIDEWALK));
    if (b.venue && roadR >= 0) for (let r = b.ty + b.th; r < roadR; r++) if (!inPlaza(cxr, r)) setMat(cxr, r, M_SIDEWALK);
  });

  // The town square = one paved SIDEWALK surface with a central grass garden
  // island, set in the mat grid so the dual-grid rounds + bevels its edges
  // seamlessly with the corridors (no hard plaza seam).
  for (let ty = ROAD_Y - 3; ty <= ROAD_Y + 4; ty++)
    for (let tx = ROAD_X - 3; tx <= ROAD_X + 4; tx++) {
      if (!inPlaza(tx, ty)) continue;
      const island = tx >= 29 && tx < 33 && ty >= 26 && ty < 30;
      setMat(tx, ty, island ? 0 : M_SIDEWALK);
    }

  // 2a. Dual-grid paint: each material drawn over the lower terrain with rounded
  // edges + a bevelled raised kerb (lit top, shadowed front face, cast shadow).
  const blit4 = (s: AtlasSprite, tx: number, ty: number) => { tile(s, tx, ty); tile(s, tx + 1, ty); tile(s, tx, ty + 1); tile(s, tx + 1, ty + 1); };
  interface LayerCfg { field: (tx: number, ty: number) => boolean; matTile?: AtlasSprite; fill?: string; rim: string; frontShadow: string; highSide?: 'material' | 'lower'; tint?: string; kerb?: boolean; varies?: boolean; planks?: boolean; plankLine?: string; plankSeam?: string }
  const paintLayer = (cfg: LayerCfg) => {
    const f = cfg.field;
    for (let ty = -1; ty < WORLD_H; ty++)
      for (let tx = -1; tx < WORLD_W; tx++) {
        const key = (f(tx, ty) ? 1 : 0) | (f(tx + 1, ty) ? 2 : 0) | (f(tx, ty + 1) ? 4 : 0) | (f(tx + 1, ty + 1) ? 8 : 0);
        if (key === 0) continue;
        const ox = tx * TILE + HT, oy = ty * TILE + HT;
        ctx.save();
        ctx.beginPath(); dgPath(ctx, key, ox, oy); ctx.clip('evenodd');
        if (cfg.fill) {
          // flat palette fill (clips cleanly to rounded edges — no cut-up tile grid)
          ctx.fillStyle = cfg.fill; ctx.fillRect(ox, oy, TILE, TILE);
          if (cfg.planks) {
            // wharf decking: vertical board joints + horizontal plank seams. Drawn
            // inside the clipped dual-grid shape, so the wood reads only on the dock.
            ctx.fillStyle = cfg.plankSeam ?? cfg.frontShadow;
            for (let bx = ox + 5; bx < ox + TILE; bx += 6) ctx.fillRect(bx, oy, 1, TILE);
            ctx.fillStyle = cfg.plankLine ?? cfg.rim;
            ctx.fillRect(ox, oy + 3, TILE, 1); ctx.fillRect(ox, oy + TILE - 4, TILE, 1);
          }
        } else if (cfg.matTile) {
          blit4(cfg.matTile, tx, ty);
        }
        if (cfg.tint) { ctx.fillStyle = cfg.tint; ctx.fillRect(ox, oy, TILE, TILE); }
        ctx.restore();
        if (key !== 15 && cfg.kerb) {
          const hiInside = cfg.highSide !== 'lower';
          // highlight along the high-side rim
          ctx.save(); ctx.beginPath();
          if (hiInside) dgPath(ctx, key, ox, oy); else { ctx.rect(ox, oy, TILE, TILE); dgPath(ctx, key, ox, oy); }
          ctx.clip('evenodd');
          ctx.beginPath(); dgContour(ctx, key, ox, oy); ctx.lineWidth = 2; ctx.strokeStyle = cfg.rim; ctx.stroke();
          ctx.restore();
          // cast shadow + dark front face on the low side
          ctx.save(); ctx.beginPath();
          if (hiInside) { ctx.rect(ox, oy, TILE, TILE); dgPath(ctx, key, ox, oy); } else dgPath(ctx, key, ox, oy);
          ctx.clip('evenodd');
          ctx.beginPath(); dgContour(ctx, key, ox, oy); ctx.lineWidth = 2.6; ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.stroke();
          ctx.beginPath(); dgContour(ctx, key, ox, oy); ctx.lineWidth = 1; ctx.strokeStyle = cfg.frontShadow; ctx.stroke();
          ctx.restore();
        }
      }
  };
  const isMat = (tx: number, ty: number, ...ms: number[]) => ms.includes(matAt(tx, ty));
  // sidewalk first (whole paved corridor + town square over grass), then road.
  // The plaza is part of the SIDEWALK field now, so its edges round + bevel like
  // the corridors and the garden island gets a rounded sidewalk surround.
  paintLayer({ field: (tx, ty) => isMat(tx, ty, M_SIDEWALK, M_ROAD), fill: theme.cobble, kerb: true, highSide: 'material', rim: theme.cobbleLight, frontShadow: theme.cobbleDark });
  paintLayer({ field: (tx, ty) => isMat(tx, ty, M_ROAD), matTile: TERRAIN.road, kerb: true, highSide: 'lower', rim: theme.cobbleLight, frontShadow: 'rgba(0,0,0,0.28)', tint: 'rgba(60,66,80,0.10)' });
  if (theme.shore !== 'none' || beachDist) {
    const dock = theme.shore === 'harbor'; // wooden wharf decking vs warm sand
    paintLayer({ field: (tx, ty) => isMat(tx, ty, M_SAND, M_DOCK, M_WATER), fill: dock ? theme.dock : theme.sand, kerb: true, highSide: 'material', rim: dock ? theme.dockLight : theme.sand, frontShadow: dock ? theme.dockDark : theme.soilDark, planks: dock, plankLine: theme.dockLight, plankSeam: theme.dockDark });
    // Boardwalk promenade — wood decking along the sand→surf seam (the "Boardwalk" quarter).
    paintLayer({ field: (tx, ty) => isMat(tx, ty, M_DOCK), fill: theme.dock, kerb: true, highSide: 'material', rim: theme.dockLight, frontShadow: theme.dockDark, planks: true, plankLine: theme.dockLight, plankSeam: theme.dockDark });
    paintLayer({ field: (tx, ty) => isMat(tx, ty, M_WATER), matTile: TERRAIN.water, kerb: true, highSide: 'material', rim: theme.waterLight, frontShadow: theme.waterDark, varies: false });
  }

  // 2b. Dashed lane lines down the centre of every road (skip intersections/plaza)
  ctx.fillStyle = 'rgba(244,244,230,0.42)';
  for (const s of STREET_H) {
    const y = (s + 1) * TILE - 1;
    for (let x = 6; x < WORLD_W * TILE; x += 13) {
      const tx = Math.floor(x / TILE);
      if (roadColSet.has(tx) || inPlaza(tx, s)) continue;
      ctx.fillRect(x, y, 6, 2);
    }
  }
  for (const s of STREET_V) {
    const x = (s + 1) * TILE - 1;
    for (let y = 6; y < WORLD_H * TILE; y += 13) {
      const ty = Math.floor(y / TILE);
      if (roadRowSet.has(ty) || inPlaza(s, ty)) continue;
      ctx.fillRect(x, y, 2, 6);
    }
  }

  // 3. Town square garden — the cobble plaza + the rounded island surround are
  //    painted by the dual-grid (mat). Here we only dress the central grass island.
  {
    const ISx0 = ISLAND_X0, ISy0 = ISLAND_Y0, ISw = ISLAND_W, ISh = ISLAND_H; // central garden island (carved from walkable — see isPlazaScenery)
    const cgx = (ISx0 + ISw / 2) * TILE, cgy = (ISy0 + ISh / 2) * TILE;
    for (let ty = ISy0; ty < ISy0 + ISh; ty++) for (let tx = ISx0; tx < ISx0 + ISw; tx++) {
      const hk = hash2(tx * 7 + 3, ty * 11 + 5);
      if (hk > 0.5) px(tx * TILE + (Math.floor(hk * 97) % 13) + 1, ty * TILE + (Math.floor(hk * 61) % 13) + 1, 1, hk > 0.85 ? 2 : 1, hk > 0.9 ? theme.grassBlade : theme.grassShade);
    }
    for (let a = 0; a < 14; a++) { const ang = a * 2.399, rr = 10 + (a % 3) * 5; px(Math.round(cgx + Math.cos(ang) * rr), Math.round(cgy + Math.sin(ang) * rr * 0.85), 2, 2, theme.gardenFlowers[a % theme.gardenFlowers.length]); }
    const lampInline = (lx: number, ly: number) => { ell(lx + 1, ly + 1, 3, 1.4, 'rgba(20,30,18,0.25)'); px(lx, ly - 12, 2, 12, '#2f271e'); px(lx - 1, ly - 1, 4, 2, '#5a4a36'); ell(lx + 1, ly - 13, 6, 6, 'rgba(255,227,154,0.22)'); px(lx - 1, ly - 15, 4, 4, '#ffe39a'); };
    const benchInline = (bx: number, by: number, faceUp = false) => {
      ell(bx, by + 1, 8, 2, 'rgba(0,0,0,0.20)');
      if (!faceUp) {
        px(bx - 6, by - 2, 2, 3, '#4f3419'); px(bx + 4, by - 2, 2, 3, '#4f3419');
        px(bx - 7, by - 5, 14, 3, '#8a6238'); px(bx - 7, by - 5, 14, 1, '#a87a48');
        px(bx - 7, by - 11, 14, 2, '#7a5530');
        px(bx - 6, by - 9, 1, 4, '#6e4a2c'); px(bx - 2, by - 9, 1, 4, '#6e4a2c'); px(bx + 2, by - 9, 1, 4, '#6e4a2c'); px(bx + 5, by - 9, 1, 4, '#6e4a2c');
      } else {
        px(bx - 7, by - 9, 14, 3, '#8a6238'); px(bx - 7, by - 9, 14, 1, '#a87a48');
        px(bx - 6, by - 7, 1, 4, '#6e4a2c'); px(bx - 2, by - 7, 1, 4, '#6e4a2c'); px(bx + 2, by - 7, 1, 4, '#6e4a2c'); px(bx + 5, by - 7, 1, 4, '#6e4a2c');
        px(bx - 7, by - 4, 14, 2, '#7a5530');
        px(bx - 6, by - 3, 2, 2, '#4f3419'); px(bx + 4, by - 3, 2, 2, '#4f3419');
      }
    };
    lampInline((ISx0 - 1) * TILE + 8, (ISy0 - 1) * TILE + 14);
    lampInline((ISx0 + ISw) * TILE + 8, (ISy0 - 1) * TILE + 14);
    lampInline((ISx0 - 1) * TILE + 8, (ISy0 + ISh) * TILE + 6);
    lampInline((ISx0 + ISw) * TILE + 8, (ISy0 + ISh) * TILE + 6);
    benchInline(cgx, (ISy0 - 1) * TILE + 12); // north of the green, faces down toward it
    benchInline(cgx, (ISy0 + ISh) * TILE + 6, true); // south of the green, faces up toward it
    ell(cgx, cgy + 6, 13, 5, 'rgba(20,35,20,0.25)');
    blitFoot(PROPS.tree, cgx, cgy + 9, SPR * 1.4);
  }

  // 4. Bushes on leftover grass + lamps along the streets
  const occupied = new Set<string>();
  const mark = (tx0: number, ty0: number, w: number, h: number) => {
    for (let yy = ty0 - 1; yy < ty0 + h + 1; yy++)
      for (let xx = tx0 - 1; xx < tx0 + w + 1; xx++) occupied.add(`${xx},${yy}`);
  };
  plan.buildings.forEach((bd) => mark(bd.tx, bd.ty, bd.tw, bd.th));
  plan.trees.forEach((t) => mark(t.tx, t.ty, 2, 2));
  plan.props.forEach((p) => mark(p.tx, p.ty, 2, 2));
  // Depth-sorted verge furniture/benches own their tiles too — keep baked bushes
  // and garden flowers from sprouting on top of a lamp, hydrant or bench.
  plan.benches.forEach((b) => occupied.add(`${b.tx},${b.ty}`));
  plan.furniture.forEach((f) => occupied.add(`${f.tx},${f.ty}`));

  // 4a. Parking lots (reserved per quarter in planTown) — asphalt + painted
  // stalls + a few parked cars; marked occupied so bushes/props avoid them.
  const drawCarStatic = (cx: number, foot: number, color: string) => {
    cx = Math.round(cx); foot = Math.round(foot);
    ell(cx, foot, 6, 1.5, 'rgba(0,0,0,0.22)');
    px(cx - 5, foot - 12, 10, 12, color);
    px(cx - 5, foot - 12, 10, 2, 'rgba(255,255,255,0.18)');
    px(cx - 4, foot - 10, 8, 3, '#bfe6f0');
    px(cx - 4, foot - 4, 8, 2, '#9fc8d8');
    px(cx - 5, foot - 6, 10, 1, 'rgba(0,0,0,0.25)');
    px(cx - 6, foot - 9, 1, 3, '#15151a'); px(cx + 5, foot - 9, 1, 3, '#15151a');
    px(cx - 6, foot - 4, 1, 3, '#15151a'); px(cx + 5, foot - 4, 1, 3, '#15151a');
  };
  plan.parkingLots.forEach((lot, qi) => {
    const lx = lot.tx * TILE, ly = lot.ty * TILE, lw = lot.tw * TILE, lh = lot.th * TILE;
    for (let r = lot.ty; r < lot.ty + lot.th; r++) for (let c = lot.tx; c < lot.tx + lot.tw; c++) { tile(TERRAIN.road, c, r); occupied.add(`${c},${r}`); }
    px(lx, ly, lw, lh, 'rgba(140,110,70,0.06)');
    ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1.5; ctx.strokeRect(lx + 0.5, ly + 0.5, lw - 1, lh - 1);
    ctx.fillStyle = 'rgba(244,244,230,0.45)';
    for (let s = 1; s < lot.tw; s++) ctx.fillRect(lx + s * TILE, ly + 2, 1, lh - 4);
    for (let s = 0; s < lot.tw; s++) { const hh = hash2(lot.tx * 9 + s * 5, lot.ty * 7 + qi * 3); if (hh > 0.4) drawCarStatic(lx + s * TILE + TILE / 2, ly + lh - 3, VAN_COLORS[Math.floor(hh * 97) % VAN_COLORS.length]); }
  });

  const bush = (cx: number, cy: number) => {
    ell(cx, cy + 3, 7, 2.4, 'rgba(28,44,26,0.20)');
    ell(cx, cy, 7, 5, theme.tree.leafDark);
    ell(cx - 3, cy - 1, 4, 3, theme.tree.leaf);
    ell(cx + 3, cy - 1, 4, 3, theme.tree.leaf);
    ell(cx, cy - 2, 3, 2, theme.tree.leafLight);
  };
  for (let ty = 1; ty < WORLD_H - 1; ty++)
    for (let tx = 1; tx < WORLD_W - 1; tx++) {
      if (isStreet(tx, ty) || inPlaza(tx, ty) || occupied.has(`${tx},${ty}`)) continue;
      const hv = hash2(tx * 5 + 1, ty * 5 + 3);
      if (hv > 0.93) { bush(tx * TILE + 8, ty * TILE + 10); occupied.add(`${tx},${ty}`); }
      else if (hv > 0.84) { px(tx * TILE + 4, ty * TILE + 6, 3, 3, theme.gardenFlowers[Math.floor(hv * 311) % theme.gardenFlowers.length]); px(tx * TILE + 9, ty * TILE + 9, 2, 2, theme.gardenFlowers[Math.floor(hv * 733) % theme.gardenFlowers.length]); }
    }
  // Street furniture (lamps / cans / hydrants / mailboxes) is no longer baked
  // here — it's depth-sorted verge objects (plan.furniture), placed off the
  // 1-tile sidewalk so townsfolk never clip through it. See drawFurnitureM.

  // (Buildings, trees and their props are drawn PER-FRAME, depth-sorted with the
  // walkers, so townsfolk are correctly occluded by anything in front of them.)

  return cv;
}

// --- Map session (camera + lot memo) -----------------------------------------
// Module-level on purpose — NOT mapStore, which is zustand-persist and would
// carry the camera across sessions and runs. Holds the last camera and the
// establishment→lot memo for the city on screen. Both reset on a new run, a city
// change, or the round going backwards, so a fresh run opens on the default plan.
interface MapSession { key: string; round: number; view: { x: number; y: number; z: number } | null; lots: LotMemo }
let mapSession: MapSession | null = null;
function mapSessionFor(cityId: string, runId: string, round: number): MapSession {
  const key = `${runId}|${cityId}`;
  if (!mapSession || mapSession.key !== key || round < mapSession.round) mapSession = { key, round, view: null, lots: new Map() };
  mapSession.round = round;
  return mapSession;
}

// --- Wayfinding overlay (screen space) ---------------------------------------
// Plates, name tags, district labels and off-screen chevrons are laid out at
// ≤10Hz in CSS px, then re-projected every frame from their WORLD anchor (so
// they stay glued to the buildings while panning) and snapped to device pixels.
type PlateState = 'tonight' | 'booked' | 'idle' | 'hiring' | 'quiet';
interface OverlayPlate {
  kind: 'venue' | 'shop' | 'landmark'; id: string; glyph: string; rows: string[]; state: PlateState;
  border: string; glyphColor: string; bob: boolean; prio: number; countdown: number;
  wx: number; wy: number; // plate centre, world px
  size: number; cell: number;
  pip?: { glyph: 'calendar' | 'briefcase'; text?: string; dx: number; dy: number; w: number; h: number; cell: number };
  tag?: { text: string; dx: number; dy: number; w: number; h: number }; // offsets from the plate's top-left
}
interface OverlayDistrict { id: string; text: string; color: string; q: Rect; dy: number; w: number; h: number }
interface OverlayChevron { id: string; rect: Rect; dir: ChevronDir; cell: number; color: string; tonight: boolean }
interface OverlayLayout {
  plates: OverlayPlate[]; districts: OverlayDistrict[]; chevrons: OverlayChevron[];
  venueAnchors: Array<{ id: string; wx: number; wy: number }>; // every venue's plate centre (world), drawn or not
}
interface FramePlate { p: OverlayPlate; rect: Rect; pip?: Rect; tag?: Rect }
interface OverlayFrame { plates: FramePlate[]; districts: Array<{ d: OverlayDistrict; rect: Rect }>; chevrons: OverlayChevron[]; cam: { x: number; y: number }; z: number }
interface OverlayEnv {
  plan: TownPlan; cam: { x: number; y: number }; z: number; w: number; h: number; dpr: number;
  shows: Map<string, VenueShowState>; hiring: ReadonlySet<string>;
  excl: readonly Rect[]; safe: Rect; bottomInset: number;
  measure: (font: string, text: string) => number;
}
const TAG_H = 18;
const TAG_PAD = 6;
const TAG_MAX_W = 160;
const DISTRICT_H = 20;
const MAX_CHEVRONS = 6;
const CHEVRON_MERGE = 24;
const NO_COUNTDOWN = 999;
const glyphCache = new Map<string, string[]>();
const plateGlyph = (name: string) => {
  let rows = glyphCache.get(name);
  if (!rows) { rows = fitGlyph(getPixelGlyph(name) ?? [], 11); glyphCache.set(name, rows); }
  return rows;
};

/** The building's plate identity/state, or null for a plain building. */
function markerFor(b: PlacedBuilding, env: OverlayEnv) {
  if (b.venue) {
    const show = env.shows.get(b.venue.id);
    const state: PlateState = show?.state ?? 'idle';
    return {
      kind: 'venue' as const, id: b.venue.id, glyph: VENUE_GLYPH, state, border: MAP_INK.venue, glyphColor: MAP_INK.venue,
      bob: state === 'tonight', prio: state === 'tonight' ? 0 : state === 'booked' ? 1 : 2, countdown: show?.countdown ?? NO_COUNTDOWN,
      name: shortVenueName(b.venue.name), named: true, pip: state === 'booked' ? ('calendar' as const) : undefined,
    };
  }
  if (b.landmark) {
    const c = MAP_INK.landmark[b.landmark.alignment];
    return {
      kind: 'landmark' as const, id: b.landmark.id, glyph: LANDMARK_GLYPH, state: 'idle' as PlateState, border: c, glyphColor: c,
      bob: false, prio: 3, countdown: NO_COUNTDOWN, name: shortVenueName(b.landmark.name), named: true, pip: undefined,
    };
  }
  if (b.shop) {
    // Only places with a real opening get the category colour, a bob and a name;
    // the rest go quiet so the eye lands on work that pays.
    const hiring = env.hiring.has(b.shop.id);
    const c = b.shop.category === 'civic' ? MAP_INK.civic : MAP_INK.commerce;
    return {
      kind: 'shop' as const, id: b.shop.id, glyph: SHOP_GLYPH[b.shop.kind], state: (hiring ? 'hiring' : 'quiet') as PlateState,
      border: hiring ? c : MAP_INK.muted, glyphColor: hiring ? c : MAP_INK.dim, bob: hiring, prio: hiring ? 5 : 6, countdown: NO_COUNTDOWN,
      name: b.shop.name, named: hiring || env.z >= 2.5, pip: hiring ? ('briefcase' as const) : undefined,
    };
  }
  return null;
}

function layoutOverlay(env: OverlayEnv): OverlayLayout {
  const { plan, cam, z, w, h } = env;
  const cell = z >= 2.5 ? 3 : 2;
  const size = 11 * cell; // constant 22 / 33 CSS px, whatever the zoom
  const snap = (v: number) => Math.round(v * env.dpr) / env.dpr;
  const view: Rect = { x: 0, y: 0, w, h: h - env.bottomInset };
  const proj = (r: Rect): Rect => ({ x: r.x * z - cam.x, y: r.y * z - cam.y, w: r.w * z, h: r.h * z });
  const sprites = plan.buildings.map((b) => ({ b, r: proj(spriteRectWorld(b)) }));
  const clearOfOthers = (b: PlacedBuilding, c: Rect) => !sprites.some((s) => s.b !== b && rectsOverlap(s.r, c));

  // 1. Plates — on the owner's own roof, nudged off neighbours and chrome.
  const plates: Array<OverlayPlate & { name: string; named: boolean; rect: Rect }> = [];
  const venueAnchors: Array<OverlayLayout['venueAnchors'][number] & { m: NonNullable<ReturnType<typeof markerFor>> }> = [];
  for (const { b, r } of sprites) {
    const m = markerFor(b, env);
    if (!m) continue;
    let pr = plateAnchor(r, size);
    if (m.kind === 'venue') venueAnchors.push({ id: m.id, wx: (pr.x + size / 2 + cam.x) / z, wy: (pr.y + size / 2 + cam.y) / z, m });
    if (!rectsOverlap(r, view)) continue; // owner entirely off screen
    // Badge at the plate's top-right (booked calendar + countdown / hiring
    // briefcase); it moves with the plate, so chrome checks include it.
    let pip: OverlayPlate['pip'];
    if (m.pip) {
      const pc = cell - 1;
      const text = m.pip === 'calendar' ? String(m.countdown) : undefined;
      const tw = text ? Math.ceil(env.measure(TAG_FONT, text)) + 2 : 0;
      const pw = 9 * pc + 4 + tw, ph = 9 * pc + 4;
      pip = { glyph: m.pip, text, dx: size - pw + 6, dy: -Math.round(ph / 2), w: pw, h: ph, cell: pc };
    }
    const clearOfChrome = (c: Rect) => rectInside(c, view) && !env.excl.some((e) => rectsOverlap(e, c))
      && (!pip || (rectInside({ x: c.x + pip.dx, y: c.y + pip.dy, w: pip.w, h: pip.h }, view)
        && !env.excl.some((e) => rectsOverlap(e, { x: c.x + pip.dx, y: c.y + pip.dy, w: pip.w, h: pip.h }))));
    pr.x = Math.max(4, Math.min(w - 4 - size, pr.x)); // keep a half-visible owner's plate on screen
    if (!clearOfOthers(b, pr)) {
      // Never sit on a neighbour: slide within the owner's width, then (edge-
      // clamped plates) anywhere nearby that still touches the owner, else hide.
      const moved = nudgeRect(pr, (c) => clearOfOthers(b, c) && c.x >= r.x && c.x + c.w <= r.x + r.w, Math.ceil(r.w / 2), 2, 'x')
        ?? nudgeRect(pr, (c) => clearOfOthers(b, c) && rectsOverlap(c, r) && rectInside(c, view), 24);
      if (!moved) continue;
      pr = moved;
    }
    if (!clearOfChrome(pr)) {
      const moved = nudgeRect(pr, (c) => clearOfChrome(c) && clearOfOthers(b, c), 24);
      if (!moved) continue; // under chrome / off the edge with nowhere to go
      pr = moved;
    }
    pr = { ...pr, x: snap(pr.x), y: snap(pr.y) };
    const { name, named, pip: _pip, ...rest } = m;
    const plate: OverlayPlate & { name: string; named: boolean; rect: Rect } = {
      ...rest, name, named, rows: plateGlyph(m.glyph), size, cell, rect: pr, pip,
      wx: (pr.x + size / 2 + cam.x) / z, wy: (pr.y + size / 2 + cam.y) / z,
    };
    plates.push(plate);
  }
  plates.sort((a, z2) => a.prio - z2.prio || a.countdown - z2.countdown);

  // 2. Off-screen venue chevrons, pinned to the safe rect along the bearing.
  const drawnVenues = new Set(plates.filter((p) => p.kind === 'venue').map((p) => p.id));
  const chevrons: OverlayChevron[] = [];
  const sc = { x: env.safe.x + env.safe.w / 2, y: env.safe.y + env.safe.h / 2 };
  const offscreen = venueAnchors
    .map((a) => ({ ...a, sx: a.wx * z - cam.x, sy: a.wy * z - cam.y }))
    .filter((a) => !drawnVenues.has(a.id) && !rectContains(env.safe, { x: a.sx, y: a.sy }))
    .sort((a, b) => a.m.prio - b.m.prio || a.m.countdown - b.m.countdown || Math.hypot(a.sx - sc.x, a.sy - sc.y) - Math.hypot(b.sx - sc.x, b.sy - sc.y));
  for (const a of offscreen) {
    const tonight = a.m.state === 'tonight';
    const cc = tonight ? 3 : 2;
    const inset = (9 * cc) / 2 + 2;
    const ep = edgePoint(env.safe, { x: a.sx, y: a.sy }, inset);
    if (chevrons.some((c) => Math.hypot(c.rect.x + c.rect.w / 2 - ep.x, c.rect.y + c.rect.h / 2 - ep.y) < CHEVRON_MERGE)) continue; // merged
    if (chevrons.length >= MAX_CHEVRONS) break;
    const rows = CHEVRON_ROWS[ep.dir];
    const bw = (rows[0].length + 2) * cc, bh = (rows.length + 2) * cc;
    let box: Rect = { x: ep.x - bw / 2, y: ep.y - bh / 2, w: bw, h: bh };
    // Slide off any plate or earlier chevron: along the edge first, else ≤24px
    // any way (still reads as the same bearing); no room = drawn as is, on top.
    const free = (c: Rect) => rectInside(c, env.safe) && !env.excl.some((e) => rectsOverlap(e, c))
      && !plates.some((p) => rectsOverlap(p.rect, c)) && !chevrons.some((ch) => rectsOverlap(ch.rect, c));
    if (!free(box)) box = nudgeRect(box, free, CHEVRON_MERGE, 2, ep.dir === 'up' || ep.dir === 'down' ? 'x' : 'y') ?? nudgeRect(box, free, CHEVRON_MERGE) ?? box;
    chevrons.push({ id: a.id, rect: { ...box, x: snap(box.x), y: snap(box.y) }, dir: ep.dir, cell: cc, color: MAP_INK.venue, tonight });
  }

  // 3. Names, greedy by priority: tonight > booked > venues > landmarks >
  //    districts > hiring > the rest (z ≥ 2.5 only). No room = glyph only.
  const placed: Rect[] = [
    ...plates.map((p) => p.rect),
    ...plates.flatMap((p) => (p.pip ? [{ x: p.rect.x + p.pip.dx, y: p.rect.y + p.pip.dy, w: p.pip.w, h: p.pip.h }] : [])),
    ...chevrons.map((c) => c.rect),
  ];
  const tagGroup = (prios: number[]) => {
    const reqs = plates.filter((p) => p.named && prios.includes(p.prio)).map((p) => {
      let text = p.name;
      if (env.measure(TAG_FONT, text) + 2 * TAG_PAD > TAG_MAX_W) {
        while (text.length > 1 && env.measure(TAG_FONT, `${text}…`) + 2 * TAG_PAD > TAG_MAX_W) text = text.slice(0, -1);
        text = `${text.trimEnd()}…`;
      }
      return { key: p, text, anchor: p.rect, w: Math.min(TAG_MAX_W, Math.ceil(env.measure(TAG_FONT, text)) + 2 * TAG_PAD), h: TAG_H };
    });
    const spots = placeLabels(reqs, placed, env.excl, view);
    for (const q of reqs) {
      const spot = spots.get(q.key);
      if (spot) q.key.tag = { text: q.text, dx: spot.x - q.key.rect.x, dy: spot.y - q.key.rect.y, w: spot.w, h: spot.h };
    }
  };
  tagGroup([0]);
  tagGroup([1]);
  tagGroup([2]);
  tagGroup([3]);
  const districts: OverlayDistrict[] = [];
  for (const q of plan.quarters) {
    const qw: Rect = { x: q.tx * TILE, y: q.ty * TILE, w: q.tw * TILE, h: q.th * TILE };
    const vis = intersectRect(proj(qw), env.safe);
    if (!vis || vis.w * vis.h < 0.12 * w * h) continue; // barely on screen — no label
    const text = q.district.name.toUpperCase();
    const lw = Math.ceil(env.measure(DISTRICT_FONT, text)) + 12;
    for (let step = 0; step <= 3; step++) {
      const c: Rect = { x: snap(vis.x + 4), y: snap(vis.y + 4 + step * 8), w: lw, h: DISTRICT_H };
      if (!rectInside(c, view) || placed.some((p) => rectsOverlap(p, c)) || env.excl.some((e) => rectsOverlap(e, c))) continue;
      districts.push({ id: q.district.id, text, color: q.district.color, q: qw, dy: step * 8, w: lw, h: DISTRICT_H });
      placed.push(c);
      break;
    }
  }
  tagGroup([5]);
  tagGroup([6]);

  return {
    plates: plates.map(({ name: _n, named: _nd, rect: _r, ...p }) => p),
    districts, chevrons,
    venueAnchors: venueAnchors.map(({ m: _m, ...a }) => a),
  };
}

/** Project a layout through the CURRENT camera — the exact rects that get drawn
 *  and hit-tested this frame, snapped to device pixels. */
function frameOverlay(L: OverlayLayout, cam: { x: number; y: number }, z: number, dpr: number, safe: Rect): OverlayFrame {
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const plates = L.plates.map((p): FramePlate => {
    const x = snap(p.wx * z - cam.x - p.size / 2), y = snap(p.wy * z - cam.y - p.size / 2);
    return {
      p, rect: { x, y, w: p.size, h: p.size },
      pip: p.pip && { x: x + p.pip.dx, y: y + p.pip.dy, w: p.pip.w, h: p.pip.h },
      tag: p.tag && { x: x + p.tag.dx, y: y + p.tag.dy, w: p.tag.w, h: p.tag.h },
    };
  });
  const districts = L.districts.flatMap((d) => {
    const vis = intersectRect({ x: d.q.x * z - cam.x, y: d.q.y * z - cam.y, w: d.q.w * z, h: d.q.h * z }, safe);
    return vis ? [{ d, rect: { x: snap(vis.x + 4), y: snap(vis.y + 4 + d.dy), w: d.w, h: d.h } }] : [];
  });
  return { plates, districts, chevrons: L.chevrons, cam: { ...cam }, z };
}

// Plate-style box: dark fill + a 1 CSS px border, as four crisp fillRects.
function drawBorder(ctx: CanvasRenderingContext2D, r: Rect, color: string, t = 1) {
  ctx.fillStyle = color;
  ctx.fillRect(r.x, r.y, r.w, t);
  ctx.fillRect(r.x, r.y + r.h - t, r.w, t);
  ctx.fillRect(r.x, r.y, t, r.h);
  ctx.fillRect(r.x + r.w - t, r.y, t, r.h);
}
function drawBox(ctx: CanvasRenderingContext2D, r: Rect, fill: string, border: string) {
  ctx.fillStyle = fill;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  drawBorder(ctx, r, border);
}

function drawOverlay(ctx: CanvasRenderingContext2D, f: OverlayFrame, time: number, pulse: { key: string; t0: number } | null) {
  // SNES-style 2-frame hop, one glyph cell — only tonight's venue + hiring places.
  const hop = Math.floor(time / 350) % 2 === 1;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.font = DISTRICT_FONT;
  for (const { d, rect } of f.districts) {
    drawBox(ctx, rect, MAP_INK.label, d.color);
    ctx.fillStyle = MAP_INK.ink;
    ctx.fillText(d.text, rect.x + 6, rect.y + rect.h / 2 + 1);
  }

  ctx.font = TAG_FONT;
  // Lowest priority first, so tonight's venue lands on top.
  for (let i = f.plates.length - 1; i >= 0; i--) {
    const { p, rect, pip, tag } = f.plates[i];
    const dy = p.bob && hop ? -p.cell : 0;
    const r = { ...rect, y: rect.y + dy };
    ctx.fillStyle = MAP_INK.plate;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    const gw = (p.rows[0]?.length ?? 0) * p.cell, gh = p.rows.length * p.cell;
    drawPixelGlyph(ctx, p.rows, r.x + Math.floor((r.w - gw) / 2), r.y + Math.floor((r.h - gh) / 2), p.cell, p.glyphColor);
    drawBorder(ctx, r, p.border);
    if (pulse && pulse.key === `${p.kind}:${p.id}`) {
      const t = time - pulse.t0;
      if (t >= 0 && t < 1200 && t % 600 < 300) {
        const c = p.cell;
        drawBorder(ctx, { x: r.x - 2 * c, y: r.y - 2 * c, w: r.w + 4 * c, h: r.h + 4 * c }, MAP_INK.ink, c);
      }
    }
    if (pip && p.pip) {
      const pr = { ...pip, y: pip.y + dy };
      drawBox(ctx, pr, MAP_INK.plate, MAP_INK.pip);
      const rows = getPixelGlyph(p.pip.glyph) ?? [];
      drawPixelGlyph(ctx, rows, pr.x + 2, pr.y + 2, p.pip.cell, MAP_INK.pip);
      if (p.pip.text) {
        ctx.fillStyle = MAP_INK.ink;
        ctx.fillText(p.pip.text, pr.x + 9 * p.pip.cell + 3, pr.y + pr.h / 2 + 0.5);
      }
    }
    if (tag && p.tag) {
      drawBox(ctx, tag, MAP_INK.plate, p.border);
      ctx.fillStyle = MAP_INK.ink;
      ctx.fillText(p.tag.text, tag.x + TAG_PAD, tag.y + tag.h / 2 + 0.5);
    }
  }

  for (const c of f.chevrons) {
    const rows = CHEVRON_ROWS[c.dir];
    const bob = c.tonight && hop ? c.cell : 0;
    const ox = c.dir === 'left' ? -bob : c.dir === 'right' ? bob : 0;
    const oy = c.dir === 'up' ? -bob : c.dir === 'down' ? bob : 0;
    const r = { ...c.rect, x: c.rect.x + ox, y: c.rect.y + oy };
    drawBox(ctx, r, MAP_INK.plate, c.color);
    drawPixelGlyph(ctx, rows, r.x + c.cell, r.y + c.cell, c.cell, c.color);
  }
}

export const PixelCityMap: React.FC<PixelCityMapProps> = ({ onDistrictClick, onVenueClick, onShopClick, onLandmarkClick, paused }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const zoomColRef = useRef<HTMLDivElement>(null);
  // Offscreen buffers for the neon-bloom post-FX (downsampled bright-pass).
  const fxLoRef = useRef<HTMLCanvasElement | null>(null);
  const fxLo2Ref = useRef<HTMLCanvasElement | null>(null);
  const [sheets, setSheets] = useState<Record<SheetName, HTMLImageElement> | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // One DPR for the backing store, setTransform and overlay snapping; follows a
  // DPR change without a resize (browser zoom, moving to another display).
  const [dpr, setDpr] = useState(() => (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1));
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
    const onChange = () => setDpr(window.devicePixelRatio || 1);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [dpr]);

  const districts = useGameStore((s) => s.districts);
  const allVenues = useGameStore((s) => s.venues);
  const peakReputation = useGameStore((s) => s.peakReputation);
  // Scene-growth ladder: only venues the scene has unlocked are placed on the
  // map, so the town visibly fills in (DIY rooms → the Burro → the amphitheater)
  // as reputation climbs.
  const venues = useMemo(() => unlockedVenues(allVenues, peakReputation), [allVenues, peakReputation]);
  const scheduledShows = useGameStore((s) => s.scheduledShows);
  const currentRound = useGameStore((s) => s.currentRound);
  const diyPoints = useGameStore((s) => s.diyPoints);
  const discoveredCount = useGameStore((s) => s.discoveredSynergies.length);
  const currentCityId = useGameStore((s) => s.currentCityId);
  const themeKey = useGameStore((s) => s.cities.find((c) => c.id === s.currentCityId)?.theme ?? 'home');
  const theme = THEMES[themeKey];
  const mapFocus = useUiHandoff((s) => s.mapFocus);

  // Opt-in GPU compositor tier. `ultra` skips the CPU bloom, hides the 2D canvas
  // (it becomes the texture source), and mounts <MapCompositor>. fxFailed flips
  // back to the plain map if the GPU path can't init.
  const fxQuality = useFxQuality((s) => s.quality);
  const ultra = fxQuality === 'ultra';
  const [fxFailed, setFxFailed] = useState(false);
  useEffect(() => { if (!ultra) setFxFailed(false); }, [ultra]);

  // Landmarks (Pillar B) derive from alignment + in-run discoveries + cross-run
  // meta progress; their names are city-flavored. Recompute when those change.
  // metaProgress is read into a scalar and kept in deps so cross-run progress
  // (banked at run-end without unmounting the map) actually refreshes landmarks.
  const metaProgress = metaProgressValue(metaProgressionManager.getProgression());
  const landmarks = useMemo(
    () => getCityLandmarks(districts, { diyPoints, discoveredCount, cityId: currentCityId, metaProgress }),
    [districts, diyPoints, discoveredCount, currentCityId, metaProgress],
  );

  // Camera + lot memo survive unmounts (tab switches, district card) for this
  // run + city; see mapSessionFor.
  const runId = runManager.getCurrentRun()?.runId ?? '';
  const session = useMemo(() => mapSessionFor(currentCityId, runId, currentRound), [currentCityId, runId, currentRound]);
  const sessionRef = useRef(session);
  useEffect(() => { sessionRef.current = session; }, [session]);

  // diyPoints + district state (scene/gentrification) drive which establishments
  // exist, so the plan must recompute as the city evolves — keep them in deps.
  // The session's lot memo keeps already-placed establishments on their lots.
  const plan = useMemo(
    () => planTown(districts, venues, theme.roofMix, diyPoints, landmarks, themeKey, session.lots),
    [districts, venues, theme, diyPoints, landmarks, themeKey, session.lots],
  );
  const ground = useMemo(() => (sheets ? buildGround(plan, sheets, theme) : null), [plan, sheets, theme]);

  // Tell the sheets/Jobs which places actually got a building, so their
  // "Show on map" buttons never point at a place with no storefront.
  useEffect(() => {
    const placed = new Set<string>();
    plan.buildings.forEach((b) => {
      if (b.venue) placed.add(`venue:${b.venue.id}`);
      if (b.shop) placed.add(`shop:${b.shop.id}`);
      if (b.landmark) placed.add(`landmark:${b.landmark.id}`);
    });
    useUiHandoff.getState().setPlacedPlaces(placed);
  }, [plan]);

  // Static depth-sortable objects (buildings + trees + props); walkers merge in per-frame.
  type DepthObj =
    | { footY: number; kind: 'building'; b: PlacedBuilding }
    | { footY: number; kind: 'tree'; t: PlacedTree }
    | { footY: number; kind: 'prop'; p: PlacedProp }
    | { footY: number; kind: 'bench'; bn: PlacedBench }
    | { footY: number; kind: 'furniture'; f: PlacedFurniture };
  const objects = useMemo<DepthObj[]>(() => {
    const list: DepthObj[] = [];
    plan.buildings.forEach((b) => list.push({ footY: (b.ty + b.th) * TILE, kind: 'building', b }));
    plan.trees.forEach((t) => list.push({ footY: (t.ty + t.th) * TILE, kind: 'tree', t }));
    plan.props.forEach((p) => list.push({ footY: (p.ty + 1) * TILE, kind: 'prop', p }));
    plan.benches.forEach((bn) => list.push({ footY: bn.ty * TILE + 14, kind: 'bench', bn }));
    plan.furniture.forEach((f) => list.push({ footY: f.ty * TILE + 14, kind: 'furniture', f }));
    return list;
  }, [plan]);

  // Pre-built + pre-SORTED depth wrappers for the STATIC objects. Their footY
  // never changes between frames, so the rAF loop reuses these instead of
  // allocating a wrapper per object (hundreds) every frame just to re-attach an
  // unchanging footY — only the ~20 moving walkers get fresh wrappers each frame.
  const staticDepth = useMemo<Array<{ y: number; o?: DepthObj; w?: Walker }>>(
    () => objects.map((o) => ({ y: o.footY, o })).sort((a, b) => a.y - b.y),
    [objects],
  );

  // Booked vs TONIGHT: only a show that resolves on the next NEXT TURN draws the
  // crowd / glow / underline, drives the mote surge, and heads the label queue.
  const showStates = useMemo(() => venueShowStates(scheduledShows, currentRound), [scheduledShows, currentRound]);
  const tonightVenueIds = useMemo(
    () => new Set([...showStates].filter(([, s]) => s.state === 'tonight').map(([id]) => id)),
    [showStates],
  );

  const walkable = useMemo(() => {
    const set = new Set<string>();
    const list: { tx: number; ty: number }[] = [];
    const add = (tx: number, ty: number) => { const k = `${tx},${ty}`; if (!set.has(k)) { set.add(k); list.push({ tx, ty }); } };
    // Streets + plaza only — one connected network, no dead-end doorstep spurs.
    // Verge furniture/benches live off this network already; the only carve-out
    // is the roundabout garden island + its flanking benches/lamps, so townsfolk
    // circle the centre instead of strolling through the tree and the benches.
    for (let ty = 1; ty < WORLD_H - 1; ty++)
      for (let tx = 1; tx < WORLD_W - 1; tx++) {
        if (isPlazaScenery(tx, ty)) continue;
        if (isStreet(tx, ty) || inPlaza(tx, ty)) add(tx, ty);
      }
    return { set, list };
  }, []);

  const zoomRef = useRef(ZOOM_DEFAULT);
  const cameraRef = useRef({ x: 0, y: 0 });
  // Screen-space position of the playing venue (written each frame) → mote surge.
  const surgeRef = useRef<SurgePoint>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panRef = useRef<{ startX: number; startY: number; camX: number; camY: number; moved: boolean } | null>(null);
  const pinchRef = useRef<{ dist: number } | null>(null);
  const walkersRef = useRef<Walker[]>([]);
  const lastTimeRef = useRef(0);
  // Framing: the first real frame is set once; later plan/size changes only clamp.
  const didInitRef = useRef(false);
  // A default frame taken before the run's venues exist is provisional: a replay
  // (Try Again / Play Again) resets the store, then loads venues async, so the
  // first frame would land on the empty plaza. The first plan WITH a venue frames
  // again, unless the player has moved the camera in between.
  const provisionalRef = useRef(false);
  const animRef = useRef<{ t0: number; from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number } } | null>(null);
  const recenterRef = useRef<{ at: number; order: string[]; i: number } | null>(null);
  const framedRef = useRef<string | null>(null);
  const pulseRef = useRef<{ key: string; t0: number } | null>(null);
  // Map chrome in canvas coords (zoom column, [data-map-chrome], the nav band).
  const chromeRef = useRef<{ excl: Rect[]; zoomCol: Rect | null; topBand: number; bottomInset: number; key: string }>({ excl: [], zoomCol: null, topBand: 0, bottomInset: 0, key: '' });
  // Which places have a real job opening (dayJobSystem lives outside zustand).
  const hiringRef = useRef<{ ids: Set<string>; key: string }>({ ids: new Set(), key: '' });
  const hiringAtRef = useRef(0);
  const overlayRef = useRef<{ layout: OverlayLayout | null; frame: OverlayFrame | null; at: number; inputs: unknown[] }>({ layout: null, frame: null, at: 0, inputs: [] });
  const measureCacheRef = useRef(new Map<string, number>());

  useEffect(() => { loadAllSheets().then(setSheets).catch(console.error); }, []);

  // Townsfolk character sheets (loaded once; drawPerson blits a frame when ready).
  const charImgsRef = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    charImgsRef.current = WALKER_CHARS.map((id) => {
      const im = new Image();
      im.src = `${CHAR_SRC}/FD_Character_${id}.png`;
      return im;
    });
  }, []);

  useEffect(() => {
    const { list } = walkable;
    const swList = list.filter((t) => isSidewalk(t.tx, t.ty));
    const spawn = swList.length ? swList : list;
    if (spawn.length === 0) { walkersRef.current = []; return; }
    const count = Math.max(18, Math.min(40, Math.floor(spawn.length / 5)));
    const ws: Walker[] = [];
    for (let i = 0; i < count; i++) {
      const t = spawn[Math.floor(Math.random() * spawn.length)];
      ws.push({
        x: (t.tx + 0.5) * TILE, y: (t.ty + 0.9) * TILE, tx: t.tx, ty: t.ty, ptx: t.tx, pty: t.ty, ntx: t.tx, nty: t.ty,
        hair: WALKER_HAIR[i % WALKER_HAIR.length], shirt: WALKER_SHIRT[i % WALKER_SHIRT.length], skin: WALKER_SKIN[i % WALKER_SKIN.length],
        speed: 11 + Math.random() * 9, phase: Math.random() * 6.28,
        ci: Math.floor(Math.random() * WALKER_CHARS.length), dir: 0,
      });
    }
    walkersRef.current = ws;
  }, [walkable]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => { const e = entries[0]; if (e) setSize({ w: e.contentRect.width, h: e.contentRect.height }); });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Measure the chrome that sits over the canvas: our zoom column, every visible
  // [data-map-chrome] element (CityView's chip row + district toast), and the
  // bottom nav's overlap. Plates/labels avoid these; the camera uses the nav.
  const measureChrome = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cr = canvas.getBoundingClientRect();
    if (!cr.width) return;
    const rel = (r: DOMRect): Rect => ({ x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height });
    const excl: Rect[] = [];
    const zc = zoomColRef.current?.getBoundingClientRect();
    const zoomCol = zc && zc.width ? rel(zc) : null;
    if (zoomCol) excl.push(zoomCol);
    let topBand = 0;
    document.querySelectorAll('[data-map-chrome]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return;
      const rr = rel(r);
      if (!rectsOverlap(rr, { x: 0, y: 0, w: cr.width, h: cr.height })) return;
      excl.push(rr);
      if (rr.y < cr.height * 0.3 && rr.x < cr.width / 2) topBand = Math.max(topBand, rr.y + rr.h); // the top-left chip band
    });
    const nav = document.querySelector('.mobile-bottom-nav')?.getBoundingClientRect();
    const bottomInset = nav && nav.height ? Math.max(0, cr.bottom - nav.top) : 0;
    if (bottomInset > 0) excl.push({ x: 0, y: cr.height - bottomInset, w: cr.width, h: bottomInset });
    const key = JSON.stringify(excl);
    if (key !== chromeRef.current.key) chromeRef.current = { excl, zoomCol, topBand, bottomInset, key };
  }, []);
  useEffect(() => {
    measureChrome();
    const id = window.setInterval(measureChrome, 500);
    return () => window.clearInterval(id);
  }, [measureChrome, size.w, size.h]);

  // The visible, unobstructed map: canvas minus the nav overlap, the top-left
  // chip band and the zoom column. Framing and chevrons live inside it.
  const safeRect = useCallback((): Rect => {
    const { zoomCol, topBand, bottomInset } = chromeRef.current;
    const right = zoomCol ? Math.max(0, size.w - zoomCol.x) : 0;
    return { x: 0, y: topBand, w: Math.max(1, size.w - right), h: Math.max(1, size.h - bottomInset - topBand) };
  }, [size.w, size.h]);

  // Only the NAV is subtracted in the clamp, so the world's bottom edge can reach
  // the nav top; chips/zoom column only shape the framing target (else the
  // world's top-left / right edges would become unreachable).
  const clampCamera = useCallback(
    (x: number, y: number, z = zoomRef.current) => {
      const maxX = WORLD_W * TILE * z - size.w;
      const maxY = WORLD_H * TILE * z - (size.h - chromeRef.current.bottomInset);
      return { x: Math.max(0, Math.min(x, Math.max(0, maxX))), y: Math.max(0, Math.min(y, Math.max(0, maxY))) };
    },
    [size.w, size.h],
  );

  const saveView = useCallback(() => {
    if (!didInitRef.current) return;
    sessionRef.current.view = { ...cameraRef.current, z: zoomRef.current };
  }, []);
  useEffect(() => () => saveView(), [saveView]);

  const refreshHiring = useCallback(() => {
    const ids = new Set<string>();
    for (const j of dayJobSystem.getAvailableJobs()) if (j.location?.shopId) ids.add(j.location.shopId);
    const key = [...ids].sort().join(',');
    if (key !== hiringRef.current.key) hiringRef.current = { ids, key };
  }, []);
  useEffect(() => { refreshHiring(); }, [refreshHiring, currentRound]);

  // Camera target that centres a building's sprite in the safe rect at zoom z.
  const frameBuilding = useCallback((b: PlacedBuilding, z: number) => {
    const r = spriteRectWorld(b);
    const s = safeRect();
    return clampCamera((r.x + r.w / 2) * z - (s.x + s.w / 2), (r.y + r.h / 2) * z - (s.y + s.h / 2), z);
  }, [safeRect, clampCamera]);

  // Recenter order: tonight's venue, booked venues by countdown, the home venue
  // (lowest unlock — The Basement), then the rest by distance to the plaza.
  const recenterOrder = useCallback((): string[] => {
    const vs = plan.buildings.filter((b) => b.venue);
    const plaza = { x: (ROAD_X + 1) * TILE, y: (ROAD_Y + 1) * TILE };
    const dist = (b: PlacedBuilding) => { const r = spriteRectWorld(b); return Math.hypot(r.x + r.w / 2 - plaza.x, r.y + r.h / 2 - plaza.y); };
    const shown = vs.filter((b) => showStates.has(b.venue!.id))
      .sort((a, z) => showStates.get(a.venue!.id)!.countdown - showStates.get(z.venue!.id)!.countdown);
    const home = [...vs].sort((a, z) => (a.venue!.unlockReputation ?? 0) - (z.venue!.unlockReputation ?? 0))[0];
    const rest = vs.filter((b) => b !== home && !shown.includes(b)).sort((a, z) => dist(a) - dist(z));
    return [...new Set([...shown, ...(home ? [home] : []), ...rest].map((b) => b.venue!.id))];
  }, [plan, showStates]);

  const venueBuilding = useCallback((id: string) => plan.buildings.find((b) => b.venue?.id === id), [plan]);

  // Default framing (no animation): the first recenter target, else the plaza.
  const defaultCamera = useCallback(() => {
    const b = venueBuilding(recenterOrder()[0] ?? '');
    if (b) return frameBuilding(b, ZOOM_DEFAULT);
    const s = safeRect();
    return clampCamera((ROAD_X + 1) * TILE * ZOOM_DEFAULT - (s.x + s.w / 2), (ROAD_Y + 1) * TILE * ZOOM_DEFAULT - (s.y + s.h / 2), ZOOM_DEFAULT);
  }, [venueBuilding, recenterOrder, frameBuilding, safeRect, clampCamera]);

  // ~250ms ease-out glide (camera + zoom), stepped inside the rAF loop.
  const animateTo = useCallback((to: { x: number; y: number }, z: number) => {
    provisionalRef.current = false;
    animRef.current = { t0: performance.now(), from: { ...cameraRef.current, z: zoomRef.current }, to: { ...to, z } };
  }, []);

  const recenterMap = useCallback(() => {
    if (size.w === 0) return;
    const now = performance.now();
    const prev = recenterRef.current;
    // A second tap within 2s cycles to the next venue.
    const cycling = prev && now - prev.at < 2000 && prev.order.length > 1;
    const order = cycling ? prev.order : recenterOrder();
    const i = cycling ? (prev.i + 1) % order.length : 0;
    recenterRef.current = { at: now, order, i };
    const b = venueBuilding(order[i] ?? '');
    framedRef.current = b?.venue?.id ?? null;
    didInitRef.current = true;
    animateTo(b ? frameBuilding(b, ZOOM_DEFAULT) : defaultCamera(), ZOOM_DEFAULT);
  }, [size.w, recenterOrder, venueBuilding, frameBuilding, defaultCamera, animateTo]);

  // Frame ONCE (first non-zero size, unless a saved view is restored). After
  // that a plan or size change only re-clamps — END TURN no longer snaps back.
  // A fresh session (new run / city) frames again; so does the first plan with a
  // venue after a provisional (venue-less) frame.
  const initSessionRef = useRef(session);
  useEffect(() => {
    if (size.w === 0) return;
    measureChrome();
    if (initSessionRef.current !== session) { initSessionRef.current = session; didInitRef.current = false; }
    const hasVenue = plan.buildings.some((b) => b.venue);
    if (!didInitRef.current || (provisionalRef.current && hasVenue)) {
      const v = didInitRef.current ? null : session.view;
      didInitRef.current = true;
      provisionalRef.current = false;
      if (v) {
        zoomRef.current = v.z;
        cameraRef.current = clampCamera(v.x, v.y, v.z);
      } else {
        zoomRef.current = ZOOM_DEFAULT;
        cameraRef.current = defaultCamera();
        provisionalRef.current = !hasVenue;
      }
      return;
    }
    cameraRef.current = clampCamera(cameraRef.current.x, cameraRef.current.y);
  }, [size.w, size.h, plan, session, clampCamera, defaultCamera, measureChrome]);

  // "Show on map" hand-off: glide to the place, then pulse its plate twice.
  useEffect(() => {
    if (!mapFocus || size.w === 0) return;
    const b = plan.buildings.find((bd) =>
      mapFocus.kind === 'venue' ? bd.venue?.id === mapFocus.id : mapFocus.kind === 'shop' ? bd.shop?.id === mapFocus.id : bd.landmark?.id === mapFocus.id);
    if (b) {
      didInitRef.current = true;
      animateTo(frameBuilding(b, ZOOM_DEFAULT), ZOOM_DEFAULT);
      pulseRef.current = { key: `${mapFocus.kind}:${mapFocus.id}`, t0: performance.now() + 250 };
    }
    useUiHandoff.getState().clearMapFocus();
  }, [mapFocus, size.w, plan, animateTo, frameBuilding]);

  const zoomAt = useCallback(
    (sx: number, sy: number, factor: number) => {
      animRef.current = null;
      provisionalRef.current = false; // the player owns the camera now
      const z0 = zoomRef.current;
      const z1 = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z0 * factor));
      if (z1 === z0) return;
      const wx = (cameraRef.current.x + sx) / z0;
      const wy = (cameraRef.current.y + sy) / z0;
      zoomRef.current = z1;
      cameraRef.current = clampCamera(wx * z1 - sx, wy * z1 - sy);
    },
    [clampCamera],
  );

  // Everything tappable, in canvas CSS px, as drawn THIS frame.
  const tapLayout = useCallback((): TapLayout => {
    const z = zoomRef.current, cam = cameraRef.current;
    const f = overlayRef.current.frame;
    const targetOf = (b: PlacedBuilding): TapTarget | null =>
      b.venue ? { kind: 'venue', id: b.venue.id } : b.landmark ? { kind: 'landmark', id: b.landmark.id } : b.shop ? { kind: 'shop', id: b.shop.id } : null;
    const drawn: TapLayout['drawn'] = [];
    const plates: TapLayout['plates'] = [];
    f?.districts.forEach(({ d, rect }) => drawn.push({ rect, target: { kind: 'district', id: d.id } }));
    if (f) {
      for (let i = f.plates.length - 1; i >= 0; i--) { // draw order
        const { p, rect, pip, tag } = f.plates[i];
        const target: TapTarget = { kind: p.kind, id: p.id };
        drawn.push({ rect, target });
        if (pip) drawn.push({ rect: pip, target });
        if (tag) drawn.push({ rect: tag, target });
        plates.push({ rect, target });
      }
    }
    return {
      chevrons: (f?.chevrons ?? []).map((c) => ({ rect: c.rect, target: { kind: 'chevron', id: c.id } })),
      drawn,
      plates,
      sprites: plan.buildings.map((b) => {
        const r = spriteRectWorld(b);
        return { rect: { x: r.x * z - cam.x, y: r.y * z - cam.y, w: r.w * z, h: r.h * z }, footY: (b.ty + b.th) * TILE, target: targetOf(b) };
      }),
      quarters: plan.quarters.map((q) => ({
        rect: { x: (q.tx - 1) * TILE * z - cam.x, y: (q.ty - 1) * TILE * z - cam.y, w: (q.tw + 2) * TILE * z, h: (q.th + 2) * TILE * z },
        target: { kind: 'district', id: q.district.id },
      })),
    };
  }, [plan]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const R = (r: Rect) => ({ x: r.x, y: r.y, w: r.w, h: r.h });
    (window as Window & { __pixelCityDebug?: unknown }).__pixelCityDebug = {
      plan, cameraRef, zoomRef, size, tile: TILE,
      get overlay() {
        const f = overlayRef.current.frame, L = overlayRef.current.layout;
        const c = chromeRef.current, z = zoomRef.current, cam = cameraRef.current;
        return {
          plates: (f?.plates ?? []).map(({ p, rect, pip, tag }) => ({ kind: p.kind, id: p.id, glyph: p.glyph, state: p.state, countdown: p.state === 'booked' ? p.countdown : undefined, ...R(rect), pip: pip && R(pip), tag: tag && R(tag) })),
          labels: [
            ...(f?.plates ?? []).flatMap(({ p, tag }) => (tag && p.tag ? [{ kind: p.kind, id: p.id, text: p.tag.text, fontPx: 11, ...R(tag) }] : [])),
            ...(f?.districts ?? []).map(({ d, rect }) => ({ kind: 'district', id: d.id, text: d.text, fontPx: 11, ...R(rect) })),
          ],
          chevrons: (f?.chevrons ?? []).map((ch) => ({ id: ch.id, dir: ch.dir, tonight: ch.tonight, ...R(ch.rect) })),
          venueAnchors: (L?.venueAnchors ?? []).map((a) => ({ id: a.id, x: a.wx * z - cam.x, y: a.wy * z - cam.y })),
          exclusions: c.excl, bottomInset: c.bottomInset, safe: safeRect(), framedId: framedRef.current, frameCam: f && { ...f.cam, z: f.z },
          hiring: [...hiringRef.current.ids],
        };
      },
      resolveTap: (x: number, y: number) => resolveTap({ x, y }, tapLayout()),
      dayJobs: dayJobSystem, // the app's own instance (a dev-URL import can be a different module copy after HMR)
      spriteRect: (id: string) => {
        const b = plan.buildings.find((bd) => bd.venue?.id === id || bd.shop?.id === id || bd.landmark?.id === id);
        if (!b) return null;
        const r = spriteRectWorld(b), z = zoomRef.current, cam = cameraRef.current;
        return { x: r.x * z - cam.x, y: r.y * z - cam.y, w: r.w * z, h: r.h * z, world: r };
      },
    };
  }, [plan, size, safeRect, tapLayout]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    try { canvasRef.current?.setPointerCapture(e.pointerId); } catch { /* best-effort */ }
    animRef.current = null; // a touch takes the camera back from any glide
    provisionalRef.current = false;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 1) {
      panRef.current = { startX: e.clientX, startY: e.clientY, camX: cameraRef.current.x, camY: cameraRef.current.y, moved: false };
      pinchRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) };
      panRef.current = null;
    }
  }, []);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const pt = pointersRef.current.get(e.pointerId);
      if (!pt) return;
      pt.x = e.clientX; pt.y = e.clientY;
      if (pointersRef.current.size >= 2 && pinchRef.current) {
        const [a, b] = [...pointersRef.current.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const rect = canvasRef.current?.getBoundingClientRect();
        const midX = (a.x + b.x) / 2 - (rect?.left ?? 0);
        const midY = (a.y + b.y) / 2 - (rect?.top ?? 0);
        if (pinchRef.current.dist > 0) zoomAt(midX, midY, dist / pinchRef.current.dist);
        pinchRef.current.dist = dist;
      } else if (panRef.current) {
        const dx = e.clientX - panRef.current.startX;
        const dy = e.clientY - panRef.current.startY;
        if (Math.abs(dx) + Math.abs(dy) > 8) panRef.current.moved = true;
        cameraRef.current = clampCamera(panRef.current.camX - dx, panRef.current.camY - dy);
      }
    },
    [clampCamera, zoomAt],
  );

  const endPointer = useCallback(
    (e: React.PointerEvent, tap: boolean) => {
      const pan = panRef.current;
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) pinchRef.current = null;
      if (pointersRef.current.size === 0) { panRef.current = null; saveView(); } // pan / pinch end
      if (!tap || !pan || pan.moved || pinchRef.current) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      // Resolve against exactly what is drawn (see resolveTap for the order).
      const hit = resolveTap({ x: e.clientX - rect.left, y: e.clientY - rect.top }, tapLayout());
      if (!hit) return;
      if (hit.kind === 'chevron') {
        const b = venueBuilding(hit.id);
        if (b) { haptics.light(); soundManager.playClick(); animateTo(frameBuilding(b, zoomRef.current), zoomRef.current); }
        return;
      }
      if (hit.kind === 'district') {
        const q = plan.quarters.find((qu) => qu.district.id === hit.id);
        if (q && onDistrictClick) { haptics.light(); soundManager.playClick(); onDistrictClick(q.district); }
        return;
      }
      const b = plan.buildings.find((bd) => (hit.kind === 'venue' ? bd.venue : hit.kind === 'landmark' ? bd.landmark : bd.shop)?.id === hit.id);
      if (b?.venue && onVenueClick) { haptics.light(); soundManager.playClick(); onVenueClick(b.venue); return; }
      if (b?.landmark && onLandmarkClick) { haptics.light(); soundManager.playClick(); onLandmarkClick(b.landmark); return; }
      if (b?.shop && onShopClick) { haptics.light(); soundManager.playClick(); onShopClick(b.shop); }
    },
    [plan, onDistrictClick, onVenueClick, onShopClick, onLandmarkClick, tapLayout, venueBuilding, animateTo, frameBuilding, saveView],
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      zoomAt(e.clientX - (rect?.left ?? 0), e.clientY - (rect?.top ?? 0), e.deltaY < 0 ? 1.12 : 1 / 1.12);
      saveView();
    },
    [zoomAt, saveView],
  );

  const measureText = useCallback((ctx: CanvasRenderingContext2D, font: string, text: string) => {
    const k = `${font}|${text}`;
    let v = measureCacheRef.current.get(k);
    if (v === undefined) { ctx.font = font; v = ctx.measureText(text).width; measureCacheRef.current.set(k, v); }
    return v;
  }, []);

  const render = useCallback(
    (time: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !ground || !sheets || size.w === 0) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      // Recenter / chevron / show-on-map glide.
      const anim = animRef.current;
      if (anim) {
        const t = Math.min(1, (performance.now() - anim.t0) / 250);
        const e = 1 - (1 - t) ** 3;
        zoomRef.current = anim.from.z + (anim.to.z - anim.from.z) * e;
        cameraRef.current = { x: anim.from.x + (anim.to.x - anim.from.x) * e, y: anim.from.y + (anim.to.y - anim.from.y) * e };
        if (t >= 1) { animRef.current = null; saveView(); }
      }
      const z = zoomRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = theme.void;
      ctx.fillRect(0, 0, size.w, size.h);

      ctx.save();
      ctx.translate(-Math.round(cameraRef.current.x), -Math.round(cameraRef.current.y));
      ctx.scale(z, z);
      ctx.drawImage(ground, 0, 0);

      // warm glow around venues (gigs spilling onto the street)
      plan.buildings.forEach((b) => {
        if (!b.venue) return;
        const gx = (b.tx + b.tw / 2) * TILE;
        const gy = (b.ty + b.th / 2) * TILE;
        const pulse = 0.55 + Math.sin(time / 520 + b.tx) * 0.2;
        const rad = Math.max(b.tw, b.th) * TILE * 0.95;
        const g = ctx.createRadialGradient(gx, gy, 3, gx, gy, rad);
        g.addColorStop(0, `rgba(255, 176, 92, ${(0.2 * pulse).toFixed(2)})`);
        g.addColorStop(1, 'rgba(255, 176, 92, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(gx - rad, gy - rad, rad * 2, rad * 2);
      });

      // advance the townsfolk (movement only; drawing is depth-sorted below)
      {
        const dt = Math.min(0.05, lastTimeRef.current ? (time - lastTimeRef.current) / 1000 : 0);
        lastTimeRef.current = time;
        const wset = walkable.set;
        walkersRef.current.forEach((w) => {
          const tgx = (w.ntx + 0.5) * TILE, tgy = (w.nty + 0.9) * TILE;
          const dx = tgx - w.x, dy = tgy - w.y;
          const d = Math.hypot(dx, dy);
          if (d < 0.7) { w.tx = w.ntx; w.ty = w.nty; pickNextTile(w, wset); }
          else {
            const v = w.speed * dt; w.x += (dx / d) * v; w.y += (dy / d) * v; w.phase += v * 0.6;
            // facing → FD sheet row: down 0, left 1, right 2, up 3
            w.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : (dy < 0 ? 3 : 0);
          }
        });
      }

      // depth-sorted draw: buildings, trees and townsfolk by foot Y so walkers
      // are correctly occluded by anything standing in front of them.
      const depth: Array<{ y: number; o?: DepthObj; w?: Walker }> = staticDepth.slice();
      walkersRef.current.forEach((w) => depth.push({ y: w.y, w }));
      depth.sort((a, b) => a.y - b.y);
      depth.forEach((d) => {
        if (d.w) drawPerson(ctx, d.w, charImgsRef.current);
        else if (d.o!.kind === 'building') drawBuildingObj(ctx, sheets, d.o!.b);
        else if (d.o!.kind === 'tree') drawTreeObj(ctx, sheets, d.o!.t);
        else if (d.o!.kind === 'prop') drawPropObj(ctx, sheets, d.o!.p);
        else if (d.o!.kind === 'bench') drawBench(ctx, d.o!.bn.tx * TILE + 8, d.o!.bn.ty * TILE + (d.o!.bn.faceUp ? 6 : 14), d.o!.bn.faceUp);
        else drawFurnitureM(ctx, d.o!.f);
      });

      surgeRef.current = null; // recomputed below if a show is on tonight
      plan.buildings.forEach((b) => {
        if (!b.venue || !tonightVenueIds.has(b.venue.id)) return;
        // Show tonight: warm light spills onto the street + a crowd gathers.
        const cx = (b.tx + b.tw / 2) * TILE;
        const footX = (b.tx + b.tw / 2) * TILE;
        const footY = (b.ty + b.th) * TILE;
        // Project the venue centre to screen space so the mote overlay can
        // stream "scene energy" toward it (first show venue wins).
        if (!surgeRef.current) {
          const zc = zoomRef.current;
          surgeRef.current = {
            x: cx * zc - cameraRef.current.x,
            y: (b.ty + b.th / 2) * TILE * zc - cameraRef.current.y,
          };
        }
        const glow = ctx.createRadialGradient(footX, footY + 4, 2, footX, footY + 4, b.tw * TILE * 0.95);
        glow.addColorStop(0, 'rgba(255, 196, 130, 0.34)');
        glow.addColorStop(1, 'rgba(255, 196, 130, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(footX - b.tw * TILE, footY - 6, b.tw * TILE * 2, b.th * TILE * 0.7 + 12);
        const n = 5;
        for (let i = 0; i < n; i++) {
          // whole world pixels, so the heads land on the texel grid (no shimmer)
          const hx = Math.round(footX + (i - (n - 1) / 2) * 5 + Math.sin(time / 420 + i * 2.1) * 1.3);
          const hy = Math.round(footY + 4 + (i % 2) * 2);
          const bob = Math.round(Math.sin(time / 190 + i * 1.7) * 0.8);
          ctx.fillStyle = 'rgba(0,0,0,0.22)';
          ctx.beginPath();
          ctx.ellipse(hx, hy + 1, 2.2, 1, 0, 0, PI * 2);
          ctx.fill();
          ctx.fillStyle = '#2a2330';
          ctx.fillRect(hx - 1, hy - 3 + bob, 3, 3);
          ctx.fillStyle = WALKER_HAIR[(b.tx + i) % WALKER_HAIR.length];
          ctx.fillRect(hx - 1, hy - 5 + bob, 3, 2);
        }
        const pulse = 0.5 + Math.sin(time / 180) * 0.35;
        ctx.fillStyle = `rgba(247, 37, 133, ${pulse.toFixed(2)})`;
        ctx.fillRect(b.tx * TILE, (b.ty + b.th) * TILE + 1, b.tw * TILE, 2);
      });

      ctx.restore();

      // ── Neon bloom ──────────────────────────────────────────────────────
      // Cheap CRT-style glow: downsample the rendered frame, square it (multiply
      // by itself) to keep only the brights, then add the blurred result back.
      // Makes lit windows / venue marquees / city neon bloom without any
      // per-pixel JS — just four GPU drawImage calls at 1/3 resolution.
      if (BLOOM_ON && !ultra) {
        const lw = Math.max(1, Math.round(size.w / BLOOM_SCALE));
        const lh = Math.max(1, Math.round(size.h / BLOOM_SCALE));
        let lo = fxLoRef.current;
        let lo2 = fxLo2Ref.current;
        if (!lo) lo = fxLoRef.current = document.createElement('canvas');
        if (!lo2) lo2 = fxLo2Ref.current = document.createElement('canvas');
        if (lo.width !== lw || lo.height !== lh) {
          lo.width = lo2.width = lw;
          lo.height = lo2.height = lh;
        }
        const lctx = lo.getContext('2d');
        const l2ctx = lo2.getContext('2d');
        if (lctx && l2ctx) {
          // 1. downsample the full frame
          lctx.globalCompositeOperation = 'source-over';
          lctx.globalAlpha = 1;
          lctx.imageSmoothingEnabled = true;
          lctx.clearRect(0, 0, lw, lh);
          lctx.drawImage(canvas, 0, 0, lw, lh);
          // 2. bright-pass = scene^4 (the base draw plus three self-multiplies:
          //    only the very brightest neon / lit windows / lamp glows survive;
          //    mid-bright pavement falls off, so we bloom the lights without
          //    hazing the whole street out).
          l2ctx.globalCompositeOperation = 'source-over';
          l2ctx.globalAlpha = 1;
          l2ctx.imageSmoothingEnabled = true;
          l2ctx.clearRect(0, 0, lw, lh);
          l2ctx.drawImage(lo, 0, 0);
          l2ctx.globalCompositeOperation = 'multiply';
          l2ctx.drawImage(lo, 0, 0);
          l2ctx.drawImage(lo, 0, 0);
          l2ctx.drawImage(lo, 0, 0); // scene^4 — crush mid-bright pavement, keep only real lights
          l2ctx.globalCompositeOperation = 'source-over';
          // 3. add it back, upscaled (= blurred) and additive
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = BLOOM_STRENGTH;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(lo2, 0, 0, size.w, size.h);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
          ctx.imageSmoothingEnabled = false;
        }
      }

      // per-city colour wash (ties the whole scene to the city's palette)
      ctx.fillStyle = theme.tint;
      ctx.fillRect(0, 0, size.w, size.h);

      // golden-hour grade: warm top light → cooler base, plus soft vignette
      const grade = ctx.createLinearGradient(0, 0, 0, size.h);
      grade.addColorStop(0, 'rgba(255, 210, 150, 0.05)');
      grade.addColorStop(0.55, 'rgba(255, 208, 150, 0.015)');
      grade.addColorStop(1, 'rgba(60, 40, 86, 0.10)');
      ctx.fillStyle = grade;
      ctx.fillRect(0, 0, size.w, size.h);
      const vg = ctx.createRadialGradient(size.w / 2, size.h / 2, Math.min(size.w, size.h) * 0.45, size.w / 2, size.h / 2, Math.max(size.w, size.h) * 0.8);
      vg.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vg.addColorStop(1, 'rgba(10, 8, 20, 0.30)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, size.w, size.h);

      // gentle day↔dusk breathing — a very slow cool wash drifts in and out
      // (~2 min cycle, capped low so the scene never actually goes dark).
      const dusk = 0.5 + Math.sin(time / 19000) * 0.5;
      ctx.fillStyle = `rgba(58, 46, 98, ${(dusk * 0.05).toFixed(3)})`;
      ctx.fillRect(0, 0, size.w, size.h);

      // World-edge fade — wherever the town's rectangular boundary is on screen,
      // dissolve the ground into the city's void colour over a short band so roads
      // and terrain read as fading into the distance instead of stopping dead at a
      // hard rectangular cut. Screen-space only; no world/coord math is touched.
      const FADE = 30;
      const wpx = WORLD_W * TILE * z, hpx = WORLD_H * TILE * z;
      const sL = -cameraRef.current.x, sR = wpx - cameraRef.current.x;
      const sT = -cameraRef.current.y, sB = hpx - cameraRef.current.y;
      const vh = (theme.void || '#000000').replace('#', '');
      const vr = parseInt(vh.slice(0, 2), 16) || 0, vgc = parseInt(vh.slice(2, 4), 16) || 0, vb = parseInt(vh.slice(4, 6), 16) || 0;
      const vSolid = `rgba(${vr},${vgc},${vb},1)`, vClear = `rgba(${vr},${vgc},${vb},0)`;
      const fadeEdge = (gx0: number, gy0: number, gx1: number, gy1: number, rx: number, ry: number, rw: number, rh: number) => {
        const g = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
        g.addColorStop(0, vSolid); g.addColorStop(1, vClear);
        ctx.fillStyle = g; ctx.fillRect(rx, ry, rw, rh);
      };
      if (sL > -FADE && sL < size.w) fadeEdge(sL, 0, sL + FADE, 0, sL, 0, FADE, size.h);            // left
      if (sR > 0 && sR < size.w + FADE) fadeEdge(sR, 0, sR - FADE, 0, sR - FADE, 0, FADE, size.h);  // right
      if (sT > -FADE && sT < size.h) fadeEdge(0, sT, 0, sT + FADE, 0, sT, size.w, FADE);            // top
      if (sB > 0 && sB < size.h + FADE) fadeEdge(0, sB, 0, sB - FADE, 0, sB - FADE, size.w, FADE);  // bottom

      // ── Wayfinding overlay ──────────────────────────────────────────────
      // Screen space, AFTER every post-FX pass, so bloom / tint / vignette /
      // edge fade never grade the plates and labels. Layout at ≤10Hz when its
      // inputs change; the plates re-project through the camera every frame.
      // Re-read the openings about once a second (≈60 frames at 60fps, but not
      // 6s on a slow device): refreshJobs replaces the list outside zustand.
      if (time - hiringAtRef.current >= 1000) { hiringAtRef.current = time; refreshHiring(); }
      const cam = cameraRef.current;
      const chrome = chromeRef.current;
      const ov = overlayRef.current;
      const inputs = [cam.x, cam.y, z, size.w, size.h, dpr, plan, showStates, hiringRef.current.key, chrome.key];
      const stale = !ov.layout || inputs.some((v, i) => v !== ov.inputs[i]);
      if (stale && (!ov.layout || time - ov.at >= 100)) {
        ov.layout = layoutOverlay({
          plan, cam, z, w: size.w, h: size.h, dpr, shows: showStates, hiring: hiringRef.current.ids,
          excl: chrome.excl, safe: safeRect(), bottomInset: chrome.bottomInset,
          measure: (font, text) => measureText(ctx, font, text),
        });
        ov.inputs = inputs;
        ov.at = time;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ov.frame = frameOverlay(ov.layout!, cam, z, dpr, safeRect());
      drawOverlay(ctx, ov.frame, time, pulseRef.current);
    },
    [ground, sheets, staticDepth, size.w, size.h, dpr, plan, tonightVenueIds, showStates, walkable, theme, ultra, saveView, refreshHiring, safeRect, measureText],
  );

  // Read `paused` through a ref so toggling it doesn't tear down + restart the loop.
  const pausedRef = useRef(false);
  useEffect(() => { pausedRef.current = !!paused; }, [paused]);

  useEffect(() => {
    let raf = 0;
    const loop = (t: number) => {
      if (!pausedRef.current) render(t); // skip the heavy draw while a modal covers the map
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [render]);

  const zoomBtn: React.CSSProperties = { width: 40, minWidth: 40, height: 40, padding: 0, fontSize: 20 };
  // ± zoom about the centre of the VISIBLE map (above the nav), not the canvas.
  const zoomButton = (factor: number) => {
    zoomAt(size.w / 2, (size.h - chromeRef.current.bottomInset) / 2, factor);
    saveView();
    haptics.light();
  };

  return (
    // isolation: the map's own z-layers (motes 3, scanlines 4, zoom column 5)
    // stay inside the map instead of painting over CityView's chips.
    <div ref={containerRef} style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative', isolation: 'isolate' }}>
      <canvas
        ref={canvasRef}
        width={Math.max(1, Math.round(size.w * dpr))}
        height={Math.max(1, Math.round(size.h * dpr))}
        style={{ width: size.w, height: size.h, imageRendering: 'pixelated', touchAction: 'none', cursor: 'grab', opacity: ultra && !fxFailed ? 0 : 1 }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => endPointer(e, true)}
        onPointerCancel={(e) => endPointer(e, false)}
        onWheel={handleWheel}
      />
      {/* ULTRA tier only: GPU compositor (CRT + bloom) over the hidden 2D canvas.
          Sits above the transparent canvas (z1) but pointer-through so taps still
          reach the canvas. onFail restores the plain map if the GPU path dies. */}
      {ultra && !fxFailed && (
        <MapCompositor sourceCanvas={canvasRef} width={size.w} height={size.h} dpr={dpr} onFail={() => setFxFailed(true)} />
      )}
      {/* Pixi (WebGL) neon-mote overlay — floats above the map, below the CRT.
          Tinted to the city's palette + surges on show-nights. */}
      <MapFXLayer accents={CITY_ACCENTS[themeKey]} intensity={Math.min(1, tonightVenueIds.size / 3)} surgeRef={surgeRef} />
      {/* CRT scanlines — faint horizontal rule overlay for a premium retro feel.
          Pure CSS (zero per-frame cost), non-interactive, sits above the canvas. */}
      <div
        aria-hidden
        style={{
          position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 4,
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(0,0,0,0.10) 0px, rgba(0,0,0,0.10) 1px, rgba(0,0,0,0) 1px, rgba(0,0,0,0) 3px)',
          opacity: ultra ? 0 : 0.55, // ultra's GPU CRT owns the scanlines instead
          mixBlendMode: 'multiply',
        }}
      />
      <div ref={zoomColRef} style={{ position: 'absolute', right: 10, top: 10, display: 'flex', flexDirection: 'column', gap: 6, zIndex: 5 }}>
        <button type="button" className="snes-hud-btn" style={zoomBtn} aria-label="Zoom in" onClick={() => zoomButton(1.3)}>+</button>
        <button type="button" className="snes-hud-btn" style={zoomBtn} aria-label="Zoom out" onClick={() => zoomButton(1 / 1.3)}>−</button>
        <button type="button" className="snes-hud-btn" style={zoomBtn} aria-label="Recenter map" onClick={() => { recenterMap(); haptics.light(); }}><PixelIcon name="target" size={18} /></button>
      </div>
    </div>
  );
};
