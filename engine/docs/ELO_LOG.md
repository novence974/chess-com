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

Stockfish 19 runs: built from tag sf_19 with `tools/get_stockfish.sh` (ARCH=x86-64-avx2, net nn-1a298aa575a0.nnue), separate process, Threads=1, Hash=16, concurrency 2, seed 1, PGNs next to each log.

Opening book for the Stockfish runs: books/rand8-d8-80cp.epd (2000 positions: 8 random plies, kept when our depth-8 score is within 80 cp).

v2 against Stockfish 19 crosses 50% between UCI_Elo 2700 (+120) and 2850 (-70), roughly 2790 by linear interpolation, up from roughly 2730-2750 before the v1/v2 changes. Same caveats as below.

Absolute rating (CCRL scale): **not measured**. The Stockfish UCI_Elo runs (16 and 19) are only an indication. Against Stockfish 19 the crossover sits between UCI_Elo 2700 (+35) and 3000 (-215), roughly around 2700-2750 on Stockfish's own UCI_Elo scale. Note that Stockfish calibrates UCI_Elo at 60+0.6, not at 10+0.1, and the error bars are wide. Gap to full-strength Stockfish 19: **not measured**.
