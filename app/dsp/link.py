"""Link budget arithmetic: power units, free-space loss, noise floor."""
import math

BOLTZMANN_DBM_HZ = -174.0   # kT at 290 K, in dBm per Hz
C = 299_792_458.0


def w_to_dbm(watts):
    if watts <= 0:
        raise ValueError("power must be above zero")
    return 10 * math.log10(watts * 1000)


def dbm_to_w(dbm):
    return 10 ** (dbm / 10) / 1000


def to_dbm(value, unit):
    unit = unit.lower()
    if unit == "dbm":
        return float(value)
    if unit == "w":
        return w_to_dbm(value)
    if unit == "mw":
        return w_to_dbm(value / 1000)
    raise ValueError("unit must be W, mW or dBm")


def wavelength_m(freq_hz):
    return C / freq_hz


def fspl_db(distance_m, freq_hz):
    """Free-space path loss: 20 log10(4 pi d f / c)."""
    if distance_m <= 0 or freq_hz <= 0:
        raise ValueError("distance and frequency must be above zero")
    return 20 * math.log10(4 * math.pi * distance_m * freq_hz / C)


def noise_floor_dbm(bandwidth_hz, noise_figure_db=0.0):
    return BOLTZMANN_DBM_HZ + 10 * math.log10(bandwidth_hz) + noise_figure_db


def budget(tx_dbm, tx_gain_dbi, freq_hz, distance_m, extra_loss_db, rx_gain_dbi, bandwidth_hz, noise_figure_db):
    """Walk the power from transmitter to receiver. Returns each step and the totals."""
    path = fspl_db(distance_m, freq_hz)
    steps = [
        {"label": "TX power", "delta": tx_dbm},
        {"label": "TX antenna", "delta": tx_gain_dbi},
        {"label": "Path loss", "delta": -path},
        {"label": "Walls / extra", "delta": -extra_loss_db},
        {"label": "RX antenna", "delta": rx_gain_dbi},
    ]
    level = 0.0
    for s in steps:
        s["from"] = level
        level += s["delta"]
        s["to"] = level
    floor = noise_floor_dbm(bandwidth_hz, noise_figure_db)
    return {
        "steps": steps,
        "eirp_dbm": tx_dbm + tx_gain_dbi,
        "path_loss_db": path,
        "rx_dbm": level,
        "noise_floor_dbm": floor,
        "snr_db": level - floor,
    }
