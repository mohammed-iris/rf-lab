// Turn the difference between two evaluations into log entries that explain *why* (DESIGN.md §6.2).

import { nodeName, routeText, type Evaluation } from "./network";
import type { Scenario } from "./model";

export type Level = "info" | "warn" | "error" | "ok";

export interface LogEvent {
  t: number;
  level: Level;
  text: string;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const band = (load: number) => (load > 1 ? 3 : load > 0.9 ? 2 : load > 0.7 ? 1 : 0);

export function diffEvents(s: Scenario, prev: Evaluation | null, cur: Evaluation, cause?: string): LogEvent[] {
  const out: LogEvent[] = [];
  const t = cur.time;
  const prefix = cause ? `${cause}: ` : "";
  if (!prev) return out;

  const pl = new Map(prev.links.map((l) => [l.id, l]));
  for (const l of cur.links) {
    const o = pl.get(l.id);
    const name = `${nodeName(s, l.a)} ↔ ${nodeName(s, l.b)}`;
    if (o && o.up && !l.up) out.push({ t, level: "error", text: `${prefix}${name} lost: ${l.reason}` });
    else if (o && !o.up && l.up) out.push({ t, level: "ok", text: `${prefix}${name} up at ${l.mcs?.name} (SNR ${l.snrDb.toFixed(1)} dB)` });
    else if (o && o.up && l.up && o.mcs?.name !== l.mcs?.name && l.kind !== "mesh")
      out.push({ t, level: (l.mcs?.bits ?? 0) < (o.mcs?.bits ?? 0) ? "warn" : "info", text: `${prefix}${name}: ${o.mcs?.name} → ${l.mcs?.name} (SNR ${o.snrDb.toFixed(1)} → ${l.snrDb.toFixed(1)} dB)` });
  }
  const pf = new Map(prev.flows.map((f) => [f.assetId, f]));
  for (const f of cur.flows) {
    const o = pf.get(f.assetId);
    const name = nodeName(s, f.assetId);
    if (!o) continue;
    if (o.connected && !f.connected) out.push({ t, level: "error", text: `${prefix}${name} out of contact: ${f.reason}` });
    else if (!o.connected && f.connected) out.push({ t, level: "ok", text: `${prefix}${name} connected via ${routeText(s, f)}` });
    else if (o.connected && f.connected && o.route.join() !== f.route.join()) out.push({ t, level: "info", text: `${prefix}${name} rerouted: ${routeText(s, f)}` });
  }
  const ps = new Map(prev.shared.map((x) => [x.id, x]));
  for (const sh of cur.shared) {
    const o = ps.get(sh.id);
    const b = band(sh.load);
    const ob = o ? band(o.load) : 0;
    if (b > ob) out.push({ t, level: b >= 2 ? "error" : "warn", text: `${prefix}${sh.label} at ${pct(sh.load)}${b === 3 ? " — overloaded, packets dropped" : b === 2 ? " — critical" : " — warning"}` });
    else if (b < ob && b === 0) out.push({ t, level: "ok", text: `${prefix}${sh.label} back to ${pct(sh.load)}` });
  }
  if (s.satellite.mode === "LEO") {
    if (prev.sat.visible && !cur.sat.visible) out.push({ t, level: "warn", text: "LEO satellite set below the horizon — satellite paths lost until the next pass" });
    if (!prev.sat.visible && cur.sat.visible) out.push({ t, level: "ok", text: `LEO satellite rose (elevation ${cur.sat.elDeg.toFixed(0)}°) — communication window open` });
  }
  return out;
}
