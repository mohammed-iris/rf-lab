// Power units and basic RF constants.

export const C = 299_792_458; // m/s
export const K_DBW = -228.6; // Boltzmann's constant, dBW/K/Hz
export const KTB_DBM_HZ = -174; // thermal noise density at 290 K, dBm/Hz

export const log10 = Math.log10;

export function wToDbm(w: number): number {
  if (w <= 0) throw new Error("power must be above zero");
  return 10 * log10(w * 1000);
}

export function dbmToW(dbm: number): number {
  return 10 ** (dbm / 10) / 1000;
}

export function dbmToDbw(dbm: number): number {
  return dbm - 30;
}

/** Wavelength in metres. */
export function wavelength(freqMHz: number): number {
  return C / (freqMHz * 1e6);
}

/** Thermal noise floor in dBm for a bandwidth and receiver noise figure. */
export function noiseFloorDbm(bandwidthHz: number, noiseFigureDb: number): number {
  return KTB_DBM_HZ + 10 * log10(bandwidthHz) + noiseFigureDb;
}

/** Parabolic dish gain in dBi (aperture efficiency 0.55). */
export function dishGainDbi(diameterM: number, freqMHz: number, efficiency = 0.55): number {
  const lam = wavelength(freqMHz);
  return 10 * log10(efficiency * (Math.PI * diameterM / lam) ** 2);
}

export function fmtPower(dbm: number): string {
  const w = dbmToW(dbm);
  const p = w >= 1 ? `${+w.toFixed(w >= 10 ? 0 : 1)} W` : `${+(w * 1000).toFixed(w * 1000 >= 10 ? 0 : 1)} mW`;
  return `${p} = ${dbm.toFixed(1)} dBm`;
}

export function fmtRate(bps: number): string {
  if (bps >= 1e9) return `${(bps / 1e9).toFixed(2)} Gbps`;
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(bps >= 1e8 ? 0 : 1)} Mbps`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(0)} kbps`;
  return `${bps.toFixed(0)} bps`;
}
