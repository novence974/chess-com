//! Search: iterative deepening, aspiration windows, principal variation search (PVS) with a
//! transposition table, null-move pruning, reverse futility, late move reductions and pruning,
//! check extensions, and a quiescence search with static exchange evaluation (SEE).

use crate::bitboard::*;
use crate::eval::{evaluate, SEE_VALUE};
use crate::nnue;
use crate::movegen::{generate, GenType};
use crate::moves::*;
use crate::position::*;
use crate::time::now_ms;
use crate::tt::*;

pub const MAX_PLY: usize = 128;
pub const INF: i32 = 32_000;
pub const MATE: i32 = 31_000;
pub const MATE_BOUND: i32 = MATE - MAX_PLY as i32;

#[derive(Clone, Default, Debug)]
pub struct Limits {
    pub depth: Option<i32>,
    pub movetime: Option<f64>,
    pub nodes: Option<u64>,
    pub wtime: Option<f64>,
    pub btime: Option<f64>,
    pub winc: f64,
    pub binc: f64,
    pub movestogo: Option<u32>,
    pub infinite: bool,
    /// "go ponder": search without time limits until ponderhit (then the clock applies) or stop.
    pub ponder: bool,
    pub multipv: usize,
}

#[derive(Clone, Debug)]
pub struct LineInfo {
    pub multipv: usize,
    pub depth: i32,
    pub seldepth: usize,
    pub score: i32,
    pub nodes: u64,
    pub time_ms: f64,
    pub pv: Vec<Move>,
}

impl LineInfo {
    /// UCI score string: "cp N" or "mate N".
    pub fn score_str(&self) -> String {
        if self.score.abs() >= MATE_BOUND {
            let plies = MATE - self.score.abs();
            let moves = (plies + 1) / 2;
            format!("mate {}", if self.score > 0 { moves } else { -moves })
        } else { format!("cp {}", self.score) }
    }
}

pub struct SearchResult { pub best: Move, pub ponder: Move, pub lines: Vec<LineInfo>, pub nodes: u64 }

/// Late-move reduction table, indexed [depth][move number].
fn lmr_table() -> &'static [[u8; 64]; 64] {
    use std::sync::OnceLock;
    static T: OnceLock<[[u8; 64]; 64]> = OnceLock::new();
    T.get_or_init(|| {
        let mut t = [[0u8; 64]; 64];
        for d in 1..64 { for m in 1..64 { t[d][m] = (0.75 + (d as f64).ln() * (m as f64).ln() / 2.25) as u8; } }
        t
    })
}

const CONT_SIZE: usize = 12 * 64 * 12 * 64;
const CORR_SIZE: usize = 16384;
const CORR_SCALE: i32 = 256;
const CORR_MAX: i32 = 64 * CORR_SCALE;

#[inline(always)]
fn cont_idx(prev: (u8, Move), piece: u8, to: usize) -> usize {
    ((prev.0 as usize * 64 + prev.1.to()) * 12 + piece as usize) * 64 + to
}

pub struct Searcher {
    root_nodes: Vec<(Move, u64)>,
    pub tt: TT,
    history: Box<[[[i32; 64]; 64]; 2]>,
    capture_history: Box<[[[i32; 6]; 64]; 12]>,
    counter: Box<[[Move; 64]; 12]>,
    /// Continuation history: [previous piece * 64 + previous to][piece * 64 + to].
    cont_hist: Vec<i32>,
    /// Static-eval correction by pawn structure, [side][pawn hash slot], scaled by CORR_SCALE.
    corr_hist: Box<[[i32; CORR_SIZE]; 2]>,
    excluded: [Move; MAX_PLY + 4],
    /// NNUE accumulators by ply (unused when no network is embedded).
    acc: Vec<nnue::Acc>,
    net: Option<&'static nnue::Network>,
    killers: [[Move; 2]; MAX_PLY + 4],
    pv: Box<[[Move; MAX_PLY + 4]; MAX_PLY + 4]>,
    pv_len: [usize; MAX_PLY + 4],
    eval_stack: [i32; MAX_PLY + 4],
    move_stack: [(u8, Move); MAX_PLY + 4],
    /// Hashes of the game so far plus the current search path (repetition detection).
    pub game_hashes: Vec<u64>,
    root_excluded: Vec<Move>,
    pub nodes: u64,
    seldepth: usize,
    stop: bool,
    start: f64,
    soft_ms: f64,
    hard_ms: f64,
    max_nodes: u64,
    fixed_time: bool,
    pub silent: bool,
    /// Set from another thread (UCI "stop").
    pub external_stop: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    /// True while the GUI says we are pondering (cleared by ponderhit).
    pub ponder_flag: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    pondering: bool,
}

impl Searcher {
    pub fn new(hash_mb: usize) -> Self {
        crate::bitboard::init();
        crate::eval::init();
        Searcher {
            root_nodes: Vec::new(),
            tt: TT::new(hash_mb),
            history: Box::new([[[0; 64]; 64]; 2]),
            capture_history: Box::new([[[0; 6]; 64]; 12]),
            counter: Box::new([[Move::NULL; 64]; 12]),
            cont_hist: vec![0; CONT_SIZE],
            corr_hist: Box::new([[0; CORR_SIZE]; 2]),
            excluded: [Move::NULL; MAX_PLY + 4],
            acc: vec![[[0; nnue::HIDDEN]; 2]; MAX_PLY + 4],
            net: nnue::net(),
            killers: [[Move::NULL; 2]; MAX_PLY + 4],
            pv: Box::new([[Move::NULL; MAX_PLY + 4]; MAX_PLY + 4]),
            pv_len: [0; MAX_PLY + 4],
            eval_stack: [0; MAX_PLY + 4],
            move_stack: [(0, Move::NULL); MAX_PLY + 4],
            game_hashes: Vec::with_capacity(1024),
            root_excluded: Vec::new(),
            nodes: 0, seldepth: 0, stop: false, start: 0.0, soft_ms: 0.0, hard_ms: 0.0, max_nodes: u64::MAX, fixed_time: false,
            silent: false,
            external_stop: None,
            ponder_flag: None,
            pondering: false,
        }
    }

    pub fn new_game(&mut self) {
        self.tt.clear();
        for c in self.history.iter_mut() { for a in c.iter_mut() { a.fill(0); } }
        for c in self.capture_history.iter_mut() { for a in c.iter_mut() { a.fill(0); } }
        for c in self.counter.iter_mut() { c.fill(Move::NULL); }
        self.cont_hist.fill(0);
        for c in self.corr_hist.iter_mut() { c.fill(0); }
    }

    fn setup_time(&mut self, pos: &Position, l: &Limits) {
        self.start = now_ms();
        self.max_nodes = l.nodes.unwrap_or(u64::MAX);
        let (mut soft, mut hard) = (f64::INFINITY, f64::INFINITY);
        self.fixed_time = l.movetime.is_some() && l.wtime.is_none() && l.btime.is_none();
        if let Some(mt) = l.movetime { soft = mt; hard = mt; }
        let (time, inc) = if pos.side == WHITE { (l.wtime, l.winc) } else { (l.btime, l.binc) };
        if let Some(t) = time {
            let overhead = 30.0;
            let t = (t - overhead).max(1.0);
            let mtg = l.movestogo.unwrap_or(25).clamp(1, 50) as f64;
            let base = t / mtg + inc * 0.8;
            soft = soft.min(base.min(t * 0.4));
            hard = hard.min((base * 4.0).min(t * 0.7));
        }
        if l.infinite { soft = f64::INFINITY; hard = f64::INFINITY; }
        self.soft_ms = soft; self.hard_ms = hard;
    }

    #[inline(always)]
    fn elapsed(&self) -> f64 { now_ms() - self.start }

    #[inline(always)]
    fn check_stop(&mut self) {
        if self.nodes & 1023 == 0 {
            self.refresh_ponder();
            if !self.pondering && (self.elapsed() >= self.hard_ms || self.nodes >= self.max_nodes) { self.stop = true; }
            if let Some(f) = &self.external_stop { if f.load(std::sync::atomic::Ordering::Relaxed) { self.stop = true; } }
        }
    }

    /// On ponderhit the clock starts now: time spent pondering was the opponent's.
    fn refresh_ponder(&mut self) {
        if self.pondering {
            let still = self.ponder_flag.as_ref().is_some_and(|f| f.load(std::sync::atomic::Ordering::Relaxed));
            if !still { self.pondering = false; self.start = now_ms(); }
        }
    }

    fn is_repetition(&self, pos: &Position) -> bool {
        let n = self.game_hashes.len();
        let back = (pos.halfmove as usize).min(n);
        let mut i = 2;
        while i <= back {
            if self.game_hashes[n - i] == pos.hash { return true; }
            i += 2;
        }
        false
    }

    /// Run a search. `on_info` gets every completed line of every iteration.
    pub fn search(&mut self, root: &Position, limits: &Limits, on_info: &mut dyn FnMut(&LineInfo)) -> SearchResult {
        self.setup_time(root, limits);
        self.pondering = limits.ponder && self.ponder_flag.as_ref().is_some_and(|f| f.load(std::sync::atomic::Ordering::Relaxed));
        self.nodes = 0;
        self.stop = false;
        self.tt.new_search();
        self.killers = [[Move::NULL; 2]; MAX_PLY + 4];
        self.root_nodes.clear();
        let legal = root.legal_moves();
        let multipv = limits.multipv.clamp(1, legal.len().max(1));
        let max_depth = limits.depth.unwrap_or(MAX_PLY as i32 - 4).clamp(1, MAX_PLY as i32 - 4);
        if legal.is_empty() { return SearchResult { best: Move::NULL, ponder: Move::NULL, lines: vec![], nodes: 0 }; }

        let mut best_lines: Vec<LineInfo> = Vec::new();
        let mut last_best = Move::NULL;
        let mut stability = 0;
        // The game's last position is the root; the search pushes on top of it.
        let base_len = self.game_hashes.len();
        if self.game_hashes.last() != Some(&root.hash) { self.game_hashes.push(root.hash); }
        if let Some(n) = self.net { nnue::refresh(n, root, &mut self.acc[0]); }

        'deepen: for depth in 1..=max_depth {
            self.root_excluded.clear();
            let mut lines: Vec<LineInfo> = Vec::with_capacity(multipv);
            for pv_idx in 0..multipv {
                self.seldepth = 0;
                let prev = best_lines.get(pv_idx).map(|l| l.score);
                let mut delta = 25;
                let (mut alpha, mut beta) = match prev { Some(s) if depth >= 5 && s.abs() < MATE_BOUND => (s - delta, s + delta), _ => (-INF, INF) };
                let score = loop {
                    let s = self.negamax(root, depth, alpha, beta, 0, false);
                    if self.stop { break s; }
                    if s <= alpha { beta = (alpha + beta) / 2; alpha = (s - delta).max(-INF); }
                    else if s >= beta { beta = (s + delta).min(INF); }
                    else { break s; }
                    delta += delta / 2 + 10;
                    if delta > 1500 { alpha = -INF; beta = INF; }
                };
                if self.stop && depth > 1 { break 'deepen; }
                let pv: Vec<Move> = self.pv[0][..self.pv_len[0]].to_vec();
                let Some(&first) = pv.first() else { break; };
                self.root_excluded.push(first);
                let line = LineInfo { multipv: pv_idx + 1, depth, seldepth: self.seldepth, score, nodes: self.nodes, time_ms: self.elapsed(), pv };
                lines.push(line);
                if self.stop { break; }
            }
            if lines.is_empty() { break; }
            lines.sort_by(|a, b| b.score.cmp(&a.score));
            for (i, l) in lines.iter_mut().enumerate() { l.multipv = i + 1; }
            if !self.silent { for l in &lines { on_info(l); } }
            let best = lines[0].pv[0];
            stability = if best == last_best { stability + 1 } else { 0 };
            last_best = best;
            best_lines = lines;
            if self.stop { break; }
            if best_lines[0].score.abs() >= MATE_BOUND && depth > 8 && limits.depth.is_none() && !limits.infinite {
                // A proven mate needs no deeper look.
                let plies = MATE - best_lines[0].score.abs();
                if depth > plies + 4 { break; }
            }
            let mut scale = match stability { 0 => 1.6, 1 => 1.2, 2 => 1.0, 3 => 0.85, _ => 0.7 };
            // Node-based time use: when the best move took few of the root nodes, the choice is less settled.
            if depth >= 6 {
                let total: u64 = self.root_nodes.iter().map(|e| e.1).sum::<u64>().max(1);
                let on_best = self.root_nodes.iter().find(|e| e.0 == best).map_or(0, |e| e.1);
                scale *= (1.5 - on_best as f64 / total as f64) * 1.25;
            }
            self.refresh_ponder();
            if !self.pondering && !self.fixed_time && self.elapsed() > self.soft_ms * scale * 0.75 { break; }
        }
        self.game_hashes.truncate(base_len);
        let best = best_lines.first().map(|l| l.pv[0]).unwrap_or(legal[0]);
        let ponder = best_lines.first().and_then(|l| l.pv.get(1).copied()).unwrap_or(Move::NULL);
        SearchResult { best, ponder, lines: best_lines, nodes: self.nodes }
    }

    fn negamax(&mut self, pos: &Position, mut depth: i32, mut alpha: i32, mut beta: i32, ply: usize, cut_node: bool) -> i32 {
        self.pv_len[ply] = ply;
        let root = ply == 0;
        let pv_node = beta - alpha > 1;
        if !root {
            if pos.halfmove >= 100 || self.is_repetition(pos) || pos.insufficient_material() { return 0; }
            // Mate-distance pruning.
            alpha = alpha.max(-MATE + ply as i32);
            beta = beta.min(MATE - ply as i32 - 1);
            if alpha >= beta { return alpha; }
        }
        if ply >= MAX_PLY { return self.eval_at(pos, ply); }
        let in_check = pos.in_check();
        if in_check { depth += 1; }
        if depth <= 0 { return self.qsearch(pos, alpha, beta, ply); }

        self.nodes += 1;
        self.check_stop();
        if self.stop { return 0; }
        if ply > self.seldepth { self.seldepth = ply; }

        // Transposition table
        let excluded = self.excluded[ply];
        let tt_entry = self.tt.probe(pos.hash);
        let mut tt_move = Move::NULL;
        if let Some(e) = tt_entry {
            tt_move = e.mv;
            if !pv_node && !root && excluded.is_null() && e.depth as i32 >= depth {
                let s = score_from_tt(e.score as i32, ply);
                match e.bound() {
                    BOUND_EXACT => return s,
                    BOUND_LOWER if s >= beta => return s,
                    BOUND_UPPER if s <= alpha => return s,
                    _ => {}
                }
            }
        }
        if !tt_move.is_null() && (root && self.root_excluded.contains(&tt_move) || !pos.is_pseudo_legal(tt_move)) { tt_move = Move::NULL; }

        let raw_eval = if in_check { -INF } else if let Some(e) = tt_entry { e.eval as i32 } else { self.eval_at(pos, ply) };
        let static_eval = if in_check { -INF } else { self.corrected(pos, raw_eval) };
        // Sharpen with the TT score when its bound points the right way.
        let mut eval = static_eval;
        if let Some(e) = tt_entry {
            if !in_check {
                let s = score_from_tt(e.score as i32, ply);
                if (e.bound() == BOUND_LOWER && s > eval) || (e.bound() == BOUND_UPPER && s < eval) || e.bound() == BOUND_EXACT { eval = s; }
            }
        }
        self.eval_stack[ply] = static_eval;
        let improving = !in_check && ply >= 2 && static_eval > self.eval_stack[ply - 2];

        if !pv_node && !in_check && !root && excluded.is_null() {
            // Reverse futility: far above beta with little depth left.
            if depth <= 7 && eval - (80 * depth - if improving { 60 } else { 0 }) >= beta && eval.abs() < MATE_BOUND {
                return eval;
            }
            // Null move: give the opponent a free move; if we are still above beta, cut.
            if depth >= 3 && eval >= beta && static_eval >= beta && pos.has_non_pawn(pos.side) && !self.move_stack[ply - 1].1.is_null() {
                let r = 3 + depth / 4 + ((eval - beta) / 200).min(3);
                let mut child = *pos;
                child.make_null();
                self.acc[ply + 1] = self.acc[ply];
                self.move_stack[ply] = (0, Move::NULL);
                self.game_hashes.push(child.hash);
                let s = -self.negamax(&child, depth - r, -beta, -beta + 1, ply + 1, !cut_node);
                self.game_hashes.pop();
                if self.stop { return 0; }
                if s >= beta { return if s >= MATE_BOUND { beta } else { s }; }
            }
            // Razoring: hopeless at low depth, check with a quiescence search.
            if depth <= 3 && eval + 250 * depth < alpha {
                let s = self.qsearch(pos, alpha, alpha + 1, ply);
                if s <= alpha { return s; }
            }
        }
        // Internal iterative reduction: no hash move in a node worth searching deeply.
        if tt_move.is_null() && depth >= 4 && (pv_node || cut_node) { depth -= 1; }

        let mut list = MoveList::new();
        generate(pos, &mut list, GenType::All);
        let mut scores = [0i32; MAX_MOVES];
        let prev = if ply > 0 { self.move_stack[ply - 1] } else { (0, Move::NULL) };
        let counter = if prev.1.is_null() { Move::NULL } else { self.counter[prev.0 as usize][prev.1.to()] };
        for i in 0..list.len {
            let m = list.moves[i];
            scores[i] = if m == tt_move { 1 << 30 } else { self.score_move(pos, m, ply, counter) };
        }

        let mut best = -INF;
        let mut best_move = Move::NULL;
        let mut legal = 0;
        let mut quiets_tried: [Move; 64] = [Move::NULL; 64];
        let mut n_quiets = 0;
        let mut caps_tried: [Move; 32] = [Move::NULL; 32];
        let mut n_caps = 0;
        let orig_alpha = alpha;
        let lmr = lmr_table();

        for i in 0..list.len {
            // Selection sort: bring the best remaining move forward.
            let mut bi = i;
            for j in i + 1..list.len { if scores[j] > scores[bi] { bi = j; } }
            list.moves.swap(i, bi); scores.swap(i, bi);
            let m = list.moves[i];
            if root && self.root_excluded.contains(&m) { continue; }
            if m == excluded { continue; }
            let quiet = m.is_quiet();

            if !root && best > -MATE_BOUND && pos.has_non_pawn(pos.side) {
                if quiet {
                    // Late move pruning.
                    if !pv_node && !in_check && depth <= 6 && n_quiets as i32 >= (3 + depth * depth) / if improving { 1 } else { 2 } { continue; }
                    // Futility pruning.
                    if !in_check && depth <= 6 && static_eval + 90 + 100 * depth <= alpha && scores[i] < (1 << 27) { continue; }
                    // History pruning.
                    if !pv_node && depth <= 3 && scores[i] < -4000 * depth { continue; }
                } else if depth <= 6 && !see_ge(pos, m, -90 * depth) && scores[i] < (1 << 28) {
                    continue;
                }
            }

            // Singular extension: is the hash move much better than every alternative?
            let mut ext = 0;
            if !root && m == tt_move && depth >= 8 && excluded.is_null() {
                if let Some(e) = tt_entry {
                    let tts = score_from_tt(e.score as i32, ply);
                    if e.depth as i32 >= depth - 3 && e.bound() != BOUND_UPPER && tts.abs() < MATE_BOUND {
                        let sbeta = tts - 2 * depth;
                        self.excluded[ply] = m;
                        let s = self.negamax(pos, (depth - 1) / 2, sbeta - 1, sbeta, ply, cut_node);
                        self.excluded[ply] = Move::NULL;
                        if self.stop { return 0; }
                        if s < sbeta { ext = 1; }
                        else if sbeta >= beta { return sbeta; }
                        else if tts >= beta { ext = -1; }
                    }
                }
            }

            let mut child = *pos;
            if !child.make_move(m) { continue; }
            legal += 1;
            self.push_acc(pos, &child, ply);
            let gives_check = child.in_check();
            self.move_stack[ply] = (pos.board[m.from()], m);
            self.game_hashes.push(child.hash);

            let new_depth = depth - 1 + ext;
            let nodes_before = self.nodes;
            let mut s;
            if legal == 1 {
                s = -self.negamax(&child, new_depth, -beta, -alpha, ply + 1, false);
            } else {
                let mut r = 0;
                if depth >= 3 && legal > 1 + root as usize {
                    if quiet {
                        r = lmr[depth.min(63) as usize][legal.min(63)] as i32;
                        if !pv_node { r += 1; }
                        if !improving { r += 1; }
                        if cut_node { r += 1; }
                        if gives_check || in_check { r -= 1; }
                        if scores[i] >= (1 << 27) - 2 { r -= 1; } // killers and counter-move
                        r -= (scores[i].clamp(-24000, 24000)) / 10000;
                    } else if scores[i] < (1 << 28) {
                        r = lmr[depth.min(63) as usize][legal.min(63)] as i32 / 2;
                        if pv_node { r -= 1; }
                    }
                    r = r.clamp(0, new_depth - 1);
                }
                s = -self.negamax(&child, new_depth - r, -alpha - 1, -alpha, ply + 1, true);
                if s > alpha && r > 0 { s = -self.negamax(&child, new_depth, -alpha - 1, -alpha, ply + 1, !cut_node); }
                if s > alpha && s < beta { s = -self.negamax(&child, new_depth, -beta, -alpha, ply + 1, false); }
            }
            self.game_hashes.pop();
            if self.stop { return 0; }
            if root {
                let spent = self.nodes - nodes_before;
                match self.root_nodes.iter_mut().find(|e| e.0 == m) { Some(e) => e.1 += spent, None => self.root_nodes.push((m, spent)) }
            }

            if s > best {
                best = s;
                if s > alpha {
                    best_move = m;
                    alpha = s;
                    // Update the principal variation.
                    self.pv[ply][ply] = m;
                    let child_len = self.pv_len[ply + 1];
                    for k in ply + 1..child_len { self.pv[ply][k] = self.pv[ply + 1][k]; }
                    self.pv_len[ply] = child_len.max(ply + 1);
                    if s >= beta {
                        self.update_histories(pos, m, depth, ply, &quiets_tried[..n_quiets], &caps_tried[..n_caps]);
                        break;
                    }
                }
            }
            if quiet { if n_quiets < 64 { quiets_tried[n_quiets] = m; n_quiets += 1; } }
            else if n_caps < 32 { caps_tried[n_caps] = m; n_caps += 1; }
        }

        if legal == 0 {
            if !excluded.is_null() { return alpha; }
            if root && !self.root_excluded.is_empty() { return -INF; }
            return if in_check { -MATE + ply as i32 } else { 0 };
        }
        let bound = if best >= beta { BOUND_LOWER } else if alpha > orig_alpha { BOUND_EXACT } else { BOUND_UPPER };
        if !excluded.is_null() { return best; }
        if !in_check && (best_move.is_null() || best_move.is_quiet())
            && !(bound == BOUND_LOWER && best <= static_eval) && !(bound == BOUND_UPPER && best >= static_eval) {
            let w = (depth + 1).min(16);
            let e = &mut self.corr_hist[pos.side][pos.pawn_hash as usize & (CORR_SIZE - 1)];
            *e = ((*e * (256 - w) + (best - static_eval) * CORR_SCALE * w) / 256).clamp(-CORR_MAX, CORR_MAX);
        }
        if !(root && !self.root_excluded.is_empty()) {
            self.tt.store(pos.hash, best_move, score_to_tt(best, ply), raw_eval, depth, bound);
        }
        best
    }

    fn qsearch(&mut self, pos: &Position, mut alpha: i32, beta: i32, ply: usize) -> i32 {
        self.nodes += 1;
        self.check_stop();
        if self.stop { return 0; }
        self.pv_len[ply] = ply;
        if ply > self.seldepth { self.seldepth = ply; }
        if pos.halfmove >= 100 || pos.insufficient_material() { return 0; }
        if ply >= MAX_PLY { return self.eval_at(pos, ply); }

        let tt_entry = self.tt.probe(pos.hash);
        if let Some(e) = tt_entry {
            let s = score_from_tt(e.score as i32, ply);
            match e.bound() {
                BOUND_EXACT => return s,
                BOUND_LOWER if s >= beta => return s,
                BOUND_UPPER if s <= alpha => return s,
                _ => {}
            }
        }

        let in_check = pos.in_check();
        let stand;
        let mut raw = 0;
        let mut best;
        if in_check {
            stand = -INF; best = -INF;
        } else {
            raw = if let Some(e) = tt_entry { e.eval as i32 } else { self.eval_at(pos, ply) };
            stand = self.corrected(pos, raw);
            if stand >= beta { return stand; }
            if stand > alpha { alpha = stand; }
            best = stand;
        }

        let mut list = MoveList::new();
        generate(pos, &mut list, if in_check { GenType::All } else { GenType::Noisy });
        let mut scores = [0i32; MAX_MOVES];
        for i in 0..list.len { scores[i] = self.score_move(pos, list.moves[i], ply, Move::NULL); }
        let mut legal = 0;
        let mut best_move = Move::NULL;
        for i in 0..list.len {
            let mut bi = i;
            for j in i + 1..list.len { if scores[j] > scores[bi] { bi = j; } }
            list.moves.swap(i, bi); scores.swap(i, bi);
            let m = list.moves[i];
            if !in_check {
                // Delta pruning and losing captures.
                if !m.is_promo() {
                    let victim = if m.flag() == FLAG_EP { PAWN } else { kind_of(pos.board[m.to()]) };
                    if stand + SEE_VALUE[victim] + 180 <= alpha { continue; }
                }
                if !see_ge(pos, m, 0) { continue; }
            }
            let mut child = *pos;
            if !child.make_move(m) { continue; }
            legal += 1;
            self.push_acc(pos, &child, ply);
            let s = -self.qsearch(&child, -beta, -alpha, ply + 1);
            if self.stop { return 0; }
            if s > best {
                best = s;
                if s > alpha {
                    alpha = s; best_move = m;
                    if s >= beta { break; }
                }
            }
        }
        if in_check && legal == 0 { return -MATE + ply as i32; }
        let bound = if best >= beta { BOUND_LOWER } else { BOUND_UPPER };
        self.tt.store(pos.hash, best_move, score_to_tt(best, ply), raw, 0, bound);
        best
    }

    #[inline]
    fn score_move(&self, pos: &Position, m: Move, ply: usize, counter: Move) -> i32 {
        let mover = pos.board[m.from()];
        if m.is_capture() || m.is_promo() {
            let victim = if m.flag() == FLAG_EP { PAWN } else if m.is_capture() { kind_of(pos.board[m.to()]) } else { PAWN };
            let mut s = SEE_VALUE[victim] * 16 + self.capture_history[mover as usize][m.to()][victim] / 16;
            if m.is_promo() { s += if m.promo_kind() == QUEEN { 20000 } else { -30000 }; }
            return if m.is_promo() && m.promo_kind() != QUEEN { -(1 << 20) } else if see_ge(pos, m, -50) { (1 << 28) + s } else { -(1 << 20) + s };
        }
        if m == self.killers[ply][0] { return (1 << 27) + 1; }
        if m == self.killers[ply][1] { return 1 << 27; }
        if m == counter { return (1 << 27) - 2; }
        let mut h = self.history[pos.side][m.from()][m.to()];
        for back in 1..=2 {
            if ply >= back {
                let p = self.move_stack[ply - back];
                if !p.1.is_null() { h += self.cont_hist[cont_idx(p, mover, m.to())]; }
            }
        }
        h
    }

    #[inline(always)]
    fn eval_at(&self, pos: &Position, ply: usize) -> i32 {
        match self.net {
            Some(n) => {
                let e = nnue::evaluate(n, &self.acc[ply], pos.side);
                (e * (200 - pos.halfmove.min(100) as i32) / 200).clamp(-MATE_BOUND + 1, MATE_BOUND - 1)
            }
            None => evaluate(pos),
        }
    }

    #[inline(always)]
    fn push_acc(&mut self, pos: &Position, child: &Position, ply: usize) {
        if let Some(n) = self.net {
            let (lo, hi) = self.acc.split_at_mut(ply + 1);
            nnue::update(n, pos, child, &lo[ply], &mut hi[0]);
        }
    }

    #[inline(always)]
    fn corrected(&self, pos: &Position, raw: i32) -> i32 {
        let c = self.corr_hist[pos.side][pos.pawn_hash as usize & (CORR_SIZE - 1)] / CORR_SCALE;
        (raw + c).clamp(-MATE_BOUND + 1, MATE_BOUND - 1)
    }

    fn update_histories(&mut self, pos: &Position, m: Move, depth: i32, ply: usize, quiets: &[Move], caps: &[Move]) {
        let prev = if ply > 0 { self.move_stack[ply - 1] } else { (0, Move::NULL) };
        let prev2 = if ply > 1 { self.move_stack[ply - 2] } else { (0, Move::NULL) };
        let bonus = (depth * depth * 16).min(1600);
        let side = pos.side;
        let grav = |h: &mut i32, b: i32| { *h += b - *h * b.abs() / 16384; };
        if m.is_quiet() {
            if self.killers[ply][0] != m { self.killers[ply][1] = self.killers[ply][0]; self.killers[ply][0] = m; }
            grav(&mut self.history[side][m.from()][m.to()], bonus);
            for &q in quiets { grav(&mut self.history[side][q.from()][q.to()], -bonus); }
            for p in [prev, prev2] {
                if p.1.is_null() { continue; }
                grav(&mut self.cont_hist[cont_idx(p, pos.board[m.from()], m.to())], bonus);
                for &q in quiets { grav(&mut self.cont_hist[cont_idx(p, pos.board[q.from()], q.to())], -bonus); }
            }
            if !prev.1.is_null() { self.counter[prev.0 as usize][prev.1.to()] = m; }
        } else {
            let v = |p: &Position, x: Move| if x.flag() == FLAG_EP || !x.is_capture() { PAWN } else { kind_of(p.board[x.to()]) };
            grav(&mut self.capture_history[pos.board[m.from()] as usize][m.to()][v(pos, m)], bonus);
        }
        for &c in caps { let vk = if c.flag() == FLAG_EP || !c.is_capture() { PAWN } else { kind_of(pos.board[c.to()]) }; grav(&mut self.capture_history[pos.board[c.from()] as usize][c.to()][vk], -bonus); }
    }
}

#[inline(always)]
fn score_to_tt(s: i32, ply: usize) -> i32 {
    if s >= MATE_BOUND { s + ply as i32 } else if s <= -MATE_BOUND { s - ply as i32 } else { s }
}
#[inline(always)]
fn score_from_tt(s: i32, ply: usize) -> i32 {
    if s >= MATE_BOUND { s - ply as i32 } else if s <= -MATE_BOUND { s + ply as i32 } else { s }
}

/// Static exchange evaluation: does this move win at least `threshold` centipawns
/// once all captures on the target square are played out?
pub fn see_ge(pos: &Position, m: Move, threshold: i32) -> bool {
    if m.is_promo() || m.flag() == FLAG_EP || m.flag() == FLAG_KCASTLE || m.flag() == FLAG_QCASTLE { return 0 >= threshold; }
    see_value(pos, m) >= threshold
}

/// Material balance of the capture sequence on the move's target square, each side recapturing with its
/// least valuable piece and free to stop when continuing would lose. Pins are not considered; a king only
/// recaptures when the other side has nothing left on the square.
///
/// Built as a list of speculative gains (`gains[d]` = what the side making the d-th capture has won if the
/// sequence ended right after it), then folded back from the end with each side choosing to stop or continue.
fn see_value(pos: &Position, m: Move) -> i32 {
    let (from, to) = (m.from(), m.to());
    let captured = pos.board[to];
    let mut gains = [0i32; 32];
    gains[0] = if captured == NO_PIECE { 0 } else { SEE_VALUE[kind_of(captured)] };
    // The piece now standing on the target square, which the next capture would win.
    let mut on_square = SEE_VALUE[kind_of(pos.board[from])];
    let mut occ = pos.occupied() & !bit(from);
    let diagonal = pos.pieces[BISHOP] | pos.pieces[QUEEN];
    let straight = pos.pieces[ROOK] | pos.pieces[QUEEN];
    let mut side = pos.side ^ 1;
    let mut depth = 0;
    loop {
        // X-rays: removing a piece can uncover a slider behind it.
        let attackers = (pos.attackers_to(to, occ) | (bishop_attacks(to, occ) & diagonal) | (rook_attacks(to, occ) & straight)) & occ;
        let ours = attackers & pos.colors[side];
        if ours == 0 { break; }
        let Some(kind) = (PAWN..=KING).find(|&k| ours & pos.pieces[k] != 0) else { break };
        if kind == KING && attackers & pos.colors[side ^ 1] != 0 { break; }
        depth += 1;
        gains[depth] = on_square - gains[depth - 1];
        on_square = SEE_VALUE[kind];
        occ &= !bit(lsb(ours & pos.pieces[kind]));
        side ^= 1;
        if depth == gains.len() - 1 { break; }
    }
    while depth > 0 {
        gains[depth - 1] = -(-gains[depth - 1]).max(gains[depth]);
        depth -= 1;
    }
    gains[0]
}
