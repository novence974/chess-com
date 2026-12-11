//! arab-match: play two UCI engines against each other and report the result.
//!
//! Every opening is played twice with colours swapped (a "pair"). Reports W/D/L, pentanomial
//! pair counts, Elo ± 95%, and a pentanomial SPRT log-likelihood ratio. Counts every abnormal
//! game end (time loss, illegal move, crash/disconnect) separately: they must stay at zero.
//!
//! Usage:
//!   arab-match --engine CMD --engine CMD [--games N] [--tc BASE+INC (seconds)] [--nodes N]
//!              [--concurrency N] [--sprt ELO0 ELO1] [--book FILE] [--pgn FILE] [--seed N]
//!              [--option NAME=VALUE]... [--option1 NAME=VALUE]... [--option2 NAME=VALUE]...
//!
//! --option sets a UCI option on both engines; --option1/--option2 only on the first/second.
//!
//! --book: one FEN/EPD per line; openings are taken in a seeded shuffled order.
//! Without --book a small built-in balanced set is used (smoke tests only).

use arab_engine::movegen::{generate, GenType};
use arab_engine::moves::MoveList;
use arab_engine::position::Position;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const BUILTIN: &[&str] = &[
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

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum End { Normal, TimeLoss, Illegal, Crash }

struct Engine { cmd: String, options: Vec<(String, String)>, child: Child, stdin: ChildStdin, rx: mpsc::Receiver<String> }

impl Engine {
    fn start(cmd: &str, options: &[(String, String)]) -> Engine {
        let mut parts = cmd.split_whitespace();
        let prog = parts.next().expect("empty engine command");
        let mut child = Command::new(prog).args(parts).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().unwrap_or_else(|e| panic!("cannot start {cmd}: {e}"));
        let stdin = child.stdin.take().unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || { for l in out.lines() { let Ok(l) = l else { break }; if tx.send(l).is_err() { break; } } });
        let mut e = Engine { cmd: cmd.to_string(), options: options.to_vec(), child, stdin, rx };
        e.send("uci"); e.wait_for("uciok", Duration::from_secs(10));
        for (k, v) in options { e.send(&format!("setoption name {k} value {v}")); }
        e.send("isready"); e.wait_for("readyok", Duration::from_secs(10));
        e
    }
    fn restart(&mut self) { let (c, o) = (self.cmd.clone(), self.options.clone()); let _ = self.child.kill(); *self = Engine::start(&c, &o); }
    fn send(&mut self, s: &str) { let _ = writeln!(self.stdin, "{s}"); let _ = self.stdin.flush(); }
    /// Next line with the prefix, or None on timeout / engine exit.
    fn wait_for(&mut self, prefix: &str, timeout: Duration) -> Option<String> {
        let end = Instant::now() + timeout;
        loop {
            let left = end.saturating_duration_since(Instant::now());
            match self.rx.recv_timeout(left) {
                Ok(l) if l.starts_with(prefix) => return Some(l.trim().to_string()),
                Ok(_) => continue,
                Err(_) => return None,
            }
        }
    }
}
impl Drop for Engine { fn drop(&mut self) { self.send("quit"); std::thread::sleep(Duration::from_millis(20)); let _ = self.child.kill(); let _ = self.child.wait(); } }

#[derive(Clone, Copy)]
struct Tc { base_ms: f64, inc_ms: f64, nodes: Option<u64> }

struct GameOut { white_score: f64, end: End, loser_is_white: bool, moves: Vec<String>, reason: &'static str }

/// Play one game from a FEN.
fn play(white: &mut Engine, black: &mut Engine, fen: &str, tc: Tc) -> GameOut {
    let mut pos = Position::from_fen(fen).unwrap();
    let mut moves: Vec<String> = Vec::new();
    let mut hashes = vec![pos.hash];
    let mut clock = [tc.base_ms, tc.base_ms];
    for e in [&mut *white, &mut *black] { e.send("ucinewgame"); e.send("isready"); let _ = e.wait_for("readyok", Duration::from_secs(10)); }
    let done = |ws: f64, end: End, lw: bool, mv: Vec<String>, r: &'static str| GameOut { white_score: ws, end, loser_is_white: lw, moves: mv, reason: r };
    loop {
        let mut list = MoveList::new();
        generate(&pos, &mut list, GenType::All);
        if !list.iter().any(|m| pos.is_legal(m)) {
            return if pos.in_check() { done(if pos.side == 0 { 0.0 } else { 1.0 }, End::Normal, pos.side == 0, moves, "checkmate") }
            else { done(0.5, End::Normal, false, moves, "stalemate") };
        }
        if pos.halfmove >= 100 { return done(0.5, End::Normal, false, moves, "fifty moves"); }
        if pos.insufficient_material() { return done(0.5, End::Normal, false, moves, "insufficient material"); }
        if hashes.iter().filter(|&&h| h == pos.hash).count() >= 3 { return done(0.5, End::Normal, false, moves, "repetition"); }
        if moves.len() >= 800 { return done(0.5, End::Normal, false, moves, "move cap"); }

        let side = pos.side;
        let lose = if side == 0 { 0.0 } else { 1.0 };
        let eng = if side == 0 { &mut *white } else { &mut *black };
        eng.send(&if moves.is_empty() { format!("position fen {fen}") } else { format!("position fen {fen} moves {}", moves.join(" ")) });
        let go = match tc.nodes {
            Some(n) => format!("go nodes {n}"),
            None => format!("go wtime {} btime {} winc {} binc {}", clock[0].max(1.0) as u64, clock[1].max(1.0) as u64, tc.inc_ms as u64, tc.inc_ms as u64),
        };
        let t0 = Instant::now();
        eng.send(&go);
        // Generous wait so a hang is reported as a crash, not mistaken for slowness.
        let limit = Duration::from_millis((clock[side].max(0.0) + 5000.0) as u64);
        let Some(line) = eng.wait_for("bestmove", if tc.nodes.is_some() { Duration::from_secs(60) } else { limit }) else {
            eng.restart();
            return done(lose, End::Crash, side == 0, moves, "engine crashed or hung");
        };
        let used = t0.elapsed().as_secs_f64() * 1000.0;
        if tc.nodes.is_none() {
            clock[side] -= used;
            if clock[side] < 0.0 { return done(lose, End::TimeLoss, side == 0, moves, "time forfeit"); }
            clock[side] += tc.inc_ms;
        }
        let mv = line.split_whitespace().nth(1).unwrap_or("").to_string();
        let Some(m) = pos.parse_uci(&mv) else { return done(lose, End::Illegal, side == 0, moves, "illegal move"); };
        pos.make_move(m);
        hashes.push(pos.hash);
        moves.push(mv);
    }
}

fn elo(p: f64) -> f64 { -400.0 * (1.0 / p.clamp(1e-9, 1.0 - 1e-9) - 1.0).log10() }

/// Pentanomial statistics: pair scores 0, 0.5, 1, 1.5, 2 (for engine 1).
struct Stats { penta: [f64; 5], w: u64, d: u64, l: u64 }

impl Stats {
    fn pairs(&self) -> f64 { self.penta.iter().sum() }
    /// (mean score per game, variance of the per-game mean estimate)
    fn mean_var(&self) -> (f64, f64) {
        let n = self.pairs();
        if n == 0.0 { return (0.5, 0.0); }
        let scores = [0.0, 0.25, 0.5, 0.75, 1.0];
        let mu: f64 = self.penta.iter().zip(scores).map(|(c, s)| c * s).sum::<f64>() / n;
        let var: f64 = self.penta.iter().zip(scores).map(|(c, s)| c * (s - mu).powi(2)).sum::<f64>() / n;
        (mu, var / n)
    }
    fn elo(&self) -> (f64, f64) {
        let (mu, v) = self.mean_var();
        let se = v.sqrt();
        (elo(mu), (elo(mu + 1.96 * se) - elo(mu - 1.96 * se)) / 2.0)
    }
    /// Normalised-Elo GSPRT LLR (pentanomial, per-pair variance), bounds in normalised Elo.
    fn llr(&self, nelo0: f64, nelo1: f64) -> f64 {
        let n = self.pairs();
        let (mu, v) = self.mean_var();
        if n < 2.0 || v <= 0.0 { return 0.0; }
        // Normalised Elo: nElo = (mu - 0.5) / (sqrt(2) * sigma_pair) * 800 / ln(10),
        // so a bound in nElo maps to an expected score through the measured pair std dev.
        let sigma_pair = (v * n).sqrt();
        let t = |ne: f64| 0.5 + ne * std::f64::consts::LN_10 / 800.0 * std::f64::consts::SQRT_2 * sigma_pair;
        let (mu0, mu1) = (t(nelo0), t(nelo1));
        (mu1 - mu0) * (2.0 * mu - mu0 - mu1) / (2.0 * v)
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut engines = Vec::new();
    let mut games = 100usize;
    let mut tc = Tc { base_ms: 10_000.0, inc_ms: 100.0, nodes: None };
    let mut conc = 1usize;
    let mut sprt: Option<(f64, f64)> = None;
    let mut book: Vec<String> = BUILTIN.iter().map(|s| s.to_string()).collect();
    let mut pgn: Option<String> = None;
    let mut seed = 1u64;
    let mut options: Vec<(String, String)> = Vec::new();
    let mut side_opts: [Vec<(String, String)>; 2] = [Vec::new(), Vec::new()];
    let mut i = 1;
    while i < args.len() {
        let next = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--engine" => engines.push(next),
            "--games" => games = next.parse().unwrap_or(100),
            "--tc" => {
                let (b, inc) = next.split_once('+').unwrap_or((&next, "0"));
                tc.base_ms = b.parse::<f64>().unwrap_or(10.0) * 1000.0;
                tc.inc_ms = inc.parse::<f64>().unwrap_or(0.0) * 1000.0;
            }
            "--nodes" => tc.nodes = next.parse().ok(),
            "--concurrency" => conc = next.parse().unwrap_or(1),
            "--sprt" => { sprt = Some((next.parse().unwrap_or(0.0), args.get(i + 2).and_then(|s| s.parse().ok()).unwrap_or(3.0))); i += 1; }
            "--book" => {
                book = std::fs::read_to_string(&next).expect("read book").lines()
                    .map(|l| l.trim()).filter(|l| !l.is_empty() && !l.starts_with('#'))
                    .map(|l| { let f: Vec<&str> = l.split_whitespace().take(4).collect(); format!("{} 0 1", f.join(" ")) }).collect();
            }
            "--pgn" => pgn = Some(next),
            "--seed" => seed = next.parse().unwrap_or(1),
            "--option" => { if let Some((k, v)) = next.split_once('=') { options.push((k.into(), v.into())); } }
            "--option1" | "--option2" => {
                let idx = usize::from(args[i] == "--option2");
                if let Some((k, v)) = next.split_once('=') { side_opts[idx].push((k.into(), v.into())); }
            }
            _ => { eprintln!("unknown argument {}", args[i]); std::process::exit(2); }
        }
        i += 2;
    }
    if engines.len() != 2 { eprintln!("need exactly two --engine arguments"); std::process::exit(2); }
    let engine_opts: Vec<Vec<(String, String)>> = side_opts.iter().map(|o| options.iter().chain(o).cloned().collect()).collect();
    arab_engine::bitboard::init();
    // Seeded shuffle so different runs use different openings, reproducibly.
    let mut rng = arab_engine::bitboard::Rng::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    for k in (1..book.len()).rev() { let j = (rng.next() % (k as u64 + 1)) as usize; book.swap(k, j); }
    let book = Arc::new(book);

    let stats = Arc::new(Mutex::new(Stats { penta: [0.0; 5], w: 0, d: 0, l: 0 }));
    let ends = Arc::new(Mutex::new([0u64; 4]));
    let pgn_file = pgn.map(|p| Arc::new(Mutex::new(std::fs::OpenOptions::new().create(true).append(true).open(p).expect("open pgn"))));
    let next_pair = Arc::new(AtomicUsize::new(0));
    let pairs = games.div_ceil(2);
    let t_start = Instant::now();
    let mut handles = Vec::new();
    for _ in 0..conc {
        let (stats, ends, next_pair, engines, book, pgn_file, options) = (stats.clone(), ends.clone(), next_pair.clone(), engines.clone(), book.clone(), pgn_file.clone(), engine_opts.clone());
        handles.push(std::thread::spawn(move || {
            let mut a = Engine::start(&engines[0], &options[0]);
            let mut b = Engine::start(&engines[1], &options[1]);
            loop {
                let pi = next_pair.fetch_add(1, Ordering::SeqCst);
                if pi >= pairs { break; }
                let fen = &book[pi % book.len()];
                let g1 = play(&mut a, &mut b, fen, tc);
                let g2 = play(&mut b, &mut a, fen, tc);
                let s1 = g1.white_score;
                let s2 = 1.0 - g2.white_score;
                let mut e = ends.lock().unwrap();
                for g in [&g1, &g2] { e[g.end as usize] += 1; if g.end != End::Normal { eprintln!("abnormal end: {:?} ({}) fen {fen} moves {}", g.end, if g.loser_is_white { "white" } else { "black" }, g.moves.join(" ")); } }
                let e_now = *e;
                drop(e);
                if let Some(f) = &pgn_file {
                    let mut f = f.lock().unwrap();
                    for (g, white, black) in [(&g1, "A", "B"), (&g2, "B", "A")] {
                        let res = if g.white_score == 1.0 { "1-0" } else if g.white_score == 0.0 { "0-1" } else { "1/2-1/2" };
                        let _ = writeln!(f, "[White \"{white}\"]\n[Black \"{black}\"]\n[Result \"{res}\"]\n[FEN \"{fen}\"]\n[Termination \"{}\"]\n\n{} {res}\n", g.reason, g.moves.join(" "));
                    }
                }
                let mut s = stats.lock().unwrap();
                for x in [s1, s2] { if x == 1.0 { s.w += 1 } else if x == 0.5 { s.d += 1 } else { s.l += 1 } }
                s.penta[((s1 + s2) * 2.0).round() as usize] += 1.0;
                let (el, m) = s.elo();
                let n = s.w + s.d + s.l;
                let mut line = format!("games {n:>6}: W {} D {} L {}  penta {:?}  elo {el:+.1} ± {m:.1}  ends[time {} illegal {} crash {}]  {:.0}s",
                    s.w, s.d, s.l, s.penta.map(|x| x as u64), e_now[1], e_now[2], e_now[3], t_start.elapsed().as_secs_f64());
                if let Some((e0, e1)) = sprt {
                    let v = s.llr(e0, e1);
                    let (lo, hi) = ((0.05f64 / 0.95).ln(), (0.95f64 / 0.05).ln());
                    line += &format!("  LLR {v:.2} [{lo:.2}, {hi:.2}] nelo [{e0}, {e1}]");
                    if v >= hi || v <= lo {
                        println!("{line}\nSPRT {}", if v >= hi { "H1 accepted" } else { "H0 accepted" });
                        std::process::exit(0);
                    }
                }
                println!("{line}");
            }
        }));
    }
    for h in handles { let _ = h.join(); }
    let e = ends.lock().unwrap();
    println!("finished: abnormal ends time {} illegal {} crash {}", e[1], e[2], e[3]);
}
