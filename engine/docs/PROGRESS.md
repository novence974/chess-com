# Progress

Program: make محرك العرب (Arab Engine, `engine/`) beat Stockfish 19 head-to-head under equal conditions.
The owner's mission brief (phases 0-5, rules, final exam) was given for an engine called Hyperion; the owner
asked to run the same program on محرك العرب in this repository. Rules that apply unchanged: measured results
only, SPRT for every functional change, games ledger, open-source (MIT) code and self-generated data only.

Adaptations for this engine (Rust, not C++):
- "Emscripten WASM build" = the `wasm32-unknown-unknown` build (`npm run engine:wasm`). There is no
  pthreads WASM build because the engine is single-threaded (Lazy SMP is a Phase 4 item).
- "ASan/UBSan" = the `checked` cargo profile (release speed with overflow checks and debug assertions;
  bounds checks are always on in Rust). The only `unsafe` code is the WASM glue in `src/wasm.rs`.
- "TSan with 2+ threads": not applicable until Lazy SMP exists.
- "AVX-512 / NEON bit-identical evals": the evaluation has no SIMD code yet (hand-crafted eval). This gate
  becomes real with NNUE inference in Phase 2. WASM vs native was checked instead: identical bench nodes.

## Phase status

| Phase | Status |
|---|---|
| 0 Verify and harden | **exit criteria met 2026-12-10** (see below) |
| 1 Measurement | partly started: own harness `arab-match` with pentanomial stats and normalised-Elo SPRT; master-vs-master validated at 2+0.02. Blocked: fastchess/cutechess, anchor engines and Stockfish cannot be built or run in this environment (see ENVIRONMENT.md) |
| 1 Measurement (2026-12-11) | Stockfish 19 built from source (`tools/get_stockfish.sh`) and used as a separate-process opponent |
| 2 NNUE | started 2026-12-11: `arab-datagen`, binary format, `arab-train`, incremental inference in search; 7.7M positions; best net (nets/experimental/p4-7.7M.nnue) is -11 ± 33 vs HCE, not embedded |
| 2 NNUE (2026-12-12) | **net embedded (v3)**: nn6, 768x256x2, trained on 17.9M positions (13.4M from the hand-crafted engine, 4.5M from NNUE self-play). v3 vs v2 +69 ± 33 at 10+0.1. WebAssembly build uses SIMD128 |
| 3-5 | not started |

## Phase 0 results (2026-12-10)

- Gates: `cargo test --release` 10/10 (perft on 6 reference positions incl. depth 5 start position, magic tables, eval symmetry); bench 12 = **284233 nodes**, deterministic (1 thread, 16 MB, fixed positions, tables cleared per position).
- No TODO/FIXME/placeholders in `engine/src`.
- WASM: perft on all 6 positions matches; bench 12 = 284233 nodes (identical to native), 1.40 Mnps vs 1.87 Mnps native.
- Go modes (`tools/uci_modes.py`): depth, nodes (no overshoot), movetime, wtime/btime/winc/binc, low clock, movestogo, 30 ms panic, infinite+stop, ponder+ponderhit, ponder+stop, mate-while-pondering waits: all pass. `go ponder`/`ponderhit` were added this session.
- 2000 self-play games at 2+0.02, concurrency 3: **0 time losses, 0 illegal moves, 0 crashes/disconnects**; result +0.2 ± 6.8 Elo (master vs master, harness sanity). Log and PGN: `results/phase0/`.
- 300 games, `checked` build vs release at 2+0.02: 0 abnormal ends, no overflow/assertion panics.

## Next step

- (2026-12-12) v3.0.0: engine/net versions and net fingerprint; SEE and the sliding-attack table search rewritten in our own form (swap-list SEE; multiplier search with fixed-popcount candidates). perft unchanged, bench unchanged at 448610 nodes.

- (2026-12-12) Development paused at v3 by the owner. Next levers, in order: more NNUE self-play data (20-50M positions, about 3M per hour on this machine), output buckets by material, a wider first layer (512) once data allows. Search ideas ProbCut, TT buckets and non-pawn correction measured flat or negative here.

0. (2026-12-11) Grow NNUE data to 15-20M positions (files in the project's engine-data/ folder), retrain, embed once it beats the hand-crafted eval in a 400+ game match.

1. Phase 1: generate a large unbalanced (UHO-style) opening book with the engine itself and a balanced one; add them to `arab-match` runs.
2. Owner decision needed: allow third-party programs (fastchess, anchor engines, Stockfish 19) to run as separate processes in this environment, or provide a machine where they can. Without it, no CCRL-scale rating or Stockfish gap can be measured.
3. Phase 2 can start in parallel (it needs only our own code): `datagen` command, binary format, trainer, first (768→N)x2→1 net.
