// Evaluate a scenario at one moment: which links close, which route each asset takes, and what arrives at the
// command center (DESIGN.md §4, §5, §8).

import { capacity, pickMcs, type Mcs, type Tech, type CapacityBreakdown } from "./mcs";
import { pathLoss, type LossTerm, type PathResult } from "./propagation";
import { downlink, passInfo, satPosition, uplink, type PassInfo, type SatHop, type SatPosition } from "./satellite";
import { noiseFloorDbm, dishGainDbi, wToDbm, C } from "./units";
import {
  ASSET_PRESET, MESH_BANDS, MESH_NOISE_FIGURE, MW_BANDS, MW_NOISE_FIGURE, SAT_BANDS, TOWER_ANTENNA_DBI, TOWER_SAT_TERMINAL,
  assets, findCc, findGs, towerOf, towers, type Asset, type ClusterId, type Node, type Scenario, type Tower,
} from "./model";

export type LinkKind = "mesh" | "microwave" | "uplink" | "downlink";

export interface Direction {
  from: string;
  to: string;
  txDbm: number;
  txGainDbi: number;
  rxGainDbi: number;
  pathDb: number;
  rxDbm: number;
  noiseDbm: number;
  snrDb: number;
}

export interface Link {
  id: string;
  kind: LinkKind;
  tech: Tech;
  a: string; // node id ("SAT" for the satellite)
  b: string;
  up: boolean;
  reason?: string; // why it's down (or weak)
  snrDb: number; // the weaker direction for two-way links
  marginDb: number; // above the current modulation's threshold (or below the lowest, if down)
  mcs: Mcs | null;
  cap: CapacityBreakdown;
  bandwidthHz: number;
  freqMHz: number;
  distanceKm: number;
  dirs?: Direction[];
  path?: PathResult;
  sat?: SatHop;
  terms: LossTerm[];
  load: number; // offered traffic / capacity (0..∞)
  carriedBps: number;
}

export interface Flow {
  assetId: string;
  offeredBps: number;
  deliveredBps: number;
  lossPct: number;
  delayMs: number;
  jitterMs: number;
  connected: boolean;
  route: string[]; // node ids from asset to CC ("SAT" for the satellite)
  routeLinks: string[];
  reason?: string; // why disconnected
  accessSnrDb: number | null; // SNR of the asset's own first hop
  bottleneck?: string; // link id limiting this flow
}

export interface Shared {
  id: string;
  label: string;
  capacityBps: number;
  offeredBps: number;
  load: number;
  flows: string[];
}

export interface Evaluation {
  time: number;
  links: Link[];
  flows: Flow[];
  shared: Shared[];
  sat: SatPosition;
  pass: PassInfo;
  satCapacityBps: number;
  ready: string[]; // missing pieces before anything can work
}

const linkId = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// --- radio parameters per node ---------------------------------------------------------------------------------

interface MeshEnd {
  id: string;
  x: number;
  y: number;
  heightM: number;
  txDbm: number;
  gainDbi: number;
}

function meshEnd(n: Tower | Asset): MeshEnd {
  if (n.kind === "tower") return { id: n.id, x: n.x, y: n.y, heightM: n.heightM, txDbm: wToDbm(n.txW), gainDbi: TOWER_ANTENNA_DBI };
  const p = ASSET_PRESET[n.icon];
  return { id: n.id, x: n.x, y: n.y, heightM: p.heightM, txDbm: wToDbm(n.txW), gainDbi: p.antennaDbi };
}

function finishLink(base: Omit<Link, "mcs" | "cap" | "marginDb" | "up" | "load" | "carriedBps">, forcedDown?: string): Link {
  const mcs = forcedDown ? null : pickMcs(base.tech, base.snrDb);
  const cap = capacity(base.tech, base.bandwidthHz, mcs);
  const lowest = { mesh: 5, microwave: 10, satellite: -2.4 }[base.tech];
  const margin = mcs ? base.snrDb - mcs.snr : base.snrDb - lowest;
  let reason = forcedDown ?? base.reason;
  if (!mcs && !reason) reason = `signal too weak: SNR ${base.snrDb.toFixed(1)} dB, needs ${lowest} dB for the lowest modulation`;
  return { ...base, up: !!mcs, mcs, cap, marginDb: margin, reason, load: 0, carriedBps: 0 };
}

/** Two-way mesh link between two cluster nodes. */
export function meshLink(s: Scenario, tower: Tower, a: Tower | Asset, b: Tower | Asset): Link {
  const band = MESH_BANDS[tower.band];
  const ea = meshEnd(a);
  const eb = meshEnd(b);
  const path = pathLoss(ea, eb, { freqMHz: band.freqMHz, ground: true, clutterDb: band.clutterDb, rainMmH: s.env.rainMmH, fog: s.env.fog });
  const noise = noiseFloorDbm(band.bwHz, MESH_NOISE_FIGURE);
  const dir = (tx: MeshEnd, rx: MeshEnd): Direction => {
    const rxDbm = tx.txDbm + tx.gainDbi + rx.gainDbi - path.totalDb;
    return { from: tx.id, to: rx.id, txDbm: tx.txDbm, txGainDbi: tx.gainDbi, rxGainDbi: rx.gainDbi, pathDb: path.totalDb, rxDbm, noiseDbm: noise, snrDb: rxDbm - noise };
  };
  const dirs = [dir(ea, eb), dir(eb, ea)];
  const weak = dirs[0].snrDb <= dirs[1].snrDb ? dirs[0] : dirs[1];
  const strong = weak === dirs[0] ? dirs[1] : dirs[0];
  let reason: string | undefined;
  if (!path.los) reason = "terrain blocks the direct line (signal bends over the ridge with extra loss)";
  const l = finishLink({
    id: linkId(a.id, b.id), kind: "mesh", tech: "mesh", a: a.id, b: b.id, snrDb: weak.snrDb, bandwidthHz: band.bwHz, freqMHz: band.freqMHz,
    distanceKm: path.distanceKm, dirs, path, terms: path.terms, reason,
  });
  if (!l.up) {
    const lowest = 5;
    const oneWay = strong.snrDb >= lowest && weak.snrDb < lowest;
    const name = (id: string) => s.nodes.find((n) => n.id === id)?.name ?? id;
    l.reason = oneWay
      ? `one-way only: ${name(strong.to)} hears ${name(strong.from)} (${strong.snrDb.toFixed(1)} dB) but ${name(weak.to)} can't hear ${name(weak.from)} (${weak.snrDb.toFixed(1)} dB); a link must close both ways`
      : !path.los
        ? `terrain blocks the line of sight; SNR ${weak.snrDb.toFixed(1)} dB is below ${lowest} dB`
        : `out of range: SNR ${weak.snrDb.toFixed(1)} dB is below ${lowest} dB`;
  }
  return l;
}

function microwaveLink(s: Scenario): Link | null {
  const gs = findGs(s);
  const cc = findCc(s);
  if (!gs || !cc) return null;
  const mw = s.microwave;
  const band = MW_BANDS[mw.band];
  const fMHz = mw.band * 1000;
  const path = pathLoss({ x: gs.x, y: gs.y, heightM: mw.heightGsM }, { x: cc.x, y: cc.y, heightM: mw.heightCcM }, { freqMHz: fMHz, ground: false, rainMmH: s.env.rainMmH, fog: s.env.fog });
  const g = dishGainDbi(mw.dishM, fMHz);
  const noise = noiseFloorDbm(band.bwHz, MW_NOISE_FIGURE);
  const rx = band.txDbm + 2 * g - path.totalDb;
  const snr = rx - noise;
  const terms: LossTerm[] = [
    { label: "TX power", db: -band.txDbm, formula: `${band.txDbm} dBm (typical for ${mw.band} GHz)` },
    { label: "Dish gains", db: -2 * g, formula: `2 × ${mw.dishM} m dish at ${mw.band} GHz = 2 × ${g.toFixed(1)} dBi` },
    ...path.terms,
  ];
  let reason: string | undefined;
  if (path.fresnelClearance < 0.6)
    reason = path.los
      ? `Fresnel zone only ${(Math.max(0, path.fresnelClearance) * 100).toFixed(0)} % clear (needs 60 %): raise the towers or move the ground station`
      : "terrain blocks the line of sight between the ground station and the command center";
  const dir: Direction = { from: gs.id, to: cc.id, txDbm: band.txDbm, txGainDbi: g, rxGainDbi: g, pathDb: path.totalDb, rxDbm: rx, noiseDbm: noise, snrDb: snr };
  return finishLink({
    id: linkId(gs.id, cc.id), kind: "microwave", tech: "microwave", a: gs.id, b: cc.id, snrDb: snr, bandwidthHz: band.bwHz, freqMHz: fMHz,
    distanceKm: path.distanceKm, dirs: [dir, { ...dir, from: cc.id, to: gs.id }], path, terms, reason,
  });
}

function satUplinkFor(s: Scenario, pos: SatPosition, n: Tower | Asset): Link {
  const term =
    n.kind === "tower"
      ? { x: n.x, y: n.y, heightM: n.heightM, dishM: TOWER_SAT_TERMINAL.dishM, bucW: TOWER_SAT_TERMINAL.bucW }
      : { x: n.x, y: n.y, heightM: ASSET_PRESET[n.icon].heightM, dishM: ASSET_PRESET[n.icon].satDishM, bucW: ASSET_PRESET[n.icon].satBucW };
  const hop = uplink(s.satellite, pos, term, s.env.rainMmH, s.env.fog);
  const p = SAT_BANDS[s.satellite.band];
  return finishLink(
    { id: linkId(n.id, "SAT"), kind: "uplink", tech: "satellite", a: n.id, b: "SAT", snrDb: hop.snrDb, bandwidthHz: p.carrierHz, freqMHz: p.upMHz, distanceKm: pos.slantKm, sat: hop, terms: hop.terms, reason: hop.reason },
    hop.ok ? undefined : hop.reason,
  );
}

function satDownlink(s: Scenario, pos: SatPosition): Link | null {
  const gs = findGs(s);
  if (!gs) return null;
  const hop = downlink(s.satellite, pos, gs, s.env.rainMmH, s.env.fog);
  const p = SAT_BANDS[s.satellite.band];
  return finishLink(
    { id: linkId("SAT", gs.id), kind: "downlink", tech: "satellite", a: "SAT", b: gs.id, snrDb: hop.snrDb, bandwidthHz: p.transponderHz, freqMHz: p.downMHz, distanceKm: pos.slantKm, sat: hop, terms: hop.terms, reason: hop.reason },
    hop.ok ? undefined : hop.reason,
  );
}

// --- routing inside a cluster (widest path, then fewest hops) ---------------------------------------------------

function routeToTower(members: (Tower | Asset)[], links: Map<string, Link>, from: string, towerId: string): { path: string[]; links: string[] } | null {
  // modified Dijkstra maximising the bottleneck capacity; ties broken by hop count
  const best = new Map<string, { cap: number; hops: number; prev?: string; via?: string }>();
  best.set(from, { cap: Infinity, hops: 0 });
  const done = new Set<string>();
  for (;;) {
    let cur: string | undefined;
    let cb = -1;
    let ch = Infinity;
    for (const [id, v] of best) if (!done.has(id) && (v.cap > cb || (v.cap === cb && v.hops < ch))) [cur, cb, ch] = [id, v.cap, v.hops];
    if (!cur) return null;
    if (cur === towerId) break;
    done.add(cur);
    const cv = best.get(cur)!;
    for (const m of members) {
      if (m.id === cur || done.has(m.id)) continue;
      if (m.kind === "tower" && m.id !== towerId) continue;
      const l = links.get(linkId(cur, m.id));
      if (!l?.up) continue;
      const cap = Math.min(cv.cap, l.cap.bps);
      const hops = cv.hops + 1;
      const old = best.get(m.id);
      if (!old || cap > old.cap * 1.0001 || (Math.abs(cap - old.cap) <= old.cap * 0.0001 && hops < old.hops)) best.set(m.id, { cap, hops, prev: cur, via: l.id });
    }
  }
  const path: string[] = [];
  const lks: string[] = [];
  let x: string | undefined = towerId;
  while (x) {
    path.unshift(x);
    const v: { prev?: string; via?: string } = best.get(x)!;
    if (v.via) lks.unshift(v.via);
    x = v.prev;
  }
  return { path, links: lks };
}

// --- delay model ---------------------------------------------------------------------------------------------

const MESH_HOP_MS = 4; // MAC + processing per mesh hop
const MW_HOP_MS = 0.3;
const SAT_PROC_MS = 5;
const QUEUE_CAP_MS = 150; // buffer full

function queueMs(load: number, baseMs: number): number {
  if (load >= 1) return QUEUE_CAP_MS;
  return Math.min(QUEUE_CAP_MS, (baseMs * load) / (1 - load));
}

// --- main ----------------------------------------------------------------------------------------------------

export function evaluate(s: Scenario, tS = 0): Evaluation {
  const pos = satPosition(s.satellite, tS);
  const pass = passInfo(s.satellite, tS);
  const ready: string[] = [];
  const cc = findCc(s);
  const gs = findGs(s);
  if (!cc) ready.push("place the command center");
  if (!gs) ready.push("place the ground station");
  if (!towers(s).length) ready.push("place at least one cluster tower");
  if (!assets(s).length) ready.push("place at least one asset");

  const links: Link[] = [];
  const byId = new Map<string, Link>();
  const add = (l: Link | null) => {
    if (!l) return;
    links.push(l);
    byId.set(l.id, l);
  };

  // mesh links inside each cluster
  for (const c of ["A", "B"] as ClusterId[]) {
    const tw = towerOf(s, c);
    if (!tw) continue;
    const members: (Tower | Asset)[] = [tw, ...assets(s).filter((a) => a.membership === c)];
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) add(meshLink(s, tw, members[i], members[j]));
  }
  const mw = microwaveLink(s);
  add(mw);
  const down = satDownlink(s, pos);
  add(down);
  for (const t of towers(s)) add(satUplinkFor(s, pos, t));
  for (const a of assets(s).filter((x) => x.membership === "SATCOM")) add(satUplinkFor(s, pos, a));

  const satCapacityBps = down?.up ? Math.min(s.satellite.poolMbps * 1e6, down.cap.bps) : 0;

  // routes
  const flows: Flow[] = [];
  for (const a of assets(s)) {
    const f: Flow = { assetId: a.id, offeredBps: a.streamMbps * 1e6, deliveredBps: 0, lossPct: 100, delayMs: 0, jitterMs: 0, connected: false, route: [a.id], routeLinks: [], accessSnrDb: null };
    let reason: string | undefined;
    const tail = () => {
      // SAT → GS → CC
      if (!down) return "no ground station placed";
      if (!down.up) return `satellite downlink to the ground station is down: ${down.reason}`;
      if (!mw) return "no command center placed";
      if (!mw.up) return `microwave link GS ↔ CC is down: ${mw.reason}`;
      f.route.push("SAT", gs!.id, cc!.id);
      f.routeLinks.push(down.id, mw.id);
      return undefined;
    };
    if (a.membership === "SATCOM") {
      const up = byId.get(linkId(a.id, "SAT"))!;
      f.accessSnrDb = up.sat?.ok ? up.snrDb : null;
      if (!up.up) reason = `no satellite link: ${up.reason}`;
      else {
        f.routeLinks.push(up.id);
        reason = tail();
      }
    } else {
      const tw = towerOf(s, a.membership);
      if (!tw) reason = `cluster ${a.membership} has no tower`;
      else {
        const members: (Tower | Asset)[] = [tw, ...assets(s).filter((x) => x.membership === a.membership)];
        const direct = byId.get(linkId(a.id, tw.id));
        f.accessSnrDb = direct?.snrDb ?? null;
        const r = routeToTower(members, byId, a.id, tw.id);
        if (!r) {
          // strict membership hint
          const other = towerOf(s, a.membership === "A" ? "B" : "A");
          let hint = "";
          if (other) {
            const probe = meshLink(s, other, a, other);
            if (probe.up) hint = ` It is in range of ${other.name}, but set to cluster ${a.membership}.`;
          }
          reason = `no path to ${tw.name} through cluster ${a.membership}: ${direct?.reason ?? "out of range"}.${hint}`;
        } else {
          f.route = r.path;
          f.routeLinks = [...r.links];
          const firstHop = byId.get(r.links[0]);
          if (firstHop) f.accessSnrDb = firstHop.snrDb;
          const upl = byId.get(linkId(tw.id, "SAT"))!;
          if (!upl.up) reason = `${tw.name} has no satellite link: ${upl.reason}`;
          else {
            f.routeLinks.push(upl.id);
            reason = tail();
          }
        }
      }
    }
    if (!ready.length && !reason) f.connected = true;
    f.reason = ready.length ? `scenario incomplete: ${ready.join(", ")}` : reason;
    flows.push(f);
  }

  // --- shared capacity, stage by stage, equal-share loss (UDP) ---
  const shared: Shared[] = [];
  const live = flows.filter((f) => f.connected);
  const carried = new Map<string, number>(live.map((f) => [f.assetId, f.offeredBps]));
  const scaleGroup = (sh: Shared) => {
    if (sh.load > 1) for (const id of sh.flows) carried.set(id, carried.get(id)! / sh.load);
  };

  // 1. mesh airtime per cluster: each hop of each flow uses airtime = rate / hop capacity
  for (const c of ["A", "B"] as ClusterId[]) {
    const tw = towerOf(s, c);
    if (!tw) continue;
    const fl = live.filter((f) => f.route.includes(tw.id) && f.route[0] !== tw.id);
    if (!fl.length) continue;
    let airtime = 0;
    for (const f of fl)
      for (const lid of f.routeLinks) {
        const l = byId.get(lid)!;
        if (l.kind === "mesh") airtime += carried.get(f.assetId)! / Math.max(l.cap.bps, 1);
      }
    const meshLinks = new Set(fl.flatMap((f) => f.routeLinks).filter((id) => byId.get(id)!.kind === "mesh"));
    const capEq = airtime > 0 ? fl.reduce((s2, f) => s2 + carried.get(f.assetId)!, 0) / airtime : 0;
    const sh: Shared = { id: `mesh-${c}`, label: `Cluster ${c} mesh airtime`, capacityBps: capEq, offeredBps: fl.reduce((s2, f) => s2 + carried.get(f.assetId)!, 0), load: airtime, flows: fl.map((f) => f.assetId) };
    shared.push(sh);
    for (const lid of meshLinks) byId.get(lid)!.load = airtime;
    scaleGroup(sh);
  }
  // 2. satellite uplink carrier per terminal
  for (const l of links.filter((x) => x.kind === "uplink" && x.up)) {
    const fl = live.filter((f) => f.routeLinks.includes(l.id));
    if (!fl.length) continue;
    const off = fl.reduce((s2, f) => s2 + carried.get(f.assetId)!, 0);
    const node = s.nodes.find((n) => n.id === l.a);
    const sh: Shared = { id: l.id, label: `${node?.name ?? l.a} satellite uplink`, capacityBps: l.cap.bps, offeredBps: off, load: off / Math.max(l.cap.bps, 1), flows: fl.map((f) => f.assetId) };
    shared.push(sh);
    l.load = sh.load;
    scaleGroup(sh);
  }
  // 3. satellite shared capacity (pool, limited by the downlink)
  {
    const fl = live.filter((f) => f.route.includes("SAT"));
    if (fl.length && down) {
      const off = fl.reduce((s2, f) => s2 + carried.get(f.assetId)!, 0);
      const sh: Shared = { id: "sat-pool", label: "Satellite shared capacity", capacityBps: satCapacityBps, offeredBps: off, load: off / Math.max(satCapacityBps, 1), flows: fl.map((f) => f.assetId) };
      shared.push(sh);
      down.load = sh.load;
      scaleGroup(sh);
    }
  }
  // 4. microwave GS ↔ CC
  if (mw?.up) {
    const fl = live.filter((f) => f.routeLinks.includes(mw.id));
    if (fl.length) {
      const off = fl.reduce((s2, f) => s2 + carried.get(f.assetId)!, 0);
      const sh: Shared = { id: mw.id, label: "Microwave GS ↔ CC", capacityBps: mw.cap.bps, offeredBps: off, load: off / Math.max(mw.cap.bps, 1), flows: fl.map((f) => f.assetId) };
      shared.push(sh);
      mw.load = sh.load;
      scaleGroup(sh);
    }
  }

  // --- per-flow results ---
  for (const f of live) {
    let delivered = carried.get(f.assetId)!;
    // residual packet errors (satellite and microwave thresholds are quasi-error-free)
    let per = 0;
    for (const lid of f.routeLinks) {
      const l = byId.get(lid)!;
      // adaptive modulation steps down before errors appear, so residual errors only exist at the very edge of
      // coverage (lowest modulation, under 1 dB to spare)
      const lowest = l.mcs && l.mcs.name === "QPSK 1/2";
      if (l.kind === "mesh" && lowest && l.marginDb < 1) per = 1 - (1 - per) * (1 - 0.05 * (1 - Math.max(0, l.marginDb)));
    }
    delivered *= 1 - per;
    f.deliveredBps = delivered;
    f.lossPct = Math.max(0, (1 - delivered / f.offeredBps) * 100);
    // delay
    let ms = 0;
    let jitter = 0;
    let meshHops = 0;
    for (const lid of f.routeLinks) {
      const l = byId.get(lid)!;
      if (l.kind === "mesh") {
        meshHops++;
        const q = queueMs(l.load, 8);
        ms += MESH_HOP_MS + (l.distanceKm * 1000 * 1e3) / C + q;
        jitter += 1.5 + 0.4 * q;
      } else if (l.kind === "microwave") {
        const q = queueMs(l.load, 1);
        ms += MW_HOP_MS + (l.distanceKm * 1e6) / C + q;
        jitter += 0.1 + 0.3 * q;
      } else {
        const q = queueMs(l.load, 15);
        ms += (l.sat?.delayS ?? 0) * 1000 + SAT_PROC_MS / 2 + q;
        jitter += (s.satellite.mode === "LEO" ? 1.5 : 0.5) + 0.3 * q;
      }
    }
    f.delayMs = ms;
    f.jitterMs = jitter + (meshHops > 1 ? meshHops : 0);
    // bottleneck: the shared stage with the highest load on this flow
    const worst = shared.filter((sh) => sh.flows.includes(f.assetId)).sort((x, y) => y.load - x.load)[0];
    if (worst) f.bottleneck = worst.id;
  }
  for (const l of links) l.carriedBps = Math.min(l.cap.bps, l.load * l.cap.bps);

  return { time: tS, links, flows, shared, sat: pos, pass, satCapacityBps, ready };
}

export function nodeName(s: Scenario, id: string): string {
  if (id === "SAT") return `SAT (${s.satellite.mode})`;
  return s.nodes.find((n) => n.id === id)?.name ?? id;
}

export function routeText(s: Scenario, f: Flow): string {
  if (!f.connected) return "—";
  return f.route.map((id) => nodeName(s, id)).join(" → ");
}

export type { Node };
