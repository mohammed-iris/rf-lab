// Basic advisor for the MVP (DESIGN.md §5.4, §8, §9): warnings and practical recommendations with trade-offs.

import { nextMcsUp } from "./mcs";
import { meshLink, nodeName, type Evaluation } from "./network";
import { MW_BANDS, RANGES, assets, findCc, findGs, towerOf, towers, type Scenario } from "./model";
import { fmtRate } from "./units";

export interface Advice {
  level: "error" | "warn" | "info";
  title: string;
  detail: string;
  subject?: string; // node or link id
}

export function advise(s: Scenario, ev: Evaluation): Advice[] {
  const out: Advice[] = [];
  const name = (id: string) => nodeName(s, id);

  // settings outside typical ranges
  for (const t of towers(s)) {
    const r = RANGES.towerTxW;
    if (t.txW > r.max) out.push({ level: "error", subject: t.id, title: `${t.name}: ${t.txW} W is far above what tactical radios use`, detail: `Typical ${r.typical[0]}–${r.typical[1]} W. More power also helps only one direction: the assets still have to reach the tower with their own ${assets(s)[0]?.txW ?? 5} W.` });
    else if (t.txW > r.typical[1]) out.push({ level: "warn", subject: t.id, title: `${t.name}: ${t.txW} W is above the usual range`, detail: `Typical ${r.typical[0]}–${r.typical[1]} W. A link must close both ways, so tower power alone doesn't extend range.` });
  }
  for (const a of assets(s)) {
    const r = RANGES.assetTxW;
    if (a.txW > r.typical[1]) out.push({ level: a.txW > r.max ? "error" : "warn", subject: a.id, title: `${a.name}: ${a.txW} W is above what field radios use`, detail: `Typical ${r.typical[0]}–${r.typical[1]} W (handhelds ≤ 5 W, vehicle radios ≈ 20 W).` });
  }
  const gs = findGs(s);
  const cc = findCc(s);

  // microwave
  const mwLink = ev.links.find((l) => l.kind === "microwave");
  if (mwLink && gs && cc) {
    const hop = MW_BANDS[s.microwave.band].typicalHopKm;
    if (!mwLink.up) out.push({ level: "error", subject: mwLink.id, title: "Microwave GS ↔ CC is down — the whole network is cut off", detail: `${mwLink.reason}. Options: raise the towers, move the ground station to clear the obstacle, or pick a lower band. Typical hop at ${s.microwave.band} GHz: ${hop} km (this one is ${mwLink.distanceKm.toFixed(1)} km).` });
    else if (mwLink.path && mwLink.path.fresnelClearance < 0.6) out.push({ level: "warn", subject: mwLink.id, title: "Microwave Fresnel zone partly blocked", detail: `${mwLink.reason}. It works now, but it costs ${mwLink.terms.find((x) => x.label.startsWith("Fresnel"))?.db.toFixed(1) ?? "a few"} dB of margin.` });
    else if (mwLink.marginDb < 3 && s.env.rainMmH > 0) out.push({ level: "warn", subject: mwLink.id, title: "Rain is eating the microwave margin", detail: `Rain loss at ${s.microwave.band} GHz is strong. A lower band (11 or 6 GHz) or a bigger dish keeps more margin; the trade-off is lower capacity or bigger antennas.` });
  }

  // satellite
  if (s.satellite.mode === "LEO" && !ev.sat.visible) {
    const m = Math.floor(ev.pass.secondsToNextPass / 60);
    out.push({ level: "info", title: "No satellite in view", detail: `Every path goes through the satellite. Next pass in ${m} min ${Math.round(ev.pass.secondsToNextPass % 60)} s; use the speed-up control to get there.` });
  }

  // shared links
  for (const sh of ev.shared) {
    if (sh.load <= 0.7) continue;
    const lvl = sh.load > 0.9 ? "error" : "warn";
    let detail = `${fmtRate(sh.offeredBps)} offered on ${fmtRate(sh.capacityBps)}. `;
    if (sh.id.startsWith("mesh-")) {
      const c = sh.id.slice(5);
      detail += `Mesh radios share one channel and every relay hop uses airtime again. Move assets closer to the tower (fewer hops, better modulation), move some to the other cluster or to SATCOM, or switch the cluster to the L/S band for more capacity (shorter range).`;
      const tw = towerOf(s, c as "A" | "B");
      if (tw) detail += ` Tower: ${tw.name}.`;
    } else if (sh.id === "sat-pool") {
      detail += `All satellite traffic shares this. Lower the streams, raise the shared capacity, or try Ka band (more capacity, more rain fade).`;
    } else if (sh.id.includes("SAT")) {
      detail += `One satellite carrier carries this whole cluster. Split the assets across both clusters or make some SATCOM so they use their own carrier.`;
    } else {
      const l = ev.links.find((x) => x.id === sh.id);
      const up = l ? nextMcsUp("microwave", l.mcs) : null;
      detail += up && l ? `Next modulation (${up.name}) needs ${up.snr} dB; you have ${l.snrDb.toFixed(1)} dB. A bigger dish or shorter hop would get there.` : "Choose a band with a wider channel.";
    }
    out.push({ level: lvl, subject: sh.id, title: `${sh.label} at ${Math.round(sh.load * 100)} %${sh.load > 1 ? " — packets dropped" : ""}`, detail });
  }

  // disconnected assets
  for (const f of ev.flows) {
    if (f.connected || ev.ready.length) continue;
    const a = assets(s).find((x) => x.id === f.assetId)!;
    out.push({ level: "error", subject: a.id, title: `${a.name} has no contact`, detail: f.reason ?? "" });
  }

  // weak first hops
  for (const f of ev.flows) {
    if (!f.connected) continue;
    const l = ev.links.find((x) => x.id === f.routeLinks[0]);
    const edge = l ? l.snrDb - 5 : 99; // dB above the lowest modulation (edge of coverage)
    if (l && l.kind === "mesh" && edge < 3) {
      const a = assets(s).find((x) => x.id === f.assetId)!;
      const other = l.a === a.id ? l.b : l.a;
      const need = 3 - edge;
      // ≈ 40 log d for ground radios: distance factor for `need` dB
      const factor = 10 ** (-need / 40);
      out.push({ level: "warn", subject: a.id, title: `${a.name}: at the edge of coverage to ${name(other)} (${edge.toFixed(1)} dB above the lowest modulation)`, detail: `Moving about ${(l.distanceKm * (1 - factor)).toFixed(1)} km closer would add ${need.toFixed(1)} dB (ground-radio loss grows ≈ 40·log₁₀ of distance). Raising the tower also helps.` });
    }
  }

  // strict membership teaching moment (only when connected elsewhere would work)
  for (const a of assets(s)) {
    if (a.membership === "SATCOM") continue;
    const f = ev.flows.find((x) => x.assetId === a.id);
    if (f?.connected) continue;
    const other = towerOf(s, a.membership === "A" ? "B" : "A");
    if (other && meshLink(s, other, a, other).up && !out.some((o) => o.subject === a.id && o.detail.includes("in range"))) {
      out.push({ level: "info", subject: a.id, title: `${a.name} is in range of ${other.name}`, detail: `Membership is strict: ${a.name} is set to cluster ${a.membership}. Change it to cluster ${other.cluster} in Config mode to use ${other.name}.` });
    }
  }
  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((x, y) => order[x.level] - order[y.level]);
}
