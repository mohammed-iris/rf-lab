import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/sim/examples";
import { evaluate } from "../src/sim/network";
import { advise } from "../src/sim/advisor";
import { parseScenario } from "../src/sim/model";

describe("scenario files", () => {
  it("round-trips every example unchanged", () => {
    for (const e of EXAMPLES) {
      const s = e.make();
      expect(parseScenario(JSON.stringify(s))).toEqual(s);
    }
  });

  it("corrects damaged values instead of failing later", () => {
    const junk: unknown[] = [null, "x", -1e99, 1e99, {}, [], true, ""];
    const nodes = ["cc", "gs", "tower", "tower", "asset", "asset"];
    let k = 0;
    const j = () => junk[(k = (k * 7 + 3) % 104729) % junk.length];
    for (let i = 0; i < 300; i++) {
      const s = parseScenario(JSON.stringify({
        version: 1, name: j(), microwave: i % 5 ? { band: j(), dishM: j(), heightGsM: j(), heightCcM: j() } : j(),
        satellite: i % 7 ? { mode: j(), band: j(), poolMbps: j() } : j(), env: { rainMmH: j(), fog: j() },
        nodes: nodes.map((kind) => ({ kind, x: (i * 13) % 200, y: (i * 7) % 150, id: "same", name: j(), cluster: "A", heightM: j(), txW: j(), band: j(), icon: j(), membership: j(), streamMbps: j(), dishM: j() })),
      }));
      expect(new Set(s.nodes.map((n) => n.id)).size).toBe(s.nodes.length);
      expect(() => advise(s, evaluate(s, i * 60))).not.toThrow();
    }
  });

  it("refuses other files with a clear message", () => {
    for (const t of ["", "null", "[]", "{}", '{"version":2,"nodes":[]}']) expect(() => parseScenario(t)).toThrow(/JSON|RF Lab scenario/);
  });
});
