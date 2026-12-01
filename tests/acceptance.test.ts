// Acceptance scenarios from DESIGN.md §10.

import { describe, expect, it } from "vitest";
import { baseline, mountainRelay, leoPass } from "../src/sim/examples";
import { evaluate, type Evaluation } from "../src/sim/network";
import { assets, findGs, type Asset, type Scenario } from "../src/sim/model";
import { LEO_PERIOD_S, satPosition } from "../src/sim/satellite";
import { advise } from "../src/sim/advisor";

const byName = (s: Scenario, name: string) => s.nodes.find((n) => n.name === name)!;
const flowOf = (s: Scenario, ev: Evaluation, name: string) => ev.flows.find((f) => f.assetId === byName(s, name).id)!;

describe("1. baseline: everything in range, GEO", () => {
  const s = baseline();
  const ev = evaluate(s);
  it("all assets connected, received = sent", () => {
    expect(ev.ready).toEqual([]);
    for (const f of ev.flows) {
      expect(f.connected, f.reason).toBe(true);
      expect(f.lossPct).toBeLessThan(0.5);
    }
  });
  it("delay ≈ 250+ ms through GEO", () => {
    for (const f of ev.flows) {
      expect(f.delayMs).toBeGreaterThan(245);
      expect(f.delayMs).toBeLessThan(450);
    }
  });
  it("routes end at the command center via the satellite and ground station", () => {
    const f = flowOf(s, ev, "OUTPOST-1");
    expect(f.route.slice(-3)).toEqual(["SAT", byName(s, "GS-1").id, byName(s, "C2-HQ").id]);
  });
});

describe("2. ridge shadow: relay through other members", () => {
  const s = mountainRelay();
  const ev = evaluate(s);
  const patrol = flowOf(s, ev, "PATROL");
  it("no direct link from the patrol to its tower", () => {
    const direct = ev.links.find((l) => l.kind === "mesh" && [l.a, l.b].includes(byName(s, "PATROL").id) && [l.a, l.b].includes(byName(s, "TWR-A").id))!;
    expect(direct.up).toBe(false);
    expect(direct.path!.los).toBe(false);
  });
  it("connected through ridge relays, at lower speed than a direct hop", () => {
    expect(patrol.connected, patrol.reason).toBe(true);
    expect(patrol.route.indexOf(byName(s, "TWR-A").id)).toBeGreaterThanOrEqual(2);
    const first = ev.links.find((l) => l.id === patrol.routeLinks[0])!;
    const towerHop = ev.links.find((l) => l.id === patrol.routeLinks[patrol.route.indexOf(byName(s, "TWR-A").id) - 1])!;
    expect(first.cap.bps).toBeLessThan(towerHop.cap.bps);
  });
});

describe("3. strict membership", () => {
  it("an asset in B's coverage but set to A is disconnected, with a hint", () => {
    const s = baseline();
    (byName(s, "BOAT-1") as Asset).membership = "A";
    const ev = evaluate(s);
    const f = flowOf(s, ev, "BOAT-1");
    expect(f.connected).toBe(false);
    expect(f.reason).toContain("in range of TWR-B");
    expect(advise(s, ev).some((a) => (a.title + a.detail).includes("in range of TWR-B"))).toBe(true);
  });
});

describe("4. overload: one cluster exceeds its satellite uplink", () => {
  it("every asset on the overloaded path loses the same share", () => {
    const s = baseline();
    for (const a of assets(s)) {
      a.membership = "A";
      a.x = 14 + (a.x % 5);
      a.y = 58 + (a.y % 4);
      a.streamMbps = 4;
    }
    const ev = evaluate(s);
    const up = ev.shared.find((x) => x.label.includes("TWR-A satellite uplink"))!;
    expect(up.load).toBeGreaterThan(1);
    const losses = ev.flows.map((f) => f.lossPct);
    for (const l of losses) {
      expect(l).toBeGreaterThan(10);
      expect(Math.abs(l - losses[0])).toBeLessThan(1);
    }
  });
});

describe("5. LEO pass", () => {
  const s = leoPass();
  it("outage between passes, with a countdown", () => {
    let t = 0;
    while (!satPosition(s.satellite, t).visible) t += 10;
    while (satPosition(s.satellite, t).visible) t += 10;
    const ev = evaluate(s, t + 60);
    expect(ev.sat.visible).toBe(false);
    expect(ev.pass.secondsToNextPass).toBeGreaterThan(0);
    for (const f of ev.flows) expect(f.connected).toBe(false);
  });
  it("connected during a pass, with a finite window", () => {
    let t = 0;
    while (!satPosition(s.satellite, t).visible) t += 10;
    const ev = evaluate(s, t + 60);
    expect(ev.pass.inView).toBe(true);
    expect(ev.pass.windowRemainingS).toBeGreaterThan(0);
    expect(ev.pass.windowRemainingS).toBeLessThan(LEO_PERIOD_S);
    expect(ev.flows.some((f) => f.connected)).toBe(true);
  });
  it("signal is stronger overhead than near the horizon", () => {
    let best = { el: 0, t: 0 };
    let low = { el: 90, t: 0 };
    for (let t = 0; t < LEO_PERIOD_S; t += 10) {
      const p = satPosition(s.satellite, t);
      if (p.visible && p.elDeg > best.el) best = { el: p.elDeg, t };
      if (p.visible && p.elDeg < low.el) low = { el: p.elDeg, t };
    }
    const snr = (t: number) => evaluate(s, t).links.find((l) => l.kind === "uplink" && l.a === byName(s, "RADAR-T").id)!.snrDb;
    expect(best.el).toBeGreaterThan(50);
    expect(snr(best.t) - snr(low.t)).toBeGreaterThan(5);
  });
  it("delay is far lower than GEO", () => {
    let t = 0;
    while (!satPosition(s.satellite, t).visible || satPosition(s.satellite, t).elDeg < 40) t += 10;
    const ev = evaluate(s, t);
    for (const f of ev.flows.filter((x) => x.connected)) expect(f.delayMs).toBeLessThan(120);
  });
});

describe("6. rain 50 mm/h", () => {
  it("satellite links fade while the UHF mesh is unaffected", () => {
    const dry = baseline();
    const wet = baseline();
    wet.env.rainMmH = 50;
    const a = evaluate(dry);
    const b = evaluate(wet);
    const radar = (ev: Evaluation, s: Scenario) => ev.links.find((l) => l.kind === "uplink" && l.a === byName(s, "RADAR-T").id)!;
    expect(radar(a, dry).snrDb - radar(b, wet).snrDb).toBeGreaterThan(5);
    const mesh = (ev: Evaluation) => ev.links.filter((l) => l.kind === "mesh" && l.up).map((l) => l.snrDb);
    expect(mesh(b)).toEqual(mesh(a));
    expect(flowOf(wet, b, "RADAR-T").deliveredBps).toBeLessThan(flowOf(dry, a, "RADAR-T").deliveredBps + 1);
  });
});

describe("7. ground station link blocked by a hill", () => {
  it("the whole network goes down", () => {
    const s = baseline();
    const gs = findGs(s)!;
    gs.x = 30;
    gs.y = 46; // behind the southern Greyridge peak, as seen from the CC
    const ev = evaluate(s);
    const mw = ev.links.find((l) => l.kind === "microwave")!;
    expect(mw.up).toBe(false);
    expect(mw.path!.los).toBe(false);
    for (const f of ev.flows) {
      expect(f.connected).toBe(false);
      expect(f.reason).toContain("microwave");
    }
  });
});
