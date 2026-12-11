# Dependencies and licenses

محرك العرب (Arab Engine) is proprietary. It is written from scratch; no code, tables, data or networks from any other engine.

| Component | Use | License |
|---|---|---|
| Rust standard library | compiled into the engine | MIT / Apache-2.0 |
| (no crates) | `Cargo.lock` has no third-party crates | - |

Tools that only run as separate processes (never linked):

| Tool | Version | Use | License |
|---|---|---|---|
| Stockfish | 16 (Ubuntu package 16-1build1) | opponent for rating probes, UCI over pipes | GPL-3.0 |

Still to come: Planned: fastchess (MIT) or cutechess-cli (GPL-3.0, separate process only) as harness, Stockfish 19 (GPL-3.0, separate process only) as opponent, Ordo or BayesElo for ratings. Each gets a row here, with version and license, when first used.
