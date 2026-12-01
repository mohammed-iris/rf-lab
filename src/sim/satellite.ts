// Satellite geometry and link budgets (DESIGN.md §4.4).
// GEO: fixed in the sky, whole region in view. LEO: one satellite at 550 km on a repeating pass.
// The region is small compared with a footprint, so every node sees the satellite at the same elevation/azimuth
// (simplification; terrain and buildings can still block an individual node's sky view).

import { C, K_DBW, dishGainDbi, log10 } from "./units";
import { fogDbPerKm, fsplDb, horizonAngleDeg, rainDbPerKm, rainPathFactor } from "./propagation";
import { GS_SYSTEM_TEMP_K, SAT_BANDS, type Fog, type SatelliteCfg } from "./model";
import { landCoverAt } from "./terrain";

export const RE_KM = 6371;
export const GEO_ALT_KM = 35786;
export const LEO_ALT_KM = 550;
const MU = 398600.4418; // km³/s²
export const LEO_PERIOD_S = 2 * Math.PI * Math.sqrt((RE_KM + LEO_ALT_KM) ** 3 / MU);
export const LEO_MIN_EL = 10; // degrees
export const LEO_CROSS_TRACK_DEG = 2.5; // closest approach → max elevation ≈ 61°
export const GEO_EL = 55;
export const GEO_AZ = 200;
export const URBAN_MIN_EL = 20; // buildings block the sky below this in the city
const RAIN_HEIGHT_KM = 4;
const FOG_LAYER_KM = 0.5;

export interface SatPosition {
  visible: boolean;
  elDeg: number;
  azDeg: number;
  slantKm: number;
}

export function slantRangeKm(elDeg: number, altKm: number): number {
  const r = RE_KM + altKm;
  const e = (elDeg * Math.PI) / 180;
  return Math.sqrt(r * r - (RE_KM * Math.cos(e)) ** 2) - RE_KM * Math.sin(e);
}

/** Satellite position seen from the region at simulation time t (seconds). */
export function satPosition(cfg: SatelliteCfg, tS: number): SatPosition {
  if (cfg.mode === "GEO") return { visible: true, elDeg: GEO_EL, azDeg: GEO_AZ, slantKm: slantRangeKm(GEO_EL, GEO_ALT_KM) };
  const r = RE_KM + LEO_ALT_KM;
  const phase = ((tS % LEO_PERIOD_S) + LEO_PERIOD_S) % LEO_PERIOD_S;
  // start the scenario 4 minutes before closest approach so the first pass is soon
  const a = 2 * Math.PI * ((phase + LEO_PERIOD_S / 2 - 240) / LEO_PERIOD_S) - Math.PI; // along-track angle
  const c = (LEO_CROSS_TRACK_DEG * Math.PI) / 180;
  const cosG = Math.cos(a) * Math.cos(c);
  const g = Math.acos(Math.max(-1, Math.min(1, cosG)));
  const el = g < 1e-9 ? 90 : (Math.atan((cosG - RE_KM / r) / Math.sin(g)) * 180) / Math.PI;
  const slant = Math.sqrt(r * r + RE_KM * RE_KM - 2 * r * RE_KM * cosG);
  // track runs north → south, passing to the east
  const az = ((Math.atan2(Math.sin(c), -Math.sin(a) * Math.cos(c)) * 180) / Math.PI + 360) % 360;
  return { visible: el >= LEO_MIN_EL, elDeg: el, azDeg: az, slantKm: slant };
}

export interface PassInfo {
  inView: boolean;
  secondsToNextPass: number; // 0 when in view
  windowRemainingS: number; // time left in the current pass (0 when not in view)
  passDurationS: number;
}

export function passInfo(cfg: SatelliteCfg, tS: number): PassInfo {
  if (cfg.mode === "GEO") return { inView: true, secondsToNextPass: 0, windowRemainingS: Infinity, passDurationS: Infinity };
  const step = 5;
  const inView = satPosition(cfg, tS).visible;
  let t = tS;
  if (inView) {
    while (satPosition(cfg, t).visible && t - tS < LEO_PERIOD_S) t += step;
    let start = tS;
    while (satPosition(cfg, start - step).visible && tS - start < LEO_PERIOD_S) start -= step;
    return { inView, secondsToNextPass: 0, windowRemainingS: t - tS, passDurationS: t - start };
  }
  while (!satPosition(cfg, t).visible && t - tS < LEO_PERIOD_S * 1.1) t += step;
  let end = t;
  while (satPosition(cfg, end).visible && end - t < LEO_PERIOD_S) end += step;
  return { inView, secondsToNextPass: t - tS, windowRemainingS: 0, passDurationS: end - t };
}

export interface SatHop {
  ok: boolean;
  reason?: string;
  snrDb: number;
  terms: { label: string; db: number; formula: string }[];
  delayS: number;
}

function slantAtten(fGHz: number, elDeg: number, rainMmH: number, fog: Fog) {
  const s = Math.sin((Math.max(elDeg, 5) * Math.PI) / 180);
  const terms: SatHop["terms"] = [];
  const gas = (fGHz > 20 ? 0.8 : 0.3) / s;
  terms.push({ label: "Atmosphere", db: gas, formula: `oxygen and water vapour ≈ ${(fGHz > 20 ? 0.8 : 0.3)} dB at zenith ÷ sin(${elDeg.toFixed(0)}°) = ${gas.toFixed(1)} dB` });
  const g = rainDbPerKm(fGHz, rainMmH);
  if (g > 0) {
    const ls = RAIN_HEIGHT_KM / s;
    const lg = ls * Math.cos((elDeg * Math.PI) / 180);
    const db = g * ls * rainPathFactor(lg, rainMmH);
    terms.push({ label: "Rain", db, formula: `${g.toFixed(3)} dB/km (P.838, ${fGHz} GHz, ${rainMmH} mm/h) × ${ls.toFixed(1)} km through rain up to ${RAIN_HEIGHT_KM} km × cell factor ${rainPathFactor(lg, rainMmH).toFixed(2)} = ${db.toFixed(1)} dB` });
  }
  const f = fogDbPerKm(fGHz, fog);
  if (f > 0) {
    const db = (f * FOG_LAYER_KM) / s;
    terms.push({ label: "Fog / cloud", db, formula: `${f.toFixed(3)} dB/km × ${(FOG_LAYER_KM / s).toFixed(2)} km through a ${FOG_LAYER_KM} km layer = ${db.toFixed(2)} dB` });
  }
  return terms;
}

export interface Terminal {
  x: number;
  y: number;
  heightM: number;
  dishM: number;
  bucW: number;
}

function skyBlocked(t: Terminal, pos: SatPosition): string | undefined {
  if (landCoverAt(t.x, t.y) === "urban" && pos.elDeg < URBAN_MIN_EL) return `buildings block the sky below ${URBAN_MIN_EL}° (satellite at ${pos.elDeg.toFixed(0)}°)`;
  const hz = horizonAngleDeg(t.x, t.y, t.heightM, pos.azDeg);
  if (hz >= pos.elDeg - 1) return `terrain blocks the view toward the satellite (horizon ${hz.toFixed(0)}° vs satellite ${pos.elDeg.toFixed(0)}°)`;
  return undefined;
}

/** Terminal → satellite (uplink). */
export function uplink(cfg: SatelliteCfg, pos: SatPosition, t: Terminal, rainMmH: number, fog: Fog): SatHop {
  const p = SAT_BANDS[cfg.band];
  const sat = cfg.mode === "GEO" ? p.geo : p.leo;
  const terms: SatHop["terms"] = [];
  if (!pos.visible) return { ok: false, reason: `satellite below the horizon (${pos.elDeg.toFixed(0)}°)`, snrDb: -99, terms, delayS: 0 };
  const blocked = skyBlocked(t, pos);
  if (blocked) return { ok: false, reason: blocked, snrDb: -99, terms, delayS: 0 };
  const g = dishGainDbi(t.dishM, p.upMHz);
  const eirp = 10 * log10(t.bucW) + g;
  const fs = fsplDb(pos.slantKm, p.upMHz);
  terms.push({ label: "Terminal EIRP", db: -eirp, formula: `${t.bucW} W BUC = ${(10 * log10(t.bucW)).toFixed(1)} dBW + ${t.dishM} m dish ${g.toFixed(1)} dBi = ${eirp.toFixed(1)} dBW` });
  terms.push({ label: "Free-space loss", db: fs, formula: `32.44 + 20·log₁₀(${pos.slantKm.toFixed(0)} km) + 20·log₁₀(${p.upMHz} MHz) = ${fs.toFixed(1)} dB` });
  const att = slantAtten(p.upMHz / 1000, pos.elDeg, rainMmH, fog);
  terms.push(...att);
  const cn0 = eirp - fs - att.reduce((s, x) => s + x.db, 0) + sat.gtDbK - K_DBW;
  const snr = cn0 - 10 * log10(p.carrierHz);
  terms.push({ label: "Satellite G/T", db: -sat.gtDbK, formula: `satellite receive figure of merit ${sat.gtDbK} dB/K; C/N₀ = EIRP − losses + G/T + 228.6 = ${cn0.toFixed(1)} dBHz; SNR = C/N₀ − 10·log₁₀(${p.carrierHz / 1e6} MHz) = ${snr.toFixed(1)} dB` });
  return { ok: true, snrDb: snr, terms, delayS: (pos.slantKm * 1000) / C };
}

/** Satellite → ground station (downlink). */
export function downlink(cfg: SatelliteCfg, pos: SatPosition, gs: { x: number; y: number; dishM: number }, rainMmH: number, fog: Fog): SatHop {
  const p = SAT_BANDS[cfg.band];
  const sat = cfg.mode === "GEO" ? p.geo : p.leo;
  const terms: SatHop["terms"] = [];
  if (!pos.visible) return { ok: false, reason: `satellite below the horizon (${pos.elDeg.toFixed(0)}°)`, snrDb: -99, terms, delayS: 0 };
  const blocked = skyBlocked({ x: gs.x, y: gs.y, heightM: 5, dishM: gs.dishM, bucW: 0 }, pos);
  if (blocked) return { ok: false, reason: blocked, snrDb: -99, terms, delayS: 0 };
  const g = dishGainDbi(gs.dishM, p.downMHz);
  const gt = g - 10 * log10(GS_SYSTEM_TEMP_K);
  const fs = fsplDb(pos.slantKm, p.downMHz);
  terms.push({ label: "Satellite EIRP", db: -sat.eirpDbw, formula: `${sat.eirpDbw} dBW toward the region` });
  terms.push({ label: "Free-space loss", db: fs, formula: `32.44 + 20·log₁₀(${pos.slantKm.toFixed(0)} km) + 20·log₁₀(${p.downMHz} MHz) = ${fs.toFixed(1)} dB` });
  const att = slantAtten(p.downMHz / 1000, pos.elDeg, rainMmH, fog);
  terms.push(...att);
  const cn0 = sat.eirpDbw - fs - att.reduce((s, x) => s + x.db, 0) + gt - K_DBW;
  const snr = cn0 - 10 * log10(p.transponderHz);
  terms.push({ label: "Ground station G/T", db: -gt, formula: `${gs.dishM} m dish ${g.toFixed(1)} dBi − 10·log₁₀(${GS_SYSTEM_TEMP_K} K) = ${gt.toFixed(1)} dB/K; SNR over ${p.transponderHz / 1e6} MHz = ${snr.toFixed(1)} dB` });
  return { ok: true, snrDb: snr, terms, delayS: (pos.slantKm * 1000) / C };
}
