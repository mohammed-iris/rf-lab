"""Square M-QAM: Gray-coded mapping, demapping, noise, error measures and textbook theory.

Conventions
- Points use integer levels (-(m-1) .. m-1 in steps of 2, m = sqrt(M)); `normalize` scales them to
  average symbol energy 1.
- SNR means Es/N0 (energy per symbol over noise density) in dB. That is what a receiver measures
  across the channel, and what the link budget produces.
- The first half of each symbol's bits picks the I level, the second half picks Q.
"""
import math

import numpy as np

SUPPORTED = (4, 16, 64, 256, 1024)


def check_order(M):
    if M not in SUPPORTED:
        raise ValueError(f"M must be one of {SUPPORTED}")
    return int(math.isqrt(M)), int(math.log2(M))


def gray(n):
    return n ^ (n >> 1)


def gray_inverse(g):
    n = 0
    while g:
        n ^= g
        g >>= 1
    return n


def axis_levels(M):
    """Level for each axis bit pattern: index i (left to right) carries Gray code gray(i)."""
    m, _ = check_order(M)
    out = {}
    for i in range(m):
        out[gray(i)] = 2 * i - (m - 1)
    return out          # bit pattern (int) -> level


def average_energy(M):
    return 2 * (M - 1) / 3


def bits_to_symbols(bits, M):
    """bits: sequence of 0/1 (length a multiple of log2 M) -> complex integer-level symbols."""
    m, k = check_order(M)
    bits = np.asarray(bits, dtype=np.int64).ravel()
    if bits.size % k:
        raise ValueError(f"{M}-QAM takes {k} bits per symbol; got {bits.size} bits")
    half = k // 2
    groups = bits.reshape(-1, k)
    weights = 1 << np.arange(half - 1, -1, -1)
    i_pat = groups[:, :half] @ weights
    q_pat = groups[:, half:] @ weights
    lv = axis_levels(M)
    table = np.array([lv[p] for p in range(m)])
    return table[i_pat] + 1j * table[q_pat]


def symbols_to_bits(symbols, M):
    """Nearest-point decision on each axis (works for noisy, unnormalised symbols)."""
    m, k = check_order(M)
    half = k // 2

    def axis(x):
        idx = np.clip(np.round((np.asarray(x) + (m - 1)) / 2), 0, m - 1).astype(np.int64)
        pat = np.array([gray(int(i)) for i in range(m)])[idx]
        return ((pat[:, None] >> np.arange(half - 1, -1, -1)) & 1)

    s = np.asarray(symbols).ravel()
    return np.hstack([axis(s.real), axis(s.imag)]).ravel()


def normalize(symbols, M):
    return np.asarray(symbols) / math.sqrt(average_energy(M))


def denormalize(symbols, M):
    return np.asarray(symbols) * math.sqrt(average_energy(M))


def add_noise(symbols, snr_db, rng):
    """Complex white Gaussian noise for unit-energy symbols at the given Es/N0."""
    n0 = 10 ** (-snr_db / 10)
    s = np.asarray(symbols)
    noise = rng.normal(0, math.sqrt(n0 / 2), s.shape) + 1j * rng.normal(0, math.sqrt(n0 / 2), s.shape)
    return s + noise


def evm(received, reference):
    """RMS error vector magnitude as a fraction of the reference RMS."""
    r, t = np.asarray(received), np.asarray(reference)
    return float(np.sqrt(np.mean(np.abs(r - t) ** 2) / np.mean(np.abs(t) ** 2)))


def q_func(x):
    return 0.5 * math.erfc(x / math.sqrt(2))


def ber_theory(M, snr_db):
    """Bit error rate for Gray-coded square M-QAM in white noise (standard nearest-neighbour form;
    exact for QPSK, very close for the others once BER is below about 1e-2)."""
    m, k = check_order(M)
    snr = 10 ** (snr_db / 10)
    return (4 / k) * (1 - 1 / m) * q_func(math.sqrt(3 * snr / (M - 1)))


def snr_for_ber(M, target=1e-6):
    """Es/N0 (dB) at which ber_theory reaches `target` (bisection)."""
    lo, hi = -10.0, 60.0
    for _ in range(60):
        mid = (lo + hi) / 2
        if ber_theory(M, mid) > target:
            lo = mid
        else:
            hi = mid
    return hi


def constellation(M):
    """Every point with its bit label, for drawing."""
    m, k = check_order(M)
    pts = []
    for value in range(M):
        bits = [(value >> (k - 1 - b)) & 1 for b in range(k)]
        s = bits_to_symbols(bits, M)[0]
        pts.append({"i": int(s.real), "q": int(s.imag), "bits": "".join(map(str, bits))})
    return pts


def carrier(symbols, M, cycles_per_symbol=3, samples_per_symbol=96):
    """The passband wave A*cos(wt + phi) = I*cos(wt) - Q*sin(wt), scaled so the outermost point is 1.
    Frequency never changes; only amplitude and phase jump at symbol edges."""
    m, _ = check_order(M)
    peak = math.hypot(m - 1, m - 1)
    s = np.asarray(symbols)
    n = np.arange(samples_per_symbol)
    ph = 2 * math.pi * cycles_per_symbol * n / samples_per_symbol
    wave = (s.real[:, None] * np.cos(ph) - s.imag[:, None] * np.sin(ph)) / peak
    return wave.ravel()
