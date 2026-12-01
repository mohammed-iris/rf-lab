// "Why" card for a link: every number with the formula behind it (DESIGN.md §9.2).

import { h } from "./dom";
import { nextMcsUp, MCS_TABLE } from "../sim/mcs";
import { nodeName, type Evaluation, type Link } from "../sim/network";
import type { Scenario } from "../sim/model";
import { fmtPower, fmtRate } from "../sim/units";

const TECH_NOTE: Record<Link["tech"], string> = {
  mesh: "Mesh radios use OFDM: the channel is split into many narrow subcarriers, each carrying its own QAM symbols. All nodes in a cluster take turns on the same channel, so relay hops share the capacity.",
  microwave: "Microwave links use a single carrier: one fast stream of QAM symbols filling the whole channel, with adaptive modulation stepping up or down as the signal changes.",
  satellite: "Satellites use a single carrier with DVB-S2 style modulation (QPSK, 8PSK, APSK) and strong error correction, so they work at low SNR.",
};

const KIND_LABEL: Record<Link["kind"], string> = { mesh: "Mesh radio", microwave: "Microwave P2P", uplink: "Satellite uplink", downlink: "Satellite downlink" };

export function linkCard(s: Scenario, ev: Evaluation, l: Link, close: () => void): HTMLElement {
  const name = (id: string) => nodeName(s, id);
  const parts: HTMLElement[] = [];
  const header = h("div", { class: "why-head" },
    h("div", {},
      h("div", { class: "eyebrow" }, `${KIND_LABEL[l.kind]} · ${l.freqMHz >= 1000 ? `${(l.freqMHz / 1000).toFixed(1)} GHz` : `${l.freqMHz} MHz`} · ${(l.bandwidthHz / 1e6).toFixed(l.bandwidthHz < 1e7 ? 1 : 0)} MHz channel`),
      h("h2", {}, `${name(l.a)} ↔ ${name(l.b)}`)),
    h("button", { class: "icon-btn", "aria-label": "Close", onclick: close }, "✕"));
  parts.push(header);

  // the chain
  const chain = h("div", { class: "chain" },
    ["Power", "Antennas", "Path loss", "Received vs noise", "SNR", "Modulation", "Capacity", "Load"].map((x, i) => [i ? h("span", { class: "arrow" }, "→") : null, h("span", {}, x)]));
  parts.push(chain);

  parts.push(h("div", { class: `status ${l.up ? "up" : "down"}` },
    l.up ? `UP · ${l.mcs?.name} · ${fmtRate(l.cap.bps)} · margin ${l.marginDb.toFixed(1)} dB` : `DOWN · ${l.reason}`));
  if (l.up && l.reason) parts.push(h("p", { class: "hint" }, l.reason));

  // directions
  if (l.dirs) {
    const dirs = l.kind === "microwave" ? l.dirs.slice(0, 1) : l.dirs;
    for (const d of dirs) {
      const rows: [string, string, string?][] = [
        ["TX power", fmtPower(d.txDbm), "dBm = 10·log₁₀(power in mW)"],
        ["+ TX antenna", `${d.txGainDbi.toFixed(1)} dBi`, "gain compared with an ideal antenna radiating equally everywhere"],
        ["+ RX antenna", `${d.rxGainDbi.toFixed(1)} dBi`],
        ["− Path loss", `${d.pathDb.toFixed(1)} dB`],
        ["= Received", `${d.rxDbm.toFixed(1)} dBm`, `${(d.txDbm + d.txGainDbi + d.rxGainDbi).toFixed(1)} − ${d.pathDb.toFixed(1)}`],
        ["Noise floor", `${d.noiseDbm.toFixed(1)} dBm`, `−174 dBm/Hz + 10·log₁₀(${(l.bandwidthHz / 1e6).toFixed(1)} MHz) + noise figure; doubling the channel width raises it by 3 dB`],
        ["SNR", `${d.snrDb.toFixed(1)} dB`, "received − noise floor"],
      ];
      parts.push(h("section", { class: "panel" },
        h("h3", {}, l.kind === "microwave" ? "Link budget (same both ways)" : `${name(d.from)} → ${name(d.to)}${l.dirs.length > 1 && d.snrDb === l.snrDb ? "  · weaker direction decides" : ""}`),
        budgetTable(rows)));
    }
  }

  if (l.terms.length) {
    parts.push(h("section", { class: "panel" }, h("h3", {}, l.kind === "mesh" || l.kind === "microwave" ? "Path loss, term by term" : "Satellite budget, term by term"),
      h("ul", { class: "terms" }, l.terms.map((t) => h("li", {}, h("div", { class: "trow" }, h("span", {}, t.label), h("span", { class: `mono ${t.db < 0 ? "gain" : "loss"}` }, `${t.db < 0 ? "+" : "−"}${Math.abs(t.db).toFixed(1)} dB`)), h("div", { class: "formula" }, t.formula))))));
  }
  if (l.path && l.kind === "microwave")
    parts.push(h("p", { class: "hint" }, `Fresnel clearance: ${(Math.max(0, l.path.fresnelClearance) * 100).toFixed(0)} % of the first Fresnel zone at the worst point (60 % or more counts as clear).`));

  // modulation
  const table = MCS_TABLE[l.tech];
  const up = nextMcsUp(l.tech, l.mcs);
  parts.push(h("section", { class: "panel" }, h("h3", {}, "Modulation"),
    h("div", { class: "mcs" }, table.map((m) => h("span", { class: `${m.name === l.mcs?.name ? "cur" : l.snrDb >= m.snr ? "ok" : "no"}`, title: `needs ${m.snr} dB` }, `${m.name}`))),
    h("p", {}, l.mcs ? `SNR ${l.snrDb.toFixed(1)} dB supports ${l.mcs.name} (needs ${l.mcs.snr} dB): ${l.mcs.bits} bits per symbol, coding rate ${l.mcs.code.toFixed(2)}.` : `SNR ${l.snrDb.toFixed(1)} dB is below the lowest step (${table[0].snr} dB).`),
    up ? h("p", { class: "hint" }, `Next step ${up.name} needs ${up.snr} dB: ${(up.snr - l.snrDb).toFixed(1)} dB more.`) : null,
  ));

  parts.push(h("section", { class: "panel" }, h("h3", {}, "Capacity and load"),
    h("p", {}, l.cap.text),
    l.load > 0 ? h("p", {}, `Load ${Math.round(l.load * 100)} %${l.load > 1 ? " — overloaded: the excess is dropped (UDP)" : l.load > 0.9 ? " — critical" : l.load > 0.7 ? " — warning" : ""}.`) : h("p", { class: "hint" }, "No traffic routed over this link."),
    h("p", { class: "note" }, TECH_NOTE[l.tech]),
  ));
  void ev;
  return h("div", { class: "why" }, parts);
}

function budgetTable(rows: [string, string, string?][]) {
  return h("table", { class: "budget" }, h("tbody", {}, rows.map(([k, v, f]) => h("tr", {}, h("td", {}, k, f ? h("div", { class: "formula" }, f) : null), h("td", { class: "mono" }, v)))));
}
