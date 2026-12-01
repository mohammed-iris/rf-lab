// Coverage heat maps (DESIGN.md §4.3): for each cluster tower, the two-way SNR an asset would get at every point.
// Drawn into a small canvas in map coordinates, then shown as an SVG <image> so it zooms with the map.

import { pathLoss } from "../sim/propagation";
import { ASSET_PRESET, MESH_BANDS, MESH_NOISE_FIGURE, TOWER_ANTENNA_DBI, towers, type Scenario } from "../sim/model";
import { MAP_H, MAP_W } from "../sim/terrain";
import { noiseFloorDbm, wToDbm } from "../sim/units";

export const HEAT_STEP = 1; // km

const COLORS: [number, [number, number, number], number][] = [
  [28, [91, 214, 154], 70], // 256-QAM and up
  [20, [170, 214, 110], 60], // 64-QAM
  [11, [244, 162, 97], 48], // 16-QAM
  [5, [255, 107, 107], 34], // QPSK, edge of coverage
];

export function computeHeat(s: Scenario, assetTxW = 5): string | null {
  const tws = towers(s);
  if (!tws.length) return null;
  const nx = Math.round(MAP_W / HEAT_STEP);
  const ny = Math.round(MAP_H / HEAT_STEP);
  const canvas = document.createElement("canvas");
  canvas.width = nx;
  canvas.height = ny;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(nx, ny);
  const best = new Float32Array(nx * ny).fill(-99);
  const p = ASSET_PRESET.car;
  const assetDbm = wToDbm(assetTxW);
  for (const t of tws) {
    const band = MESH_BANDS[t.band];
    const noise = noiseFloorDbm(band.bwHz, MESH_NOISE_FIGURE);
    const towerDbm = wToDbm(t.txW);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * HEAT_STEP;
        const y = (j + 0.5) * HEAT_STEP;
        const d = Math.hypot(x - t.x, y - t.y);
        if (d > 60) continue;
        const pl = pathLoss({ x: t.x, y: t.y, heightM: t.heightM }, { x, y, heightM: p.heightM }, { freqMHz: band.freqMHz, ground: true, clutterDb: band.clutterDb, rainMmH: s.env.rainMmH, fog: s.env.fog }).totalDb;
        // two-way: the weaker direction (usually the asset → tower) decides
        const snr = Math.min(towerDbm, assetDbm) + TOWER_ANTENNA_DBI + p.antennaDbi - pl - noise;
        if (snr > best[j * nx + i]) best[j * nx + i] = snr;
      }
  }
  for (let k = 0; k < nx * ny; k++) {
    const v = best[k];
    const c = COLORS.find(([th]) => v >= th);
    if (!c) continue;
    img.data[k * 4] = c[1][0];
    img.data[k * 4 + 1] = c[1][1];
    img.data[k * 4 + 2] = c[1][2];
    img.data[k * 4 + 3] = c[2];
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

export const HEAT_LEGEND: { label: string; color: string }[] = [
  { label: "256-QAM+", color: "rgb(91,214,154)" },
  { label: "64-QAM", color: "rgb(170,214,110)" },
  { label: "16-QAM", color: "rgb(244,162,97)" },
  { label: "QPSK (edge)", color: "rgb(255,107,107)" },
];
