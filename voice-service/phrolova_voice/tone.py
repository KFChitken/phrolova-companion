"""How a sentence sounded: loudness, pitch, pauses. Numbers only; the app compares them with how
Breeze usually sounds and puts the difference into words.

Everything here is plain numpy on the 16 kHz audio the app sends for recognition (a few ms for a
sentence). Nothing is kept: the numbers go back with the recognised text and the audio is dropped.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

FRAME = 320  # 20 ms at 16 kHz
WINDOW = 640  # 40 ms pitch window, so two periods of an 80 Hz voice fit in it
MIN_F0 = 70.0
MAX_F0 = 500.0
MIN_PAUSE_S = 0.3
YIN_THRESHOLD = 0.2


@dataclass
class Tone:
    speech: float  # seconds of speech (frames loud enough to be talking)
    loud: float  # median level of those frames, dBFS
    pitch: float | None  # median pitch of voiced frames, Hz (None when too few were voiced)
    range: float | None  # pitch spread, semitones between the 10th and 90th percentile
    pauses: int  # quiet gaps of 0.3 s or more between stretches of speech
    pause_seconds: float

    def to_json(self) -> dict:
        d = asdict(self)
        d["pauseSeconds"] = d.pop("pause_seconds")
        return d


def _frames(audio: np.ndarray, size: int, hop: int) -> np.ndarray:
    if audio.size < size:
        return np.zeros((0, size), dtype=np.float32)
    n = 1 + (audio.size - size) // hop
    idx = np.arange(size)[None, :] + hop * np.arange(n)[:, None]
    return audio[idx]


def speech_mask(levels: np.ndarray) -> np.ndarray:
    """Which 20 ms frames are speech: well above the quietest part of the recording (or, in a
    recording with no quiet part at all, not much softer than its loud part)."""
    if levels.size == 0:
        return np.zeros(0, dtype=bool)
    floor, loud = (float(x) for x in np.percentile(levels, [10, 90]))
    return levels > max(0.01, min(floor * 3, loud * 0.3))


def yin_pitch(frames: np.ndarray, rate: int = 16000) -> np.ndarray:
    """Pitch of each frame in Hz by YIN (de Cheveigné & Kawahara 2002); NaN where unvoiced."""
    if frames.shape[0] == 0:
        return np.zeros(0)
    min_lag = int(rate / MAX_F0)
    max_lag = min(int(rate / MIN_F0), frames.shape[1] // 2)
    w = frames.shape[1] - max_lag
    x = frames.astype(np.float64)
    # difference function d(tau) = sum (x_j - x_{j+tau})^2 over the first w samples
    head = x[:, :w]
    energy_head = np.sum(head**2, axis=1)
    # sliding energy of x[tau : tau + w]
    sq = np.concatenate([np.zeros((x.shape[0], 1)), np.cumsum(x**2, axis=1)], axis=1)
    lags = np.arange(max_lag + 1)
    energy_lag = sq[:, lags + w] - sq[:, lags]
    # cross terms by FFT
    n = 1 << int(np.ceil(np.log2(x.shape[1] + w)))
    fx = np.fft.rfft(x, n)
    fh = np.fft.rfft(head, n)
    cross = np.fft.irfft(fx * np.conj(fh), n)[:, : max_lag + 1]
    d = energy_head[:, None] + energy_lag - 2 * cross
    d[:, 0] = 0
    # cumulative mean normalised difference
    cum = np.cumsum(d[:, 1:], axis=1)
    cmnd = np.ones_like(d)
    cmnd[:, 1:] = d[:, 1:] * np.arange(1, max_lag + 1)[None, :] / np.maximum(cum, 1e-12)
    out = np.full(frames.shape[0], np.nan)
    for i in range(frames.shape[0]):
        row = cmnd[i]
        below = np.nonzero(row[min_lag:] < YIN_THRESHOLD)[0]
        if below.size == 0:
            continue
        tau = min_lag + int(below[0])
        # walk down to the local minimum
        while tau + 1 <= max_lag and row[tau + 1] < row[tau]:
            tau += 1
        # parabolic interpolation
        if 0 < tau < max_lag:
            a, b, c = row[tau - 1], row[tau], row[tau + 1]
            den = a - 2 * b + c
            shift = 0.5 * (a - c) / den if den else 0.0
        else:
            shift = 0.0
        f0 = rate / (tau + shift)
        if MIN_F0 <= f0 <= MAX_F0:
            out[i] = f0
    return out


def measure(audio: np.ndarray, rate: int = 16000) -> Tone | None:
    """Loudness, pitch and pauses of one sentence; None when there is hardly any speech in it."""
    if rate != 16000 or audio.size < FRAME * 10:
        return None
    frames = _frames(audio, FRAME, FRAME)
    levels = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))
    speech = speech_mask(levels)
    n_speech = int(speech.sum())
    if n_speech < 10:  # less than 0.2 s
        return None
    loud = float(np.median(20 * np.log10(np.maximum(levels[speech], 1e-6))))

    # pauses: runs of quiet between the first and the last speech frame
    first, last = int(np.argmax(speech)), int(len(speech) - 1 - np.argmax(speech[::-1]))
    pauses, pause_frames, run = 0, 0, 0
    min_run = int(round(MIN_PAUSE_S * 1000 / 20))
    for v in speech[first : last + 1]:
        if v:
            if run >= min_run:
                pauses += 1
                pause_frames += run
            run = 0
        else:
            run += 1

    # pitch on 40 ms windows centred on the speech frames
    windows = _frames(audio, WINDOW, FRAME)
    centred = speech[: windows.shape[0]]
    f0 = yin_pitch(windows[centred], rate)
    voiced = f0[~np.isnan(f0)]
    pitch = rng = None
    if voiced.size >= 10:
        pitch = float(np.median(voiced))
        lo, hi = np.percentile(voiced, [10, 90])
        rng = float(12 * np.log2(hi / lo))
    return Tone(
        speech=round(n_speech * 0.02, 2),
        loud=round(loud, 1),
        pitch=round(pitch, 1) if pitch else None,
        range=round(rng, 2) if rng is not None else None,
        pauses=pauses,
        pause_seconds=round(pause_frames * 0.02, 2),
    )
