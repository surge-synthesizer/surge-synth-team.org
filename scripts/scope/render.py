"""Draw an analog-oscilloscope frame from a stereo WAV.

    python render.py <wav> <out.png> [--t 0.15] [--mode dual|xy]

The defaults are the settings behind the OB-Xf oscillator band.
"""

import argparse

import numpy as np
from PIL import Image

from wavio import read

W, H = 1600, 1200
DIV_X, DIV_Y = 10, 8
MARGIN = 60

PHOSPHOR = np.array([0.25, 1.0, 0.78])  # green-cyan glow
CORE = np.array([0.85, 1.0, 0.95])  # near-white where the beam is hottest
GROUND = np.array([0.012, 0.025, 0.022])
GRID = np.array([0.10, 0.20, 0.18])

DEFAULTS = dict(
    mode="dual",
    span=0.025,  # seconds across the screen
    sweeps=1,  # >1 overlays earlier sweeps, fading; doubles every line
    gain=1.6,
    peak=0.0,  # 0 scales to the window shown; an animation fixes it
    master=41.0,  # Hz of the sync master, for the trigger
    row1=0.37,
    row2=0.63,
    amp=0.15,
    halo=1.6,
    lift=0.5,
)


def load(path):
    """Read and AC-couple, as a scope input would: a one-pole high-pass well
    below the master, or the traces sit off their rows."""
    rate, x = read(path)
    alpha = np.exp(-2 * np.pi * 5 / rate)
    for ch in range(x.shape[1]):
        y = np.empty_like(x[:, ch])
        prev_in = prev_out = 0.0
        for k, v in enumerate(x[:, ch]):
            prev_out = alpha * (prev_out + v - prev_in)
            prev_in = v
            y[k] = prev_out
        x[:, ch] = y
    return rate, x


def blur(img, r):
    """Three box passes per axis, a close Gaussian approximation."""
    out = img
    for axis in (0, 1):
        for _ in range(3):
            c = np.cumsum(np.pad(out, [(r + 1, r) if a == axis else (0, 0) for a in (0, 1)]), axis=axis)
            hi = np.take(c, np.arange(2 * r + 1, c.shape[axis]), axis=axis)
            lo = np.take(c, np.arange(0, c.shape[axis] - 2 * r - 1), axis=axis)
            out = (hi - lo) / (2 * r + 1)
    return out


def splat(buf, xs, ys, w):
    x0, y0 = np.floor(xs).astype(int), np.floor(ys).astype(int)
    fx, fy = xs - x0, ys - y0
    for dx, dy, k in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
        xi, yi = x0 + dx, y0 + dy
        ok = (xi >= 0) & (xi < W) & (yi >= 0) & (yi < H)
        np.add.at(buf, (yi[ok], xi[ok]), (w * k)[ok])


def beam(buf, px, py, weight):
    """Deposit a polyline at constant charge per unit time: segments the beam
    crosses quickly get spread thin, which is what makes edges dim."""
    dx, dy = np.diff(px), np.diff(py)
    n = np.maximum(1, np.ceil(np.hypot(dx, dy) * 1.5)).astype(int)
    seg = np.repeat(np.arange(len(n)), n)
    frac = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / np.repeat(n, n)
    splat(buf, px[seg] + dx[seg] * frac, py[seg] + dy[seg] * frac, weight / np.repeat(n, n))


def upsample(sig, k):
    return np.interp(np.arange(len(sig) * k) / k, np.arange(len(sig)), sig)


def graticule():
    g = np.zeros((H, W))
    m = MARGIN
    for i in range(DIV_X + 1):
        x = int(m + i * (W - 2 * m) / DIV_X)
        g[m:H - m, max(0, x - 1):x + 1] = 1
    for j in range(DIV_Y + 1):
        y = int(m + j * (H - 2 * m) / DIV_Y)
        g[max(0, y - 1):y + 1, m:W - m] = 1
    cx, cy = W // 2, H // 2
    for i in range(DIV_X * 5 + 1):
        x = int(m + i * (W - 2 * m) / (DIV_X * 5))
        g[cy - 8:cy + 8, x - 1:x + 1] = 1
    for j in range(DIV_Y * 5 + 1):
        y = int(m + j * (H - 2 * m) / (DIV_Y * 5))
        g[y - 1:y + 1, cx - 8:cx + 8] = 1
    return g


def trigger(sig, start, rate, f_master):
    """Next rising crossing of the slow master after `start`, so successive
    frames line up the way a triggered scope holds them still."""
    k = int(rate / f_master / 4)
    lp = np.convolve(sig, np.ones(k) / k, "same")
    i = start
    while i < len(lp) - 1 and not (lp[i] < 0 <= lp[i + 1]):
        i += 1
    return i


def render(rate, x, t, **opts):
    o = {**DEFAULTS, **opts}
    n = int(o["span"] * rate)
    pos = int(t * rate)
    peak = o["peak"] or np.abs(x[pos:pos + n * o["sweeps"]]).max()
    gain = o["gain"] / (peak * 2)

    buf = np.zeros((H, W))
    for s in range(o["sweeps"]):
        weight = 0.55 ** (o["sweeps"] - 1 - s)
        i = trigger(x[:, 0], pos, rate, o["master"]) if o["mode"] == "dual" else pos
        seg = x[i:i + n]
        L, R = upsample(seg[:, 0], 8), upsample(seg[:, 1], 8)
        if o["mode"] == "dual":
            px = MARGIN + np.linspace(0, W - 2 * MARGIN, len(L))
            for sig, row in ((L, o["row1"]), (R, o["row2"])):
                beam(buf, px, H * row - sig * gain * H * o["amp"], weight)
        else:
            beam(buf, W / 2 + L * gain * H * 0.42, H / 2 - R * gain * H * 0.42, weight)
        pos = i + n

    buf /= np.percentile(buf[buf > 0], 99.5)
    # Below 1 lifts fast, faint strokes toward the slow ones; 1 is physical.
    buf = np.power(buf, o["lift"])
    core = 1 - np.exp(-2.2 * buf)
    halo = 1 - np.exp(-2.5 * o["halo"] * (0.5 * blur(buf, 1) + 0.25 * blur(buf, 5) + 0.2 * blur(buf, 18)))

    yy, xx = np.mgrid[0:H, 0:W]
    vig = 1 - 0.45 * (((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2) ** 1.5

    grid = graticule()
    rgb = GROUND * vig[..., None]
    rgb = rgb + GRID * (0.55 * grid + 0.25 * blur(grid, 2))[..., None] * vig[..., None]
    rgb = rgb + PHOSPHOR * halo[..., None] * 0.85
    rgb = rgb + (CORE - PHOSPHOR * 0.5) * (core ** 1.6)[..., None]
    rgb = np.clip(rgb, 0, 1) ** (1 / 1.15)
    return Image.fromarray((rgb * 255).astype(np.uint8))


def add_options(ap):
    for key, value in DEFAULTS.items():
        ap.add_argument(f"--{key}", type=type(value), default=value)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("out")
    ap.add_argument("--t", type=float, default=0.15)
    add_options(ap)
    a = vars(ap.parse_args())
    rate, x = load(a.pop("wav"))
    out, t = a.pop("out"), a.pop("t")
    render(rate, x, t, **a).save(out)
