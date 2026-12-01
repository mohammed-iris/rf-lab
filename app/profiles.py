"""Band data and technology profiles (YAML under app/data), plus the advisor that checks settings."""
import functools
import os
import re

import yaml

DATA = os.path.join(os.path.dirname(__file__), "data")


class ProfileError(ValueError):
    pass


_SCI = re.compile(r"^[-+]?\d+(\.\d*)?[eE][-+]?\d+$")


def _numbers(x):
    """YAML 1.1 reads 5.5e9 (no sign after the e) as text; turn those back into numbers."""
    if isinstance(x, dict):
        return {k: _numbers(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_numbers(v) for v in x]
    if isinstance(x, str) and _SCI.match(x):
        return float(x)
    return x


def _load(path):
    with open(path, encoding="utf-8") as f:
        return _numbers(yaml.safe_load(f))


@functools.lru_cache
def bands():
    d = _load(os.path.join(DATA, "bands.yaml"))
    for s in d["services"]:
        for key in ("id", "name", "group", "start_hz", "stop_hz", "summary"):
            if key not in s:
                raise ProfileError(f"service {s.get('id', '?')} is missing {key}")
        if not s["start_hz"] < s["stop_hz"]:
            raise ProfileError(f"service {s['id']}: start must be below stop")
    return d


@functools.lru_cache
def profiles():
    out = {}
    folder = os.path.join(DATA, "profiles")
    for name in sorted(os.listdir(folder)):
        if name.endswith(".yaml"):
            p = _load(os.path.join(folder, name))
            for key in ("id", "name", "service", "defaults", "params"):
                if key not in p:
                    raise ProfileError(f"{name}: missing {key}")
            out[p["id"]] = p
    return out


def profile(pid):
    try:
        return profiles()[pid]
    except KeyError:
        raise ProfileError(f"no profile named {pid}") from None


def _fmt(v, unit):
    if unit == "Hz":
        return f"{v / 1e9:g} GHz" if v >= 1e9 else f"{v / 1e6:g} MHz"
    return f"{round(v, 1):g} {unit}"


def check(pid, values):
    """values: tx_power_dbm, tx_gain_dbi, rx_gain_dbi, noise_figure_db, distance_m, bandwidth_hz,
    frequency_hz (any subset). Returns advice items: {param, level: ok|warn|error, title, detail}."""
    p = profile(pid)
    out = []
    for key, rule in p["params"].items():
        if key not in values:
            continue
        v = float(values[key])
        label, unit = rule.get("label", key), rule.get("unit", "")
        if "allowed" in rule:
            if v not in [float(a) for a in rule["allowed"]]:
                out.append({"param": key, "level": "warn", "title": f"{label} {_fmt(v, unit)} isn't a standard width",
                            "detail": f"Use one of {', '.join(_fmt(a, unit) for a in rule['allowed'])}. " + rule.get("note", "")})
            continue
        if "range" in rule:
            lo, hi = rule["range"]
            if not lo <= v <= hi:
                out.append({"param": key, "level": "error", "title": f"{label} {_fmt(v, unit)} is outside this band",
                            "detail": rule.get("note", "")})
            continue
        lo, hi = rule.get("typical", [None, None])
        if rule.get("max") is not None and v > rule["max"]:
            out.append({"param": key, "level": "error", "title": f"{label} {_fmt(v, unit)} is far too high",
                        "detail": " ".join(x for x in (rule.get("high"), rule.get("too_high")) if x),
                        "typical": rule.get("typical"), "max": rule["max"], "value": v})
        elif hi is not None and v > hi:
            out.append({"param": key, "level": "warn", "title": f"{label} {_fmt(v, unit)} is above the usual range",
                        "detail": rule.get("high", ""), "typical": rule.get("typical"), "max": rule.get("max"), "value": v})
        elif lo is not None and v < lo:
            out.append({"param": key, "level": "warn", "title": f"{label} {_fmt(v, unit)} is below the usual range",
                        "detail": rule.get("low", ""), "typical": rule.get("typical"), "max": rule.get("max"), "value": v})
    if "tx_power_dbm" in values and "frequency_hz" in values:
        eirp = float(values["tx_power_dbm"]) + float(values.get("tx_gain_dbi", 0))
        f = float(values["frequency_hz"])
        limits = [lim for lim in p.get("eirp_limits", []) if lim["from_hz"] <= f <= lim["to_hz"]]
        if limits:
            strict, loose = min(limits, key=lambda x: x["dbm"]), max(limits, key=lambda x: x["dbm"])
            table = "; ".join(f"{lim['region']}: {lim['dbm']} dBm" + (f" ({lim['note']})" if lim.get("note") else "") for lim in limits)
            if eirp > loose["dbm"]:
                out.append({"param": "eirp_dbm", "level": "error", "title": f"EIRP {round(eirp, 1):g} dBm is over the legal limit everywhere listed",
                            "detail": f"EIRP is TX power plus antenna gain. Limits at {_fmt(f, 'Hz')}: {table}."})
            elif eirp > strict["dbm"]:
                out.append({"param": "eirp_dbm", "level": "warn", "title": f"EIRP {round(eirp, 1):g} dBm is legal only in some regions",
                            "detail": f"Limits at {_fmt(f, 'Hz')}: {table}."})
        else:
            out.append({"param": "frequency_hz", "level": "warn", "title": "No EIRP limit listed for this frequency",
                        "detail": "This frequency falls between the sub-bands in the profile, so it may not be usable at all."})
    order = {"error": 0, "warn": 1}
    return sorted(out, key=lambda a: order.get(a["level"], 2))
