# Games ledger

Complete games played by محرك العرب, taken from harness logs (never estimated).

| Category | Games | Source |
|---|---|---|
| Validation (Phase 0) | 2300 | results/phase0/selfplay-2000.log (2000), results/phase0/checked-300.log (300) |
| Datagen | 295000 | datagen runs d1 40400, d2 51000, d3 22400 games (last logged counts; each run was stopped between log lines, so a few more games are in the files). 7,704,576 positions; files kept in the project's shared folder engine-data/. 2026-12-12: d4 1600, d5 3400, d6 87600 (hand-crafted eval), d7 23400, d8 41400, d9 23800 (labelled by NNUE nn5/nn6) games, last logged counts; 12,361,984 more positions (files d4-d9 in engine-data/) |
| SPRT / dev matches | 3708 | results/dev/v1-vs-base.log (302), v2-vs-v1.log (400), nnp1-vs-v1.log (60), nnp2-vs-v1.log (60), nnp3-vs-v2.log (60), nnp4-vs-v2.log (160); 2026-12-12: v3dev-probcut (316), v3dev-ttbuckets (470), v3dev-npcorr (238), v3dev-nodetm (600), nn5-13.4M-vs-v2 (206), nn5-40ep-vs-nn5 (94), nn6-17.9M-vs-nn5 (600), v3-vs-v2-10s (142) |
| SPSA | 0 | - |
| Gauntlet | 720 | results/ccrl/gauntlet-2026-12-12-stash17-25.log (520), gauntlet-2026-12-12-stash27-29.log (200), cutechess-cli |
| Stockfish matches | 1230 | results/sf16/vs-sf16-elo2000-partial26.log (26), results/sf16/vs-sf16-elo2600.log (54), both stopped early by a session restart; results/sf19/vs-sf19-elo2400-s1.log (30), results/sf19/vs-sf19-elo2700-s1.log (40), results/sf19/vs-sf19-elo3000-s1.log (40), results/sf19/v2-vs-sf19-elo2700/2850/3000.log (120 each); 2026-12-12: nn5-vs-sf19-elo2850/3000, v3-vs-sf19-elo2850/3000 (120 each), rating-2026-12-12-elo2800/2850/2900 (66/68/66) |
| **Total** | **302,958** | |

Not counted (no saved log): two 40-game smoke runs on 2026-12-10 while building the harness; a 54-game first v1-vs-base run on 2026-12-11 whose log was overwritten by the rerun.

## Measured throughput on this machine (4 cores, concurrency 3)

| Category | Games/day | Measured from |
|---|---|---|
| Self-play 2+0.02 | about 60,000 | 2000 games in 2868 s |
| STC 8+0.08, LTC 40+0.4, datagen | not measured yet | - |

Projection for 10.5 billion games: not computed until datagen throughput is measured (Phase 1 compute plan).
