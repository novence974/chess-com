//! arab-datagen: self-play training data for our NNUE, from this engine only.
//!
//! Each game starts from `--plies` random legal moves, then both sides search `--nodes` nodes per
//! move. Positions are recorded when the side to move is not in check, the chosen move is quiet and
//! the score is not a mate score. Every record gets the game's final result.
//!
//! Usage: arab-datagen --out FILE [--games N] [--nodes N] [--threads T] [--plies P] [--seed S]

use arab_engine::bitboard::{init, Rng};
use arab_engine::nnue::{pack, RECORD};
use arab_engine::position::{Position, WHITE};
use arab_engine::search::{Limits, Searcher, MATE_BOUND};
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut games, mut nodes, mut threads, mut plies, mut seed) = (1000usize, 5000u64, 4usize, 8usize, 1u64);
    let mut out: Option<String> = None;
    let mut i = 1;
    while i < args.len() {
        let next = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--games" => games = next.parse().unwrap_or(games),
            "--nodes" => nodes = next.parse().unwrap_or(nodes),
            "--threads" => threads = next.parse().unwrap_or(threads),
            "--plies" => plies = next.parse().unwrap_or(plies),
            "--seed" => seed = next.parse().unwrap_or(seed),
            "--out" => out = Some(next),
            _ => { eprintln!("unknown argument {}", args[i]); std::process::exit(2); }
        }
        i += 2;
    }
    let Some(out) = out else { eprintln!("--out FILE is required"); std::process::exit(2); };
    init();
    let file = Arc::new(Mutex::new(std::io::BufWriter::new(std::fs::File::create(&out).expect("create output"))));
    let done = Arc::new(AtomicUsize::new(0));
    let positions = Arc::new(AtomicUsize::new(0));
    let start = std::time::Instant::now();
    let handles: Vec<_> = (0..threads).map(|t| {
        let (file, done, positions) = (file.clone(), done.clone(), positions.clone());
        std::thread::spawn(move || {
            let mut rng = Rng::new((seed * 1000 + t as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let mut s = Searcher::new(16);
            s.silent = true;
            loop {
                let g = done.fetch_add(1, Ordering::Relaxed);
                if g >= games { break; }
                let p = plies + (rng.next() % 2) as usize;
                let recs = play_game(&mut s, &mut rng, nodes, p);
                positions.fetch_add(recs.len(), Ordering::Relaxed);
                let mut f = file.lock().unwrap();
                for r in &recs { f.write_all(r).expect("write"); }
                if (g + 1) % 200 == 0 {
                    eprintln!("games {} positions {} {:.0}s", g + 1, positions.load(Ordering::Relaxed), start.elapsed().as_secs_f64());
                }
            }
        })
    }).collect();
    for h in handles { h.join().unwrap(); }
    file.lock().unwrap().flush().unwrap();
    eprintln!("done: {} games, {} positions, {:.0}s", games, positions.load(Ordering::Relaxed), start.elapsed().as_secs_f64());
}

fn play_game(s: &mut Searcher, rng: &mut Rng, nodes: u64, plies: usize) -> Vec<[u8; RECORD]> {
    let mut pos = Position::startpos();
    for _ in 0..plies {
        let moves = pos.legal_moves();
        if moves.is_empty() { return vec![]; }
        pos.make_move(moves[(rng.next() % moves.len() as u64) as usize]);
    }
    s.new_game();
    let mut hashes = vec![pos.hash];
    let mut pending: Vec<(Position, i16)> = Vec::new();
    let mut win_plies = 0;
    let mut draw_plies = 0;
    let result: u8 = loop {
        let legal = pos.legal_moves();
        if legal.is_empty() {
            break if pos.in_check() { if pos.side == WHITE { 0 } else { 2 } } else { 1 };
        }
        if pos.halfmove >= 100 || pos.insufficient_material() || hashes.len() > 600 { break 1; }
        let reps = hashes.iter().rev().step_by(2).skip(1).take(pos.halfmove as usize / 2 + 1).filter(|&&h| h == pos.hash).count();
        if reps >= 2 { break 1; }
        s.game_hashes = hashes.clone();
        let r = s.search(&pos, &Limits { nodes: Some(nodes), multipv: 1, ..Default::default() }, &mut |_| {});
        let Some(line) = r.lines.first() else { break 1; };
        let score = line.score;
        let white = if pos.side == WHITE { score } else { -score };
        // Adjudication.
        if score.abs() >= 2000 { win_plies += 1; } else { win_plies = 0; }
        if win_plies >= 6 { break if white > 0 { 2 } else { 0 }; }
        if score.abs() <= 8 && hashes.len() > 120 { draw_plies += 1; } else { draw_plies = 0; }
        if draw_plies >= 16 { break 1; }
        if !pos.in_check() && r.best.is_quiet() && score.abs() < MATE_BOUND {
            pending.push((pos, white.clamp(-3000, 3000) as i16));
        }
        pos.make_move(r.best);
        hashes.push(pos.hash);
    };
    pending.iter().map(|(p, sc)| pack(p, *sc, result)).collect()
}
