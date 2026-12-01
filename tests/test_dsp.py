import math

import numpy as np
import pytest

from app.dsp import link, qam, spectrum


@pytest.mark.parametrize("M", qam.SUPPORTED)
def test_bits_round_trip(M):
    rng = np.random.default_rng(1)
    k = int(math.log2(M))
    bits = rng.integers(0, 2, 200 * k)
    assert np.array_equal(qam.symbols_to_bits(qam.bits_to_symbols(bits, M), M), bits)


def test_64qam_gray_levels_match_the_symbol_lab_example():
    # 001110 -> I bits 001 -> -5, Q bits 110 -> +1
    s = qam.bits_to_symbols([0, 0, 1, 1, 1, 0], 64)[0]
    assert (s.real, s.imag) == (-5, 1)
    assert qam.bits_to_symbols([1, 0, 1, 1, 0, 1], 64)[0] == 5 + 5j


@pytest.mark.parametrize("M", qam.SUPPORTED)
def test_neighbours_differ_by_one_bit(M):
    pts = {(p["i"], p["q"]): p["bits"] for p in qam.constellation(M)}
    for (i, q), b in pts.items():
        for di, dq in ((2, 0), (0, 2)):
            n = pts.get((i + di, q + dq))
            if n:
                assert sum(x != y for x, y in zip(b, n)) == 1


@pytest.mark.parametrize("M", qam.SUPPORTED)
def test_normalised_energy_is_one(M):
    pts = np.array([p["i"] + 1j * p["q"] for p in qam.constellation(M)])
    assert np.mean(np.abs(qam.normalize(pts, M)) ** 2) == pytest.approx(1.0)


@pytest.mark.parametrize("M,snr", [(4, 8), (16, 14), (64, 20), (256, 26)])
def test_simulated_ber_matches_theory(M, snr):
    """The core check: measured bit errors in noise must match the textbook curve."""
    rng = np.random.default_rng(42)
    k = int(math.log2(M))
    bits = rng.integers(0, 2, 60000 * k)
    tx = qam.normalize(qam.bits_to_symbols(bits, M), M)
    rx = qam.add_noise(tx, snr, rng)
    ber = np.mean(qam.symbols_to_bits(qam.denormalize(rx, M), M) != bits)
    assert ber == pytest.approx(qam.ber_theory(M, snr), rel=0.15)


def test_evm_follows_snr():
    rng = np.random.default_rng(3)
    tx = qam.normalize(qam.bits_to_symbols(rng.integers(0, 2, 6 * 20000), 64), 64)
    assert qam.evm(qam.add_noise(tx, 22, rng), tx) == pytest.approx(10 ** (-22 / 20), rel=0.03)


def test_higher_order_needs_more_snr():
    need = [qam.snr_for_ber(M) for M in qam.SUPPORTED]
    assert need == sorted(need)
    assert 13 < need[0] < 14.5   # QPSK at 1e-6 is about 13.5 dB Es/N0


def test_carrier_frequency_constant_amplitude_changes():
    syms = qam.bits_to_symbols([1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0], 64)   # 5+5j then -3-1j
    w = qam.carrier(syms, 64, cycles_per_symbol=3, samples_per_symbol=96).reshape(2, 96)
    peaks = np.abs(w).max(axis=1)
    assert peaks[0] == pytest.approx(abs(5 + 5j) / math.hypot(7, 7), rel=0.01)
    assert peaks[1] == pytest.approx(abs(-3 - 1j) / math.hypot(7, 7), rel=0.01)


def test_link_units_and_losses():
    assert link.w_to_dbm(20) == pytest.approx(43.01, abs=0.01)
    assert link.to_dbm(100, "mW") == pytest.approx(20)
    assert link.fspl_db(30, 5.5e9) == pytest.approx(76.8, abs=0.1)
    assert link.noise_floor_dbm(80e6, 6) == pytest.approx(-89.0, abs=0.1)


def test_budget_example_from_the_mockup():
    b = link.budget(link.w_to_dbm(20), 5, 5.5e9, 30, 10, 3, 80e6, 6)
    assert b["eirp_dbm"] == pytest.approx(48, abs=0.1)
    assert b["rx_dbm"] == pytest.approx(-35.8, abs=0.1)
    assert b["snr_db"] == pytest.approx(53.2, abs=0.1)


def test_analyzer_frame_is_consistent():
    r = spectrum.simulate(64, 22, seed=1)
    f, p = np.array(r["psd"]["freq_hz"]), np.array(r["psd"]["dbm"])
    assert np.median(p[np.abs(f) < 30e6]) == pytest.approx(-67, abs=1)
    assert np.median(p[np.abs(f) > 60e6]) == pytest.approx(r["noise_floor_dbm"], abs=1.5)
    assert r["evm"] == pytest.approx(10 ** (-22 / 20), rel=0.1)


def test_interferer_shows_on_spectrum_and_hurts_ber():
    clean = spectrum.simulate(64, 22, seed=2)
    hit = spectrum.simulate(64, 22, interferer=True, seed=2)
    f, p = np.array(hit["psd"]["freq_hz"]), np.array(hit["psd"]["dbm"])
    assert p[(f > 55e6) & (f < 100e6)].max() > hit["noise_floor_dbm"] + 10
    assert hit["ber"] > clean["ber"]
