# Dependencies and licenses

محرك العرب (Arab Engine) is open source under the MIT License (Copyright (c) 2026 novence974; see `../../LICENSE`). It is written from scratch; no code, tables, data or networks from any other engine.

| Component | Use | License |
|---|---|---|
| Rust standard library | compiled into the engine | MIT / Apache-2.0 |
| (no crates) | `Cargo.lock` has no third-party crates | - |

Tools that only run as separate processes (never linked):

| Tool | Version | Use | License |
|---|---|---|---|
| Stockfish | 16 (Ubuntu package 16-1build1) | opponent for rating probes, UCI over pipes | GPL-3.0 |
| Stockfish | 19 (tag sf_19, net nn-1a298aa575a0.nnue, built by tools/get_stockfish.sh into git-ignored third_party/) | opponent for rating probes, separate process over UCI, never linked or committed | GPL-3.0 |

Still to come: Planned: fastchess (MIT) or cutechess-cli (GPL-3.0, separate process only) as harness, Ordo or BayesElo for ratings. Each gets a row here, with version and license, when first used.

Gauntlet opponents and tools (built from source into git-ignored engine/third_party/, run only as separate processes, nothing linked or committed): cutechess-cli (GPL-3.0, github.com/cutechess/cutechess), Stash 17.0/20.0.1/21.0/25.0/27.0/29.0 (GPL-3.0, github.com/mhouppin/stash-bot), 8moves_v3 opening book (github.com/official-stockfish/books).
