// The fictional region: 100 × 80 km. x grows east, y grows south (same as screen), both in km.
// Terrain types (DESIGN.md §3.1a): mountains, coast + sea + islands, a small city, open plains.

export const MAP_W = 100;
export const MAP_H = 80;

export type Pt = [number, number];
export type LandCover = "sea" | "open" | "urban";

export interface Peak {
  x: number;
  y: number;
  h: number; // metres above the land base
  sx: number; // spread east-west, km
  sy: number; // spread north-south, km
  rot?: number; // degrees
}

export interface Place {
  name: string;
  x: number;
  y: number;
  kind: "mountain" | "city" | "island" | "sea" | "plain";
}

export const MAINLAND: Pt[] = [
  [0, 0], [56, 0], [59, 6], [55, 13], [58, 20], [56, 27], [60, 33], [57, 40], [61, 47], [57, 55],
  [60, 62], [56, 70], [59, 76], [57, 80], [0, 80],
];

export const ISLANDS: { name: string; poly: Pt[] }[] = [
  { name: "Kestrel Island", poly: [[70, 14], [75, 12], [79, 15], [79, 21], [75, 24], [70, 22], [68, 18]] },
  { name: "Tern Island", poly: [[84, 38], [89, 37], [92, 41], [90, 46], [85, 47], [82, 43]] },
];

export const CITY: Pt[] = [[47, 30], [54, 29], [57, 33], [55, 38], [48, 38], [46, 34]];

export const PEAKS: Peak[] = [
  // Greyridge Mountains: a range running north-south that shadows the plains from the coast
  { x: 30, y: 14, h: 1400, sx: 4.5, sy: 6 },
  { x: 36, y: 24, h: 1150, sx: 3.5, sy: 6, rot: 15 },
  { x: 33, y: 35, h: 950, sx: 3.5, sy: 5 },
  { x: 24, y: 26, h: 800, sx: 4, sy: 4 },
  { x: 38, y: 46, h: 650, sx: 3, sy: 5 },
  // island hills
  { x: 74, y: 18, h: 220, sx: 1.8, sy: 1.8 },
  { x: 87, y: 42, h: 140, sx: 1.6, sy: 1.6 },
];

export const PLACES: Place[] = [
  { name: "GREYRIDGE MTNS", x: 20, y: 8, kind: "mountain" },
  { name: "NORTHPORT", x: 47, y: 41, kind: "city" },
  { name: "AMBER PLAINS", x: 15, y: 62, kind: "plain" },
  { name: "KESTREL IS.", x: 69, y: 27, kind: "island" },
  { name: "TERN IS.", x: 83, y: 51, kind: "island" },
  { name: "STRAIT OF MIST", x: 66, y: 66, kind: "sea" },
];

export const LAND_BASE_M = 15;

export function inPoly(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function peakHeight(p: Peak, x: number, y: number): number {
  const a = ((p.rot ?? 0) * Math.PI) / 180;
  const dx = x - p.x;
  const dy = y - p.y;
  const u = dx * Math.cos(a) + dy * Math.sin(a);
  const v = -dx * Math.sin(a) + dy * Math.cos(a);
  return p.h * Math.exp(-0.5 * ((u / p.sx) ** 2 + (v / p.sy) ** 2));
}

export function isLand(x: number, y: number): boolean {
  return inPoly(x, y, MAINLAND) || ISLANDS.some((i) => inPoly(x, y, i.poly));
}

function elevationExact(x: number, y: number): number {
  if (!isLand(x, y)) return 0;
  let h = LAND_BASE_M;
  for (const p of PEAKS) h += peakHeight(p, x, y);
  return h;
}

export function landCoverAt(x: number, y: number): LandCover {
  if (!isLand(x, y)) return "sea";
  return inPoly(x, y, CITY) ? "urban" : "open";
}

// --- cached grid for fast lookups -----------------------------------------------------------------------------

export const GRID_STEP = 0.25; // km
const NX = Math.round(MAP_W / GRID_STEP) + 1;
const NY = Math.round(MAP_H / GRID_STEP) + 1;
let grid: Float32Array | null = null;

function ensureGrid(): Float32Array {
  if (grid) return grid;
  grid = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) grid[j * NX + i] = elevationExact(i * GRID_STEP, j * GRID_STEP);
  return grid;
}

/** Terrain height in metres (bilinear on a 250 m grid). Outside the map: sea level. */
export function elevation(x: number, y: number): number {
  const g = ensureGrid();
  const fx = x / GRID_STEP;
  const fy = y / GRID_STEP;
  if (fx < 0 || fy < 0 || fx > NX - 1 || fy > NY - 1) return 0;
  const i = Math.min(Math.floor(fx), NX - 2);
  const j = Math.min(Math.floor(fy), NY - 2);
  const tx = fx - i;
  const ty = fy - j;
  const a = g[j * NX + i];
  const b = g[j * NX + i + 1];
  const c = g[(j + 1) * NX + i];
  const d = g[(j + 1) * NX + i + 1];
  return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
}

export function distanceKm(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Grid reference like "AC 03" (10 km squares). */
export function gridRef(x: number, y: number): string {
  const col = String.fromCharCode(65 + Math.min(25, Math.max(0, Math.floor(x / 10))));
  const row = String(Math.max(0, Math.floor(y / 10)) + 1).padStart(2, "0");
  return `A${col} ${row}`;
}
