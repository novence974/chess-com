//! UCI protocol front end (native builds).

#[cfg(not(target_arch = "wasm32"))]
use crate::movegen::perft;
use crate::position::*;
use crate::search::*;
#[cfg(not(target_arch = "wasm32"))]
use std::io::BufRead;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(not(target_arch = "wasm32"))]
use std::sync::{Arc, Mutex};
#[cfg(not(target_arch = "wasm32"))]
use std::thread::JoinHandle;

pub const NAME: &str = "Arab Engine";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Parse "position ..." into the position and the hashes of every position reached.
pub fn parse_position(args: &[&str]) -> Option<(Position, Vec<u64>)> {
    let i;
    let mut pos = match args.first()? {
        &"startpos" => { i = 1; Position::startpos() }
        &"fen" => {
            let end = args.iter().position(|&a| a == "moves").unwrap_or(args.len());
            let p = Position::from_fen(&args[1..end].join(" ")).ok()?;
            i = end; p
        }
        _ => return None,
    };
    let mut hashes = vec![pos.hash];
    if args.get(i) == Some(&"moves") {
        for mv in &args[i + 1..] {
            let m = pos.parse_uci(mv)?;
            pos.make_move(m);
            hashes.push(pos.hash);
        }
    }
    Some((pos, hashes))
}

pub fn parse_go(args: &[&str]) -> Limits {
    let mut l = Limits { multipv: 1, ..Default::default() };
    let num = |i: usize| args.get(i + 1).and_then(|s| s.parse::<f64>().ok());
    for (i, a) in args.iter().enumerate() {
        match *a {
            "depth" => l.depth = num(i).map(|v| v as i32),
            "movetime" => l.movetime = num(i),
            "nodes" => l.nodes = num(i).map(|v| v as u64),
            "wtime" => l.wtime = num(i),
            "btime" => l.btime = num(i),
            "winc" => l.winc = num(i).unwrap_or(0.0),
            "binc" => l.binc = num(i).unwrap_or(0.0),
            "movestogo" => l.movestogo = num(i).map(|v| v as u32),
            "infinite" => l.infinite = true,
            "ponder" => l.ponder = true,
            _ => {}
        }
    }
    l
}

pub fn info_line(l: &LineInfo) -> String {
    let nps = if l.time_ms > 0.0 { (l.nodes as f64 * 1000.0 / l.time_ms) as u64 } else { 0 };
    let pv: Vec<String> = l.pv.iter().map(|m| m.to_uci()).collect();
    format!("info depth {} seldepth {} multipv {} score {} nodes {} nps {} time {} pv {}",
        l.depth, l.seldepth, l.multipv, l.score_str(), l.nodes, nps, l.time_ms as u64, pv.join(" "))
}

const BENCH: [&str; 8] = [
    START_FEN,
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
    "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "2r3k1/5pp1/p3p2p/1p1qP3/3P4/P4Q1P/1P3PP1/2R3K1 w - - 0 25",
    "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
    "r1b1k2r/ppppnppp/2n2q2/2b5/3NP3/2P1B3/PP3PPP/RN1QKB1R w KQkq - 0 7",
];

/// Deterministic bench: fixed positions, fixed depth, one thread, 16 MB hash, fresh tables per
/// position. Returns (total nodes, nps); the node count is the signature of the search.
pub fn bench_run(depth: i32) -> (u64, u64) {
    let mut s = Searcher::new(16);
    s.silent = true;
    let (mut nodes, t0) = (0u64, crate::time::now_ms());
    for fen in BENCH {
        s.new_game();
        let pos = Position::from_fen(fen).unwrap();
        s.game_hashes = vec![pos.hash];
        let r = s.search(&pos, &Limits { depth: Some(depth), multipv: 1, ..Default::default() }, &mut |_| {});
        nodes += r.nodes;
    }
    let ms = crate::time::now_ms() - t0;
    (nodes, (nodes as f64 * 1000.0 / ms.max(1.0)) as u64)
}

pub fn bench(depth: i32) {
    let (nodes, nps) = bench_run(depth);
    println!("{nodes} nodes {nps} nps");
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run() {
    crate::bitboard::init();
    let searcher = Arc::new(Mutex::new(Searcher::new(64)));
    let stop = Arc::new(AtomicBool::new(false));
    let ponder = Arc::new(AtomicBool::new(false));
    {
        let mut s = searcher.lock().unwrap();
        s.external_stop = Some(stop.clone());
        s.ponder_flag = Some(ponder.clone());
    }
    let mut pos = Position::startpos();
    let mut hashes = vec![pos.hash];
    let mut multipv = 1usize;
    let mut worker: Option<JoinHandle<()>> = None;
    let join = |w: &mut Option<JoinHandle<()>>| { if let Some(h) = w.take() { let _ = h.join(); } };

    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let tok: Vec<&str> = line.split_whitespace().collect();
        let Some(&cmd) = tok.first() else { continue };
        match cmd {
            "uci" => {
                println!("id name {NAME} {VERSION}");
                println!("id author Arab Chess");
                println!("option name Hash type spin default 64 min 1 max 4096");
                println!("option name MultiPV type spin default 1 min 1 max 64");
                println!("option name Threads type spin default 1 min 1 max 1");
                println!("option name Ponder type check default false");
                println!("info string {NAME} {VERSION}, evaluation: {}", crate::nnue::describe());
                println!("uciok");
            }
            "isready" => println!("readyok"),
            "ucinewgame" => { join(&mut worker); searcher.lock().unwrap().new_game(); }
            "setoption" => {
                join(&mut worker);
                let name_i = tok.iter().position(|&t| t == "name");
                let val_i = tok.iter().position(|&t| t == "value");
                if let (Some(n), Some(v)) = (name_i, val_i) {
                    let name = tok[n + 1..v].join(" ").to_lowercase();
                    let value = tok.get(v + 1).copied().unwrap_or("");
                    match name.as_str() {
                        "hash" => if let Ok(mb) = value.parse() { searcher.lock().unwrap().tt.resize(mb); },
                        "multipv" => multipv = value.parse().unwrap_or(1),
                        _ => {}
                    }
                }
            }
            "position" => {
                join(&mut worker);
                if let Some((p, h)) = parse_position(&tok[1..]) { pos = p; hashes = h; }
            }
            "go" => {
                join(&mut worker);
                if let Some(d) = tok.iter().position(|&t| t == "perft").and_then(|i| tok.get(i + 1)).and_then(|s| s.parse().ok()) {
                    println!("nodes {}", perft(&pos, d));
                    continue;
                }
                let mut limits = parse_go(&tok[1..]);
                limits.multipv = multipv;
                stop.store(false, Ordering::Relaxed);
                ponder.store(limits.ponder, Ordering::Relaxed);
                let (stop_t, ponder_t) = (stop.clone(), ponder.clone());
                let s = searcher.clone();
                let (p, h) = (pos, hashes.clone());
                worker = Some(std::thread::Builder::new().stack_size(64 << 20).spawn(move || {
                    let mut s = s.lock().unwrap();
                    s.game_hashes = h;
                    let r = s.search(&p, &limits, &mut |l| println!("{}", info_line(l)));
                    // UCI: while pondering, bestmove waits for ponderhit or stop.
                    while ponder_t.load(Ordering::Relaxed) && !stop_t.load(Ordering::Relaxed) {
                        std::thread::sleep(std::time::Duration::from_millis(1));
                    }
                    let best = if r.best.is_null() { "0000".to_string() } else { r.best.to_uci() };
                    if r.ponder.is_null() { println!("bestmove {best}"); } else { println!("bestmove {best} ponder {}", r.ponder.to_uci()); }
                }).expect("spawn search"));
            }
            "ponderhit" => ponder.store(false, Ordering::Relaxed),
            "stop" => { stop.store(true, Ordering::Relaxed); ponder.store(false, Ordering::Relaxed); join(&mut worker); }
            "quit" => { stop.store(true, Ordering::Relaxed); ponder.store(false, Ordering::Relaxed); join(&mut worker); break; }
            "d" => println!("{}", pos.fen()),
            "eval" => println!("eval {} cp (side to move)", crate::eval::evaluate(&pos)),
            "bench" => bench(tok.get(1).and_then(|s| s.parse().ok()).unwrap_or(11)),
            _ => println!("info string unknown command: {line}"),
        }
    }
    join(&mut worker);
}
