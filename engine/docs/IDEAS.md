# Ideas (own hypotheses, each with its SPRT result)

| # | Area | Hypothesis | Status | Result |
|---|---|---|---|---|
| 1 | Time | Spend pondering time as free time and start the clock at ponderhit | merged (non-functional for bench) | not measured |
| 2 | Search | Continuation history (1 and 2 plies) for quiet ordering and LMR | merged in v1 | v1 bundle: +40.4 ± 19.5 (302 games) |
| 3 | Search | Singular extension (depth >= 8, margin 2*depth), multi-cut, negative extension | merged in v1 | in v1 bundle |
| 4 | Eval | Pawn-structure correction history on static eval | merged in v1 | in v1 bundle |
| 5 | Time | Use more of the clock (movestogo 25, 0.8 inc, soft stop at 0.75) | merged in v1 | in v1 bundle |
| 6 | Eval | PST corrections fitted on self-play (arab-tune-pst, K fitted first, L2) | merged in v2 | +27.0 ± 17.2 (400 games) |
| 7 | Eval | Own NNUE 768x256x2 (CReLU) trained by arab-train on self-play | not adopted yet | -89 (1.4M pos), -70 (2.3M), -35 (6.2M), -11 ± 33 (7.7M): improving with data; next: 15-20M positions, then retrain on NNUE self-play |
