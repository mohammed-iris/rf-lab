// Scenario data: what the user places and configures in Config mode (DESIGN.md §6.1a, §7).
// Defaults are generic "datasheet-style" presets, not real products.

export type NodeKind = "cc" | "gs" | "tower" | "asset";
export type ClusterId = "A" | "B";
export type Membership = ClusterId | "SATCOM";
export type AssetIcon = "post" | "car" | "boat";
export type MeshBand = "UHF" | "LS";
export type MwBand = 6 | 11 | 18 | 23 | 80;
export type SatMode = "GEO" | "LEO";
export type SatBand = "Ku" | "Ka";
export type Fog = "none" | "light" | "dense";

export interface BaseNode {
  id: string;
  kind: NodeKind;
  name: string; // device ID shown on the map
  desc: string;
  x: number; // km
  y: number; // km
}

export interface CommandCenter extends BaseNode {
  kind: "cc";
}

export interface GroundStation extends BaseNode {
  kind: "gs";
  dishM: number;
}

export interface Tower extends BaseNode {
  kind: "tower";
  cluster: ClusterId;
  heightM: number;
  txW: number;
  band: MeshBand;
}

export interface Asset extends BaseNode {
  kind: "asset";
  icon: AssetIcon;
  membership: Membership;
  streamMbps: number;
  txW: number;
}

export type Node = CommandCenter | GroundStation | Tower | Asset;

export interface MicrowaveCfg {
  band: MwBand;
  dishM: number;
  heightGsM: number;
  heightCcM: number;
}

export interface SatelliteCfg {
  mode: SatMode;
  band: SatBand;
  poolMbps: number;
}

export interface EnvCfg {
  rainMmH: number;
  fog: Fog;
}

export interface Scenario {
  version: 1;
  name: string;
  nodes: Node[];
  microwave: MicrowaveCfg;
  satellite: SatelliteCfg;
  env: EnvCfg;
}

// --- limits (DESIGN.md §3.2) ---------------------------------------------------------------------------------

export const LIMITS = { cc: 1, gs: 1, tower: 2, asset: 5 } as const;

// --- presets -------------------------------------------------------------------------------------------------

export const MESH_BANDS: Record<MeshBand, { label: string; freqMHz: number; bwHz: number; clutterDb: number }> = {
  UHF: { label: "UHF 400 MHz · 5 MHz channel", freqMHz: 400, bwHz: 5e6, clutterDb: 12 },
  LS: { label: "L/S 2.2 GHz · 20 MHz channel", freqMHz: 2200, bwHz: 20e6, clutterDb: 18 },
};
export const MESH_NOISE_FIGURE = 7;
export const TOWER_ANTENNA_DBI = 6; // omni
export const ASSET_PRESET: Record<AssetIcon, { label: string; heightM: number; antennaDbi: number; satDishM: number; satBucW: number }> = {
  post: { label: "Fixed post", heightM: 6, antennaDbi: 3, satDishM: 0.75, satBucW: 3 },
  car: { label: "Vehicle", heightM: 2.5, antennaDbi: 3, satDishM: 0.6, satBucW: 2 },
  boat: { label: "Boat", heightM: 4, antennaDbi: 3, satDishM: 0.6, satBucW: 2 },
};

export const MW_BANDS: Record<MwBand, { txDbm: number; bwHz: number; typicalHopKm: string }> = {
  6: { txDbm: 27, bwHz: 28e6, typicalHopKm: "30–60" },
  11: { txDbm: 24, bwHz: 40e6, typicalHopKm: "15–40" },
  18: { txDbm: 20, bwHz: 56e6, typicalHopKm: "5–15" },
  23: { txDbm: 18, bwHz: 56e6, typicalHopKm: "3–10" },
  80: { txDbm: 15, bwHz: 500e6, typicalHopKm: "1–5" },
};
export const MW_NOISE_FIGURE = 6;

export interface SatBandPreset {
  upMHz: number;
  downMHz: number;
  carrierHz: number; // uplink carrier per terminal
  transponderHz: number; // downlink to the ground station
  geo: { gtDbK: number; eirpDbw: number };
  leo: { gtDbK: number; eirpDbw: number };
}
export const SAT_BANDS: Record<SatBand, SatBandPreset> = {
  Ku: { upMHz: 14000, downMHz: 12000, carrierHz: 5e6, transponderHz: 36e6, geo: { gtDbK: 9, eirpDbw: 50 }, leo: { gtDbK: -9, eirpDbw: 36 } },
  Ka: { upMHz: 30000, downMHz: 20000, carrierHz: 10e6, transponderHz: 100e6, geo: { gtDbK: 14, eirpDbw: 56 }, leo: { gtDbK: -4, eirpDbw: 42 } },
};
export const TOWER_SAT_TERMINAL = { dishM: 0.98, bucW: 4 };
export const GS_SYSTEM_TEMP_K = 150;

// --- typical / limit ranges used by the advisor (DESIGN.md §7) -------------------------------------------------

export const RANGES = {
  towerTxW: { typical: [1, 20], max: 50 },
  assetTxW: { typical: [1, 20], max: 50 },
  towerHeightM: { typical: [10, 60], max: 100 },
  streamMbps: { min: 0.05, max: 20 },
  dishM: { typical: [0.3, 1.8] },
  gsDishM: { typical: [2.4, 9] },
} as const;

// --- helpers -------------------------------------------------------------------------------------------------

let seq = 0;
export function newId(kind: NodeKind): string {
  seq += 1;
  return `${kind}-${Date.now().toString(36)}-${seq}`;
}

export function makeNode(kind: NodeKind, x: number, y: number, s: Scenario, extra: Partial<Node> = {}): Node {
  const count = s.nodes.filter((n) => n.kind === kind).length;
  const base = { id: newId(kind), x, y, desc: "" };
  switch (kind) {
    case "cc":
      return { ...base, kind, name: "C2-HQ", ...extra } as CommandCenter;
    case "gs":
      return { ...base, kind, name: "GS-1", dishM: 3.7, ...extra } as GroundStation;
    case "tower": {
      const taken = new Set(s.nodes.filter((n): n is Tower => n.kind === "tower").map((t) => t.cluster));
      const cluster: ClusterId = taken.has("A") ? "B" : "A";
      return { ...base, kind, name: `TWR-${cluster}`, cluster, heightM: 30, txW: 10, band: "UHF", ...extra } as Tower;
    }
    case "asset":
      return { ...base, kind, name: `ASSET-${count + 1}`, icon: "post", membership: "A", streamMbps: 2, txW: 5, ...extra } as Asset;
  }
}

export function canPlace(kind: NodeKind, s: Scenario): boolean {
  return s.nodes.filter((n) => n.kind === kind).length < LIMITS[kind];
}

export function emptyScenario(): Scenario {
  return {
    version: 1,
    name: "New scenario",
    nodes: [],
    microwave: { band: 18, dishM: 0.6, heightGsM: 30, heightCcM: 30 },
    satellite: { mode: "GEO", band: "Ku", poolMbps: 50 },
    env: { rainMmH: 0, fog: "none" },
  };
}

export const towers = (s: Scenario) => s.nodes.filter((n): n is Tower => n.kind === "tower");
export const assets = (s: Scenario) => s.nodes.filter((n): n is Asset => n.kind === "asset");
export const findCc = (s: Scenario) => s.nodes.find((n): n is CommandCenter => n.kind === "cc");
export const findGs = (s: Scenario) => s.nodes.find((n): n is GroundStation => n.kind === "gs");
export const towerOf = (s: Scenario, c: ClusterId) => towers(s).find((t) => t.cluster === c);

const clamp = (v: unknown, min: number, max: number, or: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or;
const oneOf = <T>(v: unknown, allowed: readonly T[], or: T): T => (allowed.includes(v as T) ? (v as T) : or);
const words = (v: unknown, max: number, or: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : or);
const keys = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as T[];
const record = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

/** Read a scenario file. Values out of range are corrected, so a damaged file can't stop the app. Throws with a readable message. */
export function parseScenario(text: string): Scenario {
  let d: unknown;
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error("this file isn't valid JSON");
  }
  const s = record(d);
  if (s.version !== 1 || !Array.isArray(s.nodes)) throw new Error("not an RF Lab scenario (version 1)");
  const base = emptyScenario();
  const mw = record(s.microwave);
  const sat = record(s.satellite);
  const env = record(s.env);
  const out: Scenario = {
    version: 1,
    name: words(s.name, 80, "Loaded scenario"),
    nodes: [],
    microwave: {
      band: oneOf<MwBand>(mw.band, [6, 11, 18, 23, 80], base.microwave.band),
      dishM: clamp(mw.dishM, 0.3, 1.8, base.microwave.dishM),
      heightGsM: clamp(mw.heightGsM, 5, 100, base.microwave.heightGsM),
      heightCcM: clamp(mw.heightCcM, 5, 100, base.microwave.heightCcM),
    },
    satellite: {
      mode: oneOf<SatMode>(sat.mode, ["GEO", "LEO"], base.satellite.mode),
      band: oneOf<SatBand>(sat.band, ["Ku", "Ka"], base.satellite.band),
      poolMbps: clamp(sat.poolMbps, 20, 100, base.satellite.poolMbps),
    },
    env: { rainMmH: clamp(env.rainMmH, 0, 100, 0), fog: oneOf<Fog>(env.fog, ["none", "light", "dense"], "none") },
  };
  for (const raw of s.nodes) {
    const n = record(raw);
    const kind = n.kind as NodeKind;
    if (!["cc", "gs", "tower", "asset"].includes(kind) || !canPlace(kind, out)) continue;
    if (typeof n.x !== "number" || typeof n.y !== "number") continue;
    const node = makeNode(kind, clamp(n.x, 0, 100, 0), clamp(n.y, 0, 80, 0), out);
    node.name = words(n.name, 16, node.name);
    node.desc = words(n.desc, 80, "");
    if (typeof n.id === "string" && n.id && !out.nodes.some((o) => o.id === n.id)) node.id = n.id;
    if (node.kind === "gs") node.dishM = clamp(n.dishM, 2.4, 9, node.dishM);
    if (node.kind === "tower") {
      const other = towers(out)[0]?.cluster;
      const cluster = oneOf<ClusterId>(n.cluster, ["A", "B"], node.cluster);
      if (cluster !== other) node.cluster = cluster;
      node.heightM = clamp(n.heightM, 5, 100, node.heightM);
      node.txW = clamp(n.txW, 0.5, 100, node.txW);
      node.band = oneOf<MeshBand>(n.band, keys(MESH_BANDS), node.band);
    }
    if (node.kind === "asset") {
      node.icon = oneOf<AssetIcon>(n.icon, keys(ASSET_PRESET), node.icon);
      node.membership = oneOf<Membership>(n.membership, ["A", "B", "SATCOM"], node.membership);
      node.streamMbps = clamp(n.streamMbps, 0.05, 20, node.streamMbps);
      node.txW = clamp(n.txW, 0.5, 100, node.txW);
    }
    out.nodes.push(node);
  }
  return out;
}
