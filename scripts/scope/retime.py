"""Set every frame duration in an animated WebP without re-encoding it.

python retime.py <file.webp> <ms> [--ends <ms>]

--ends holds the first frame and the middle frame (the ping-pong turnarounds)
for a different time.
"""

import argparse
import struct

ap = argparse.ArgumentParser()
ap.add_argument("file")
ap.add_argument("ms", type=int)
ap.add_argument("--ends", type=int)
a = ap.parse_args()

b = bytearray(open(a.file, "rb").read())
offsets = []
i = 12
while i < len(b):
    tag, size = b[i:i + 4], struct.unpack("<I", b[i + 4:i + 8])[0]
    if tag == b"ANMF":
        offsets.append(i + 8 + 12)  # X, Y, width-1 and height-1 are 3 bytes each
    i += 8 + size + (size & 1)

for k, off in enumerate(offsets):
    ms = a.ends if a.ends and k in (0, len(offsets) // 2) else a.ms
    b[off:off + 3] = ms.to_bytes(3, "little")

open(a.file, "wb").write(b)
print(f"{len(offsets)} frames retimed")
