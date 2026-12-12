#!/usr/bin/env python3
"""Rating of our engine from a gauntlet PGN against anchors with known CCRL Blitz ratings.

Usage: ccrl_rating.py GAUNTLET.pgn[,MORE.pgn...] [ENGINE_NAME_PREFIX=Arab]
Model: expected score vs anchor A = 1 / (1 + 10^((R_A - R) / 400)); R is the maximum-likelihood fit over all
games, draws as half a win and half a loss. 95% range: profile likelihood (log-likelihood within 1.92 of max).
The anchors' own CCRL error bars (about ±15-25) are not included.
"""
import math, re, sys

ANCHORS = {"Stash 17.0": 2298, "Stash 20.0.1": 2509, "Stash 21.0": 2714, "Stash 25.0": 2937, "Stash 27.0": 3057, "Stash 29.0": 3137}
path = sys.argv[1]; me = sys.argv[2] if len(sys.argv) > 2 else "Arab"
txt = "\n".join(open(p, encoding="utf-8", errors="replace").read() for p in path.split(","))
res = {}
for w, b, r in re.findall(r'\[White "([^"]+)"\]\s*\[Black "([^"]+)"\]\s*\[Result "([^"]+)"\]', txt):
    if r not in ("1-0", "0-1", "1/2-1/2"): continue
    if w.startswith(me): opp, s = b, {"1-0": 1, "0-1": 0}.get(r, .5)
    elif b.startswith(me): opp, s = w, {"0-1": 1, "1-0": 0}.get(r, .5)
    else: continue
    d = res.setdefault(opp, [0, 0, 0]); d[0 if s == 1 else 1 if s == .5 else 2] += 1
data = [(ANCHORS[o], v) for o, v in res.items() if o in ANCHORS]
def ll(R):
    t = 0
    for a, (w, d, l) in data:
        p = min(max(1 / (1 + 10 ** ((a - R) / 400)), 1e-9), 1 - 1e-9)
        t += (w + d / 2) * math.log(p) + (l + d / 2) * math.log(1 - p)
    return t
for o, (w, d, l) in sorted(res.items(), key=lambda x: ANCHORS.get(x[0], 0)):
    n = w + d + l; s = (w + d / 2) / n
    perf = ANCHORS.get(o, 0) + (-400 * math.log10(1 / s - 1) if 0 < s < 1 else float("nan"))
    print(f"vs {o} (CCRL Blitz {ANCHORS.get(o, '?')}): {n} games, W {w} D {d} L {l}, score {s:.1%}, performance {perf:.0f}")
grid = [x / 2 for x in range(2 * 1500, 2 * 3800)]
v = [ll(r) for r in grid]; i = max(range(len(grid)), key=v.__getitem__)
ins = [grid[k] for k in range(len(grid)) if v[k] >= v[i] - 1.92]
print(f"Total {sum(sum(x[1]) for x in data)} games. CCRL Blitz-scale estimate: {grid[i]:.0f} (95% range {min(ins):.0f} to {max(ins):.0f})")
