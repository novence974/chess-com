#!/usr/bin/env python3
"""Combine arab-match logs against Stockfish UCI_Elo levels into one rating estimate.

Usage: sf19_rating.py LEVEL=LOGFILE [LEVEL=LOGFILE ...]

Model: score at level L = 1 / (1 + 10^((L - R) / 400)). R is the maximum-likelihood fit over all
games (draws count as half a win and half a loss). The 95% range is where the log-likelihood is
within 1.92 of its maximum (profile likelihood). The rating is on Stockfish's own UCI_Elo scale at
10+0.1, which is not a CCRL or FIDE rating.
"""
import math, re, sys

def last_wdl(path):
    wdl = None
    for line in open(path):
        m = re.match(r"games\s+(\d+): W (\d+) D (\d+) L (\d+)", line)
        if m: wdl = tuple(int(x) for x in m.groups()[1:])
    return wdl

def loglik(r, data):
    ll = 0.0
    for level, (w, d, l) in data:
        p = 1 / (1 + 10 ** ((level - r) / 400))
        p = min(max(p, 1e-9), 1 - 1e-9)
        ll += (w + d / 2) * math.log(p) + (l + d / 2) * math.log(1 - p)
    return ll

data = []
for arg in sys.argv[1:]:
    level, path = arg.split("=", 1)
    wdl = last_wdl(path)
    if wdl:
        data.append((int(level), wdl))
        w, d, l = wdl
        n = w + d + l
        print(f"UCI_Elo {level}: {n} games, W {w} D {d} L {l}, score {(w + d / 2) / n:.1%}")
grid = [x / 2 for x in range(2 * 2000, 2 * 3600)]
lls = [loglik(r, data) for r in grid]
best = max(range(len(grid)), key=lambda i: lls[i])
inside = [grid[i] for i in range(len(grid)) if lls[i] >= lls[best] - 1.92]
total = sum(sum(x[1]) for x in data)
print(f"Total {total} games. Estimated rating on Stockfish 19 UCI_Elo scale (10+0.1): "
      f"{grid[best]:.0f}  (95% range {min(inside):.0f} to {max(inside):.0f})")
