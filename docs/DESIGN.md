# RF Lab — design document

Status: **design phase** (December 2026). Nothing below is final until Iris approves it.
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
| **Situation map** (main) | C2-style situational-awareness map. Place a command center, assets and relay devices on a fictional vector map; Run the simulation; watch streams, links, routes and events. |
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

### 3.2 Goal of a scenario

> **Establish communication between end devices (assets) and the command center over a wide terrain**, and keep
> it while the scenario runs.

Starting restrictions (keep it simple first):

- **Exactly one command center (CC)**.
- **At most 5 assets**.
- Assets are a mix, e.g. **one movable** (boat or car) and **one fixed**, etc.
- Relay devices in between: radio towers, microwave links, satellites, ground station.
- A **device limit / budget** applies so the answer isn't "a tower everywhere"
  (proposed: max 4 towers, 3 microwave pairs, 3 satellite terminals).

### 3.3 Networks it must be able to simulate

- **MANET / mesh** (assets and towers relaying for each other),
- **SATCOM**: radio / asset → satellite → ground station,
- **Point-to-point microwave** backhaul.

---

## 4. Nodes and link types

### 4.1 Nodes

- **Command center**: one node with three ways in — its **own radio tower** (mesh), **microwave dishes** (P2P),
  and the **ground station** (satellite). The ground station is part of the CC.
- **Assets**: have a **built-in mesh radio** (they can talk to towers and to each other), plus an **optional
  satellite terminal** (toggle; e.g. on for the boat, off for a small sensor post).
- **Radio towers**: relays; can carry a mesh radio, microwave dishes, and optionally a satellite terminal.
- **Satellite**: one, geostationary to start.

### 4.2 Link types

| Link | Technology | Behaviour |
|---|---|---|
| Asset ↔ asset | Mesh radio (UHF) | Omni antennas, short–medium range, both may move |
| Asset ↔ tower | Mesh radio | Tower = stronger, higher node in the same mesh |
| Tower ↔ tower | Mesh radio **or** microwave P2P | Microwave: dishes, strict line of sight, fixed only, much higher capacity |
| Asset ↔ satellite | SATCOM terminal | Works almost anywhere with sky view; low capacity, high delay |
| Tower ↔ satellite | SATCOM terminal | Satellite backhaul for a remote tower |
| Satellite ↔ ground station | SATCOM | The way down to the CC |

The link *type* says who talks to whom; the *technology* on it decides how it behaves.

### 4.3 Two realism rules

1. **Mesh shares one channel.** All mesh nodes take turns on the same frequency, so capacity is shared, and
   each extra hop roughly halves what's left. Microwave pairs each have their own dedicated capacity.
2. **Start with one GEO satellite**: always overhead, fixed ≈250 ms one-way delay. LEO passes (satellite comes
   and goes, lower delay) come later.

Typical design: boat uses mesh near shore and falls back to satellite when out of range; outpost uses mesh to a
tower, then microwave to the CC; car uses mesh hops through towers.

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

## 6. Run mode

When Run is pressed:

- **Time runs** (simulation clock T+hh:mm:ss, play/pause, speed ×1/×10, restart, timeline with event markers).
  Mobile assets move along routes drawn by the user.
- **On the map**: packet "dots" flow along each asset's route, coloured by health; routes redraw when they change;
  link lines show load %.
- **Per asset (live graphs)**: data rate (sent vs received), **packet loss %**, **delay**, **jitter**,
  **signal strength / SNR**, and the **current routing path** (e.g. *Boat → T2 → MW-1 → CC*,
  *Car → SAT → GS → CC*).
- **Event log** explaining *why*: e.g. "00:14 Boat behind Kestrel — T2 lost, rerouted via satellite, delay
  40 → 290 ms"; "R1–R2 lost: ridge blocks line of sight, mesh rerouted via R3"; "Kestrel–Tern 80 GHz down: fog
  adds 16 dB".
- **End report**: % time connected per asset, outages (when, where, why), worst link.

---

## 7. Devices, attributes and realistic ranges

Values are typical, simplified for teaching.

### Command center (exactly 1)
| Setting | Range | When set |
|---|---|---|
| Position | anywhere on land | before Run |
| Tower height | 10–60 m (default 30) | before Run |
| Mesh radio | same as a radio tower | before Run |
| Microwave dishes | up to 3 | before Run |
| Ground station dish | 2.4–9 m (default 3.7 m) | fixed |

### Radio tower (mesh relay)
| Setting | Range |
|---|---|
| Height | 10–60 m |
| Mesh band | UHF ≈400 MHz (long range, slower) or L/S ≈1.3–2.5 GHz (shorter, faster) |
| TX power | 1–20 W (30–43 dBm) |
| Antenna | omni 2–9 dBi or sector 12–17 dBi |
| Channel width | 1.25–20 MHz |

### Microwave link (pair of dishes)
| Setting | Range |
|---|---|
| Band | 6, 11, 18, 23, 80 GHz |
| Typical hop | 6 GHz 30–60 km · 18 GHz 5–15 km · 80 GHz 1–5 km |
| Dish size | 0.3–1.8 m (bigger: more gain, narrower beam) |
| TX power | 15–30 dBm (80 GHz: 10–20 dBm) |
| Channel width | 7–112 MHz (80 GHz: 250–2000 MHz) |
| Modulation | adaptive QPSK–4096-QAM, or fixed |

### Satellite (1, geostationary)
| Setting | Value |
|---|---|
| Band | Ku (14 GHz up / 12 GHz down) or Ka (30 / 20 GHz) |
| Shared capacity | 20–100 Mbps pool shared by all terminals |
| Delay | ≈250 ms one way |
| Position | fixed by the scenario |

### Satellite terminal (on an asset or tower)
| Setting | Range |
|---|---|
| Dish | 0.45–1.2 m (stabilised on boats/vehicles) |
| Transmit power (BUC) | 2–8 W |
| Max uplink | 0.5–10 Mbps |
| Needs | clear sky toward the satellite; terrain/buildings can block |

### Asset (max 5)
| Setting | Range | When set |
|---|---|---|
| Type | fixed post, vehicle, boat | before Run |
| Antenna height | post 3–10 m, vehicle 2–3 m, boat 3–8 m | before Run |
| Mesh radio | 1–20 W, 0–6 dBi | before Run |
| Satellite terminal | on / off | before Run |
| Route & speed | car 0–100 km/h, boat 0–40 km/h | live |
| **Stream rate** | **0.05–20 Mbps** | **live** |

### Environment
- Terrain: fixed by the map.
- Fog: none / light / dense (live). Rain: 0–100 mm/h (live). Sea state (calm…), ionosphere day/night for HF
  appear in mockups as future options.

### What can change when
- **Fixed by the scenario**: map, satellite slot, legal power limits per band.
- **Set before Run (design time)**: placing devices, heights, bands, dish sizes, channel widths.
- **Live during Run**: stream rates, asset routes and speed, weather, TX power (within limits), modulation mode,
  switching a device off (failure injection).

---

## 8. Decision rules (rule engine)

1. **A link exists** if both ends share a technology, SNR supports at least QPSK, and line of sight is clear.
   Microwave is strict: **60 % of the first Fresnel zone clear**. Mesh tolerates a ridge but pays diffraction loss.
2. **Adaptive modulation**: step **down immediately** when SNR falls; step **up only after 5 s stable with 3 dB
   to spare** (hysteresis, no flapping).
3. **Capacity** = channel width × bits/symbol × coding rate. On mesh, shared by all nodes on the channel;
   each hop roughly halves it.
4. **Routing prefers terrestrial links**; satellite is the fallback (delay, shared capacity). Avoid links > 90 %
   load. Change route only if the current one fails or another is clearly better (≈20 %) — hysteresis.
5. **Handover**: a moving asset switches tower when the new one is **3 dB stronger for 2 s**. No terrestrial
   path → satellite if the asset has a terminal.
6. **Overload**: UDP excess dropped, shared equally by the assets on that link.
7. **Legal limits**: exceeding the power/EIRP limit is **allowed (sandbox) but flagged red** with an explanation.
8. **Weather** recalculated every tick: rain matters above ≈10 GHz; fog mainly at 80 GHz
   (dense fog ≈2 dB/km at 80 GHz, a fraction of a dB/km at 18 GHz, negligible at 6 GHz).
9. **Device limits**: 1 CC, ≤ 5 assets, relay budget (proposed ≤ 4 towers, ≤ 3 microwave pairs,
   ≤ 3 satellite terminals).
10. **Alerts**: link load 70 / 90 / 100 %, fade margin < 3 dB, link down, route change, handover.

---

## 9. Detail views (from the first design round)

### 9.1 Spectrum explorer
- Log-scale ruler 3 kHz → 300 GHz with ITU bands (VLF, LF, MF, HF, VHF, UHF, SHF, EHF).
- Services as chips: AM, shortwave, FM, airband, 4G/5G, GPS, Wi-Fi 2.4/5/6 GHz, satellite C/X/Ku/Ka,
  microwave links, E-band.
- Selecting a service **zooms** (whole spectrum → its band neighbours → inside the band, e.g. FM stations
  ≈200 kHz wide). Side card: band, wavelength, ¼-wave antenna size, channel width, modulation, how it travels,
  why it lives there. (Iris thinks visually in zooming images; the zoom is a key teaching device.)
- A thin spectrum strip at the top of other views shows where you are.

### 9.2 Link builder + advisor
- Transmitter → Channel → Receiver blocks; each setting editable.
- Link budget "waterfall" chart from TX power through gains/losses to RX level, with the noise floor and SNR.
- **Advisor**: technology profiles hold typical ranges, regulatory limits and vendor-datasheet-style values;
  a value outside range is flagged with *why*. Worked example: **20 W (43 dBm) on a 5 GHz Wi-Fi AP** →
  error: APs run ≈20–25 dBm max; EIRP 48 dBm exceeds every listed limit; a phone only sends 15–20 dBm back, so
  the AP would shout and still not hear it; it interferes with every AP on the channel. Same link at a normal
  20 dBm shown dashed for comparison. Buttons like "Set to typical 20 dBm".
- Regulatory values are simplified FCC/ETSI for teaching; check the local regulator (UAE: TDRA).

### 9.3 Symbol lab (QAM slow motion)
- Choose QPSK / 16 / 64 / 256 / 1024-QAM. **64-QAM = 6 bits per symbol** (2⁶ = 64).
- Type bits; they are grouped per symbol; each group lights its point on the constellation.
  First half of bits → I level, second half → Q level, **Gray-coded** (neighbours differ by one bit).
  Example: `001110` → I = −5, Q = +1 → amplitude 0.52, phase 168.7°.
- The carrier is drawn per symbol: **frequency never changes; only amplitude and phase jump** at symbol edges.
  I and Q traces shown underneath. Step / play / slow-motion controls.

### 9.4 Analyzer
- Spectrum analyzer (centre frequency, span, RBW), noise floor, occupied bandwidth, markers, interferer.
- Waterfall (newest on top) — e.g. an interferer that comes and goes.
- Received constellation spreading into clouds as SNR drops; readouts SNR, EVM, BER; verdict such as
  "64-QAM borderline at 22 dB — drop to 16-QAM or find ≈6 dB".
- Impairments: SNR, phase noise, interferer, multipath fading.

---

## 10. Architecture and current code

- **Backend**: Python, FastAPI, NumPy. **Data**: YAML (bands, technology profiles), validated on load.
- **Front end**: web page (not built yet; design first).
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
1. Engine — mostly done (PR #1).
2. Map and placement — vector terrain, zoom, placing devices.
3. Radio physics — line of sight, Fresnel, weather loss.
4. Network — routing, shared capacity, UDP streams, handover.
5. Run mode — live graphs, packet flow, event log.
6. Advisor and recommendations.

Rough size: medium (≈10–15k lines), similar to Scanarr plus a map; a few sessions per milestone.

---

## 11. Open questions

- **Zoom depth**: region → valley/island only, or into buildings (indoor Wi-Fi)? Indoor is a different kind of
  simulation.
- **Game or sandbox**: missions with goals ("get MP-1 talking to HQ through the mountains") vs free play.
  Current lean: sandbox with the communication goal of §3.2.
- **Exact device budget** numbers (proposal in §3.2 / §8 rule 9).
- **Which map scenarios first** (islands, mountains, fog, urban, rural).
- Later features: TCP toggle, stream priority, multiple stream types, LEO satellites, HF/ionosphere, sea state.

## 12. Working agreements

- **Design first.** Do not write feature code until Iris says the design is ready; discuss ideas and mock
  screens first.
- Answers: brief first; detail on follow-up.
- Keep this document updated with every decision; it is how a new chat session picks up the project.
