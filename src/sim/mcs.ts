// Modulation and coding: what each kind of link can carry at a given SNR.
//
// Thresholds are typical "datasheet-style" values for coded links (they include error correction), so they are
// lower than the uncoded textbook QAM curve (see berTheory below, kept from the Python reference engine).

export type Tech = "mesh" | "microwave" | "satellite";

export interface Mcs {
  name: string; // e.g. "64-QAM 3/4"
  modulation: string; // e.g. "64-QAM"
  bits: number; // bits per symbol
  code: number; // coding rate
  snr: number; // dB needed
}

const m = (modulation: string, bits: number, codeTxt: string, snr: number): Mcs => {
  const [a, b] = codeTxt.split("/").map(Number);
  return { name: `${modulation} ${codeTxt}`, modulation, bits, code: a / b, snr };
};

/** OFDM mesh radios (tactical MANET, Wi-Fi/LTE-like). */
export const MESH_MCS: Mcs[] = [
  m("QPSK", 2, "1/2", 5),
  m("QPSK", 2, "3/4", 8),
  m("16-QAM", 4, "1/2", 11),
  m("16-QAM", 4, "3/4", 14),
  m("64-QAM", 6, "2/3", 18),
  m("64-QAM", 6, "3/4", 20),
  m("64-QAM", 6, "5/6", 22),
  m("256-QAM", 8, "3/4", 26),
  m("256-QAM", 8, "5/6", 28),
  m("1024-QAM", 10, "3/4", 31),
  m("1024-QAM", 10, "5/6", 33),
];

/** Single-carrier microwave with adaptive modulation. */
export const MICROWAVE_MCS: Mcs[] = [
  m("QPSK", 2, "9/10", 10),
  m("16-QAM", 4, "9/10", 17),
  m("32-QAM", 5, "9/10", 20),
  m("64-QAM", 6, "9/10", 23),
  m("128-QAM", 7, "9/10", 26),
  m("256-QAM", 8, "9/10", 29),
  m("512-QAM", 9, "9/10", 32),
  m("1024-QAM", 10, "9/10", 35),
  m("2048-QAM", 11, "9/10", 38),
  m("4096-QAM", 12, "9/10", 41),
];

/** Satellite (DVB-S2 style MODCODs; Es/N0 thresholds). */
export const SATELLITE_MCS: Mcs[] = [
  m("QPSK", 2, "1/4", -2.4),
  m("QPSK", 2, "1/2", 1.0),
  m("QPSK", 2, "3/4", 4.0),
  m("8PSK", 3, "2/3", 6.6),
  m("8PSK", 3, "3/4", 7.9),
  m("16APSK", 4, "3/4", 10.2),
  m("16APSK", 4, "5/6", 11.6),
  m("32APSK", 5, "4/5", 13.6),
  m("32APSK", 5, "9/10", 16.1),
];

export const MCS_TABLE: Record<Tech, Mcs[]> = { mesh: MESH_MCS, microwave: MICROWAVE_MCS, satellite: SATELLITE_MCS };

/** Highest MCS the SNR supports, or null if even the lowest fails. */
export function pickMcs(tech: Tech, snrDb: number): Mcs | null {
  let best: Mcs | null = null;
  for (const x of MCS_TABLE[tech]) if (snrDb >= x.snr) best = x;
  return best;
}

export function nextMcsUp(tech: Tech, cur: Mcs | null): Mcs | null {
  const t = MCS_TABLE[tech];
  if (!cur) return t[0];
  const i = t.findIndex((x) => x.name === cur.name);
  return i >= 0 && i < t.length - 1 ? t[i + 1] : null;
}

// --- capacity -----------------------------------------------------------------------------------------------

export const OFDM_SUBCARRIER_HZ = 15_000; // LTE-like spacing
export const OFDM_GUARD = 0.07; // cyclic prefix overhead
export const OFDM_USED = 0.9; // share of the channel used by data subcarriers
export const MESH_MAC_EFFICIENCY = 0.65; // share of airtime left after access overhead
export const SINGLE_CARRIER_ROLLOFF: Record<"microwave" | "satellite", number> = { microwave: 0.15, satellite: 0.2 };

export interface CapacityBreakdown {
  bps: number;
  text: string; // human explanation with the numbers
  subcarriers?: number;
  symbolRate: number; // symbols/s (per subcarrier for OFDM)
}

/** PHY capacity in bit/s for a channel width and MCS. */
export function capacity(tech: Tech, bandwidthHz: number, mcs: Mcs | null): CapacityBreakdown {
  if (!mcs) return { bps: 0, text: "no usable modulation at this SNR", symbolRate: 0 };
  const eff = mcs.bits * mcs.code;
  if (tech === "mesh") {
    const n = Math.floor((bandwidthHz * OFDM_USED) / OFDM_SUBCARRIER_HZ);
    const rs = OFDM_SUBCARRIER_HZ / (1 + OFDM_GUARD);
    const phy = n * rs * eff;
    const bps = phy * MESH_MAC_EFFICIENCY;
    return {
      bps,
      subcarriers: n,
      symbolRate: rs,
      text: `${n} subcarriers × ${(rs / 1000).toFixed(1)} k symbols/s × ${mcs.bits} bits × ${mcs.code.toFixed(2)} code = ${(phy / 1e6).toFixed(1)} Mbps on air; × ${MESH_MAC_EFFICIENCY} airtime for channel access = ${(bps / 1e6).toFixed(1)} Mbps`,
    };
  }
  const rs = bandwidthHz / (1 + SINGLE_CARRIER_ROLLOFF[tech]);
  const bps = rs * eff;
  return {
    bps,
    symbolRate: rs,
    text: `${(bandwidthHz / 1e6).toFixed(0)} MHz ÷ ${(1 + SINGLE_CARRIER_ROLLOFF[tech]).toFixed(2)} roll-off = ${(rs / 1e6).toFixed(1)} M symbols/s × ${mcs.bits} bits × ${mcs.code.toFixed(2)} code = ${(bps / 1e6).toFixed(1)} Mbps (single carrier)`,
  };
}

// --- textbook QAM (uncoded), ported from the Python reference engine (PR #1) -----------------------------------

function erfc(x: number): number {
  // Abramowitz-Stegun 7.1.26, |error| < 1.5e-7
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

export const qFunc = (x: number) => 0.5 * erfc(x / Math.SQRT2);

/** Uncoded BER of Gray-coded square M-QAM at Es/N0 (dB). */
export function berTheory(M: number, snrDb: number): number {
  const mm = Math.sqrt(M);
  const k = Math.log2(M);
  const snr = 10 ** (snrDb / 10);
  return (4 / k) * (1 - 1 / mm) * qFunc(Math.sqrt((3 * snr) / (M - 1)));
}

export function snrForBer(M: number, target = 1e-6): number {
  let lo = -10;
  let hi = 60;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (berTheory(M, mid) > target) lo = mid;
    else hi = mid;
  }
  return hi;
}
