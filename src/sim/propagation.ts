// Signal loss along a path (DESIGN.md §12): free space, plane-earth for ground radios, terrain line of sight
// with single knife-edge diffraction, Fresnel clearance, clutter, rain (ITU-R P.838 coefficients) and fog
// (ITU-R P.840-style liquid-water model).

import { elevation, landCoverAt } from "./terrain";
import type { Fog } from "./model";

export interface End {
  x: number;
  y: number;
  heightM: number; // antenna above ground
}

export interface LossTerm {
  label: string;
  db: number;
  formula: string;
}

export interface PathResult {
  distanceKm: number;
  totalDb: number;
  terms: LossTerm[];
  los: boolean; // terrain clears the direct line
  fresnelClearance: number; // worst clearance / first Fresnel radius (≥0.6 counts as clear)
  obstacle?: { x: number; y: number; heightM: number }; // the worst point
}

const log10 = Math.log10;

export function fsplDb(dKm: number, fMHz: number): number {
  return 32.44 + 20 * log10(Math.max(dKm, 0.001)) + 20 * log10(fMHz);
}

/** Two-ray plane-earth loss (frequency independent): 40log d − 20log h1 − 20log h2. */
export function planeEarthDb(dKm: number, h1: number, h2: number): number {
  return 40 * log10(Math.max(dKm, 0.001) * 1000) - 20 * log10(Math.max(h1, 1)) - 20 * log10(Math.max(h2, 1));
}

/** ITU-R P.526 knife-edge diffraction loss for parameter ν. */
export function knifeEdgeDb(nu: number): number {
  if (nu <= -0.78) return 0;
  return 6.9 + 20 * log10(Math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1);
}

// ITU-R P.838 rain coefficients (horizontal polarisation, earlier coefficient set), interpolated log-log.
const RAIN_TABLE: [number, number, number][] = [
  [1, 0.0000387, 0.912],
  [4, 0.00065, 1.121],
  [6, 0.00175, 1.308],
  [8, 0.00454, 1.327],
  [10, 0.0101, 1.276],
  [12, 0.0188, 1.217],
  [15, 0.0367, 1.154],
  [20, 0.0751, 1.099],
  [25, 0.124, 1.061],
  [30, 0.187, 1.021],
  [35, 0.263, 0.979],
  [40, 0.35, 0.939],
  [60, 0.707, 0.826],
  [80, 0.999, 0.754],
  [100, 1.12, 0.743],
];

export function rainCoeffs(fGHz: number): { k: number; alpha: number } {
  if (fGHz <= RAIN_TABLE[0][0]) return { k: RAIN_TABLE[0][1], alpha: RAIN_TABLE[0][2] };
  for (let i = 1; i < RAIN_TABLE.length; i++) {
    const [f1, k1, a1] = RAIN_TABLE[i - 1];
    const [f2, k2, a2] = RAIN_TABLE[i];
    if (fGHz <= f2) {
      const t = (log10(fGHz) - log10(f1)) / (log10(f2) - log10(f1));
      return { k: 10 ** (log10(k1) + t * (log10(k2) - log10(k1))), alpha: a1 + t * (a2 - a1) };
    }
  }
  const last = RAIN_TABLE[RAIN_TABLE.length - 1];
  return { k: last[1], alpha: last[2] };
}

/** Specific rain attenuation, dB/km. */
export function rainDbPerKm(fGHz: number, rainMmH: number): number {
  if (rainMmH <= 0 || fGHz < 1) return 0;
  const { k, alpha } = rainCoeffs(fGHz);
  return k * rainMmH ** alpha;
}

/** Rain cells don't cover a whole long path: effective length factor (ITU-R P.530 style). */
export function rainPathFactor(dKm: number, rainMmH: number): number {
  const d0 = 35 * Math.exp(-0.015 * Math.min(rainMmH, 100));
  return 1 / (1 + dKm / d0);
}

export const FOG_WATER_G_M3: Record<Fog, number> = { none: 0, light: 0.05, dense: 0.5 };

/** Fog/cloud specific attenuation, dB/km, from liquid water content (Rayleigh approximation of P.840). */
export function fogDbPerKm(fGHz: number, fog: Fog): number {
  const m = FOG_WATER_G_M3[fog];
  if (!m) return 0;
  const kl = Math.min(0.0008 * fGHz ** 1.9, 4.5); // (dB/km)/(g/m³)
  return kl * m;
}

export interface PathOptions {
  freqMHz: number;
  ground: boolean; // ground radio (plane-earth applies, no Earth bulge in diffraction)
  clutterDb?: number; // per end located in a city (ground radios)
  rainMmH: number;
  fog: Fog;
}

/** Loss between two ends over the terrain. */
export function pathLoss(a: End, b: End, o: PathOptions): PathResult {
  const d = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 0.01);
  const fGHz = o.freqMHz / 1000;
  const terms: LossTerm[] = [];

  const fs = fsplDb(d, o.freqMHz);
  let base = fs;
  let baseFormula = `free space = 32.44 + 20·log₁₀(${d.toFixed(2)} km) + 20·log₁₀(${o.freqMHz} MHz) = ${fs.toFixed(1)} dB`;
  const ha = elevation(a.x, a.y) + a.heightM;
  const hb = elevation(b.x, b.y) + b.heightM;
  if (o.ground) {
    const pe = planeEarthDb(d, a.heightM, b.heightM);
    if (pe > fs) {
      base = pe;
      baseFormula = `ground-reflection (plane earth) = 40·log₁₀(${(d * 1000).toFixed(0)} m) − 20·log₁₀(${a.heightM} m) − 20·log₁₀(${b.heightM} m) = ${pe.toFixed(1)} dB (worse than free space ${fs.toFixed(1)} dB beyond a few km at low antenna heights)`;
    }
  }
  terms.push({ label: o.ground && base !== fs ? "Distance (plane earth)" : "Free-space loss", db: base, formula: baseFormula });

  // terrain profile
  const steps = Math.max(8, Math.ceil(d / 0.25));
  const lam = 299.792458 / o.freqMHz; // metres
  let worstNu = -Infinity;
  let worstClear = Infinity;
  let worst: PathResult["obstacle"];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const d1 = d * t;
    const d2 = d - d1;
    const bulge = o.ground ? 0 : (d1 * d2) / (12.74 * (4 / 3)); // m, k = 4/3
    const hObs = elevation(x, y) + bulge;
    const hLos = ha + (hb - ha) * t;
    const r1 = Math.sqrt((lam * d1 * 1000 * d2 * 1000) / (d * 1000)); // first Fresnel radius, m
    const clearance = hLos - hObs;
    const nu = (-clearance * Math.SQRT2) / r1;
    if (nu > worstNu) {
      worstNu = nu;
      worst = { x, y, heightM: hObs };
    }
    worstClear = Math.min(worstClear, clearance / r1);
  }
  const los = worstClear > 0;
  // ground radios: plane earth already includes the ground; only count real obstructions
  const diff = o.ground ? (worstNu > 0 ? knifeEdgeDb(worstNu) : 0) : knifeEdgeDb(worstNu);
  if (diff > 0.05)
    terms.push({
      label: los ? "Fresnel zone partly blocked" : "Terrain blocks line of sight",
      db: diff,
      formula: `knife-edge diffraction over the worst point (${worst ? Math.round(worst.heightM) : 0} m): ν = ${worstNu.toFixed(2)} → J(ν) = 6.9 + 20·log₁₀(√((ν−0.1)²+1) + ν − 0.1) = ${diff.toFixed(1)} dB`,
    });

  if (o.ground && o.clutterDb) {
    const urbanEnds = [a, b].filter((e) => landCoverAt(e.x, e.y) === "urban").length;
    if (urbanEnds)
      terms.push({ label: "City clutter", db: urbanEnds * o.clutterDb, formula: `${urbanEnds} end(s) in the city × ${o.clutterDb} dB building clutter at this band` });
  }

  const gRain = rainDbPerKm(fGHz, o.rainMmH);
  if (gRain > 0) {
    const r = rainPathFactor(d, o.rainMmH);
    const db = gRain * d * r;
    if (db > 0.05)
      terms.push({ label: "Rain", db, formula: `${gRain.toFixed(3)} dB/km (ITU-R P.838 at ${fGHz.toFixed(1)} GHz, ${o.rainMmH} mm/h) × ${d.toFixed(1)} km × ${r.toFixed(2)} (rain cell size factor) = ${db.toFixed(1)} dB` });
  }
  const gFog = fogDbPerKm(fGHz, o.fog);
  if (gFog > 0) {
    const db = gFog * d;
    if (db > 0.05) terms.push({ label: "Fog", db, formula: `${gFog.toFixed(3)} dB/km (${o.fog} fog, ${fGHz.toFixed(1)} GHz) × ${d.toFixed(1)} km = ${db.toFixed(1)} dB` });
  }

  const totalDb = terms.reduce((s, t) => s + t.db, 0);
  return { distanceKm: d, totalDb, terms, los, fresnelClearance: worstClear, obstacle: worst };
}

/** Highest terrain elevation angle (degrees) seen from a point toward an azimuth, within maxKm. */
export function horizonAngleDeg(x: number, y: number, antennaM: number, azimuthDeg: number, maxKm = 30): number {
  const h0 = elevation(x, y) + antennaM;
  const az = (azimuthDeg * Math.PI) / 180;
  const dx = Math.sin(az);
  const dy = -Math.cos(az); // north is up (−y)
  let best = -90;
  for (let d = 0.25; d <= maxKm; d += 0.25) {
    const h = elevation(x + dx * d, y + dy * d);
    const ang = (Math.atan2(h - h0, d * 1000) * 180) / Math.PI;
    if (ang > best) best = ang;
  }
  return best;
}
