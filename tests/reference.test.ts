// Reference values carried over from the Python engine (PR #1) and basic physics checks.

import { describe, expect, it } from "vitest";
import { dbmToW, dishGainDbi, noiseFloorDbm, wToDbm } from "../src/sim/units";
import { berTheory, capacity, pickMcs, snrForBer } from "../src/sim/mcs";
import { fsplDb, fogDbPerKm, knifeEdgeDb, planeEarthDb, rainDbPerKm } from "../src/sim/propagation";
import { GEO_ALT_KM, LEO_PERIOD_S, slantRangeKm } from "../src/sim/satellite";

describe("units (same values as the Python engine)", () => {
  it("converts power", () => {
    expect(wToDbm(20)).toBeCloseTo(43.01, 2);
    expect(wToDbm(0.1)).toBeCloseTo(20, 6);
    expect(dbmToW(30)).toBeCloseTo(1, 6);
  });
  it("free-space loss: 30 m at 5.5 GHz = 76.8 dB", () => {
    expect(fsplDb(0.03, 5500)).toBeCloseTo(76.8, 1);
  });
  it("noise floor: 80 MHz, NF 6 dB = −89 dBm", () => {
    expect(noiseFloorDbm(80e6, 6)).toBeCloseTo(-89, 1);
  });
  it("20 W Wi-Fi worked example: 48 dBm EIRP, −35.8 dBm RX, 53.2 dB SNR", () => {
    const eirp = wToDbm(20) + 5;
    const rx = eirp - fsplDb(0.03, 5500) - 10 + 3;
    expect(eirp).toBeCloseTo(48, 0);
    expect(rx).toBeCloseTo(-35.8, 1);
    expect(rx - noiseFloorDbm(80e6, 6)).toBeCloseTo(53.2, 1);
  });
});

describe("modulation", () => {
  it("textbook QPSK needs about 13.5 dB for 1e-6, higher orders need more", () => {
    const q = snrForBer(4);
    expect(q).toBeGreaterThan(13);
    expect(q).toBeLessThan(14.5);
    const need = [4, 16, 64, 256, 1024].map((M) => snrForBer(M));
    expect([...need].sort((a, b) => a - b)).toEqual(need);
    expect(berTheory(64, 20)).toBeGreaterThan(berTheory(64, 26));
  });
  it("coded thresholds pick the highest modulation the SNR allows", () => {
    expect(pickMcs("mesh", 4)).toBeNull();
    expect(pickMcs("mesh", 21)?.name).toBe("64-QAM 3/4");
    expect(pickMcs("microwave", 36)?.modulation).toBe("1024-QAM");
    expect(pickMcs("satellite", 7)?.name).toBe("8PSK 2/3");
  });
  it("OFDM capacity counts subcarriers", () => {
    const c = capacity("mesh", 5e6, pickMcs("mesh", 15));
    expect(c.subcarriers).toBe(300);
    expect(c.bps).toBeGreaterThan(5e6);
    expect(c.text).toContain("subcarriers");
  });
});

describe("propagation", () => {
  it("plane-earth beats free space at long range and low antennas", () => {
    expect(planeEarthDb(20, 30, 2)).toBeGreaterThan(fsplDb(20, 400));
  });
  it("knife-edge: grazing ≈ 6 dB, clear ≈ 0", () => {
    expect(knifeEdgeDb(0)).toBeCloseTo(6, 0);
    expect(knifeEdgeDb(-1)).toBe(0);
  });
  it("rain matters at microwave, not at UHF", () => {
    expect(rainDbPerKm(0.4, 50)).toBe(0);
    expect(rainDbPerKm(18, 50)).toBeGreaterThan(3);
    expect(rainDbPerKm(80, 25)).toBeGreaterThan(rainDbPerKm(18, 25));
  });
  it("dense fog ≈ 1–2 dB/km at 80 GHz, negligible at 6 GHz", () => {
    expect(fogDbPerKm(80, "dense")).toBeGreaterThan(1);
    expect(fogDbPerKm(80, "dense")).toBeLessThan(2.5);
    expect(fogDbPerKm(6, "dense")).toBeLessThan(0.05);
  });
  it("dish gain: 0.6 m at 18 GHz ≈ 38.5 dBi", () => {
    expect(dishGainDbi(0.6, 18000)).toBeCloseTo(38.5, 0);
  });
});

describe("satellite geometry", () => {
  it("GEO slant range at 55° ≈ 37,000 km (≈ 250 ms up and down)", () => {
    const r = slantRangeKm(55, GEO_ALT_KM);
    expect(r).toBeGreaterThan(36500);
    expect(r).toBeLessThan(37500);
    expect((2 * r) / 299792.458).toBeGreaterThan(0.24);
  });
  it("LEO at 550 km orbits in ≈ 95 minutes", () => {
    expect(LEO_PERIOD_S / 60).toBeGreaterThan(94);
    expect(LEO_PERIOD_S / 60).toBeLessThan(97);
  });
});
