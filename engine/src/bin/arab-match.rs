//! arab-match: play two UCI engines against each other and report the Elo difference.
//!
//! Every opening is played twice with colours swapped. The Elo estimate comes with a 95% error
//! margin, and an SPRT log-likelihood ratio (H0: elo0, H1: elo1) for accepting or rejecting a patch.
//!
//! Usage:
//!   arab-match --engine CMD --engine CMD [--games N] [--tc BASE+INC (seconds)] [--nodes N]
//!              [--concurrency N] [--sprt ELO0 ELO1]
//!
//! For an absolute rating, run a gauntlet against engines with published CCRL ratings and
//! offset the result by their rating.

use arab_engine::movegen::{generate, GenType};
use arab_engine::moves::MoveList;
use arab_engine::position::Position;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Balanced openings (a few moves into common lines), played from both sides.
const OPENINGS: &[&str] = &[
    "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
    "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    "rnbqkbnr/pppp1ppp/4p3/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2",
    "rnbqkbnr/pp1ppppp/2p5/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2",
    "rnbqkb1r/pppppppp/5n2/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq - 0 2",
    "rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR b KQkq - 0 2",
    "rnbqkb1r/pppp1ppp/4pn2/8/2PP4/2N5/PP2PPPP/R1BQKBNR b KQkq - 1 3",
    "rnbqkb1r/pppppp1p/5np1/8/2PP4/2N5/PP2PPPP/R1BQKBNR b KQkq - 1 3",
    "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    "rnbqkbnr/pp2pppp/3p4/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3",
    "r1bqkbnr/pp1ppppp/2n5/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
    "rnbqkbnr/pp2pppp/2p5/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3",
    "rnbqkbnr/ppp2ppp/4p3/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3",
    "rnbqkbnr/ppp1pppp/8/3p4/3P4/5N2/PPP1PPPP/RNBQKB1R b KQkq - 1 2",
    "rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b KQkq - 0 1",
    "rnbqkbnr/pppppp1p/6p1/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2",
    "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    "rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2",
    "rnbqkbnr/pppp1ppp/8/4p3/2P5/8/PP1PPPPP/RNBQKBNR w KQkq - 0 2",
    "rnbqkbnr/ppp1pppp/3p4/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2",
    "rnbqk2r/ppppbppp/4pn2/8/2PP4/5N2/PP2PPPP/RNBQKB1R w KQkq - 2 4",
    "r1bqkb1r/pppp1ppp/2n2n2/4p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq - 4 4",
    "rnbqkb1r/pp2pppp/3p1n2/8/3NP3/8/PPP2PPP/RNBQKB1R w KQkq - 1 5",
];

struct Engine { child: Child, stdin: ChildStdin, out: BufReader<ChildStdout> }

impl Engine {
    fn start(cmd: &str) -> Engine {
        let mut parts = cmd.split_whitespace();
        let prog = parts.next().expect("empty engine command");
        let mut child = Command::new(prog).args(parts).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().unwrap_or_else(|e| panic!("cannot start {cmd}: {e}"));
        let stdin = child.stdin.take().unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        let mut e = Engine { child, stdin, out };
        e.send("uci"); e.wait_for("uciok");
        e.send("setoption name Hash value 16");
        e.send("isready"); e.wait_for("readyok");
        e
    }
    fn send(&mut self, s: &str) { let _ = writeln!(self.stdin, "{s}"); let _ = self.stdin.flush(); }
    fn wait_for(&mut self, prefix: &str) -> String {
        let mut line = String::new();
        loop {
            line.clear();
            if self.out.read_line(&mut line).unwrap_or(0) == 0 { return String::new(); }
            if line.starts_with(prefix) { return line.trim().to_string(); }
        }
    }
}
impl Drop for Engine { fn drop(&mut self) { self.send("quit"); let _ = self.child.wait(); } }

#[derive(Clone, Copy)]
struct Tc { base_ms: f64, inc_ms: f64, nodes: Option<u64> }

/// Play one game. Returns the result from White's point of view: 1.0, 0.5 or 0.0.
fn play(white: &mut Engine, black: &mut Engine, fen: &str, tc: Tc) -> f64 {
    let mut pos = Position::from_fen(fen).unwrap();
    let mut moves: Vec<String> = Vec::new();
    let mut hashes = vec![pos.hash];
    let mut clock = [tc.base_ms, tc.base_ms];
    for e in [&mut *white, &mut *black] { e.send("ucinewgame"); e.send("isready"); e.wait_for("readyok"); }
    loop {
        let mut list = MoveList::new();
        generate(&pos, &mut list, GenType::All);
        let has_legal = list.iter().any(|m| pos.is_legal(m));
        if !has_legal { return if pos.in_check() { if pos.side == 0 { 0.0 } else { 1.0 } } else { 0.5 }; }
        if pos.halfmove >= 100 || pos.insufficient_material() { return 0.5; }
        if hashes.iter().filter(|&&h| h == pos.hash).count() >= 3 { return 0.5; }
        if moves.len() > 600 { return 0.5; }

        let side = pos.side;
        let eng = if side == 0 { &mut *white } else { &mut *black };
        eng.send(&format!("position fen {fen} moves {}", moves.join(" ")));
        let go = match tc.nodes {
            Some(n) => format!("go nodes {n}"),
            None => format!("go wtime {} btime {} winc {} binc {}", clock[0] as u64, clock[1] as u64, tc.inc_ms as u64, tc.inc_ms as u64),
        };
        let t0 = Instant::now();
        eng.send(&go);
        let line = eng.wait_for("bestmove");
        let used = t0.elapsed().as_secs_f64() * 1000.0;
        if tc.nodes.is_none() {
            clock[side] -= used;
            if clock[side] < 0.0 { return if side == 0 { 0.0 } else { 1.0 }; } // lost on time
            clock[side] += tc.inc_ms;
        }
        let mv = line.split_whitespace().nth(1).unwrap_or("");
        let Some(m) = pos.parse_uci(mv) else { return if side == 0 { 0.0 } else { 1.0 }; }; // illegal move loses
        pos.make_move(m);
        hashes.push(pos.hash);
        moves.push(mv.to_string());
    }
}

fn elo_from_score(p: f64) -> f64 { -400.0 * (1.0 / p.clamp(1e-6, 1.0 - 1e-6) - 1.0).log10() }

/// Elo estimate and 95% margin from W/D/L.
fn elo_margin(w: f64, d: f64, l: f64) -> (f64, f64) {
    let n = w + d + l;
    if n == 0.0 { return (0.0, 0.0); }
    let p = (w + d * 0.5) / n;
    let var = (w * (1.0 - p).powi(2) + d * (0.5 - p).powi(2) + l * (0.0 - p).powi(2)) / n;
    let se = (var / n).sqrt();
    (elo_from_score(p), (elo_from_score(p + 1.96 * se) - elo_from_score(p - 1.96 * se)) / 2.0)
}

/// Trinomial GSPRT log-likelihood ratio.
fn llr(w: f64, d: f64, l: f64, elo0: f64, elo1: f64) -> f64 {
    let n = w + d + l;
    if w == 0.0 || l == 0.0 || n == 0.0 { return 0.0; }
    let (pw, pd) = (w / n, d / n);
    let draw_elo = 200.0 * ((1.0 - 1.0 / pw.max(1e-9)) * (1.0 - 1.0 / (l / n).max(1e-9))).abs().sqrt().log10().max(0.01);
    let probs = |elo: f64| {
        let pw = 1.0 / (1.0 + 10f64.powf((-elo + draw_elo) / 400.0));
        let pl = 1.0 / (1.0 + 10f64.powf((elo + draw_elo) / 400.0));
        (pw, 1.0 - pw - pl, pl)
    };
    let (w0, d0, l0) = probs(elo0);
    let (w1, d1, l1) = probs(elo1);
    let _ = pd;
    w * (w1 / w0).ln() + d * (d1 / d0).ln() + l * (l1 / l0).ln()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut engines = Vec::new();
    let mut games = 100usize;
    let mut tc = Tc { base_ms: 10_000.0, inc_ms: 100.0, nodes: None };
    let mut conc = 1usize;
    let mut sprt: Option<(f64, f64)> = None;
    let mut i = 1;
    while i < args.len() {
        let next = |i: usize| args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--engine" => engines.push(next(i)),
            "--games" => games = next(i).parse().unwrap_or(100),
            "--tc" => {
                let v = next(i);
                let (b, inc) = v.split_once('+').unwrap_or((&v, "0"));
                tc.base_ms = b.parse::<f64>().unwrap_or(10.0) * 1000.0;
                tc.inc_ms = inc.parse::<f64>().unwrap_or(0.0) * 1000.0;
            }
            "--nodes" => tc.nodes = next(i).parse().ok(),
            "--concurrency" => conc = next(i).parse().unwrap_or(1),
            "--sprt" => { sprt = Some((next(i).parse().unwrap_or(0.0), args.get(i + 2).and_then(|s| s.parse().ok()).unwrap_or(5.0))); i += 1; }
            _ => { eprintln!("unknown argument {}", args[i]); std::process::exit(2); }
        }
        i += 2;
    }
    if engines.len() != 2 { eprintln!("need exactly two --engine arguments"); std::process::exit(2); }
    arab_engine::bitboard::init();

    let score = Arc::new(Mutex::new((0.0f64, 0.0f64, 0.0f64))); // W D L for engine 1
    let next_game = Arc::new(AtomicUsize::new(0));
    let mut handles = Vec::new();
    for _ in 0..conc {
        let (score, next_game, engines) = (score.clone(), next_game.clone(), engines.clone());
        handles.push(std::thread::spawn(move || {
            let mut a = Engine::start(&engines[0]);
            let mut b = Engine::start(&engines[1]);
            loop {
                let g = next_game.fetch_add(1, Ordering::SeqCst);
                if g >= games { break; }
                let fen = OPENINGS[(g / 2) % OPENINGS.len()];
                let a_white = g % 2 == 0;
                let r = if a_white { play(&mut a, &mut b, fen, tc) } else { 1.0 - play(&mut b, &mut a, fen, tc) };
                let mut s = score.lock().unwrap();
                if r == 1.0 { s.0 += 1.0 } else if r == 0.5 { s.1 += 1.0 } else { s.2 += 1.0 }
                let (elo, m) = elo_margin(s.0, s.1, s.2);
                let mut line = format!("game {:>4}: +{} ={} -{}  elo {:+.1} ± {:.1}", (s.0 + s.1 + s.2) as u64, s.0, s.1, s.2, elo, m);
                if let Some((e0, e1)) = sprt {
                    let v = llr(s.0, s.1, s.2, e0, e1);
                    let (lo, hi) = ((0.05f64 / 0.95).ln(), (0.95f64 / 0.05).ln());
                    line += &format!("  LLR {v:.2} [{lo:.2}, {hi:.2}]");
                    if v >= hi || v <= lo {
                        println!("{line}\nSPRT {}", if v >= hi { "H1 accepted (patch is better)" } else { "H0 accepted (patch is not better)" });
                        std::process::exit(0);
                    }
                }
                println!("{line}");
            }
        }));
    }
    for h in handles { let _ = h.join(); }
}
