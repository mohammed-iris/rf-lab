"""A simulated receiver: QAM symbols, pulse shaping, noise, impairments, then what an analyzer shows."""
import math

import numpy as np

from . import qam

SPS = 8   # samples per symbol for the shaped signal


def rrc_taps(beta=0.25, span=8, sps=SPS):
    """Root-raised-cosine pulse, unit energy."""
    t = np.arange(-span * sps / 2, span * sps / 2 + 1) / sps
    h = np.zeros_like(t)
    for i, x in enumerate(t):
        if abs(x) < 1e-12:
            h[i] = 1 - beta + 4 * beta / math.pi
        elif beta and abs(abs(x) - 1 / (4 * beta)) < 1e-9:
            h[i] = (beta / math.sqrt(2)) * ((1 + 2 / math.pi) * math.sin(math.pi / (4 * beta))
                                            + (1 - 2 / math.pi) * math.cos(math.pi / (4 * beta)))
        else:
            h[i] = (math.sin(math.pi * x * (1 - beta)) + 4 * beta * x * math.cos(math.pi * x * (1 + beta))) / (
                math.pi * x * (1 - (4 * beta * x) ** 2))
    return h / math.sqrt(np.sum(h ** 2))


def psd_db(x, nfft=512):
    """Averaged periodogram (Hann window), centred, in dB relative to full scale."""
    win = np.hanning(nfft)
    segs = [x[i:i + nfft] * win for i in range(0, len(x) - nfft + 1, nfft // 2)]
    p = np.mean([np.abs(np.fft.fftshift(np.fft.fft(s))) ** 2 for s in segs], axis=0)
    p /= np.sum(win ** 2)
    return 10 * np.log10(p + 1e-20)


def simulate(M=64, snr_db=22.0, n_symbols=2000, interferer=False, phase_noise_deg=0.0,
             signal_dbm=-67.0, bandwidth_hz=80e6, beta=0.25, seed=None):
    """One analyzer frame. The symbols are measured after an ideal matched receiver, so SNR here is
    Es/N0 and the constellation, EVM and BER all follow from it."""
    rng = np.random.default_rng(seed)
    _, k = qam.check_order(M)
    bits = rng.integers(0, 2, n_symbols * k)
    tx = qam.normalize(qam.bits_to_symbols(bits, M), M)

    # receiver side: noise, optional interferer (adds a second, weaker random signal), phase noise
    rx = qam.add_noise(tx, snr_db, rng)
    if interferer:
        rx = rx + math.sqrt(2 * 10 ** (-snr_db / 10)) * np.exp(2j * math.pi * rng.random(rx.shape))   # 3 dB above the noise
    if phase_noise_deg:
        rx = rx * np.exp(1j * np.deg2rad(rng.normal(0, phase_noise_deg, rx.shape)))

    rx_bits = qam.symbols_to_bits(qam.denormalize(rx, M), M)
    errors = int(np.sum(rx_bits != bits))

    # spectrum: shape the same symbols, add noise at the matching level, look at 2.5x the signal width
    up = np.zeros(n_symbols * SPS, complex)
    up[::SPS] = tx
    shaped = np.convolve(up, rrc_taps(beta), mode="same")
    sig_pow = np.mean(np.abs(shaped) ** 2)
    noise_pow = sig_pow * SPS * 10 ** (-snr_db / 10)   # in-band PSD ratio = Es/N0
    noise = rng.normal(0, math.sqrt(noise_pow / 2), shaped.shape) + 1j * rng.normal(0, math.sqrt(noise_pow / 2), shaped.shape)
    wave = shaped + noise
    if interferer:
        n = np.arange(len(wave))
        tone = np.convolve(rng.normal(size=len(wave)) + 1j * rng.normal(size=len(wave)), np.ones(24) / 24, mode="same")
        tone /= math.sqrt(np.mean(np.abs(tone) ** 2))
        wave = wave + math.sqrt(sig_pow * 10 ** (-0.9)) * tone * np.exp(2j * math.pi * 0.10 * n)   # overlaps the upper band edge
    p = psd_db(wave)
    # place the in-band level at signal_dbm
    nfft = len(p)
    sym_rate = bandwidth_hz / (1 + beta)
    fs = sym_rate * SPS
    freqs = (np.arange(nfft) - nfft // 2) * fs / nfft
    inband = np.abs(freqs) < 0.4 * bandwidth_hz
    p = p - np.median(p[inband]) + signal_dbm
    keep = np.abs(freqs) <= 1.25 * bandwidth_hz

    show = rng.choice(n_symbols, size=min(600, n_symbols), replace=False)
    return {
        "M": M,
        "snr_db": snr_db,
        "evm": qam.evm(rx, tx),
        "ber": errors / bits.size,
        "ber_theory": qam.ber_theory(M, snr_db),
        "bits": int(bits.size),
        "errors": errors,
        "points": [[round(float(z.real), 4), round(float(z.imag), 4)] for z in rx[show]],
        "psd": {"freq_hz": [round(float(f)) for f in freqs[keep]], "dbm": [round(float(v), 2) for v in p[keep]]},
        "noise_floor_dbm": signal_dbm - snr_db,
    }
