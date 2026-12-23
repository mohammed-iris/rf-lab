// Side panels and the command-center dashboard.

import { h, rebuild, fmtTime, fmtDuration } from "./dom";
import type { Store } from "./state";
import { HEAT_LEGEND } from "./heat";
import { linkCard } from "./why";
import {
  ASSET_PRESET, LIMITS, MESH_BANDS, MW_BANDS, assets, towerOf, towers, type Asset, type AssetIcon, type Fog, type Membership, type MeshBand, type MwBand,
  type Node, type NodeKind, type SatBand, type SatMode,
} from "../sim/model";
import { nodeName, routeText, type Flow } from "../sim/network";
import { fmtPower, fmtRate, wToDbm } from "../sim/units";
import { gridRef } from "../sim/terrain";
import { LEO_MIN_EL } from "../sim/satellite";
import type { Advice } from "../sim/advisor";

const KIND_LABEL: Record<NodeKind, string> = { cc: "Command center", gs: "Ground station", tower: "Cluster tower", asset: "Asset" };

function section(title: string, ...body: (Node | HTMLElement | string | null | false | (HTMLElement | null)[])[]) {
  return h("section", { class: "panel" }, h("h2", {}, title), ...(body as HTMLElement[]));
}

function field(label: string, control: HTMLElement, hint?: string) {
  return h("label", { class: "field" }, h("span", { class: "flabel" }, label), control, hint ? h("span", { class: "hint" }, hint) : null);
}

function num(value: number, min: number, max: number, step: number, onChange: (v: number) => void, disabled = false) {
  return h("input", {
    type: "number", value, min, max, step, disabled,
    onchange: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
    },
  });
}

function text(value: string, onChange: (v: string) => void, disabled = false, max = 40) {
  return h("input", { type: "text", value, maxlength: max, disabled, onchange: (e: Event) => onChange((e.target as HTMLInputElement).value.trim()) });
}

function select<T extends string | number>(value: T, options: [T, string][], onChange: (v: T) => void, disabled = false) {
  return h("select", { disabled, onchange: (e: Event) => {
    const raw = (e.target as HTMLSelectElement).value;
    const opt = options.find(([v]) => String(v) === raw);
    if (opt) onChange(opt[0]);
  } }, options.map(([v, l]) => h("option", { value: String(v), selected: v === value }, l)));
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
/** A table row that opens something, by mouse or keyboard. */
const opens = (go: () => void) => ({ tabindex: 0, onclick: go, onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") go(); } });
const levelClass = (l: string) => `lvl-${l}`;

// --- left panel ---------------------------------------------------------------------------------------------

export function renderLeft(el: HTMLElement, store: Store) {
  const st = store.st;
  const sc = st.scenario;
  const live = st.mode === "live";
  const parts: HTMLElement[] = [];

  if (!live) {
    const count = (k: NodeKind) => sc.nodes.filter((n) => n.kind === k).length;
    const btn = (k: NodeKind, label: string) =>
      h("button", { class: `place-btn${st.placing === k ? " active" : ""}`, disabled: count(k) >= LIMITS[k], onclick: () => store.startPlacing(st.placing === k ? null : k) },
        h("span", {}, label), h("span", { class: "count" }, `${count(k)}/${LIMITS[k]}`));
    const nextTower = towers(sc).some((t) => t.cluster === "A") ? "B" : "A";
    parts.push(section("Place devices",
      h("div", { class: "place-grid" }, btn("cc", "Command center"), btn("gs", "Ground station"), btn("tower", `Cluster tower ${count("tower") < 2 ? nextTower : ""}`), btn("asset", "Asset")),
      h("p", { class: "hint" }, st.placing ? `Click on the map to place the ${KIND_LABEL[st.placing].toLowerCase()}.` : "Pick a device, then click on the map. Drag to move. The two microwave towers sit at the ground station and the command center."),
    ));
    const mw = sc.microwave;
    parts.push(section("Microwave GS ↔ CC",
      field("Band", select<MwBand>(mw.band, ([6, 11, 18, 23, 80] as MwBand[]).map((b) => [b, `${b} GHz · typical hop ${MW_BANDS[b].typicalHopKm} km`]), (v) => store.patchScenario((s) => (s.microwave.band = v), `microwave band ${v} GHz`))),
      field("Dish size (m)", num(mw.dishM, 0.3, 1.8, 0.1, (v) => store.patchScenario((s) => (s.microwave.dishM = v), `microwave dish ${v} m`)), "bigger dish: more gain, narrower beam"),
      h("div", { class: "row2" },
        field("Mast at GS (m)", num(mw.heightGsM, 5, 100, 5, (v) => store.patchScenario((s) => (s.microwave.heightGsM = v), `GS mast ${v} m`))),
        field("Mast at CC (m)", num(mw.heightCcM, 5, 100, 5, (v) => store.patchScenario((s) => (s.microwave.heightCcM = v), `CC mast ${v} m`)))),
    ));
    parts.push(section("Satellite",
      field("Orbit", select<SatMode>(sc.satellite.mode, [["GEO", "GEO — fixed, whole area in range"], ["LEO", "LEO — moving, wait for passes"]], (v) => store.patchScenario((s) => (s.satellite.mode = v), `satellite ${v}`))),
      h("div", { class: "row2" },
        field("Band", select<SatBand>(sc.satellite.band, [["Ku", "Ku 14/12 GHz"], ["Ka", "Ka 30/20 GHz"]], (v) => store.patchScenario((s) => (s.satellite.band = v), `satellite ${v} band`))),
        field("Shared capacity (Mbps)", num(sc.satellite.poolMbps, 20, 100, 5, (v) => store.patchScenario((s) => (s.satellite.poolMbps = v), `satellite capacity ${v} Mbps`)))),
    ));
  }

  // environment: both modes
  parts.push(section("Weather",
    field(`Rain: ${sc.env.rainMmH} mm/h`, h("input", { type: "range", min: 0, max: 100, step: 5, value: sc.env.rainMmH, oninput: (e: Event) => {
      const slider = e.target as HTMLInputElement;
      slider.parentElement!.querySelector(".flabel")!.textContent = `Rain: ${slider.value} mm/h`;
      store.patchScenario((s) => (s.env.rainMmH = Number(slider.value)), `rain ${slider.value} mm/h`, true);
    } }), "fades satellite and microwave above ≈10 GHz; UHF mesh doesn't notice"),
    field("Fog", select<Fog>(sc.env.fog, [["none", "None"], ["light", "Light"], ["dense", "Dense"]], (v) => store.patchScenario((s) => (s.env.fog = v), `fog ${v}`, true)), "matters mainly at 80 GHz"),
  ));

  if (live) {
    const ev = st.ev;
    const speeds = [1, 10, 60, 300];
    const satBox =
      sc.satellite.mode === "GEO"
        ? h("p", { class: "kv" }, `GEO satellite: always in view at ${ev.sat.elDeg.toFixed(0)}° elevation, ${Math.round(ev.sat.slantKm).toLocaleString()} km away.`)
        : h("div", { class: "leo" },
            h("div", { class: `leo-state ${ev.pass.inView ? "in" : "out"}` }, ev.pass.inView ? "IN VIEW" : "NOT IN VIEW"),
            ev.pass.inView
              ? h("div", { class: "kv" }, h("b", {}, fmtDuration(ev.pass.windowRemainingS)), " left in this communication window")
              : h("div", { class: "kv" }, "Next pass in ", h("b", {}, fmtDuration(ev.pass.secondsToNextPass)), ` (window ≈ ${fmtDuration(ev.pass.passDurationS)})`),
            h("div", { class: "kv" }, `Elevation ${ev.sat.elDeg.toFixed(0)}° (min ${LEO_MIN_EL}°) · ${Math.round(ev.sat.slantKm).toLocaleString()} km`),
            elevationBar(ev.sat.elDeg),
          );
    parts.push(section("Clock and satellite",
      h("div", { class: "clock" }, h("span", { class: "t" }, `T+ ${fmtTime(st.time)}`),
        h("button", { class: "icon-btn", "aria-label": st.paused ? "Resume" : "Pause", onclick: () => { st.paused = !st.paused; store.emit("clock"); } }, st.paused ? "▶" : "❚❚")),
      h("div", { class: "speeds", role: "group", "aria-label": "Speed" }, speeds.map((x) => h("button", { class: st.speed === x ? "active" : "", onclick: () => { st.speed = x; store.emit("clock"); } }, `×${x}`))),
      satBox,
    ));
  }

  parts.push(section("Layers",
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: st.layers.coverage, onchange: () => { st.layers.coverage = !st.layers.coverage; store.emit("layers"); } }), "Tower coverage (heat map)"),
    st.layers.coverage ? h("div", { class: "legend" }, HEAT_LEGEND.map((x) => h("span", {}, h("i", { style: { background: x.color } }), x.label))) : null,
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: st.layers.labels, onchange: () => { st.layers.labels = !st.layers.labels; store.emit("layers"); } }), "Labels"),
    live ? h("label", { class: "check" }, h("input", { type: "checkbox", checked: st.layers.packets, onchange: () => { st.layers.packets = !st.layers.packets; store.emit("layers"); } }), "Packet flow") : null,
  ));
  rebuild(el, parts);
}

function elevationBar(el: number) {
  const w = Math.max(0, Math.min(1, el / 90));
  return h("div", { class: "elbar", title: "elevation" }, h("div", { class: "elmin", style: { left: `${(LEO_MIN_EL / 90) * 100}%` } }), h("div", { class: "elfill", style: { width: `${w * 100}%` } }));
}

// --- right panel --------------------------------------------------------------------------------------------

export function renderRight(el: HTMLElement, store: Store) {
  const st = store.st;
  const sel = st.selection;
  const log = st.mode === "live"
    ? section("Event log",
        h("ol", { class: "log" }, st.log.length ? st.log.slice(0, 80).map((e) => h("li", { class: levelClass(e.level) }, h("span", { class: "mono t" }, fmtTime(e.t)), e.text)) : h("li", { class: "hint" }, "Changes will be explained here.")))
    : null;
  let top: (HTMLElement | null)[] | HTMLElement | null = null;
  if (sel?.type === "link") {
    const l = st.ev.links.find((x) => x.id === sel.id);
    if (l) top = linkCard(st.scenario, st.ev, l, () => store.select(null));
  } else if (sel?.type === "node") {
    const n = store.node(sel.id);
    if (n) top = st.mode === "config" ? nodeForm(store, n) : nodeLive(store, n);
  }
  if (!top) top = section("Advisor", adviceList(st.advice, store), st.advice.length ? null : h("p", { class: "hint" }, "No warnings. Select a node or a link to see its details and the numbers behind it."));
  rebuild(el, top, log);
}

function adviceList(list: Advice[], store?: Store) {
  return h("ul", { class: "advice" }, list.map((a) =>
    h("li", { class: levelClass(a.level) },
      h("b", {}, a.title), h("p", {}, a.detail),
      store && a.subject && store.node(a.subject) ? h("button", { class: "linkish", onclick: () => store.select({ type: "node", id: a.subject! }) }, "Show on map") : null),
  ));
}

function nodeForm(store: Store, n: Node) {
  const up = (p: Partial<Node>) => store.update(n.id, p);
  const body: (HTMLElement | null)[] = [
    field("Device ID", text(n.name, (v) => up({ name: v || n.name }), false, 16)),
    field("Description", text(n.desc, (v) => up({ desc: v }), false, 80)),
    h("div", { class: "row2" },
      field("East (km)", num(n.x, 0, 100, 0.1, (v) => up({ x: v }))),
      field("South (km)", num(n.y, 0, 80, 0.1, (v) => up({ y: v })))),
    h("p", { class: "hint" }, `Grid ${gridRef(n.x, n.y)}`),
  ];
  if (n.kind === "gs") body.push(field("Dish (m)", num(n.dishM, 2.4, 9, 0.1, (v) => up({ dishM: v } as Partial<Node>)), "bigger dish: better downlink in rain"));
  if (n.kind === "tower") {
    body.push(
      field("Cluster", h("div", { class: "kv" }, `Cluster ${n.cluster} gateway`)),
      field("Mesh band", select<MeshBand>(n.band, (Object.keys(MESH_BANDS) as MeshBand[]).map((b) => [b, MESH_BANDS[b].label]), (v) => up({ band: v } as Partial<Node>)), "UHF: longer range, slower · L/S: shorter range, faster"),
      h("div", { class: "row2" },
        field("Height (m)", num(n.heightM, 5, 100, 5, (v) => up({ heightM: v } as Partial<Node>))),
        field("TX power (W)", num(n.txW, 0.5, 100, 0.5, (v) => up({ txW: v } as Partial<Node>)))),
      h("p", { class: "hint" }, `${fmtPower(wToDbm(n.txW))} · omni antenna 6 dBi · satellite terminal 0.98 m built in`),
    );
  }
  if (n.kind === "asset") {
    body.push(
      field("Icon", select<AssetIcon>(n.icon, (Object.keys(ASSET_PRESET) as AssetIcon[]).map((k) => [k, ASSET_PRESET[k].label]), (v) => up({ icon: v } as Partial<Node>)), `antenna ${ASSET_PRESET[n.icon].heightM} m, ${ASSET_PRESET[n.icon].antennaDbi} dBi`),
      field("Membership", select<Membership>(n.membership, [["A", "Cluster A"], ["B", "Cluster B"], ["SATCOM", "SATCOM (own satellite terminal)"]], (v) => up({ membership: v } as Partial<Node>)), "strict: an asset only uses its own cluster"),
      h("div", { class: "row2" },
        field("Stream (Mbps)", num(n.streamMbps, 0.05, 20, 0.05, (v) => up({ streamMbps: v } as Partial<Node>)), "UDP; set before commissioning"),
        field("TX power (W)", num(n.txW, 0.5, 100, 0.5, (v) => up({ txW: v } as Partial<Node>)))),
      h("p", { class: "hint" }, fmtPower(wToDbm(n.txW))),
    );
  }
  const advice = store.st.advice.filter((a) => a.subject === n.id);
  return [
    section(`${KIND_LABEL[n.kind]} · ${n.name}`, ...body,
      h("div", { class: "actions" },
        h("button", { class: "danger", onclick: () => store.remove(n.id) }, "Remove"),
        h("button", { onclick: () => store.select(null) }, "Done"))),
    advice.length ? section("Advisor", adviceList(advice)) : null,
  ];
}

function nodeLive(store: Store, n: Node) {
  const st = store.st;
  const ev = st.ev;
  const rows: [string, string][] = [["Type", KIND_LABEL[n.kind]], ["Position", `${gridRef(n.x, n.y)} · ${n.x.toFixed(1)} E, ${n.y.toFixed(1)} S km`]];
  if (n.desc) rows.push(["Description", n.desc]);
  if (n.kind === "tower") rows.push(["Cluster", n.cluster], ["Band", MESH_BANDS[n.band].label], ["TX power", fmtPower(wToDbm(n.txW))], ["Height", `${n.heightM} m`]);
  if (n.kind === "asset") {
    rows.push(["Membership", n.membership === "SATCOM" ? "SATCOM" : `Cluster ${n.membership}`], ["Stream", `${n.streamMbps} Mbps (UDP)`], ["TX power", fmtPower(wToDbm(n.txW))]);
    const f = ev.flows.find((x) => x.assetId === n.id);
    if (f) rows.push(...flowRows(st.scenario, f));
  }
  const mine = ev.links.filter((l) => l.a === n.id || l.b === n.id);
  return [
    section(`${n.name}`, h("dl", { class: "kvs" }, rows.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))),
    mine.length
      ? section("Links (click for the numbers)",
          h("ul", { class: "linklist" }, mine.map((l) =>
            h("li", {}, h("button", { class: `linkbtn ${l.up ? "up" : "down"}`, onclick: () => store.select({ type: "link", id: l.id }) },
              h("span", {}, `${nodeName(st.scenario, l.a === n.id ? l.b : l.a)}`),
              h("span", { class: "mono" }, l.up ? `${l.mcs?.name} · ${fmtRate(l.cap.bps)}` : "down"))))))
      : null,
    (() => {
      const a = st.advice.filter((x) => x.subject === n.id);
      return a.length ? section("Advisor", adviceList(a)) : null;
    })(),
  ];
}

function flowRows(s: Parameters<typeof routeText>[0], f: Flow): [string, string][] {
  if (!f.connected) return [["Status", `OUT OF CONTACT — ${f.reason}`]];
  return [
    ["Status", "connected"],
    ["Received", `${fmtRate(f.deliveredBps)} of ${fmtRate(f.offeredBps)}`],
    ["Packet loss", `${f.lossPct.toFixed(1)} %`],
    ["Delay", `${f.delayMs.toFixed(0)} ms`],
    ["Jitter", `${f.jitterMs.toFixed(1)} ms`],
    ["Signal (first hop)", f.accessSnrDb === null ? "—" : `SNR ${f.accessSnrDb.toFixed(1)} dB`],
    ["Path", routeText(s, f)],
  ];
}

// --- bottom: command-center dashboard -------------------------------------------------------------------------

export function renderBottom(el: HTMLElement, store: Store) {
  const st = store.st;
  const sc = st.scenario;
  const ev = st.ev;
  const live = st.mode === "live";
  const sel = (id: string) => () => store.select({ type: "node", id });

  const assetRows = assets(sc).map((a: Asset) => {
    const f = ev.flows.find((x) => x.assetId === a.id)!;
    const status = !f.connected ? "down" : f.lossPct > 1 ? "warn" : "ok";
    return h("tr", { class: `st-${status}`, ...opens(sel(a.id)) },
      h("td", {}, h("span", { class: `dot ${status}` }), a.name),
      h("td", {}, a.membership === "SATCOM" ? "SATCOM" : `Cl. ${a.membership}`),
      h("td", { class: "mono" }, gridRef(a.x, a.y)),
      h("td", { class: "mono" }, `${a.streamMbps.toFixed(2)}`),
      h("td", { class: "mono" }, f.connected ? (f.deliveredBps / 1e6).toFixed(2) : "0"),
      h("td", { class: "mono" }, f.connected ? `${f.lossPct.toFixed(1)}` : "100"),
      h("td", { class: "mono" }, f.connected ? f.delayMs.toFixed(0) : "—"),
      h("td", { class: "mono" }, f.connected ? f.jitterMs.toFixed(1) : "—"),
      h("td", { class: "mono" }, f.accessSnrDb === null ? "—" : f.accessSnrDb.toFixed(1)),
      h("td", { class: "path" }, f.connected ? routeText(sc, f) : h("span", { class: "why" }, f.reason ?? "")),
    );
  });

  const infra: HTMLElement[] = [];
  for (const t of towers(sc)) {
    const up = ev.links.find((l) => l.kind === "uplink" && l.a === t.id);
    infra.push(infraRow(t.name, `Tower ${t.cluster}`, gridRef(t.x, t.y), up ? (up.up ? `${up.mcs?.name} · ${fmtRate(up.cap.bps)} uplink` : `uplink down: ${up.reason}`) : "—", up?.up ? pct(up.load) : "—", up?.up ?? false, sel(t.id)));
  }
  const gs = sc.nodes.find((n) => n.kind === "gs");
  const down = ev.links.find((l) => l.kind === "downlink");
  if (gs) infra.push(infraRow(gs.name, "Ground station", gridRef(gs.x, gs.y), down ? (down.up ? `${down.mcs?.name} downlink · pool ${fmtRate(ev.satCapacityBps)}` : `downlink down: ${down.reason}`) : "—", down?.up ? pct(down.load) : "—", down?.up ?? false, sel(gs.id)));
  const cc = sc.nodes.find((n) => n.kind === "cc");
  const mw = ev.links.find((l) => l.kind === "microwave");
  if (cc) infra.push(infraRow(cc.name, "Command center", gridRef(cc.x, cc.y), mw ? (mw.up ? `microwave ${mw.mcs?.name} · ${fmtRate(mw.cap.bps)} · ${mw.distanceKm.toFixed(1)} km` : `microwave down: ${mw.reason}`) : "—", mw?.up ? pct(mw.load) : "—", mw?.up ?? false, sel(cc.id)));
  infra.push(infraRow(`SAT (${sc.satellite.mode})`, `${sc.satellite.band} band`, `el ${ev.sat.elDeg.toFixed(0)}° · az ${ev.sat.azDeg.toFixed(0)}°`, ev.sat.visible ? `${Math.round(ev.sat.slantKm).toLocaleString()} km · ${(2 * ev.sat.slantKm / 299.792).toFixed(0)} ms up+down` : "below the horizon", "", ev.sat.visible));

  const connected = ev.flows.filter((f) => f.connected).length;
  const header = h("div", { class: "dash-head" },
    h("h2", {}, live ? "Command center dashboard" : "Plan check (predicted)"),
    h("span", { class: "chip" }, `${connected}/${ev.flows.length} assets in contact`),
    h("span", { class: "chip" }, `received ${fmtRate(ev.flows.reduce((x, f) => x + f.deliveredBps, 0))} of ${fmtRate(ev.flows.reduce((x, f) => x + f.offeredBps, 0))}`),
    ev.ready.length ? h("span", { class: "chip warn" }, `to do: ${ev.ready.join(", ")}`) : null,
  );

  const sharedTable = ev.shared.length
    ? h("div", { class: "shared" }, ev.shared.map((x) =>
        h("div", { class: "bar", title: `${fmtRate(x.offeredBps)} offered on ${fmtRate(x.capacityBps)}` },
          h("span", { class: "bl" }, x.label),
          h("span", { class: "bt" }, h("i", { style: { width: `${Math.min(100, x.load * 100)}%`, background: x.load > 1 ? "#FF6B6B" : x.load > 0.9 ? "#FF8A5B" : x.load > 0.7 ? "#F4A261" : "#5BD69A" } })),
          h("span", { class: "bv mono" }, pct(x.load)))))
    : null;

  const table = h("div", { class: "tablewrap" },
    h("table", { class: "dash" },
      h("thead", {}, h("tr", {}, ["Asset", "Member", "Grid", "Sent Mbps", "Recv Mbps", "Loss %", "Delay ms", "Jitter ms", "SNR dB", "Path"].map((t) => h("th", {}, t)))),
      h("tbody", {}, assetRows.length ? assetRows : h("tr", {}, h("td", { colspan: 10, class: "hint" }, "No assets placed yet."))),
    ),
    h("table", { class: "dash infra" },
      h("thead", {}, h("tr", {}, ["Node", "Role", "Position", "Link", "Load"].map((t) => h("th", {}, t)))),
      h("tbody", {}, infra),
    ),
  );

  rebuild(el, header, h("div", { class: "dash-main" }, sharedTable, table));
}

function infraRow(name: string, role: string, pos: string, link: string, load: string, ok: boolean, onclick?: () => void) {
  return h("tr", { class: ok ? "st-ok" : "st-down", ...(onclick ? opens(onclick) : {}) }, h("td", {}, h("span", { class: `dot ${ok ? "ok" : "down"}` }), name), h("td", {}, role), h("td", { class: "mono" }, pos), h("td", {}, link), h("td", { class: "mono" }, load));
}

export { towerOf };
