// App state and the actions that change it. Every change re-evaluates the network and notifies the views.

import { evaluate, type Evaluation } from "../sim/network";
import { diffEvents, type LogEvent } from "../sim/events";
import { advise, type Advice } from "../sim/advisor";
import { canPlace, makeNode, parseScenario, type Node, type NodeKind, type Scenario } from "../sim/model";
import { baseline } from "../sim/examples";

export type Mode = "config" | "live";
export type Selection = { type: "node"; id: string } | { type: "link"; id: string } | null;

export interface State {
  scenario: Scenario;
  mode: Mode;
  selection: Selection;
  placing: NodeKind | null;
  time: number; // simulation seconds
  speed: number; // sim seconds per real second
  paused: boolean;
  ev: Evaluation;
  advice: Advice[];
  log: LogEvent[];
  layers: { coverage: boolean; labels: boolean; packets: boolean };
  heatVersion: number; // bumps when coverage must be recomputed
}

const STORE_KEY = "rf-lab.scenario.v1";
type Listener = (why: string) => void;

function loadSaved(): Scenario {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = parseScenario(raw);
      advise(s, evaluate(s, 0)); // a saved scenario that can't be worked out must not block the app
      return s;
    }
  } catch {
    /* private window, blocked storage or a damaged save: start from the example */
  }
  return baseline();
}

export class Store {
  st: State;
  private listeners: Listener[] = [];

  constructor() {
    const scenario = loadSaved();
    const ev = evaluate(scenario, 0);
    this.st = {
      scenario,
      mode: "config",
      selection: null,
      placing: null,
      time: 0,
      speed: 1,
      paused: false,
      ev,
      advice: advise(scenario, ev),
      log: [],
      layers: { coverage: true, labels: true, packets: true },
      heatVersion: 1,
    };
  }

  on(f: Listener) {
    this.listeners.push(f);
  }

  emit(why: string) {
    for (const f of this.listeners) f(why);
  }

  private persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.st.scenario));
    } catch {
      /* ignore */
    }
  }

  /** Re-evaluate; `cause` labels the log entries. */
  recompute(cause?: string, opts: { heat?: boolean; log?: boolean } = {}) {
    const prev = this.st.ev;
    const ev = evaluate(this.st.scenario, this.st.time);
    if (opts.log !== false && this.st.mode === "live") {
      const evs = diffEvents(this.st.scenario, prev, ev, cause);
      if (evs.length) this.st.log = [...evs.reverse(), ...this.st.log].slice(0, 300);
    }
    this.st.ev = ev;
    this.st.advice = advise(this.st.scenario, ev);
    if (opts.heat) this.st.heatVersion++;
    this.persist();
  }

  node(id: string): Node | undefined {
    return this.st.scenario.nodes.find((n) => n.id === id);
  }

  setMode(m: Mode) {
    this.st.mode = m;
    this.st.placing = null;
    if (m === "live") {
      this.st.log = [{ t: this.st.time, level: "info", text: "Live mode: drag nodes on the map and watch the links react." }, ...this.st.log];
    }
    this.recompute(undefined, { log: false });
    this.emit("mode");
  }

  startPlacing(k: NodeKind | null) {
    this.st.placing = k && canPlace(k, this.st.scenario) ? k : null;
    this.emit("placing");
  }

  place(x: number, y: number) {
    const k = this.st.placing;
    if (!k || !canPlace(k, this.st.scenario)) return;
    const n = makeNode(k, x, y, this.st.scenario);
    this.st.scenario.nodes.push(n);
    this.st.placing = null;
    this.st.selection = { type: "node", id: n.id };
    this.recompute(`${n.name} placed`, { heat: true });
    this.emit("scenario");
  }

  move(id: string, x: number, y: number, final: boolean) {
    const n = this.node(id);
    if (!n) return;
    n.x = Math.round(x * 100) / 100;
    n.y = Math.round(y * 100) / 100;
    this.recompute(final ? `${n.name} moved` : undefined, { heat: final && n.kind === "tower", log: final });
    this.emit(final ? "scenario" : "drag");
  }

  update(id: string, patch: Partial<Node>) {
    const n = this.node(id);
    if (!n) return;
    Object.assign(n, patch);
    this.recompute(`${n.name} changed`, { heat: n.kind === "tower" });
    this.emit("scenario");
  }

  remove(id: string) {
    const n = this.node(id);
    this.st.scenario.nodes = this.st.scenario.nodes.filter((x) => x.id !== id);
    this.st.selection = null;
    this.recompute(n ? `${n.name} removed` : undefined, { heat: true });
    this.emit("scenario");
  }

  patchScenario(f: (s: Scenario) => void, cause: string, heat = false) {
    f(this.st.scenario);
    this.recompute(cause, { heat });
    this.emit("scenario");
  }

  select(sel: Selection) {
    this.st.selection = sel;
    this.emit("select");
  }

  load(s: Scenario) {
    this.st.scenario = s;
    this.st.selection = null;
    this.st.time = 0;
    this.st.log = [];
    this.recompute(undefined, { heat: true, log: false });
    this.emit("scenario");
  }

  tick(realDt: number) {
    if (this.st.mode !== "live" || this.st.paused) return false;
    this.st.time += realDt * this.st.speed;
    return true;
  }
}
