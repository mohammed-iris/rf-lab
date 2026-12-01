from fastapi.testclient import TestClient

from app import profiles
from app.main import app

client = TestClient(app)


def test_bands_load_and_are_ordered():
    d = client.get("/api/bands").json()
    names = [b["name"] for b in d["itu_bands"]]
    assert names == ["VLF", "LF", "MF", "HF", "VHF", "UHF", "SHF", "EHF"]
    fm = next(s for s in d["services"] if s["id"] == "fm")
    assert 2.9 < fm["wavelength_m"] < 3.2


def test_every_profile_points_at_a_real_service():
    ids = {s["id"] for s in profiles.bands()["services"]}
    for p in profiles.profiles().values():
        assert p["service"] in ids


def test_symbols_endpoint():
    r = client.post("/api/qam/symbols", json={"M": 64, "bits": "101101 001110"}).json()
    assert [s["bits"] for s in r["symbols"]] == ["101101", "001110"]
    assert r["symbols"][1]["i"] == -5 and r["symbols"][1]["q"] == 1
    assert r["symbols"][1]["phase_deg"] == 168.7
    assert len(r["wave"]) == 2 * r["samples_per_symbol"]


def test_symbols_pads_to_full_symbol():
    r = client.post("/api/qam/symbols", json={"M": 16, "bits": "101"}).json()
    assert r["padded"] == 1 and r["symbols"][0]["bits"] == "1010"


def test_advisor_flags_20_watts_on_wifi():
    r = client.post("/api/link", json={"tx_power": 20, "tx_unit": "W"}).json()
    assert round(r["tx_dbm"], 1) == 43.0
    levels = {a["param"]: a["level"] for a in r["advice"]}
    assert levels["tx_power_dbm"] == "error"
    assert levels["eirp_dbm"] == "error"


def test_advisor_quiet_for_normal_settings():
    r = client.post("/api/link", json={"tx_power": 18, "tx_unit": "dBm", "frequency_hz": 5.2e9, "tx_gain_dbi": 4}).json()
    assert [a for a in r["advice"] if a["level"] == "error"] == []


def test_eirp_legal_only_somewhere_is_a_warning():
    # 5.2 GHz: ETSI 23 dBm, FCC 36 dBm
    r = client.post("/api/link", json={"tx_power": 22, "tx_unit": "dBm", "tx_gain_dbi": 5, "frequency_hz": 5.2e9}).json()
    assert {a["param"]: a["level"] for a in r["advice"]}["eirp_dbm"] == "warn"


def test_modulation_too_high_for_link():
    r = client.post("/api/link", json={"distance_m": 200, "extra_loss_db": 30, "modulation": 1024}).json()
    assert any(a["param"] == "modulation" and a["level"] == "error" for a in r["advice"])
    assert r["best_modulation"] in (4, 16, 64, 256, None)


def test_bad_input_is_a_400():
    assert client.post("/api/link", json={"tx_power": 0, "tx_unit": "W"}).status_code == 400
    assert client.post("/api/qam/symbols", json={"M": 32, "bits": "1"}).status_code == 400
    assert client.get("/api/qam/8").status_code == 400


def test_simulate_endpoint():
    r = client.post("/api/simulate", json={"M": 16, "snr_db": 18, "n_symbols": 500}).json()
    assert 0 < r["evm"] < 0.3 and len(r["points"]) == 500


def test_index_served():
    assert client.get("/").status_code == 200
