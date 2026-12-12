# Ideas (own hypotheses, each with its SPRT result)

| # | Area | Hypothesis | Status | Result |
|---|---|---|---|---|
| 1 | Time | Spend pondering time as free time and start the clock at ponderhit | merged (non-functional for bench) | not measured |
| 2 | Search | Continuation history (1 and 2 plies) for quiet ordering and LMR | merged in v1 | v1 bundle: +40.4 ± 19.5 (302 games) |
| 3 | Search | Singular extension (depth >= 8, margin 2*depth), multi-cut, negative extension | merged in v1 | in v1 bundle |
| 4 | Eval | Pawn-structure correction history on static eval | merged in v1 | in v1 bundle |
| 5 | Time | Use more of the clock (movestogo 25, 0.8 inc, soft stop at 0.75) | merged in v1 | in v1 bundle |
| 6 | Eval | PST corrections fitted on self-play (arab-tune-pst, K fitted first, L2) | merged in v2 | +27.0 ± 17.2 (400 games) |
| 7 | Eval | Own NNUE 768x256x2 (CReLU) trained by arab-train on self-play | **adopted in v3 (2026-12-12)** | -89 (1.4M pos), -70 (2.3M), -35 (6.2M), -11 ± 33 (7.7M): improving with data; next: 15-20M positions, then retrain on NNUE self-play |
| 8 | Search | ProbCut (margin 200, 50 less when improving, depth >= 5, verify with qsearch then depth-4) | rejected | -9.9 ± 19.1 (316 games, 4+0.04) |
| 9 | TT | 4-entry buckets, replace lowest depth - 8*age | rejected | +0.7 ± 14.9 (470 games, Hash 16) |
| 10 | Eval | Non-pawn correction history (one key per colour) next to the pawn one | rejected | -13.1 ± 23.0 (238 games) |
| 11 | Time | Node-based time use: soft limit x (1.5 - share of root nodes on best move) x 1.25 from depth 6 | merged in v3 | +6.4 ± 14.1 (600 games) |
| 12 | Eval | NNUE: more data (13.4M positions) | merged path | nn5 vs HCE v2: +64.8 ± 29.9 (206 games) |
| 13 | Eval | NNUE: 40 epochs instead of 12 on the same data | rejected | -44.6 ± 39.8 (94 games): lower validation loss, weaker play |
| 14 | Eval | NNUE: add 4.5M positions labelled by nn5 self-play (17.9M total) | merged in v3 (nn6) | +24.9 ± 14.8 vs nn5 (600 games) |
