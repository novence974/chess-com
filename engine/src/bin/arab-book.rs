//! arab-book: generate a balanced opening book from our own engine.
//!
//! Plays `--plies` uniformly random legal moves from the start position, searches the result
//! to `--depth`, and keeps it when the score is within `--maxcp` centipawns of equal. Positions
//! are de-duplicated by hash. Output: one FEN per line.
//!
//! Usage:
//!   arab-book --out FILE [--count N] [--plies P] [--depth D] [--maxcp C] [--seed S]

use arab_engine::bitboard::{init, Rng};
use arab_engine::position::Position;
use arab_engine::search::{Limits, Searcher};
use std::collections::HashSet;
use std::io::Write;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut count, mut plies, mut depth, mut maxcp, mut seed) = (1000usize, 8usize, 8i32, 80i32, 1u64);
    let mut out: Option<String> = None;
    let mut i = 1;
    while i < args.len() {
        let next = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--count" => count = next.parse().unwrap_or(count),
            "--plies" => plies = next.parse().unwrap_or(plies),
            "--depth" => depth = next.parse().unwrap_or(depth),
            "--maxcp" => maxcp = next.parse().unwrap_or(maxcp),
            "--seed" => seed = next.parse().unwrap_or(seed),
            "--out" => out = Some(next),
            _ => { eprintln!("unknown argument {}", args[i]); std::process::exit(2); }
        }
        i += 2;
    }
    let Some(out) = out else { eprintln!("--out FILE is required"); std::process::exit(2); };
    init();
    let mut rng = Rng::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut searcher = Searcher::new(16);
    searcher.silent = true;
    let mut seen = HashSet::new();
    let mut file = std::fs::File::create(&out).expect("create output");
    let (mut kept, mut tried) = (0usize, 0usize);
    while kept < count {
        tried += 1;
        let mut pos = Position::startpos();
        let mut ok = true;
        for _ in 0..plies {
            let moves = pos.legal_moves();
            if moves.is_empty() { ok = false; break; }
            let m = moves[(rng.next() % moves.len() as u64) as usize];
            pos.make_move(m);
        }
        if !ok || pos.legal_moves().is_empty() || !seen.insert(pos.hash) { continue; }
        searcher.new_game();
        searcher.game_hashes = vec![pos.hash];
        let r = searcher.search(&pos, &Limits { depth: Some(depth), multipv: 1, ..Default::default() }, &mut |_| {});
        let score = r.lines.first().map_or(i32::MAX, |l| l.score);
        if score.abs() > maxcp { continue; }
        writeln!(file, "{}", pos.fen()).expect("write");
        kept += 1;
    }
    eprintln!("kept {kept} of {tried} random positions (plies {plies}, depth {depth}, |score| <= {maxcp})");
}
