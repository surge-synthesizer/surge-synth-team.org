"""Render a stretch of a WAV as a ping-pong animated WebP, plus a still.

    python animate.py <wav> <out.webp> [--still <out.png> --still-t 0.2]

The defaults reproduce the OB-Xf oscillator band.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor

from PIL import Image

import render as scope

_audio = None


def _frame(job):
    global _audio
    wav, t, size, opts = job
    if _audio is None or _audio[0] != wav:
        _audio = (wav, *scope.load(wav))
    return scope.render(_audio[1], _audio[2], t, **opts).resize(size, Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("out")
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--end", type=float, default=2.0)
    ap.add_argument("--step", type=float, default=0.05, help="seconds of audio between frames")
    ap.add_argument("--ms", type=int, default=72, help="display time per frame")
    ap.add_argument("--size", default="1200x900")
    ap.add_argument("--quality", type=int, default=70)
    ap.add_argument("--still", help="also write this frame as a PNG")
    ap.add_argument("--still-t", type=float, default=0.2)
    scope.add_options(ap)
    # One gain for every frame, or the traces pump. 0.30 sits between the quiet
    # start and the loud middle of the OB-Xf sweep, so neither end looks wrong.
    ap.set_defaults(peak=0.30)
    a = ap.parse_args()

    size = tuple(int(v) for v in a.size.split("x"))
    opts = {k: getattr(a, k) for k in scope.DEFAULTS}

    count = round((a.end - a.start) / a.step) + 1
    times = [a.start + k * a.step for k in range(count)]
    jobs = [(a.wav, t, size, opts) for t in times]
    if a.still:
        jobs.append((a.wav, a.still_t, size, opts))

    with ProcessPoolExecutor() as pool:
        frames = list(pool.map(_frame, jobs))

    if a.still:
        frames.pop().save(a.still)

    # Forward then back, without repeating either end.
    seq = frames + frames[-2:0:-1]
    seq[0].save(a.out, save_all=True, append_images=seq[1:], duration=a.ms, loop=0, quality=a.quality, method=6)
    print(f"{len(seq)} frames, {a.ms} ms each")


if __name__ == "__main__":
    main()
