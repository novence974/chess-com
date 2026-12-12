//! WebAssembly entry points. The page (a Web Worker) sends UCI command lines and receives UCI
//! output lines, so the browser talks to محرك العرب exactly like to any UCI engine.
//! No wasm-bindgen: plain exports, plus two imports from the page (`js_now_ms`, `js_print`).

use crate::position::Position;
use crate::search::{Limits, Searcher};
use crate::uci::{info_line, parse_go, parse_position, NAME, VERSION};

#[link(wasm_import_module = "env")]
extern "C" {
    fn js_print(ptr: *const u8, len: usize);
}

fn print(s: &str) { unsafe { js_print(s.as_ptr(), s.len()) } }

struct State { searcher: Searcher, pos: Position, hashes: Vec<u64>, multipv: usize }
static mut STATE: Option<State> = None;
static mut INPUT: Vec<u8> = Vec::new();

#[allow(static_mut_refs)]
fn state() -> &'static mut State {
    unsafe {
        STATE.get_or_insert_with(|| {
            let pos = Position::startpos();
            State { searcher: Searcher::new(16), hashes: vec![pos.hash], pos, multipv: 1 }
        })
    }
}

/// Reserve `len` bytes for the next command and return where to write them.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn arab_input(len: usize) -> *mut u8 {
    unsafe { INPUT.clear(); INPUT.resize(len, 0); INPUT.as_mut_ptr() }
}

/// Run the UCI command written by the last arab_input call. Searches run to completion.
#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn arab_command() {
    let line = unsafe { String::from_utf8_lossy(&INPUT).into_owned() };
    let tok: Vec<&str> = line.split_whitespace().collect();
    let Some(&cmd) = tok.first() else { return };
    let st = state();
    match cmd {
        "uci" => {
            print(&format!("id name {NAME} {VERSION}"));
            print("id author Arab Chess");
            print("option name Hash type spin default 16 min 1 max 256");
            print("option name MultiPV type spin default 1 min 1 max 64");
            print(&format!("info string {NAME} {VERSION}, evaluation: {}", crate::nnue::describe()));
            print("uciok");
        }
        "isready" => print("readyok"),
        "ucinewgame" => st.searcher.new_game(),
        "setoption" => {
            let n = tok.iter().position(|&t| t == "name");
            let v = tok.iter().position(|&t| t == "value");
            if let (Some(n), Some(v)) = (n, v) {
                let name = tok[n + 1..v].join(" ").to_lowercase();
                let value = tok.get(v + 1).copied().unwrap_or("");
                match name.as_str() {
                    "hash" => if let Ok(mb) = value.parse::<usize>() { st.searcher.tt.resize(mb.clamp(1, 256)); },
                    "multipv" => st.multipv = value.parse().unwrap_or(1),
                    _ => {}
                }
            }
        }
        "position" => if let Some((p, h)) = parse_position(&tok[1..]) { st.pos = p; st.hashes = h; },
        "bench" => {
            let (nodes, nps) = crate::uci::bench_run(tok.get(1).and_then(|s| s.parse().ok()).unwrap_or(12));
            print(&format!("{nodes} nodes {nps} nps"));
        }
        "go" if tok.get(1) == Some(&"perft") => {
            let d = tok.get(2).and_then(|s| s.parse().ok()).unwrap_or(1);
            print(&format!("nodes {}", crate::movegen::perft(&st.pos, d)));
        }
        "go" => {
            let mut limits: Limits = parse_go(&tok[1..]);
            limits.multipv = st.multipv;
            if limits.depth.is_none() && limits.movetime.is_none() && limits.nodes.is_none() && limits.wtime.is_none() && !limits.infinite {
                limits.movetime = Some(1000.0);
            }
            // A worker cannot receive "stop" mid-search, so never search without a limit.
            if limits.infinite { limits.infinite = false; limits.movetime = Some(limits.movetime.unwrap_or(5000.0)); }
            st.searcher.game_hashes = st.hashes.clone();
            let pos = st.pos;
            let r = st.searcher.search(&pos, &limits, &mut |l| print(&info_line(l)));
            let best = if r.best.is_null() { "(none)".to_string() } else { r.best.to_uci() };
            if r.ponder.is_null() { print(&format!("bestmove {best}")); } else { print(&format!("bestmove {best} ponder {}", r.ponder.to_uci())); }
        }
        "stop" | "quit" | "ponderhit" => {}
        "d" => print(&st.pos.fen()),
        _ => print(&format!("info string unknown command: {line}")),
    }
}
