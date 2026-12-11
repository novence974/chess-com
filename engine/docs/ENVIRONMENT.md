# Environment (probed 2026-12-10)

Session machine: a novence974 Code cloud container (ephemeral: anything not pushed to git is lost).

| Item | Value |
|---|---|
| CPU | Intel Xeon @ 2.30 GHz, 4 physical cores, 1 thread per core |
| ISA | SSE4.2, POPCNT, BMI2, AVX2, AVX-512F (native builds target x86-64-v3, see `.cargo/config.toml`) |
| RAM | 15 GB |
| Disk | per-session allowance, about 59 GB free |
| GPU | none |
| OS | Linux x86_64 |
| Toolchain | rustc 1.97.0, cargo 1.97.0, wasm32-unknown-unknown target; Node 22.23; Python 3; g++, clang, cmake |
| Not installed | Emscripten (not needed: Rust builds WebAssembly directly), Intel SDE, qemu-aarch64 |

## Network and policy limits that shape the program

- GitHub, npm and crates.io are reachable through the session proxy; other hosts may be blocked (the deployed site was).
- **Building or running third-party programs downloaded from the internet (fastchess, cutechess-cli, Stockfish, anchor engines) was refused by the session's safety policy.** Until the owner allows it (a permission rule for Bash in novence974 Code settings) or the work runs on the owner's own machines, the only harness is our own `arab-match`, and no absolute (CCRL-scale) rating or Stockfish match can be measured here.
- 4 cores: concurrency 3 for matches (physical cores - 1).
