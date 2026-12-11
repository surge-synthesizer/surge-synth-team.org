import wave

import numpy as np


def read(path):
    """Return (rate, float array of shape [frames, channels]) in -1..1."""
    w = wave.open(path)
    ch, width, rate, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
    raw = np.frombuffer(w.readframes(n), dtype=np.uint8)
    if width == 3:
        b = raw.reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        v = np.where(v & 0x800000, v - 0x1000000, v)
        x = v / float(1 << 23)
    elif width == 2:
        x = np.frombuffer(raw.tobytes(), dtype="<i2") / 32768.0
    else:
        raise ValueError(f"{width}-byte samples")
    return rate, x.reshape(-1, ch)
