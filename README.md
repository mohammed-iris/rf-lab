# RF Lab

A teaching simulator for radio links. Pick a technology (Wi-Fi, FM, cellular, microwave, satellite), set up a
transmitter, channel and receiver, and watch how each setting changes the spectrum, the QAM constellation and the
bit errors. An advisor checks each setting against real-world ranges and regulatory limits, and explains why a
value is unusual.

Status: **0.1, the simulation engine.** The screens are being designed; this release has the engine, its tests
and an API explorer.

## Run it

```sh
docker run -d -p 9800:9800 ghcr.io/mohammed-iris/rf-lab:latest
```

or with the included `docker-compose.yml`. Then open `http://<host>:9800`. The API explorer is at `/api/docs`.

For development:

```sh
pip install -r requirements.txt pytest httpx
python -m pytest -q
python -m app            # serves on :9800
```

## What's inside

| Part | File | What it does |
| --- | --- | --- |
| QAM | `app/dsp/qam.py` | Gray-coded QPSK to 1024-QAM: bits to points and back, noise, EVM, textbook BER, the carrier wave per symbol |
| Link budget | `app/dsp/link.py` | W/mW/dBm, free-space path loss, thermal noise floor, power walked from TX to RX |
| Analyzer | `app/dsp/spectrum.py` | Root-raised-cosine shaping, noise, interferer and phase noise, averaged spectrum (PSD) |
| Spectrum data | `app/data/bands.yaml` | ITU bands and the services in them (AM, FM, Wi-Fi, GPS, satellite C/X/Ku/Ka, microwave…) |
| Profiles | `app/data/profiles/*.yaml` | Per-technology typical ranges, limits and the explanations the advisor shows |
| Advisor | `app/profiles.py` | Checks settings against a profile and EIRP limits by region and sub-band |

### Tests that check the physics

`tests/test_dsp.py` doesn't only check the code runs. It checks the results against theory:

- simulated bit-error rates match the textbook QAM curve (within 15%) for QPSK, 16, 64 and 256-QAM;
- EVM matches the SNR;
- neighbouring constellation points differ by exactly one bit (Gray coding);
- the spectrum's noise floor sits exactly SNR dB below the signal;
- the link budget reproduces a worked example (20 W Wi-Fi at 30 m: 48 dBm EIRP, −35.8 dBm received, 53.2 dB SNR).

## Adding a technology

Add a YAML file under `app/data/profiles/` (copy `wifi-5ghz.yaml`). Every setting can carry a `typical`
range, a `max`, and `high` / `low` / `too_high` explanations; `eirp_limits` lists the legal EIRP per region and
sub-band. The values are for teaching, not compliance: check your own regulator.

## Releasing

Same as Scanarr: bump `app/version.py`, then publish a GitHub release with the tag `v<version>`. The release
workflow runs the tests and publishes `ghcr.io/mohammed-iris/rf-lab:<version>` and `:latest`.
