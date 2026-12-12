//! arab-tune-pst: fit middle-game/end-game piece-square corrections on top of the hand-crafted
//! evaluation (a Texel-style tune restricted to the PSTs), using `arab-datagen` records.
//!
//! Model (White's view): e = hce(pos) + sum over pieces of +-(phase*mg[f] + (24-phase)*eg[f]) / 24,
//! f = kind*64 + square relative to the piece's colour. Loss: MSE of sigmoid(e/400) against
//! lambda * result + (1 - lambda) * sigmoid(score/400). Writes src/pst_tuned.rs.
//!
//! Usage: arab-tune-pst --data FILE[,FILE...] --out src/pst_tuned.rs [--epochs N] [--lambda X] [--lr X]

use arab_engine::bitboard::init;
use arab_engine::eval::evaluate;
use arab_engine::nnue::{unpack, RECORD};
use arab_engine::position::{make_piece, Position, WHITE};
use std::io::Write;

const PHASE_W: [i32; 6] = [0, 1, 1, 2, 4, 0];

struct Row { feats: Vec<(usize, f32)>, phase: f32, hce: f32, target: f32 }

fn sigmoid(x: f32) -> f32 { 1.0 / (1.0 + (-x).exp()) }

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mut data, mut out) = (String::new(), String::from("src/pst_tuned.rs"));
    let (mut epochs, mut lambda, mut lr, mut limit) = (60usize, 0.6f32, 1.0f32, usize::MAX);
    let mut i = 1;
    while i < args.len() {
        let next = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--data" => data = next,
            "--out" => out = next,
            "--epochs" => epochs = next.parse().unwrap(),
            "--lambda" => lambda = next.parse().unwrap(),
            "--lr" => lr = next.parse().unwrap(),
            "--limit" => limit = next.parse().unwrap(),
            _ => { eprintln!("unknown argument {}", args[i]); std::process::exit(2); }
        }
        i += 2;
    }
    init();
    arab_engine::eval::init();
    let mut rows = Vec::new();
    for f in data.split(',') {
        let b = std::fs::read(f).expect("read data");
        for r in b.chunks_exact(RECORD) {
            if rows.len() >= limit { break; }
            let (pieces, score, result, side) = unpack(r);
            let mut board = [12u8; 64];
            for &(c, k, sq) in &pieces { board[sq] = make_piece(c, k); }
            // Build through FEN so every derived field (hashes, bitboards) is consistent.
            let mut fen = String::new();
            for rank in (0..8).rev() {
                let mut empty = 0;
                for file in 0..8 {
                    let p = board[rank * 8 + file];
                    if p == 12 { empty += 1; continue; }
                    if empty > 0 { fen.push_str(&empty.to_string()); empty = 0; }
                    fen.push(b"PNBRQKpnbrqk"[p as usize] as char);
                }
                if empty > 0 { fen.push_str(&empty.to_string()); }
                if rank > 0 { fen.push('/'); }
            }
            fen.push_str(if side == WHITE { " w - - 0 1" } else { " b - - 0 1" });
            let Ok(pos) = Position::from_fen(&fen) else { continue; };
            let hce = { let e = evaluate(&pos); if side == WHITE { e } else { -e } } as f32;
            let mut phase = 0;
            let feats: Vec<(usize, f32)> = pieces.iter().map(|&(c, k, sq)| {
                phase += PHASE_W[k];
                let rs = if c == WHITE { sq } else { sq ^ 56 };
                (k * 64 + rs, if c == WHITE { 1.0 } else { -1.0 })
            }).collect();
            let res = result as f32 / 2.0;
            rows.push(Row { feats, phase: phase.min(24) as f32 / 24.0, hce, target: lambda * res + (1.0 - lambda) * sigmoid(score as f32 / 400.0) });
        }
    }
    eprintln!("{} positions", rows.len());
    let mut mg = vec![0f32; 384];
    let mut eg = vec![0f32; 384];
    let (mut m, mut v) = (vec![0f32; 768], vec![0f32; 768]);
    // Fit the score-to-probability scale first, so the corrections do not just rescale material.
    let loss_at = |k: f32| rows.iter().map(|r| { let e = sigmoid(r.hce * k) - r.target; (e * e) as f64 }).sum::<f64>();
    let mut best = (f64::MAX, 400.0f32);
    for d in (150..=900).step_by(10) { let l = loss_at(1.0 / d as f32); if l < best.0 { best = (l, d as f32); } }
    let k = 1.0 / best.1;
    eprintln!("scale K = {} (loss {:.6})", best.1, best.0 / rows.len() as f64);
    let mut count = vec![0usize; 384];
    for r in &rows { for &(f, _) in &r.feats { count[f] += 1; } }
    for epoch in 0..epochs {
        let mut g = vec![0f32; 768];
        let mut loss = 0f64;
        for r in &rows {
            let mut e = r.hce;
            for &(f, sgn) in &r.feats { e += sgn * (r.phase * mg[f] + (1.0 - r.phase) * eg[f]); }
            let p = sigmoid(e * k);
            let err = p - r.target;
            loss += (err * err) as f64;
            let d = 2.0 * err * p * (1.0 - p) * k;
            for &(f, sgn) in &r.feats { g[f] += d * sgn * r.phase; g[384 + f] += d * sgn * (1.0 - r.phase); }
        }
        let n = rows.len() as f32;
        let t = (epoch + 1) as i32;
        for i in 0..768 {
            let f = i % 384;
            if count[f] < 2000 { continue; }
            let w = if i < 384 { mg[f] } else { eg[f] };
            let gi = g[i] / n + 1e-8 * w;
            m[i] = 0.9 * m[i] + 0.1 * gi;
            v[i] = 0.999 * v[i] + 0.001 * gi * gi;
            let step = lr * (m[i] / (1.0 - 0.9f32.powi(t))) / ((v[i] / (1.0 - 0.999f32.powi(t))).sqrt() + 1e-12);
            if i < 384 { mg[i] -= step; } else { eg[i - 384] -= step; }
        }
        if epoch % 10 == 0 || epoch + 1 == epochs { eprintln!("epoch {} loss {:.6}", epoch + 1, loss / rows.len() as f64); }
    }
    // Pawns never stand on the first or last rank; keep those entries zero.
    for f in 0..64 { if f < 8 || f >= 56 { mg[f] = 0.0; eg[f] = 0.0; } }
    let mut s = String::from("//! Piece-square corrections fitted by `arab-tune-pst` on our own self-play data. Generated file.\n");
    s.push_str("//! Indexed [kind * 64 + square from the piece's own side], centipawns.\n\n");
    for (name, t) in [("TUNED_MG", &mg), ("TUNED_EG", &eg)] {
        s.push_str(&format!("pub const {name}: [i32; 384] = [\n"));
        for row in t.chunks(16) { s.push_str("    "); for x in row { s.push_str(&format!("{}, ", x.round() as i32)); } s.push('\n'); }
        s.push_str("];\n");
    }
    std::fs::File::create(&out).and_then(|mut f| f.write_all(s.as_bytes())).expect("write");
    eprintln!("wrote {out}");
}
