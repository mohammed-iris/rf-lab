// The situation map: vector terrain, zoom/pan, nodes, links, satellite paths and packet flow.

import { s, replace } from "./dom";
import type { Store } from "./state";
import { computeHeat } from "./heat";
import { CITY, ISLANDS, MAINLAND, MAP_H, MAP_W, PEAKS, PLACES, type Pt } from "../sim/terrain";
import { towers, type Asset, type Node } from "../sim/model";
import type { Link } from "../sim/network";

const NS_STROKE = { "vector-effect": "non-scaling-stroke" };
const MIN_VIEW_KM = 1;
const SAT_OFFSET_PX = 30;

const CLUSTER_COLOR: Record<string, string> = { A: "#4CC9F0", B: "#B892FF", SATCOM: "#E6EDF3" };
const loadColor = (load: number) => (load > 1 ? "#FF6B6B" : load > 0.9 ? "#FF8A5B" : load > 0.7 ? "#F4A261" : "#5BD69A");

const poly = (p: Pt[]) => p.map(([x, y]) => `${x},${y}`).join(" ");

export class MapView {
  svg: SVGSVGElement;
  private view = { x: 0, y: 0, w: MAP_W, h: MAP_H };
  private gHeat = s("g");
  private gLinks = s("g");
  private gNodes = s("g");
  private gPackets = s("g", { "pointer-events": "none" });
  private heatVersion = -1;
  private drag: { id: string; dx: number; dy: number; moved: boolean } | null = null;
  private pan: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null;
  private packetT = 0;
  private userView = false; // true once the user zooms or pans

  constructor(private host: HTMLElement, private store: Store) {
    this.svg = s("svg", { class: "map", role: "application", "aria-label": "Situation map. Scroll to zoom, drag to pan, drag nodes to move them." });
    this.svg.append(this.terrain(), this.gHeat, this.gLinks, this.gNodes, this.gPackets);
    host.append(this.svg);
    new ResizeObserver(() => this.fit(false)).observe(host);
    this.bind();
    this.fit(true);
  }

  // --- view ---------------------------------------------------------------------------------------------------

  private kmPerPx(): number {
    return this.view.w / Math.max(1, this.svg.clientWidth);
  }

  private fit(reset: boolean) {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const aspect = r.width / r.height;
    if (!this.userView) reset = true;
    if (reset) {
      const pad = 2;
      let w = MAP_W + pad * 2;
      let h = w / aspect;
      if (h < MAP_H + pad * 2) {
        h = MAP_H + pad * 2;
        w = h * aspect;
      }
      this.view = { x: MAP_W / 2 - w / 2, y: MAP_H / 2 - h / 2, w, h };
    } else {
      const cx = this.view.x + this.view.w / 2;
      const cy = this.view.y + this.view.h / 2;
      this.view.h = this.view.w / aspect;
      this.view.x = cx - this.view.w / 2;
      this.view.y = cy - this.view.h / 2;
    }
    this.render();
  }

  zoom(factor: number, cx?: number, cy?: number) {
    this.userView = true;
    const v = this.view;
    const nw = Math.min(Math.max(v.w * factor, MIN_VIEW_KM), MAP_W * 3);
    const k = nw / v.w;
    const px = cx ?? v.x + v.w / 2;
    const py = cy ?? v.y + v.h / 2;
    this.view = { x: px - (px - v.x) * k, y: py - (py - v.y) * k, w: nw, h: v.h * k };
    this.render();
  }

  reset() {
    this.userView = false;
    this.fit(true);
  }

  private toMap(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.svg.getBoundingClientRect();
    return [this.view.x + ((e.clientX - r.left) / r.width) * this.view.w, this.view.y + ((e.clientY - r.top) / r.height) * this.view.h];
  }

  // --- input --------------------------------------------------------------------------------------------------

  private bind() {
    this.svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [x, y] = this.toMap(e);
      this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, x, y);
    }, { passive: false });

    this.svg.addEventListener("pointerdown", (e) => {
      const target = (e.target as Element).closest("[data-node],[data-link]");
      const [x, y] = this.toMap(e);
      const st = this.store.st;
      if (st.placing) {
        this.store.place(x, y);
        return;
      }
      if (target?.getAttribute("data-node")) {
        const id = target.getAttribute("data-node")!;
        const n = this.store.node(id)!;
        this.drag = { id, dx: x - n.x, dy: y - n.y, moved: false };
        this.svg.setPointerCapture(e.pointerId);
        this.store.select({ type: "node", id });
        return;
      }
      if (target?.getAttribute("data-link")) {
        this.store.select({ type: "link", id: target.getAttribute("data-link")! });
        return;
      }
      this.pan = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
      this.svg.setPointerCapture(e.pointerId);
    });

    let raf = 0;
    let pending: [number, number] | null = null;
    this.svg.addEventListener("pointermove", (e) => {
      if (this.drag) {
        const [x, y] = this.toMap(e);
        pending = [Math.min(Math.max(x - this.drag.dx, 0), MAP_W), Math.min(Math.max(y - this.drag.dy, 0), MAP_H)];
        this.drag.moved = true;
        if (!raf)
          raf = requestAnimationFrame(() => {
            raf = 0;
            if (this.drag && pending) this.store.move(this.drag.id, pending[0], pending[1], false);
          });
      } else if (this.pan) {
        const r = this.svg.getBoundingClientRect();
        const dx = ((e.clientX - this.pan.x) / r.width) * this.view.w;
        const dy = ((e.clientY - this.pan.y) / r.height) * this.view.h;
        if (Math.abs(e.clientX - this.pan.x) + Math.abs(e.clientY - this.pan.y) > 3) this.pan.moved = this.userView = true;
        this.view.x = this.pan.vx - dx;
        this.view.y = this.pan.vy - dy;
        this.render();
      }
    });

    const end = () => {
      if (this.drag) {
        if (this.drag.moved && pending) this.store.move(this.drag.id, pending[0], pending[1], true);
        this.drag = null;
        pending = null;
      } else if (this.pan) {
        if (!this.pan.moved) this.store.select(null);
        this.pan = null;
      }
    };
    this.svg.addEventListener("pointerup", end);
    this.svg.addEventListener("pointercancel", end);
  }

  // --- static terrain -----------------------------------------------------------------------------------------

  private terrain(): SVGGElement {
    const g = s("g", { "pointer-events": "none" });
    const defs = s("defs", {},
      s("pattern", { id: "city", width: "0.8", height: "0.8", patternUnits: "userSpaceOnUse" },
        s("rect", { width: "0.8", height: "0.8", fill: "#16212C" }), s("rect", { x: "0.1", y: "0.1", width: "0.45", height: "0.35", fill: "#25364A" })),
    );
    g.append(defs);
    g.append(s("rect", { x: -200, y: -200, width: MAP_W + 400, height: MAP_H + 400, fill: "#08121A" }));
    g.append(s("polygon", { points: poly(MAINLAND), fill: "#101A16", stroke: "#2B4034", "stroke-width": 1.2, ...NS_STROKE }));
    for (const i of ISLANDS) g.append(s("polygon", { points: poly(i.poly), fill: "#101A16", stroke: "#2B4034", "stroke-width": 1.2, ...NS_STROKE }));
    // contour rings at 200 / 500 / 800 / 1100 m (each peak drawn as ellipses: an approximation of true contours)
    for (const p of PEAKS)
      for (const L of [100, 300, 600, 900, 1200]) {
        if (p.h <= L) continue;
        const r = Math.sqrt(2 * Math.log(p.h / L));
        g.append(s("ellipse", { cx: p.x, cy: p.y, rx: r * p.sx, ry: r * p.sy, transform: `rotate(${p.rot ?? 0} ${p.x} ${p.y})`, fill: L >= 900 ? "rgba(78,102,88,0.12)" : "none", stroke: "#2D4538", "stroke-width": 1, ...NS_STROKE }));
      }
    for (const p of PEAKS.filter((x) => x.h > 600)) g.append(s("text", { x: p.x, y: p.y, class: "peak" }, `▲ ${Math.round(p.h + 15)} m`));
    g.append(s("polygon", { points: poly(CITY), fill: "url(#city)", stroke: "#33465A", "stroke-width": 1, ...NS_STROKE }));
    // grid
    for (let x = 0; x <= MAP_W; x += 10) g.append(s("line", { x1: x, y1: 0, x2: x, y2: MAP_H, stroke: "#12202B", "stroke-width": 1, ...NS_STROKE }));
    for (let y = 0; y <= MAP_H; y += 10) g.append(s("line", { x1: 0, y1: y, x2: MAP_W, y2: y, stroke: "#12202B", "stroke-width": 1, ...NS_STROKE }));
    for (let i = 0; i < 10; i++) g.append(s("text", { x: i * 10 + 0.6, y: 1.6, class: "gridlbl" }, `A${String.fromCharCode(65 + i)}`));
    for (let j = 0; j < 8; j++) g.append(s("text", { x: 0.6, y: j * 10 + 3.2, class: "gridlbl" }, String(j + 1).padStart(2, "0")));
    for (const p of PLACES) g.append(s("text", { x: p.x, y: p.y, class: `place place-${p.kind}` }, p.name));
    return g;
  }

  // --- dynamic layers -----------------------------------------------------------------------------------------

  render() {
    const v = this.view;
    this.svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
    this.svg.classList.toggle("placing", !!this.store.st.placing);
    const k = this.kmPerPx();
    this.svg.style.setProperty("--k", String(k));
    this.renderHeat();
    this.renderLinks(k);
    this.renderNodes(k);
  }

  private renderHeat() {
    const st = this.store.st;
    if (!st.layers.coverage) {
      replace(this.gHeat);
      this.heatVersion = -1;
      return;
    }
    if (this.heatVersion === st.heatVersion) return;
    this.heatVersion = st.heatVersion;
    const url = computeHeat(st.scenario);
    replace(this.gHeat, url ? s("image", { href: url, x: 0, y: 0, width: MAP_W, height: MAP_H, preserveAspectRatio: "none", style: "image-rendering:auto" }) : null);
  }

  private satAnchor(n: Node, k: number): [number, number] {
    return [n.x, n.y - SAT_OFFSET_PX * k];
  }

  private renderLinks(k: number) {
    const st = this.store.st;
    const ev = st.ev;
    const sel = st.selection;
    const inRoute = new Set(ev.flows.filter((f) => f.connected).flatMap((f) => f.routeLinks));
    const out: SVGElement[] = [];
    const nodeById = (id: string) => this.store.node(id);

    const line = (l: Link, x1: number, y1: number, x2: number, y2: number, color: string, w: number, dash?: string) => {
      const selected = sel?.type === "link" && sel.id === l.id;
      out.push(
        s("g", { "data-link": l.id, class: "link" },
          s("line", { x1, y1, x2, y2, stroke: "transparent", "stroke-width": 14, ...NS_STROKE }),
          selected ? s("line", { x1, y1, x2, y2, stroke: "#E6EDF3", "stroke-width": w + 4, "stroke-opacity": 0.35, ...NS_STROKE }) : null,
          s("line", { x1, y1, x2, y2, stroke: color, "stroke-width": w, "stroke-dasharray": dash, "stroke-linecap": "round", ...NS_STROKE }),
        ),
      );
    };

    for (const l of ev.links) {
      if (l.kind === "mesh") {
        const a = nodeById(l.a);
        const b = nodeById(l.b);
        if (!a || !b) continue;
        const touchesSel = sel?.type === "node" && (sel.id === l.a || sel.id === l.b);
        if (!l.up) {
          if (touchesSel || (sel?.type === "link" && sel.id === l.id)) line(l, a.x, a.y, b.x, b.y, "#FF6B6B", 1.2, "4 4");
          continue;
        }
        const used = inRoute.has(l.id);
        line(l, a.x, a.y, b.x, b.y, used ? loadColor(l.load) : "#3A4656", used ? 2.6 : 1.2, used ? undefined : "2 3");
      } else if (l.kind === "microwave") {
        const a = nodeById(l.a);
        const b = nodeById(l.b);
        if (!a || !b) continue;
        line(l, a.x, a.y, b.x, b.y, l.up ? "#F4A261" : "#FF6B6B", l.up ? 3 : 2, l.up ? undefined : "6 4");
      } else {
        const id = l.kind === "uplink" ? l.a : l.b;
        const n = nodeById(id);
        if (!n) continue;
        const [sx, sy] = this.satAnchor(n, k);
        line(l, n.x, n.y, sx, sy, l.up ? (l.load > 0.7 ? loadColor(l.load) : "#C4CDD6") : "#FF6B6B", 1.6, "4 3");
        out.push(this.satGlyph(sx, sy, k, l.up));
      }
    }
    replace(this.gLinks, out);
  }

  private satGlyph(x: number, y: number, k: number, up: boolean): SVGElement {
    return s("g", { transform: `translate(${x} ${y}) scale(${k})`, "pointer-events": "none" },
      s("rect", { x: -3, y: -3, width: 6, height: 6, fill: up ? "#E6EDF3" : "#5C2A2A", stroke: up ? "#E6EDF3" : "#FF6B6B" }),
      s("path", { d: "M-11 0h7M4 0h7", stroke: up ? "#E6EDF3" : "#FF6B6B", "stroke-width": 2 }),
    );
  }

  private renderNodes(k: number) {
    const st = this.store.st;
    const sel = st.selection;
    const flows = new Map(st.ev.flows.map((f) => [f.assetId, f]));
    const out: SVGElement[] = [];
    for (const n of st.scenario.nodes) {
      const selected = sel?.type === "node" && sel.id === n.id;
      let color = "#E6EDF3";
      let status: "ok" | "warn" | "down" | null = null;
      if (n.kind === "tower") color = CLUSTER_COLOR[n.cluster];
      if (n.kind === "asset") {
        color = CLUSTER_COLOR[n.membership];
        const f = flows.get(n.id);
        status = !f?.connected ? "down" : f.lossPct > 1 ? "warn" : "ok";
      }
      const ring = status === "down" ? "#FF6B6B" : status === "warn" ? "#F4A261" : status === "ok" ? "#5BD69A" : null;
      out.push(
        s("g", { "data-node": n.id, class: `node${selected ? " selected" : ""}`, transform: `translate(${n.x} ${n.y}) scale(${k})`, tabindex: 0, role: "button", "aria-label": `${n.name}, ${n.kind}` },
          s("circle", { r: 16, fill: "transparent" }),
          selected ? s("circle", { r: 15, fill: "none", stroke: "#E6EDF3", "stroke-width": 1.5, "stroke-dasharray": "3 3" }) : null,
          ring ? s("circle", { r: 12, fill: "none", stroke: ring, "stroke-width": 2 }) : null,
          this.icon(n, color),
          st.layers.labels ? s("text", { y: 26, class: "nodelbl" }, n.name) : null,
        ),
      );
    }
    replace(this.gNodes, out);
  }

  private icon(n: Node, color: string): SVGElement {
    switch (n.kind) {
      case "cc":
        return s("g", {}, s("rect", { x: -9, y: -9, width: 18, height: 18, rx: 2, fill: "#0F2833", stroke: "#4CC9F0", "stroke-width": 2 }), s("text", { y: 4, class: "iconlbl" }, "C2"));
      case "gs":
        return s("g", {}, s("path", { d: "M-8 -2a8 8 0 0 0 16 0z", fill: "#17202A", stroke: "#E6EDF3", "stroke-width": 2 }), s("path", { d: "M0 -2l5 -7M0 6v4M-5 10h10", stroke: "#E6EDF3", "stroke-width": 2, fill: "none" }));
      case "tower":
        return s("g", {}, s("path", { d: "M0 -10L-6 8M0 -10L6 8M-4 3h8", stroke: color, "stroke-width": 2, fill: "none" }), s("circle", { cy: -10, r: 2.5, fill: color }), s("path", { d: "M-7 -14a9 9 0 0 1 14 0", stroke: color, "stroke-width": 1.5, fill: "none" }));
      case "asset":
        return this.assetIcon(n, color);
    }
  }

  private assetIcon(a: Asset, color: string): SVGElement {
    if (a.icon === "car") return s("g", {}, s("rect", { x: -8, y: -5, width: 16, height: 8, rx: 2, fill: "#0D1319", stroke: color, "stroke-width": 2 }), s("circle", { cx: -4.5, cy: 5, r: 2, fill: color }), s("circle", { cx: 4.5, cy: 5, r: 2, fill: color }));
    if (a.icon === "boat") return s("g", {}, s("path", { d: "M-9 0h18l-4 6h-10z", fill: "#0D1319", stroke: color, "stroke-width": 2 }), s("path", { d: "M0 0v-9l6 6h-6", fill: "none", stroke: color, "stroke-width": 1.5 }));
    return s("g", {}, s("rect", { x: -6, y: -6, width: 12, height: 12, fill: "#0D1319", stroke: color, "stroke-width": 2 }), s("path", { d: "M0 -6v-5", stroke: color, "stroke-width": 2 }));
  }

  // --- packet flow --------------------------------------------------------------------------------------------

  animate(dt: number) {
    const st = this.store.st;
    if (st.mode !== "live" || !st.layers.packets) {
      if (this.gPackets.childNodes.length) replace(this.gPackets);
      return;
    }
    this.packetT += dt;
    const k = this.kmPerPx();
    const out: SVGElement[] = [];
    for (const f of st.ev.flows) {
      if (!f.connected) continue;
      // split the route at the satellite: the uplink part and the downlink part are drawn separately
      const lines: [number, number][][] = [[]];
      for (let i = 0; i < f.route.length; i++) {
        const id = f.route[i];
        if (id === "SAT") {
          lines.push([]);
          continue;
        }
        const n = this.store.node(id)!;
        const cur = lines[lines.length - 1];
        if (f.route[i - 1] === "SAT") cur.push(this.satAnchor(n, k));
        cur.push([n.x, n.y]);
        if (f.route[i + 1] === "SAT") cur.push(this.satAnchor(n, k));
      }
      const color = f.lossPct > 10 ? "#FF6B6B" : f.lossPct > 1 ? "#F4A261" : "#5BD69A";
      const speedPx = 90; // px per second on screen
      const spacingPx = 40 / Math.max(0.25, f.deliveredBps / 1e6) ** 0.3;
      for (const pts of lines) {
        const segs: number[] = [];
        let total = 0;
        for (let i = 1; i < pts.length; i++) {
          const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
          segs.push(d);
          total += d;
        }
        if (!total) continue;
        const n = Math.min(40, Math.max(1, Math.floor(total / (spacingPx * k))));
        const offset = (this.packetT * speedPx * k) % (total / n);
        for (let p = 0; p < n; p++) {
          let d = offset + (p * total) / n;
          let i = 0;
          while (i < segs.length - 1 && d > segs[i]) d -= segs[i++];
          const t = segs[i] ? Math.min(1, d / segs[i]) : 0;
          out.push(s("circle", { cx: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, cy: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, r: 2.6 * k, fill: color }));
        }
      }
    }
    replace(this.gPackets, out);
  }

  towersExist() {
    return towers(this.store.st.scenario).length > 0;
  }
}
