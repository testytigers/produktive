#!/usr/bin/env python3
"""Generate FocusFlow PNG icons (no third-party dependencies)."""
import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "icons")
SIZES = [16, 32, 48, 128]
SS = 4  # supersampling factor


def lerp(a, b, t):
    return a + (b - a) * t


def mix(c1, c2, t):
    return tuple(lerp(a, b, t) for a, b in zip(c1, c2))


def rounded_rect_inside(x, y, radius=0.23):
    # signed distance to a centered rounded rect (0..1), inset 0.04
    inset = 0.035
    hw = 0.5 - inset
    dx = abs(x - 0.5) - (hw - radius)
    dy = abs(y - 0.5) - (hw - radius)
    ax, ay = max(dx, 0.0), max(dy, 0.0)
    dist = math.hypot(ax, ay) + min(max(dx, dy), 0.0) - radius
    return dist <= 0


def point_in_triangle(px, py, a, b, c):
    def sign(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])

    d1 = sign((px, py), a, b)
    d2 = sign((px, py), b, c)
    d3 = sign((px, py), c, a)
    has_neg = d1 < 0 or d2 < 0 or d3 < 0
    has_pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (has_neg and has_pos)


TRI_A = (0.415, 0.345)
TRI_B = (0.415, 0.655)
TRI_C = (0.655, 0.5)


def sample(x, y):
    """Return RGBA (0..255) for a point in the unit square."""
    if not rounded_rect_inside(x, y):
        return (0, 0, 0, 0)

    top = (14, 33, 24)
    bottom = (5, 13, 9)
    color = mix(top, bottom, y)

    # soft emerald glow behind the ring
    d = math.hypot(x - 0.5, y - 0.5)
    glow = max(0.0, 1.0 - d / 0.6) ** 2 * 0.32
    color = mix(color, (61, 220, 151), glow)

    # progress ring
    ring_mid = 0.305
    ring_half = 0.042
    if abs(d - ring_mid) <= ring_half:
        color = (61, 220, 151)

    # play triangle
    if point_in_triangle(x, y, TRI_A, TRI_B, TRI_C):
        color = (234, 255, 244)

    return (int(round(color[0])), int(round(color[1])), int(round(color[2])), 255)


def render(size):
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            r = g = b = a = 0
            for sy in range(SS):
                for sx in range(SS):
                    x = (px + (sx + 0.5) / SS) / size
                    y = (py + (sy + 0.5) / SS) / size
                    sr, sg, sb, sa = sample(x, y)
                    r += sr * sa
                    g += sg * sa
                    b += sb * sa
                    a += sa
            n = SS * SS
            if a:
                row += bytes((int(r / a), int(g / a), int(b / a), int(a / n)))
            else:
                row += b"\x00\x00\x00\x00"
        rows.append(bytes(row))
    return rows


def write_png(path, size, rows):
    raw = b"".join(b"\x00" + row for row in rows)

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as fh:
        fh.write(png)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in SIZES:
        path = os.path.join(OUT_DIR, f"icon{size}.png")
        write_png(path, size, render(size))
        print(f"wrote {path}")


if __name__ == "__main__":
    main()
