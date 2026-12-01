// Built-in example scenarios (DESIGN.md §6.1b). The acceptance tests start from these.

import { emptyScenario, makeNode, type NodeKind, type Node, type Scenario } from "./model";

function build(name: string, f: (add: (k: NodeKind, x: number, y: number, e?: Partial<Node>) => Node, s: Scenario) => void): Scenario {
  const s = emptyScenario();
  s.name = name;
  const add = (k: NodeKind, x: number, y: number, e: Partial<Node> = {}) => {
    const n = makeNode(k, x, y, s, e);
    s.nodes.push(n);
    return n;
  };
  f(add, s);
  return s;
}

export function baseline(): Scenario {
  return build("Strait of Mist — baseline (GEO)", (add) => {
    add("cc", 50, 46, { name: "C2-HQ", desc: "Command center, south of Northport" });
    add("gs", 44, 52, { name: "GS-1", desc: "Ground station, 8 km from the CC" });
    add("tower", 14, 60, { name: "TWR-A", desc: "Cluster A gateway on Amber Plains" });
    add("tower", 74, 18, { name: "TWR-B", desc: "Cluster B gateway on Kestrel Island" });
    add("asset", 22, 57, { name: "OUTPOST-1", icon: "post", membership: "A", streamMbps: 2, desc: "Camera post" });
    add("asset", 9, 67, { name: "PATROL-1", icon: "car", membership: "A", streamMbps: 1, desc: "Vehicle with video" });
    add("asset", 30, 66, { name: "PATROL-2", icon: "car", membership: "A", streamMbps: 1, desc: "Vehicle, edge of coverage" });
    add("asset", 81, 24, { name: "BOAT-1", icon: "boat", membership: "B", streamMbps: 2, desc: "Patrol boat off Kestrel" });
    add("asset", 87, 42, { name: "RADAR-T", icon: "post", membership: "SATCOM", streamMbps: 2, desc: "Radar on Tern Island, own satellite terminal" });
  });
}

export function mountainRelay(): Scenario {
  return build("Greyridge — relay over the mountains", (add) => {
    add("cc", 50, 46, { name: "C2-HQ" });
    add("gs", 44, 52, { name: "GS-1" });
    add("tower", 46, 26, { name: "TWR-A", desc: "East of the Greyridge range" });
    add("asset", 24, 30, { name: "PATROL", icon: "car", membership: "A", streamMbps: 0.5, desc: "Behind the ridge — no direct path" });
    add("asset", 33, 27, { name: "RIDGE-W", icon: "post", membership: "A", streamMbps: 0.2, desc: "Relay post on the west slope" });
    add("asset", 35, 31, { name: "RIDGE-E", icon: "post", membership: "A", streamMbps: 0.2, desc: "Relay post on the east slope" });
  });
}

export function leoPass(): Scenario {
  const s = baseline();
  s.name = "Strait of Mist — LEO pass";
  s.satellite.mode = "LEO";
  return s;
}

export const EXAMPLES: { id: string; label: string; make: () => Scenario }[] = [
  { id: "baseline", label: "Strait of Mist — baseline (GEO)", make: baseline },
  { id: "mountain", label: "Greyridge — relay over the mountains", make: mountainRelay },
  { id: "leo", label: "Strait of Mist — LEO pass", make: leoPass },
];
