"""RF Lab web app: the API the four views call, and the static front end."""
import math
import os

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import profiles
from .dsp import link, qam, spectrum
from .version import __version__

STATIC = os.path.join(os.path.dirname(__file__), "static")
app = FastAPI(title="RF Lab", version=__version__, docs_url="/api/docs", openapi_url="/api/openapi.json")


@app.get("/api/health")
def health():
    return {"ok": True, "version": __version__}


@app.get("/api/bands")
def get_bands():
    d = profiles.bands()
    services = []
    for s in d["services"]:
        centre = math.sqrt(s["start_hz"] * s["stop_hz"])
        lam = link.wavelength_m(centre)
        services.append({**s, "centre_hz": centre, "wavelength_m": lam, "quarter_wave_m": lam / 4})
    return {"itu_bands": d["itu_bands"], "services": services}


@app.get("/api/profiles")
def list_profiles():
    return [{"id": p["id"], "name": p["name"], "service": p["service"], "defaults": p["defaults"], "params": p["params"]}
            for p in profiles.profiles().values()]


@app.get("/api/qam/{M}")
def qam_info(M: int):
    try:
        pts = qam.constellation(M)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"M": M, "bits_per_symbol": int(math.log2(M)), "points": pts,
            "snr_needed_db": round(qam.snr_for_ber(M, 1e-6), 1)}


class SymbolsIn(BaseModel):
    M: int = 64
    bits: str = Field("101101001110110001011010", max_length=4096)


@app.post("/api/qam/symbols")
def qam_symbols(body: SymbolsIn):
    """Bits -> symbols, with everything the Symbol lab draws."""
    try:
        m, k = qam.check_order(body.M)
    except ValueError as e:
        raise HTTPException(400, str(e))
    bits = [c for c in body.bits if c in "01"]
    if not bits:
        raise HTTPException(400, "type some bits (0 and 1)")
    pad = (-len(bits)) % k
    bits = bits + ["0"] * pad
    syms = qam.bits_to_symbols([int(b) for b in bits], body.M)
    peak = math.hypot(m - 1, m - 1)
    half = k // 2
    out = []
    for i, s in enumerate(syms):
        group = "".join(bits[i * k:(i + 1) * k])
        out.append({"bits": group, "i_bits": group[:half], "q_bits": group[half:], "i": int(s.real), "q": int(s.imag),
                    "amplitude": round(abs(s) / peak, 3), "phase_deg": round(math.degrees(math.atan2(s.imag, s.real)), 1)})
    wave = qam.carrier(syms[:16], body.M)
    return {"M": body.M, "bits_per_symbol": k, "padded": pad, "symbols": out,
            "wave": [round(float(v), 4) for v in wave], "samples_per_symbol": 96}


class LinkIn(BaseModel):
    profile: str = "wifi-5ghz"
    tx_power: float = 20
    tx_unit: str = "dBm"
    tx_gain_dbi: float = 5
    frequency_hz: float = 5.5e9
    bandwidth_hz: float = 80e6
    distance_m: float = 30
    extra_loss_db: float = 10
    rx_gain_dbi: float = 3
    noise_figure_db: float = 6
    modulation: int = 64


@app.post("/api/link")
def link_budget(body: LinkIn):
    try:
        tx_dbm = link.to_dbm(body.tx_power, body.tx_unit)
        qam.check_order(body.modulation)
        b = link.budget(tx_dbm, body.tx_gain_dbi, body.frequency_hz, body.distance_m, body.extra_loss_db,
                        body.rx_gain_dbi, body.bandwidth_hz, body.noise_figure_db)
        advice = profiles.check(body.profile, {
            "tx_power_dbm": tx_dbm, "tx_gain_dbi": body.tx_gain_dbi, "rx_gain_dbi": body.rx_gain_dbi,
            "noise_figure_db": body.noise_figure_db, "distance_m": body.distance_m,
            "bandwidth_hz": body.bandwidth_hz, "frequency_hz": body.frequency_hz})
    except (ValueError, profiles.ProfileError) as e:
        raise HTTPException(400, str(e))
    need = qam.snr_for_ber(body.modulation, 1e-6)
    margin = b["snr_db"] - need
    best = max((M for M in qam.SUPPORTED if qam.snr_for_ber(M, 1e-6) <= b["snr_db"]), default=None)
    if margin < 0:
        advice.append({"param": "modulation", "level": "error", "title": f"{body.modulation}-QAM won't work at this SNR",
                       "detail": f"It needs about {need:.0f} dB for a clean link (bit errors around one in a million); you have {b['snr_db']:.1f} dB."
                       + (f" {best}-QAM would work." if best else " Even QPSK won't; shorten the link or add gain.")})
    return {**b, "tx_dbm": tx_dbm, "tx_watts": link.dbm_to_w(tx_dbm), "snr_needed_db": need, "margin_db": margin,
            "best_modulation": best, "advice": advice}


class SimIn(BaseModel):
    M: int = 64
    snr_db: float = Field(22, ge=-5, le=60)
    interferer: bool = False
    phase_noise_deg: float = Field(0, ge=0, le=20)
    n_symbols: int = Field(2000, ge=100, le=20000)


@app.post("/api/simulate")
def simulate(body: SimIn):
    try:
        return spectrum.simulate(body.M, body.snr_db, body.n_symbols, body.interferer, body.phase_noise_deg)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


app.mount("/static", StaticFiles(directory=STATIC), name="static")
