"""tiling-v1 reference: docs/heygent/engineering/vc-ai/outputs/2026-11-19-tiling-v1.md sections 3, 5, 6.
The tables there (8-10) are copied here; if the document and this code disagree, this fails.
Rust (desktop commit 5) must pass the same tables. Standard library only.
"""

import hashlib
import unittest


def axis(L, T, S):
    if L <= T:
        return [0], L
    n = (L - T + S - 1) // S + 1
    return [i * S for i in range(n - 1)] + [L - T], T


def tiles(W, H, T, S):
    if W < 1 or H < 1 or not 1 <= S <= T or T % 32:
        raise ValueError((W, H, T, S))
    xs, tw = axis(W, T, S)
    ys, th = axis(H, T, S)
    return [(x, y, tw, th) for y in ys for x in xs]


def tile_label(line, W, H, tile, keep_pct):
    c, *v = line.split()
    cx, cy, w, h = map(float, v)
    x1 = (cx - w * 0.5) * W
    x2 = (cx + w * 0.5) * W
    y1 = (cy - h * 0.5) * H
    y2 = (cy + h * 0.5) * H
    x1, y1, x2, y2 = max(x1, 0.0), max(y1, 0.0), min(x2, float(W)), min(y2, float(H))
    if not (x2 > x1 and y2 > y1):
        return None
    orig = (x2 - x1) * (y2 - y1)
    tx, ty, tw, th = tile
    a1, a2 = max(x1, float(tx)), min(x2, float(tx + tw))
    b1, b2 = max(y1, float(ty)), min(y2, float(ty + th))
    if not (a2 > a1 and b2 > b1):
        return None
    if not 100.0 * ((a2 - a1) * (b2 - b1)) >= float(keep_pct) * orig:
        return None
    out = (((a1 + a2) * 0.5 - tx) / tw, ((b1 + b2) * 0.5 - ty) / th, (a2 - a1) / tw, (b2 - b1) / th)
    return c + "".join(f" {x:.6f}" for x in out)


def pick_empty(seed, empties, n_boxed, p):
    k = min(len(empties), p * n_boxed // (100 - p))
    # image_id is the app's id string as is; ties go by its bytes, then tile_index
    key = lambda e: (hashlib.sha256(f"{seed}:{e[0]}:{e[1]}".encode()).digest(), e[0].encode(), e[1])  # noqa: E731
    return sorted(sorted(empties, key=key)[:k])


def stride(T):
    return (T * 4 // 5) // 32 * 32


POSITIONS = [  # section 8
    ((640, 640, 640, 512), [(0, 0, 640, 640)]),
    ((1920, 1080, 640, 512), [(x, y, 640, 640) for y in (0, 440) for x in (0, 512, 1024, 1280)]),
    ((500, 300, 640, 512), [(0, 0, 500, 300)]),
    ((1280, 640, 640, 640), [(0, 0, 640, 640), (640, 0, 640, 640)]),
    ((1300, 700, 640, 640), [(x, y, 640, 640) for y in (0, 60) for x in (0, 640, 660)]),
    ((2000, 500, 640, 512), [(x, 0, 640, 500) for x in (0, 512, 1024, 1360)]),
    ((641, 640, 640, 512), [(0, 0, 640, 640), (1, 0, 640, 640)]),
    ((4000, 3000, 1024, 768), [(x, y, 1024, 1024) for y in (0, 768, 1536, 1976) for x in (0, 768, 1536, 2304, 2976)]),
]
POSITION_ERRORS = [(1920, 1080, 640, 700), (1920, 1080, 640, 0), (1920, 1080, 600, 512), (0, 1080, 640, 512)]
BIG = (2048, 1024)
LABELS = [  # section 9: (id, size, line, tile, keep_pct, expected)
    ("L1", BIG, "0 0.0625 0.125 0.0625 0.125", (0, 0, 640, 640), 10, "0 0.200000 0.200000 0.200000 0.200000"),
    ("L2", BIG, "1 0.3125 0.125 0.0625 0.125", (0, 0, 640, 640), 50, "1 0.950000 0.200000 0.100000 0.200000"),
    ("L3", BIG, "1 0.3125 0.125 0.0625 0.125", (0, 0, 640, 640), 55, None),
    ("L4", BIG, "1 0.3125 0.125 0.0625 0.125", (512, 0, 640, 640), 50, "1 0.200000 0.200000 0.200000 0.200000"),
    ("L5", BIG, "0 0.328125 0.125 0.0625 0.125", (0, 0, 640, 640), 25, "0 0.975000 0.200000 0.050000 0.200000"),
    ("L6", BIG, "0 0.328125 0.125 0.0625 0.125", (0, 0, 640, 640), 30, None),
    ("L7", BIG, "0 0.34375 0.125 0.0625 0.125", (0, 0, 640, 640), 5, None),
    ("L8", BIG, "0 0.0625 0.125 0 0.125", (0, 0, 640, 640), 5, None),
    ("L9", BIG, "0 1 0.125 0.0625 0.125", (1408, 0, 640, 640), 100, "0 0.950000 0.200000 0.100000 0.200000"),
    ("L10", BIG, "2 0.3125 0.625 0.0625 0.125", (0, 0, 640, 640), 25, "2 0.950000 0.950000 0.100000 0.100000"),
    ("L11", BIG, "2 0.3125 0.625 0.0625 0.125", (0, 384, 640, 640), 50, "2 0.950000 0.400000 0.100000 0.200000"),
    ("L12", BIG, "0 0.28125 0.125 0.0625 0.125", (0, 0, 640, 640), 100, "0 0.900000 0.200000 0.200000 0.200000"),
    ("L13", (500, 300), "0 0.5 0.5 0.2 0.2", (0, 0, 500, 300), 100, "0 0.500000 0.500000 0.200000 0.200000"),
]
EMPTIES = [("11", 0), ("11", 3), ("12", 1), ("12", 2), ("13", 0), ("13", 1)]
PICKS = [  # section 10: (seed, n, p, expected)
    (0, 20, 10, [("11", 0), ("13", 0)]),
    (0, 20, 15, [("11", 0), ("12", 2), ("13", 0)]),
    (7, 20, 15, [("11", 3), ("12", 1), ("12", 2)]),
    (0, 8, 10, []),
    (0, 9, 10, [("11", 0)]),
    (0, 20, 50, EMPTIES),
    (0, 0, 50, []),
]
A, B, C = "c3c95d2a35bb4473bf8d9b8f33a0c971", "0f1e2d3c4b5a69788796a5b4c3d2e1f0", "9a8b7c6d5e4f30211203f4e5d6c7b8a9"
APP_IDS = [(A, 0), (A, 2), (B, 1), (C, 0), (C, 3)]  # section 10 P8: the app's 32-hex ids


class TilingV1(unittest.TestCase):
    def test_positions(self):
        for args, want in POSITIONS:
            self.assertEqual(tiles(*args), want, args)
        for args in POSITION_ERRORS:
            self.assertRaises(ValueError, tiles, *args)

    def test_big_image_positions_used_by_labels(self):
        xs = sorted({t[0] for t in tiles(*BIG, 640, 512)})
        ys = sorted({t[1] for t in tiles(*BIG, 640, 512)})
        self.assertEqual((xs, ys), ([0, 512, 1024, 1408], [0, 384]))

    def test_labels(self):
        for cid, (W, H), line, tile, pct, want in LABELS:
            self.assertEqual(tile_label(line, W, H, tile, pct), want, cid)

    def test_pick(self):
        for seed, n, p, want in PICKS:
            self.assertEqual(pick_empty(seed, EMPTIES, n, p), want, (seed, n, p))
        self.assertEqual(hashlib.sha256(b"0:11:0").hexdigest()[:8], "22dfb9f4")
        self.assertEqual(pick_empty(42, APP_IDS, 30, 10), [(C, 0), (C, 3), (A, 0)])  # sorted: 9a8b... < c3c9...
        self.assertEqual(hashlib.sha256(f"42:{C}:0".encode()).hexdigest()[:8], "62af81de")

    def test_stride_recommendation(self):
        self.assertEqual([stride(t) for t in (320, 640, 1280)], [256, 512, 1024])


if __name__ == "__main__":
    unittest.main()
