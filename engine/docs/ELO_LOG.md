# Elo log

Only games run by us. Format: date, test, TC, games, W/D/L, pentanomial, Elo ± 95%, LLR (SPRT only), log.

| Date | Test | TC | Games | W/D/L | Pentanomial [0,½,1,1½,2] | Elo ± 95% | LLR | Log |
|---|---|---|---|---|---|---|---|---|
| 2026-12-10 | master vs master (harness sanity, Phase 0 exit) | 2+0.02 | 2000 | 207/1587/206 | 7/164/661/157/11 | +0.2 ± 6.8 | - | results/phase0/selfplay-2000.log |
| 2026-12-10 | checked build vs release (runtime checks) | 2+0.02 | 300 | 25/242/33 | 0/31/99/17/3 | -9.3 ± 17.5 | - | results/phase0/checked-300.log |
| 2026-12-11 | vs Stockfish 16, UCI_LimitStrength, UCI_Elo 2000 (stopped early) | 10+0.1 | 26 | 20/5/1 | 0/0/1/5/7 | +323 ± 149 | - | results/sf16/vs-sf16-elo2000-partial26.log |
| 2026-12-11 | vs Stockfish 16, UCI_LimitStrength, UCI_Elo 2600 (stopped early) | 10+0.1 | 54 | 26/10/18 | 2/5/10/3/7 | +52 ± 85 | - | results/sf16/vs-sf16-elo2600.log |

Opening book for the Stockfish runs: books/rand8-d8-80cp.epd (2000 positions: 8 random plies, kept when our depth-8 score is within 80 cp).

Absolute rating (CCRL scale): **not measured**. The Stockfish 16 UCI_Elo runs are only an indication: Stockfish calibrates UCI_Elo at 60+0.6, not at 10+0.1, and the error bars are wide. Gap to full-strength Stockfish 19: **not measured**.
