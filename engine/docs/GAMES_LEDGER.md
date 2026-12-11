# Games ledger

Complete games played by محرك العرب, taken from harness logs (never estimated).

| Category | Games | Source |
|---|---|---|
| Validation (Phase 0) | 2300 | results/phase0/selfplay-2000.log (2000), results/phase0/checked-300.log (300) |
| Datagen | 0 | - |
| SPRT | 0 | - |
| SPSA | 0 | - |
| Gauntlet | 0 | - |
| Stockfish matches | 80 | results/sf16/vs-sf16-elo2000-partial26.log (26), results/sf16/vs-sf16-elo2600.log (54); both runs stopped early by a session restart |
| **Total** | **2380** | |

Not counted (no saved log): two 40-game smoke runs on 2026-12-10 while building the harness.

## Measured throughput on this machine (4 cores, concurrency 3)

| Category | Games/day | Measured from |
|---|---|---|
| Self-play 2+0.02 | about 60,000 | 2000 games in 2868 s |
| STC 8+0.08, LTC 40+0.4, datagen | not measured yet | - |

Projection for 10.5 billion games: not computed until datagen throughput is measured (Phase 1 compute plan).
