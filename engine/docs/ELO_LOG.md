# Elo log

Only games run by us. Format: date, test, TC, games, W/D/L, pentanomial, Elo ± 95%, LLR (SPRT only), log.

| Date | Test | TC | Games | W/D/L | Pentanomial [0,½,1,1½,2] | Elo ± 95% | LLR | Log |
|---|---|---|---|---|---|---|---|---|
| 2026-12-10 | master vs master (harness sanity, Phase 0 exit) | 2+0.02 | 2000 | 207/1587/206 | 7/164/661/157/11 | +0.2 ± 6.8 | - | results/phase0/selfplay-2000.log |
| 2026-12-10 | checked build vs release (runtime checks) | 2+0.02 | 300 | 25/242/33 | 0/31/99/17/3 | -9.3 ± 17.5 | - | results/phase0/checked-300.log |
| 2026-12-11 | vs Stockfish 16, UCI_LimitStrength, UCI_Elo 2000 (stopped early) | 10+0.1 | 26 | 20/5/1 | 0/0/1/5/7 | +323 ± 149 | - | results/sf16/vs-sf16-elo2000-partial26.log |
| 2026-12-11 | vs Stockfish 16, UCI_LimitStrength, UCI_Elo 2600 (stopped early) | 10+0.1 | 54 | 26/10/18 | 2/5/10/3/7 | +52 ± 85 | - | results/sf16/vs-sf16-elo2600.log |
| 2026-12-11 | vs Stockfish 19, UCI_LimitStrength, UCI_Elo 2400 | 10+0.1 | 30 | 22/7/1 | 0/0/3/3/9 | +301 ± 163 | - | results/sf19/vs-sf19-elo2400-s1.log |
| 2026-12-11 | vs Stockfish 19, UCI_LimitStrength, UCI_Elo 2700 | 10+0.1 | 40 | 18/8/14 | 1/3/11/1/4 | +35 ± 85 | - | results/sf19/vs-sf19-elo2700-s1.log |
| 2026-12-11 | vs Stockfish 19, UCI_LimitStrength, UCI_Elo 3000 | 10+0.1 | 40 | 2/14/24 | 8/7/4/1/0 | -215 ± 102 | - | results/sf19/vs-sf19-elo3000-s1.log |
| 2026-12-11 | v1 (continuation history, singular extensions, pawn correction history, time use) vs previous master | 5+0.05 | 302 | 58/221/23 | 0/18/85/43/5 | +40.4 ± 19.5 | 0.99 (stopped, [0,5]) | results/dev/v1-vs-base.log |
| 2026-12-11 | v2 (PST corrections from arab-tune-pst) vs v1 | 5+0.05 | 400 | 70/291/39 | 2/25/119/48/6 | +27.0 ± 17.2 | - | results/dev/v2-vs-v1.log |
| 2026-12-11 | NNUE 768x256x2 on 1.4M positions vs v1 | 4+0.04 | 60 | 6/33/21 | 2/15/9/4/0 | -88.7 ± 54.0 | - | results/dev/nnp1-vs-v1.log |
| 2026-12-11 | NNUE on 2.3M positions vs v1 | 4+0.04 | 60 | 9/30/21 | 4/11/10/3/2 | -70.4 ± 69.1 | - | results/dev/nnp2-vs-v1.log |
| 2026-12-11 | NNUE on 6.2M positions vs v2 | 4+0.04 | 60 | 13/28/19 | 1/10/14/4/1 | -34.9 ± 52.7 | - | results/dev/nnp3-vs-v2.log |
| 2026-12-11 | NNUE on 7.7M positions vs v2 (not adopted) | 4+0.04 | 160 | 33/89/38 | 4/20/33/23/0 | -10.9 ± 32.7 | - | results/dev/nnp4-vs-v2.log |
| 2026-12-11 | v2 vs Stockfish 19, UCI_Elo 2700 | 10+0.1 | 120 | 63/34/23 | 1/5/20/21/13 | +120.4 ± 47.9 | - | results/sf19/v2-vs-sf19-elo2700.log |
| 2026-12-11 | v2 vs Stockfish 19, UCI_Elo 2850 | 10+0.1 | 120 | 29/38/53 | 12/16/21/6/5 | -70.4 ± 53.5 | - | results/sf19/v2-vs-sf19-elo2850.log |
| 2026-12-11 | v2 vs Stockfish 19, UCI_Elo 3000 | 10+0.1 | 120 | 6/42/72 | 21/27/9/3/0 | -214.8 ± 53.1 | - | results/sf19/v2-vs-sf19-elo3000.log |
| 2026-12-12 | ProbCut (margin 200, depth >= 5) vs v2 (dropped) | 4+0.04 | 316 | 37/233/46 | 4/31/94/28/1 | -9.9 ± 19.1 | -0.29 (stopped, [0,5]) | results/dev/v3dev-probcut-vs-v2.log |
| 2026-12-12 | 4-way TT buckets vs v2, Hash 16 (dropped) | 4+0.04 | 470 | 64/343/63 | 2/46/136/51/0 | +0.7 ± 14.9 | stopped, [0,5] | results/dev/v3dev-ttbuckets-vs-v2.log |
| 2026-12-12 | Non-pawn correction history vs v2 (dropped) | 4+0.04 | 238 | 28/173/37 | 2/30/63/23/1 | -13.1 ± 23.0 | stopped, [0,5] | results/dev/v3dev-npcorr-vs-v2.log |
| 2026-12-12 | Node-based time use vs v2 (kept) | 4+0.04 | 600 | 91/429/80 | 5/51/178/60/6 | +6.4 ± 14.1 | 0.22, [0,5] | results/dev/v3dev-nodetm-vs-v2.log |
| 2026-12-12 | NNUE nn5 (13.4M positions, 12 epochs) vs v2 hand-crafted eval | 4+0.04 | 206 | 65/114/27 | 2/11/46/35/9 | +64.8 ± 29.9 | - | results/dev/nn5-13.4M-vs-v2.log |
| 2026-12-12 | nn5 data, 40 epochs vs nn5 (not adopted) | 4+0.04 | 94 | 15/52/27 | 1/18/21/6/1 | -44.6 ± 39.8 | - | results/dev/nn5-40ep-vs-nn5.log |
| 2026-12-12 | NNUE nn6 (17.9M positions, 4.5M of them from nn5 self-play) vs nn5 | 4+0.04 | 600 | 120/403/77 | 2/51/158/80/9 | +24.9 ± 14.8 | - | results/dev/nn6-17.9M-vs-nn5.log |
| 2026-12-12 | nn5 + node time vs Stockfish 19, UCI_Elo 2850 | 10+0.1 | 120 | 43/31/46 | 8/11/22/14/5 | -8.7 ± 50.1 | - | results/sf19/nn5-vs-sf19-elo2850.log |
| 2026-12-12 | nn5 + node time vs Stockfish 19, UCI_Elo 3000 | 10+0.1 | 120 | 17/22/81 | 26/17/12/5/0 | -206.7 ± 61.4 | - | results/sf19/nn5-vs-sf19-elo3000.log |
| 2026-12-12 | v3 (nn6 embedded + node time) vs v2, stopped at the owner's request | 10+0.1 | 142 | 45/80/17 | 0/10/26/32/3 | +69.4 ± 32.8 | - | results/dev/v3-vs-v2-10s.log |
| 2026-12-12 | v3 vs Stockfish 19, UCI_Elo 2850 | 10+0.1 | 120 | 38/35/47 | 5/19/22/8/6 | -26.1 ± 47.9 | - | results/sf19/v3-vs-sf19-elo2850.log |
| 2026-12-12 | v3 vs Stockfish 19, UCI_Elo 3000 | 10+0.1 | 120 | 9/39/72 | 19/28/10/3/0 | -202.6 ± 50.7 | - | results/sf19/v3-vs-sf19-elo3000.log |
| 2026-12-12 | v3 rating run (tools/sf19_rating.sh), Stockfish 19 UCI_Elo 2800 | 10+0.1 | 66 | 26/17/23 | 3/6/15/3/6 | +15.8 ± 70.1 | - | results/sf19/rating-2026-12-12-elo2800.log |
| 2026-12-12 | v3 rating run, Stockfish 19 UCI_Elo 2850 | 10+0.1 | 68 | 26/18/24 | 3/5/16/7/3 | +10.2 ± 60.6 | - | results/sf19/rating-2026-12-12-elo2850.log |
| 2026-12-12 | v3 rating run, Stockfish 19 UCI_Elo 2900 | 10+0.1 | 66 | 14/24/28 | 4/12/11/6/0 | -74.8 ± 57.8 | - | results/sf19/rating-2026-12-12-elo2900.log |

Stockfish 19 runs: built from tag sf_19 with `tools/get_stockfish.sh` (ARCH=x86-64-avx2, net nn-1a298aa575a0.nnue), separate process, Threads=1, Hash=16, concurrency 2, seed 1, PGNs next to each log.

Opening book for the Stockfish runs: books/rand8-d8-80cp.epd (2000 positions: 8 random plies, kept when our depth-8 score is within 80 cp).

v2 against Stockfish 19 crosses 50% between UCI_Elo 2700 (+120) and 2850 (-70), roughly 2790 by linear interpolation, up from roughly 2730-2750 before the v1/v2 changes. Same caveats as below.

Absolute rating (CCRL scale): **not measured**. The Stockfish UCI_Elo runs (16 and 19) are only an indication. Against Stockfish 19 the crossover sits between UCI_Elo 2700 (+35) and 3000 (-215), roughly around 2700-2750 on Stockfish's own UCI_Elo scale. Note that Stockfish calibrates UCI_Elo at 60+0.6, not at 10+0.1, and the error bars are wide. Gap to full-strength Stockfish 19: **not measured**.


Combined fit (tools/sf19_rating.py, one logistic over all levels, 95% profile-likelihood range), Stockfish 19 UCI_Elo scale at 10+0.1:
v2 (2700/2850/3000, 360 games) **2796 (2757-2834)**; v3 (2850/3000, 240 games) **2812 (2765-2859)**.
Self-play says v3 is about +70 over v2, but against Stockfish's limited levels the gain shows up mostly at 2850 and
not at 3000 (both versions score about 23% there), so the Stockfish scale moves much less than self-play.

**v3 rating run (200 games, 2800/2850/2900, concurrency 3, no other load): 2834 (95% range 2786-2882)** on Stockfish 19's
UCI_Elo scale at 10+0.1. All 440 v3 games against Stockfish 19 together: 2823 (2790-2856). Repeat with
`engine/tools/sf19_rating.sh 3 2800:66 2850:68 2900:66`. This is not a CCRL or FIDE rating.

## CCRL-anchored gauntlet (2026-12-12, cutechess-cli)

v3 vs Stash versions at full strength (built from source with -O3, POPCNT, PEXT; bench 2.4-2.8 Mnps vs our 1.14 Mnps),
8moves_v3 balanced book, each opening twice with colours swapped, 10+0.1, 1 thread and Hash 16 each, concurrency 3.
Command: `engine/tools/ccrl_gauntlet.sh`; fit: `engine/tools/ccrl_rating.py`. Anchors are CCRL Blitz (2'+1") ratings.

| Opponent | CCRL Blitz | Games | W/D/L (v3) | Score | Performance |
|---|---|---|---|---|---|
| Stash 17.0 | 2298 | 130 | 106/24/0 | 90.8% | 2695 |
| Stash 20.0.1 | 2509 | 130 | 99/31/0 | 88.1% | 2856 |
| Stash 21.0 | 2714 | 130 | 96/31/3 | 85.8% | 3026 |
| Stash 25.0 | 2937 | 130 | 58/59/13 | 67.3% | 3062 |
| Stash 27.0 | 3057 | 100 | 24/57/19 | 52.5% | 3074 |
| Stash 29.0 | 3137 | 100 | 25/51/24 | 50.5% | 3140 |

Fits: first 520 games (Stash 17-25) **2986 (2944-3031)**; Stash 27 and 29 only (scores near 50%, the most reliable) **3108 (3060-3156)**;
all 720 games **3043 (3010-3077)**. v3 had no time losses; Stash lost 4 games on time or by stalling and drew 1 on timeout
(removing them does not move the fit). Performance rises with the opponent's rating, so a single logistic does not fit perfectly:
old Stash versions lose more at 10+0.1 than CCRL's 2'+1" suggests. Read the result as roughly **3050-3100 on the CCRL Blitz
scale at bullet speed**, not as a CCRL list entry. Logs/PGNs: results/ccrl/.

