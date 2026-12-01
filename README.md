# RF Lab

A teaching simulator for radio networks. Place a command center, a ground station, two cluster towers and up to
five field assets on a fictional 100 × 80 km region, then drag them around and watch what reaches the command
center: data rate, packet loss, delay, jitter, signal strength and the routing path.

It teaches one chain of cause and effect:

> power → antenna → loss on the path → signal vs noise → SNR → modulation → capacity → received Mbps

Every number can be clicked to see the formula behind it. The full design is in [docs/DESIGN.md](docs/DESIGN.md).

## Use it

**Online:** the latest release is published on GitHub Pages: <https://mohammed-iris.github.io/rf-lab/>

**With Docker** (NAS, laptop, offline). The image serves the app on port 9800 and stores no data; scenarios are
saved as files from your browser.

| Where | Steps |
| --- | --- |
| Any machine with Docker | `docker run -d --name rf-lab -p 9800:9800 --restart unless-stopped ghcr.io/mohammed-iris/rf-lab:latest`, then open `http://<machine-ip>:9800` |
| Docker Compose | download [`docker-compose.yml`](docker-compose.yml), then `docker compose up -d` |
| UGREEN NAS (Docker app) | Image → Add → `ghcr.io/mohammed-iris/rf-lab:latest` → Create container → map port 9800 → Start → open `http://<nas-ip>:9800` |
| Windows (Docker Desktop) | run the same `docker run` command in PowerShell, then open `http://localhost:9800` |
| Update | `docker compose pull && docker compose up -d` (NAS: pull the image again and recreate the container) |
| Remove | `docker rm -f rf-lab` |

## How it works

- **Config mode**: place devices and set everything decided during planning: device ID, description, cluster
  (A, B or SATCOM), stream speed, TX power, tower height, mesh band, microwave band and dish, satellite orbit
  (GEO or LEO) and band, weather.
- **Live mode**: drag nodes on the map; links, routes and the command-center dashboard update as you move. The
  LEO satellite moves with a speed-up control, a countdown to the next pass and the time left in the current
  communication window. Rain and fog can be changed live; the event log explains every change.
- **The network**: assets → cluster tower (mesh, strict membership) → satellite → ground station → microwave →
  command center, plus SATCOM assets straight to the satellite. Links form where coverage overlaps with enough
  signal, in both directions.
- **The physics**: free-space and plane-earth loss, terrain line of sight with knife-edge diffraction, Fresnel
  clearance, city clutter, ITU-R P.838 rain and P.840-style fog, GEO/LEO slant range; modulation from coded
  thresholds (OFDM mesh, single-carrier microwave, DVB-S2 style satellite); shared capacity with UDP loss.

## Develop

```sh
npm ci
npm run dev        # http://localhost:9800 with live reload
npm test           # reference values + the 7 acceptance scenarios
npm run build      # static site in dist/
```

Code layout: `src/sim/` is the simulation (no browser code, fully tested), `src/ui/` is the interface,
`tests/` holds the tests. The Python engine in PR #1 is kept as a reference for the maths.

## Releasing

1. Bump `version` in `package.json` (and merge).
2. Publish a GitHub release with the tag `v<version>`.

The release workflow runs the tests, publishes the site to GitHub Pages and pushes
`ghcr.io/mohammed-iris/rf-lab:<version>` and `:latest`. The app shows "vX available" when a newer release exists.

Values are simplified for teaching (generic, datasheet-style presets; regulatory limits vary by country).
