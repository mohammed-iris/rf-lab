# RF Lab — design document

Status: **MVP design approved** (2026-12-01); MVP built in TypeScript (branch `mvp`). Later features are still design.
This file is the single source of truth for the project. Every decision made in design discussions is recorded
here; update it whenever a decision changes.

---

## 1. Why this project exists

- **Primarily a teaching tool** for RF communication: how transmitters, channels and receivers behave, how
  modulation (QAM) works, how the radio spectrum is laid out, and how real-world parameters (power, distance,
  frequency, weather, terrain) affect a link.
- **A software-engineering learning project**, like Scanarr: hosting on GitHub, the release cycle, container
  images, CI, an in-app updater later, multi-component automation. The goal is to learn how a software
  engineer builds and ships a product, not just to get a working tool.
- The owner is a senior network engineer (enterprise networking, wireless, C2 datacenter and radar
  integration). The tool should be realistic enough to respect that background.

## 2. Product shape (current direction)

The app has **one main workspace, the Situation map**, plus **detail views** that open from it:

| View | Role |
|---|---|
| **Situation map** (main) | C2-style situational-awareness map. Config mode: place and configure the command center, ground station, towers and assets on a fictional vector map. Live mode: drag nodes and watch the connections react, with a command-center dashboard. |
| Spectrum explorer | Teaches the radio spectrum; shows where a selected service lives. |
| Link builder + advisor | One link's budget, walked step by step, with the advisor explaining unusual values. |
| Symbol lab | Slow-motion QAM: bits → symbols → constellation point → carrier wave. |
| Analyzer | Spectrum analyzer, waterfall and received constellation with EVM/BER. |

Clicking a link or node on the map opens its link budget and its spectrum/analyzer.

The design canvas with mockups of all of these is the Claude artifact "RF Lab UI" (private to Iris; ask her for
the link if needed). Its numbers are illustrative worked examples, not engine output.

---

## 3. Situation map

### 3.1 Look and feel

- **Controls (2026-12-23)**: every button, field and select is 36 px high (44 px by touch) with 8 px corners; panels have
  12 px corners; small labels and bars 4 px. The values are `--h`, `--r1`, `--r2` and `--tag` in `src/style.css`.
  Fonts are bundled, so the app looks the same offline. A panel is never rebuilt under a slider, button or text
  field that is in use (`rebuild` in `src/ui/dom.ts`).

- **C2 / situational-awareness style**, like a command-and-control system: dark tactical map, grid references,
  node symbols with labels, network list, environment panel, simulation clock and an event log.
- **Not a plain canvas** (as in EVE-NG or Packet Tracer). It is a **zoomable vector map** of a **fictional,
  strategic region**, not the real world.
- The region contains multiple terrain scenarios so different problems appear naturally:
  - **Islands / sea** (island-to-island links over water),
  - **Mountains and valleys** (ridge shadow, relays on peaks),
  - **Fog** (e.g. a fog bank over a strait),
  - **Urban** (a city; possibly zoom into streets later),
  - **Rural** (farmland, plains), **desert / salt flats**.
- Working names used in the mockups: Greyridge Mountains (≈1,400 m), Northport (city), Amber Plains (rural),
  Salt Flats, Strait of Mist (foggy sea), Kestrel / Tern / Harrow islands. Scale ~10 km grid squares.
- Map controls: zoom in/out, breadcrumb (e.g. "Realm › Strait of Mist"), layer toggles (terrain contours,
  fog/weather, coverage, links, Fresnel zones), legend (up / low margin / down / satellite / active route).

### 3.1a Map region (decided 2026-12-01)

- **One region ≈100 × 80 km** (so UHF ranges of 10–30 km are meaningful), with four terrain types:
  - **Mountains** — ridge shadow, a reason for mesh hops;
  - **Coast, sea and two islands** — long paths over water, natural place for SATCOM assets;
  - **A small city** — clutter loss;
  - **Open plains** — the easy baseline.
- The salt flats / desert from the mockups are dropped for the MVP (they add nothing over plains).
- **Zoom**: whole region down to about a 1 km view. **No indoor** zoom.

### 3.2 Goal of a scenario

> **Establish communication between end devices (assets) and the command center over a wide terrain**, and keep
> it while the scenario runs.

Starting restrictions (decided 2026-12-01; keep it simple first — **stick to these limits**):

| Node | Count | Notes |
|---|---|---|
| Command center (CC) | exactly 1 | placed by the user |
| Ground station (GS) | exactly 1 | **separate node**, placed by the user; needs line of sight to the CC |
| Microwave towers | exactly 2 | one at the GS, one at the CC, forming one directional P2P link |
| Cluster radio towers | exactly 2 (A and B) | omnidirectional; each forms one cluster |
| Assets | up to 5 | e.g. one movable (boat or car), one fixed, etc. |
| Satellite | 1 | GEO or LEO, chosen per scenario (§4.4) |

The whole connection depends on **strategic placement**: GS + microwave towers, cluster towers + their assets,
and (for LEO) being in range of the satellite when it passes.

### 3.3 Networks it must be able to simulate

- **MANET / mesh** (assets relaying for each other inside a cluster),
- **SATCOM**: cluster tower or SATCOM asset → satellite → ground station,
- **Point-to-point microwave**: ground station ↔ command center.

---

## 4. Network model (decided)

### 4.1 The chain

> **Assets** —mesh→ **Cluster tower A / B** —uplink→ **Satellite** —downlink→ **Ground station**
> —microwave P2P→ **Command center**
>
> plus **SATCOM assets** —uplink→ **Satellite** directly.

- A **flat network** among assets; **radio towers are cluster gateways**; the **ground station is the final
  gateway** into the command center.
- Cluster towers have **no terrestrial link** to each other or to the GS: their only way to the CC is the
  satellite. The satellite is therefore a shared bottleneck and (for LEO) a timing dependency.

### 4.2 Assets and clusters

- Each asset has a built-in radio and **one membership setting: Cluster A, Cluster B, or SATCOM**.
- **Cluster member**: joins only its own cluster. It links to tower A directly or **through other members of
  cluster A** (multi-hop mesh). Assets can be spread around the tower; maximum reach depends on placing members
  in a chain away from the tower. All five assets may be assigned to one cluster.
- **Membership is strict**: an asset set to cluster A never uses tower B or B's members, even if it sits next to
  them (a deliberate, teachable mistake: "in range of B, useless to A").
- **SATCOM asset**: joins no cluster; it looks for the satellite and links to it directly (needs its terminal
  inside the footprint with sky view).
- **Long chains get slow**: the mesh shares one channel, so each hop roughly halves capacity and adds delay — the
  realistic range-vs-throughput trade-off, visible in the graphs.

### 4.3 How links form

- **Heat maps.** Every antenna (omnidirectional or sector) has a coverage heat map. A link forms where two nodes
  are inside each other's coverage **with enough signal strength**.
- **A link must close in both directions.** The weaker direction decides (e.g. a tower may reach a 5 W boat
  radio, but the tower must also hear the boat).
- Microwave P2P (GS ↔ CC): directional dishes, strict line of sight with Fresnel clearance.
- Satellite links are **not** heat-map intersections on the map: the satellite is overhead with a footprint.
  A satellite link needs the terminal inside the footprint, **clear sky view** toward the satellite (terrain or
  buildings can block it, worse at low elevation), and enough signal for the current satellite position.

### 4.4 Satellite modes (scenario setting)

| Mode | Behaviour |
|---|---|
| **GEO (single)** | Appears fixed in the sky; the **whole area is inside its range**. Link is always available unless blocked. ≈250 ms one-way delay (ground → satellite → ground). Simplest; the MVP default. |
| **LEO (single, moving)** | Moves along its orbit; you **wait for it to come into range**. Visible only during passes (order of ≈10 min per ≈95-min orbit). **Signal strength varies with orbital position**: overhead it is closest (≈550 km), near the horizon it is ≈3× farther (≈10 dB weaker) and more easily blocked by terrain. Low delay (a few ms per hop). |

- Bent-pipe relay: an uplinking node and the GS must both see the satellite **at the same time**. The region is
  small compared with a footprint, so in practice this is about timing (LEO) and sky blockage.
- The satellite's capacity is **shared** by both cluster uplinks and any SATCOM assets.
- Later: a small LEO constellation (3–4 satellites, handover between them, short gaps).

### 4.5 Earlier, superseded ideas (kept for history)

- Command center with its own mesh tower and built-in ground station (now: GS is separate, CC reached by microwave).
- Free-form towers, tower-to-tower mesh/microwave links and a device budget of 4 towers / 3 microwave pairs /
  3 satellite terminals (now: fixed counts in the table above).
- Assets with an optional satellite terminal used as automatic fallback when out of tower range (now: SATCOM is
  an explicit membership choice per asset).

---

## 5. Data streams

- Assets have data needs (camera feed, radar stream, position updates, VoIP to the C2 software), but **for now
  everything is one stream per asset**.
- **One variable per asset: stream rate in Mbps** (slider, range ≈0.05–20 Mbps), changeable live.
- **Treat the stream as UDP** (no retransmission, no slowing down). TCP behaviour can be a later toggle.
- Later possibilities (not now): per-type streams, priority (e.g. voice before video), TCP.

### 5.1 How RF physics turns into network numbers

- **Signal → speed**: each hop's SNR picks its modulation (QPSK…1024-QAM) → bits per symbol → Mbps.
  **The slowest hop limits the path.**
- **Too much data → loss**: offered load above the bottleneck's capacity queues, then drops.
- **Weak signal → errors**: low SNR → bit errors → corrupted packets → loss.
- **Distance → delay**: each hop adds delay; GEO satellite ≈250 ms each way, LEO tens of ms, each mesh hop a little.
- **Jitter**: from hops changing modulation as signal shifts, mesh nodes taking turns, and route changes.
- **Capacity changes on its own**: e.g. a boat moving away drops a hop from 256-QAM to 16-QAM, capacity
  ≈20 → ≈10 Mbps, so an unchanged 8 Mbps stream starts losing packets.

### 5.2 Overload behaviour (UDP)

Example: path bottleneck carries 20 Mbps.

| Asset sends | Received | Loss | Delay & jitter |
|---|---|---|---|
| 5 Mbps | 5 Mbps | 0 % | normal |
| 16 Mbps (80 %) | 16 Mbps | 0 % | rising (queueing) |
| 20 Mbps (full) | 20 Mbps | starting | high, unstable |
| 30 Mbps | 20 Mbps | ≈33 % | maxed (queue full) |

Loss above capacity = (sent − capacity) ÷ sent. The limiting hop is highlighted on the map.

### 5.3 Shared links

- Several assets routed through one link → load = **sum of their streams**
  (e.g. Boat 8 + Car 6 + Outpost 10 = 24 Mbps on a 20 Mbps link = **120 %**).
- Link status (map line colour + % label): **< 70 % healthy (green), 70–90 % warning (amber),
  > 90 % critical (red), > 100 % overloaded (drops)**.
- UDP doesn't back off, so on an overloaded link **every asset loses the same share** (120 % → ≈17 % each),
  small streams included.

### 5.4 Recommendations (advisor on the map)

Practical options computed from the link's own numbers, each with its trade-off:

- **Modulation**: "SNR is 41 dB; 1024-QAM needs ≈39 dB → +25 % (20 → 25 Mbps)"; and the reverse warning
  "margin only 2 dB, rain may force it down".
- **Channel width**: "28 → 56 MHz doubles capacity but costs 3 dB of SNR".
- **Distance / height**: "move T2 1.5 km closer → +4 dB, enough for the next modulation step";
  "raise mast to 30 m to clear the Fresnel zone".
- **Device**: higher-capacity band (e.g. 18 GHz), a parallel second link, or send an asset over satellite.
- **Rebalance**: "Car can reach CC via T3 — moves 6 Mbps off MW-1, bringing it to 90 %".
- Trade-offs shown explicitly: more capacity vs less fade margin; satellite route vs +250 ms delay.

---

## 6. Modes: Config and Live (decided 2026-12-01)

There is **no Run button**. The map is always in one of two modes.

### 6.1 Config mode (planning)

- Place devices and set every planning parameter: **device ID, description, cluster ID / SATCOM, link type,
  stream speed, position markers**, plus the fixed and variable attributes in §7 (heights, bands, power,
  antennas, channel widths, satellite mode…).
- Everything considered during the planning phase is set here.

### 6.1a Config panel fields (decided 2026-12-01)

Show the settings that teach something; default the rest (an "Advanced" section can expose defaults later).

| Device | Shown | Defaulted |
|---|---|---|
| Command center | ID, description, position | – |
| Ground station | ID, description, position | dish 3.7 m |
| Microwave pair | band (6–80 GHz), dish size, tower heights | power and channel width per band, adaptive modulation |
| Cluster tower | ID, description, position, height, TX power, mesh band (UHF or L/S) | omni antenna gain, channel width, noise figure |
| Asset | ID, description, icon (post / car / boat, cosmetic), position, cluster A / B / SATCOM, stream Mbps, TX power | antenna height and gain by icon, terminal dish |
| Satellite | GEO or LEO, band (Ku or Ka), shared capacity | LEO orbit preset (550 km, ≈95 min) |
| Environment | rain, fog | – |

### 6.1b Save and load (decided)

- Download / upload a scenario as a file, plus **2–3 built-in example scenarios**.

### 6.2 Live mode (operation)

- Change **physical attributes**, chiefly **position: click and drag** a node on the map, and observe the
  connections react (links appear/disappear, heat maps, routes, link speeds).
- A **small dashboard representing the command center** (like the C2 software) lists **all available nodes —
  assets, towers, satellite** — with their **link speed, position**, and connection state.
- **Dashboard contents (decided)**: per node link speed, position and state; per asset also data rate sent vs
  received, packet loss, delay, jitter, signal strength / SNR, and the current routing path
  (e.g. *Boat → Car → Tower A → SAT → GS → MW → CC*).
- **Stream speed is set only in Config mode** (realistically a camera or radar stream type is fixed before
  commissioning). Live mode shows the *received* speed resulting from the placement decisions; to change the
  stream, go back to Config.
- **No dragging limits**: assets can be dragged anywhere; boat and car have no different attributes. An asset
  moved outside its cluster's heat map (or the satellite's reach, for SATCOM assets) loses connection accordingly.
- Map visuals: link lines coloured by health with load %, packet flow along routes, routes redraw on change.
- Event log explaining *why* things changed (e.g. "Boat dragged behind Kestrel — lost cluster A, out of
  contact"; "LEO satellite below horizon — clusters A and B lost backhaul").
- **LEO mode**: the satellite keeps moving in live mode with a **speed-up control**; the dashboard shows a
  **countdown until the satellite is in range**, the **communication window** (time left in the current pass),
  and its position, elevation and signal. Outages between passes appear in the log.

### 6.3 Superseded (kept for history)

- A Run button with a simulation clock, assets moving along drawn routes, play/pause/speed and an end report
  (replaced by Config / Live modes with drag-to-move).

---

## 7. Devices, attributes and realistic ranges

Values are typical, simplified for teaching.

### Command center (exactly 1)
| Setting | Range | When set |
|---|---|---|
| Position | anywhere on land | Config |
| Microwave tower | one, part of the GS ↔ CC link | Config |

### Ground station (exactly 1, separate node)
| Setting | Range | When set |
|---|---|---|
| Position | anywhere on land, line of sight to the CC | Config |
| Dish | 2.4–9 m (default 3.7 m) | fixed |
| Microwave tower | one, part of the GS ↔ CC link | Config |

### Cluster radio tower (exactly 2: A and B)
| Setting | Range |
|---|---|
| Height | 10–60 m |
| Mesh band | UHF ≈400 MHz (long range, slower) or L/S ≈1.3–2.5 GHz (shorter, faster) |
| TX power | 1–20 W (30–43 dBm) |
| Antenna | **omnidirectional** 2–9 dBi (sector antennas: later) |
| Channel width | 1.25–20 MHz |
| Satellite terminal | built in (its only backhaul) |

### Microwave link (GS ↔ CC, one pair of dishes)
| Setting | Range |
|---|---|
| Band | 6, 11, 18, 23, 80 GHz |
| Typical hop | 6 GHz 30–60 km · 18 GHz 5–15 km · 80 GHz 1–5 km |
| Dish size | 0.3–1.8 m (bigger: more gain, narrower beam) |
| TX power | 15–30 dBm (80 GHz: 10–20 dBm) |
| Channel width | 7–112 MHz (80 GHz: 250–2000 MHz) |
| Modulation | adaptive QPSK–4096-QAM, or fixed |

### Satellite (1; GEO or LEO per scenario, see §4.4)
| Setting | Value |
|---|---|
| Mode | GEO (fixed, whole area in range) or LEO (moving, pass windows) |
| Band | Ku (14 GHz up / 12 GHz down) or Ka (30 / 20 GHz) |
| Shared capacity | 20–100 Mbps pool shared by all terminals |
| Delay | GEO ≈250 ms one way · LEO a few ms per hop |
| Signal | GEO steady · LEO varies with orbital position (≈10 dB weaker near the horizon than overhead) |
| Position / orbit | fixed by the scenario |

### Satellite terminal (on each cluster tower and each SATCOM asset)
| Setting | Range |
|---|---|
| Dish | 0.45–1.2 m (stabilised on boats/vehicles) |
| Transmit power (BUC) | 2–8 W |
| Max uplink | 0.5–10 Mbps |
| Needs | clear sky toward the satellite; terrain/buildings can block |

### Asset (max 5)
| Setting | Range | When set |
|---|---|---|
| Type | fixed post, vehicle, boat | Config |
| Antenna height | post 3–10 m, vehicle 2–3 m, boat 3–8 m | Config |
| Mesh radio | 1–20 W, 0–6 dBi | Config |
| **Membership** | **Cluster A, Cluster B, or SATCOM** | Config |
| Position | drag on the map | Config and Live |
| **Stream rate** | **0.05–20 Mbps** | **Config only** |

### Environment (decided 2026-12-01)
- **Terrain elevation**: fixed by the map; drives line of sight, ridge shadow and diffraction.
- **Land cover / clutter**: fixed per map area; extra loss for mesh radios (open/sea ≈0, forest ≈5–10 dB,
  urban ≈10–20 dB).
- **Rain** 0–100 mm/h: the satellite links (Ku/Ka) and microwave above ≈10 GHz fade; UHF mesh unaffected.
- **Fog / cloud** none / light / dense: matters mainly at mmWave (80 GHz microwave) and a little at Ka.
- **Rain and fog are global sliders** (apply everywhere) and can be changed in **both Config and Live mode**
  (weather isn't an operator decision; it's injected like an instructor's event). Localized storm cells you can
  drag over an area: later.
- Later: sea-surface reflection / ducting, ionosphere day/night (HF), interference / jamming.

### What can change when
- **Fixed by the scenario**: map, satellite mode and slot/orbit, legal power limits per band.
- **Config mode**: placing devices, IDs, descriptions, heights, bands, dish sizes, channel widths, asset
  membership, link types, stream speed, position markers.
- **Live mode**: physical attributes — position (drag) and environment (rain, fog); later TX power, switching
  a device off (failure injection). Stream speed: Config only.

---

## 8. Decision rules (rule engine)

1. **A link exists** when the two nodes are inside each other's heat map with enough signal, **in both
   directions** (the weaker direction decides), and SNR supports at least QPSK. Microwave is strict: **60 % of
   the first Fresnel zone clear**. Mesh tolerates a ridge but pays diffraction loss. Satellite: terminal inside
   the footprint with clear sky view, enough signal for the current satellite position.
2. **Adaptive modulation**: step **down immediately** when SNR falls; step **up only after 5 s stable with 3 dB
   to spare** (hysteresis, no flapping).
3. **Capacity** = channel width × bits/symbol × coding rate. On mesh, shared by all nodes on the channel;
   each hop roughly halves it.
4. **Routing inside a cluster**: a member reaches its tower directly or via other members of the **same
   cluster** only; choose the path with fewest hops / best capacity; avoid links > 90 % load; change route only
   if the current one fails or another is clearly better (≈20 %) — hysteresis.
5. **Strict membership**: cluster A members never use tower B or B's members. SATCOM assets never join a
   cluster. A moving cluster member that loses every path to its cluster is **out of contact** (no automatic
   satellite fallback in the MVP).
5a. **Backhaul**: cluster towers and SATCOM assets reach the GS only through the satellite; the uplinking node
   and the GS must see the satellite at the same time (LEO: only during passes).
6. **Overload**: UDP excess dropped, shared equally by the assets on that link.
7. **Legal limits**: exceeding the power/EIRP limit is **allowed (sandbox) but flagged red** with an explanation.
8. **Weather** recalculated every tick: rain matters above ≈10 GHz; fog mainly at 80 GHz
   (dense fog ≈2 dB/km at 80 GHz, a fraction of a dB/km at 18 GHz, negligible at 6 GHz).
9. **Device limits** (fixed): 1 CC, 1 GS, 2 microwave towers (GS ↔ CC), 2 cluster towers (A, B), ≤ 5 assets,
   1 satellite.
10. **Alerts**: link load 70 / 90 / 100 %, fade margin < 3 dB, link down, route change, handover.

---

## 9. What RF Lab teaches (decided 2026-12-01)

We teach **one chain of cause and effect**, from a power setting to the Mbps arriving at the command center,
and the app lets you zoom along it:

> **Power → antenna → loss on the path → signal at the receiver vs noise → SNR → modulation → capacity →
> received Mbps**

### 9.1 Topics

| # | Topic | What you learn | Where it shows | MVP? |
|---|---|---|---|---|
| 1 | Power and units | W, mW, dBm; dB vs dBm vs dBi; +3 dB = ×2, +10 dB = ×10 | Every power field has a W/mW/dBm toggle; hover shows "20 W = 43 dBm" | yes |
| 2 | Frequency | carrier frequency, wavelength, antenna size, bands, why each service lives where | Band picker shows the band on the spectrum ruler; Spectrum explorer | basic (band on ruler); full explorer later |
| 3 | Antennas | gain, omni vs dish, beamwidth, height, EIRP | Heat map changes shape/reach with antenna or height | yes |
| 4 | Signal loss | free-space loss vs distance and frequency, terrain, Fresnel zone, ridge diffraction, clutter, rain and fog, satellite slant range | Path profile of any link; heat maps; rain slider | yes |
| 5 | Noise | thermal noise, bandwidth raises the noise floor (+3 dB per doubling), noise figure | Link budget view | yes |
| 6 | Signal quality | received level (dBm), SNR (dB), fade margin, sensitivity | CC dashboard, per link | yes |
| 7 | Modulation | QPSK…1024-QAM, bits per symbol, constellation, EVM, BER vs SNR, adaptive modulation, coding | Each live link shows its current QAM; Symbol lab for the deep dive | yes (Symbol lab later) |
| 8 | Bandwidth and capacity | channel width, symbol rate, subcarriers (OFDM) vs single carrier, Shannon limit vs real throughput | Capacity breakdown, e.g. "20 MHz → subcarriers × 6 bits × coding = X Mbps" | basic; subcarrier deep dive later |
| 9 | Network effects | shared mesh airtime, hops, bottleneck, aggregation, delay (GEO ≈250 ms), jitter, packet loss, UDP | CC dashboard, routes, link load % | yes |
| 10 | Real-world limits | legal EIRP limits, datasheet-style values (TX power, sensitivity per modulation, dish gain), trade-offs | Advisor warnings; device presets | yes |

- **OFDM vs single carrier** is taught explicitly: mesh radios, Wi-Fi and LTE use **OFDM** (many subcarriers,
  each carrying QAM); microwave links and satellites mostly use a **single carrier**. Topic 8 therefore differs
  by link type.
- **MVP depth**: topics 1, 3, 4, 5, 6, 7, 9, 10 through the map, dashboard and "why" cards. After the MVP:
  subcarrier deep dive, full Spectrum explorer, Symbol lab, Analyzer.
- **Vendor specifics**: realistic, generic **datasheet-style presets** (e.g. "typical UHF tactical radio",
  "typical 18 GHz link", "typical Ku terminal"), **no real brand names** (verifying real datasheets is slow).

### 9.2 How it teaches

1. **Every number is clickable**: a "why" card shows the formula with the real numbers plugged in
   (e.g. free-space loss = 20 log d + 20 log f + 32.44 = 134.9 dB).
2. **Zoom through the layers**: map → link → link budget → constellation → subcarriers, one click deeper each
   time. This is the core teaching device.
3. **Cause → effect highlighting**: change one thing and the chain lights up (power ↑ → SNR +6 dB → 64-QAM →
   256-QAM → +33 % capacity).
4. **Advisor**: flags unrealistic or illegal values and explains why.
5. **Missions (later)**: short challenges per concept (e.g. "connect asset 3 without raising power" teaches hops).

---

## 10. Acceptance scenarios (decided 2026-12-01)

Reference set-ups with expected results; they become the acceptance tests.

1. **Baseline**: everything in range, GEO satellite → all connected, received = sent, delay ≈250+ ms.
2. **Ridge shadow**: an asset behind a mountain reaches its tower through another member, at lower speed.
3. **Strict membership**: an asset inside B's coverage but set to A is disconnected.
4. **Overload**: five assets on one cluster exceed the satellite capacity → every asset loses the same share.
5. **LEO**: outage between passes, countdown, comm window; weaker signal near the horizon.
6. **Rain 50 mm/h**: satellite rate drops while the mesh is unaffected.
7. **GS ↔ CC microwave blocked by a hill**: the whole network goes down.

---

## 11. Detail views (from the first design round)

### 11.1 Spectrum explorer
- Log-scale ruler 3 kHz → 300 GHz with ITU bands (VLF, LF, MF, HF, VHF, UHF, SHF, EHF).
- Services as chips: AM, shortwave, FM, airband, 4G/5G, GPS, Wi-Fi 2.4/5/6 GHz, satellite C/X/Ku/Ka,
  microwave links, E-band.
- Selecting a service **zooms** (whole spectrum → its band neighbours → inside the band, e.g. FM stations
  ≈200 kHz wide). Side card: band, wavelength, ¼-wave antenna size, channel width, modulation, how it travels,
  why it lives there. (Iris thinks visually in zooming images; the zoom is a key teaching device.)
- A thin spectrum strip at the top of other views shows where you are.

### 11.2 Link builder + advisor
- Transmitter → Channel → Receiver blocks; each setting editable.
- Link budget "waterfall" chart from TX power through gains/losses to RX level, with the noise floor and SNR.
- **Advisor**: technology profiles hold typical ranges, regulatory limits and vendor-datasheet-style values;
  a value outside range is flagged with *why*. Worked example: **20 W (43 dBm) on a 5 GHz Wi-Fi AP** →
  error: APs run ≈20–25 dBm max; EIRP 48 dBm exceeds every listed limit; a phone only sends 15–20 dBm back, so
  the AP would shout and still not hear it; it interferes with every AP on the channel. Same link at a normal
  20 dBm shown dashed for comparison. Buttons like "Set to typical 20 dBm".
- Regulatory values are simplified FCC/ETSI for teaching; check the local regulator (UAE: TDRA).

### 11.3 Symbol lab (QAM slow motion)
- Choose QPSK / 16 / 64 / 256 / 1024-QAM. **64-QAM = 6 bits per symbol** (2⁶ = 64).
- Type bits; they are grouped per symbol; each group lights its point on the constellation.
  First half of bits → I level, second half → Q level, **Gray-coded** (neighbours differ by one bit).
  Example: `001110` → I = −5, Q = +1 → amplitude 0.52, phase 168.7°.
- The carrier is drawn per symbol: **frequency never changes; only amplitude and phase jump** at symbol edges.
  I and Q traces shown underneath. Step / play / slow-motion controls.

### 11.4 Analyzer
- Spectrum analyzer (centre frequency, span, RBW), noise floor, occupied bandwidth, markers, interferer.
- Waterfall (newest on top) — e.g. an interferer that comes and goes.
- Received constellation spreading into clouds as SNR drops; readouts SNR, EVM, BER; verdict such as
  "64-QAM borderline at 22 dB — drop to 16-QAM or find ≈6 dB".
- Impairments: SNR, phase noise, interferer, multipath fading.

---

## 12. Architecture and current code

- **Backend**: Python, FastAPI, NumPy. **Data**: YAML (bands, technology profiles), validated on load.
- **MVP implementation (2026-12-01)**: TypeScript + Vite, no UI framework. `src/sim/` holds the simulation
  (terrain, propagation, satellite, network evaluation, events, advisor, examples) with no browser code;
  `src/ui/` holds the map, panels and dashboard; `tests/` holds the reference and acceptance tests (vitest).
  Implementation choices made while building, within the approved design:
  - Ground radios use the worse of free-space and two-ray plane-earth loss, plus knife-edge diffraction only for
    real terrain obstructions; this gives realistic mesh ranges (≈20 km asset → tower, ≈5 km asset → asset on UHF).
  - Coded modulation thresholds per technology: OFDM mesh (QPSK 1/2 at 5 dB … 1024-QAM 5/6 at 33 dB,
    15 kHz subcarriers, 65 % airtime after channel access), single-carrier microwave (QPSK … 4096-QAM),
    DVB-S2 style satellite (QPSK 1/4 … 32APSK 9/10).
  - Shared capacity is applied stage by stage with equal-share loss: cluster mesh airtime → each satellite uplink
    carrier → satellite pool (limited by the downlink) → microwave GS ↔ CC.
  - The whole region sees the satellite at the same elevation/azimuth (a footprint is far larger than the region);
    terrain and city buildings (below 20°) can still block an individual node's sky view.
  - LEO: one satellite at 550 km (≈95.5 min orbit), max elevation ≈61°, minimum usable elevation 10°.
  - Built-in examples: Strait of Mist baseline (GEO), Greyridge relay over the mountains, Strait of Mist LEO pass.
- **Decided (2026-12-01)**: the **simulation runs in the browser** (TypeScript) so dragging updates instantly.
  The Python engine's tests become the **reference values** to check the TypeScript maths against; Python can
  still serve the detail views later.
- **Map**: SVG drawing with **hidden height data** underneath, plus a **canvas layer for heat maps**. No full map
  library (overkill for a fictional map).
- **Propagation model**: free-space loss; terrain line of sight from the height data plus single-ridge
  (knife-edge) diffraction loss; clutter loss by land cover; rain and fog loss from the standard ITU tables
  (ITU-R P.838 rain, P.840 fog/cloud); satellite slant range by elevation.
- **Deployment (decided 2026-12-01)**: the MVP is a static web app (no server, database or login; scenarios
  saved as files). It is published on **GitHub Pages, public** (the repo is public; anyone with the link can use it).
  The page head carries the search title, description, link preview and structured data; the project page is
  `/apps/rf-lab/` in the main site's repo, which also lists this address in its sitemap (decided 2026-12-24).
  - Release flow, same habit as Scanarr: every PR runs the tests and the acceptance scenarios and builds a
    preview; merging to `main` updates the Pages site (changed 2026-12-23: GitHub does not let a
    tag publish Pages here, so v0.1.0 never went online); a release `vX.Y.Z` publishes the Docker image; the app shows its version and "new version
    available".
  - The Python engine becomes test reference values only; the app itself is browser code. A server returns only
    if a later feature needs one (e.g. sharing scenarios online).
  - **Also a Docker image (decided)**: the same build packaged as `ghcr.io/mohammed-iris/rf-lab` (`:X.Y.Z` and
    `:latest`, amd64 + arm64) for the NAS, laptop or offline use. A tiny web server (e.g. nginx-alpine) serves
    the static files on port **9800**. No data is stored, so following `:latest` is safe and no in-app updater
    is needed. `pages.yml` publishes the site, `release.yml` the image.
  - **Install and run steps** (to go into the README when built):
    - *Any machine with Docker*: `docker run -d --name rf-lab -p 9800:9800 --restart unless-stopped
      ghcr.io/mohammed-iris/rf-lab:latest`, then open `http://<machine-ip>:9800`.
    - *Docker Compose*: a `docker-compose.yml` with that image and port; `docker compose up -d`.
    - *UGREEN NAS (Docker app)*: Image → add `ghcr.io/mohammed-iris/rf-lab:latest` → create container → map port
      9800 → start → open `http://<nas-ip>:9800`.
    - *Windows (Docker Desktop)*: same `docker run` command in PowerShell; open `http://localhost:9800`.
    - *Update*: `docker compose pull && docker compose up -d` (or pull the image again in the NAS app and
      recreate the container).
    - *Remove*: `docker rm -f rf-lab`.
  - Later options: installable offline app (PWA), a small server for shared scenarios.
- **Packaging/release**: same as Scanarr — Docker image, GitHub Actions CI on PRs, publishing a GitHub
  release tagged `vX.Y.Z` (must match `app/version.py`) builds `ghcr.io/mohammed-iris/rf-lab:X.Y.Z` and
  `:latest` for amd64 + arm64. RF Lab keeps no data, so following `:latest` in compose is fine.
- **Engine already written** (PR #1, branch `engine`, unmerged while design continues):
  - `app/dsp/qam.py` — Gray-coded QPSK…1024-QAM, bits↔symbols, noise, EVM, textbook BER, SNR needed for a
    target BER, carrier wave per symbol.
  - `app/dsp/link.py` — W/mW/dBm, free-space path loss, noise floor (−174 dBm/Hz + 10log B + NF), budget walk.
  - `app/dsp/spectrum.py` — RRC pulse shaping, noise, interferer, phase noise, averaged PSD (analyzer frame).
  - `app/data/bands.yaml`, `app/data/profiles/wifi-5ghz.yaml`, `app/profiles.py` (advisor + EIRP by region).
  - `app/main.py` — API: `/api/bands`, `/api/profiles`, `/api/qam/{M}`, `/api/qam/symbols`, `/api/link`,
    `/api/simulate`, docs at `/api/docs`.
  - Tests compare against theory (simulated BER vs QAM curve, EVM vs SNR, Gray neighbours, noise floor,
    the 20 W worked example: 48 dBm EIRP, −35.8 dBm RX, 53.2 dB SNR).
- Still needed for the map: terrain model (heights), line-of-sight and Fresnel checks, diffraction, rain/fog
  attenuation, mesh routing and shared airtime, satellite links, packet/stream model (UDP queueing), time
  stepping and mobility, recommendation engine.

### Proposed milestones
1. Engine — Python reference (PR #1, kept unmerged); TypeScript simulation core done in the MVP.
2. Map and placement — vector terrain, zoom, placing devices.
3. Radio physics — line of sight, Fresnel, weather loss.
4. Network — routing, shared capacity, UDP streams, handover.
5. Live mode — drag-to-move, CC dashboard, packet flow, event log.
6. Advisor and recommendations.

Rough size: medium (≈10–15k lines), similar to Scanarr plus a map; a few sessions per milestone.

---

## 13. Open questions

- **Game or sandbox**: missions with goals ("get MP-1 talking to HQ through the mountains") vs free play.
  Current lean: sandbox with the communication goal of §3.2.
- **How links get made** — decided (§4.3): heat maps, two-way closure.
- **Device budget** — decided (§3.2): fixed counts.
- Decided: drag-to-move with no dragging limits; stream speed Config-only; LEO speed-up with countdown and
  comm window; dashboard contents (§6.2).
- Decided: environmental parameters (§7 Environment) — terrain and land cover fixed by the map; rain and fog
  global, adjustable in Config and Live.
- Decided 2026-12-01: Config panel fields (§6.1a), save/load (§6.1b), map region and zoom (§3.1a), teaching
  topics and MVP depth (§9), acceptance scenarios (§10), browser simulation / SVG + canvas / propagation model
  (§12).
- Later features: TCP toggle, stream priority, multiple stream types, LEO constellation (3–4 satellites), sector
  antennas, satellite fallback for cluster members, HF/ionosphere, sea state.

## 14. Working agreements

- **Design first.** Do not write feature code until Iris says the design is ready; discuss ideas and mock
  screens first.
- Answers: brief first; detail on follow-up.
- Keep this document updated with every decision; it is how a new chat session picks up the project.
