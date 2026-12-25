//! Our own NNUE: (768 -> HIDDEN) x 2 perspectives -> 1, clipped ReLU, trained by `arab-train`
//! on positions from `arab-datagen` (self-play of this engine only).
//!
//! Network file layout (little endian i16): W1 [768][HIDDEN], B1 [HIDDEN], W2 [2*HIDDEN], B2 [1].
//! W1/B1 are scaled by QA, W2 by QB, B2 by QA*QB. Output in centipawns = raw * SCALE / (QA*QB).

use crate::bitboard::*;
use crate::position::*;

pub const HIDDEN: usize = 256;
pub const INPUTS: usize = 768;
pub const QA: i32 = 255;
pub const QB: i32 = 64;
pub const SCALE: i32 = 400;

pub struct Network {
    pub w1: Vec<i16>,
    pub b1: Vec<i16>,
    pub w2: Vec<i16>,
    pub b2: i16,
}

pub const NET_BYTES: usize = (INPUTS * HIDDEN + HIDDEN + 2 * HIDDEN + 1) * 2;

static EMBEDDED: &[u8] = include_bytes!("../nets/arab-nnue.bin");

/// Version of the embedded network (bumped with every retrained net that is adopted).
pub const NET_VERSION: &str = "nn7";
/// First 12 hex digits of the SHA-256 of `nets/arab-nnue.bin`. A unit test checks it, so a changed net
/// file cannot ship under the old fingerprint.
pub const NET_SHA256: &str = "c0293777a9ba";
/// How the embedded network was made, for `info string` and the docs.
pub const NET_INFO: &str = "768x256x2 CReLU, 22.4M self-play positions (round 2, +43.7 Elo vs nn6 in 800 games)";

/// One line describing the evaluation in use, e.g. for UCI `info string`.
pub fn describe() -> String {
    #[cfg(not(target_arch = "wasm32"))]
    if let Ok(path) = std::env::var("ARAB_NET") {
        return if net().is_some() { format!("NNUE from {path} (development file)") } else { "hand-crafted evaluation".into() };
    }
    if net().is_some() { format!("NNUE {NET_VERSION}-{NET_SHA256} ({NET_INFO})") } else { "hand-crafted evaluation".into() }
}

#[cfg(test)]
mod tests {
    #[test]
    fn embedded_net_fingerprint() {
        use sha2::{Digest, Sha256};
        let hex: String = Sha256::digest(super::EMBEDDED).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(&hex[..12], super::NET_SHA256, "nets/arab-nnue.bin changed: update NET_SHA256 and NET_VERSION");
    }
}

impl Network {
    pub fn from_bytes(b: &[u8]) -> Option<Network> {
        if b.len() != NET_BYTES { return None; }
        let v: Vec<i16> = b.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
        let (w1, rest) = v.split_at(INPUTS * HIDDEN);
        let (b1, rest) = rest.split_at(HIDDEN);
        let (w2, rest) = rest.split_at(2 * HIDDEN);
        Some(Network { w1: w1.to_vec(), b1: b1.to_vec(), w2: w2.to_vec(), b2: rest[0] })
    }
}

/// The embedded network, or None when the embedded file is empty (hand-crafted eval is used).
pub fn net() -> Option<&'static Network> {
    use std::sync::OnceLock;
    static N: OnceLock<Option<Network>> = OnceLock::new();
    N.get_or_init(|| {
        // Dev only: ARAB_NET=path loads a network file instead of the embedded one ("none" = hand-crafted eval).
        #[cfg(not(target_arch = "wasm32"))]
        if let Ok(path) = std::env::var("ARAB_NET") {
            if path == "none" { return None; }
            return std::fs::read(&path).ok().and_then(|b| Network::from_bytes(&b));
        }
        Network::from_bytes(EMBEDDED)
    }).as_ref()
}

/// Feature index of a piece seen from `persp`.
#[inline(always)]
pub fn feature(persp: usize, color: usize, kind: usize, sq: usize) -> usize {
    let s = if persp == WHITE { sq } else { sq ^ 56 };
    ((color != persp) as usize) * 384 + kind * 64 + s
}

pub type Acc = [[i16; HIDDEN]; 2];

pub fn refresh(n: &Network, pos: &Position, acc: &mut Acc) {
    for persp in 0..2 {
        acc[persp].copy_from_slice(&n.b1);
        for c in 0..2 {
            for k in 0..6 {
                let mut b = pos.pieces[k] & pos.colors[c];
                while b != 0 {
                    let sq = pop_lsb(&mut b);
                    add_row(&mut acc[persp], &n.w1, feature(persp, c, k, sq));
                }
            }
        }
    }
}

#[inline(always)]
fn add_row(a: &mut [i16; HIDDEN], w: &[i16], f: usize) {
    let row = &w[f * HIDDEN..(f + 1) * HIDDEN];
    for i in 0..HIDDEN { a[i] = a[i].wrapping_add(row[i]); }
}
#[inline(always)]
fn sub_row(a: &mut [i16; HIDDEN], w: &[i16], f: usize) {
    let row = &w[f * HIDDEN..(f + 1) * HIDDEN];
    for i in 0..HIDDEN { a[i] = a[i].wrapping_sub(row[i]); }
}

/// `to` = `from` updated for the piece differences between `old` and `new`.
pub fn update(n: &Network, old: &Position, new: &Position, from: &Acc, to: &mut Acc) {
    *to = *from;
    for c in 0..2 {
        for k in 0..6 {
            let o = old.pieces[k] & old.colors[c];
            let nw = new.pieces[k] & new.colors[c];
            let mut removed = o & !nw;
            let mut added = nw & !o;
            while removed != 0 {
                let sq = pop_lsb(&mut removed);
                for p in 0..2 { sub_row(&mut to[p], &n.w1, feature(p, c, k, sq)); }
            }
            while added != 0 {
                let sq = pop_lsb(&mut added);
                for p in 0..2 { add_row(&mut to[p], &n.w1, feature(p, c, k, sq)); }
            }
        }
    }
}

/// Evaluation in centipawns from the side to move.
pub fn evaluate(n: &Network, acc: &Acc, side: usize) -> i32 {
    let mut sum: i32 = 0;
    let (us, them) = (&acc[side], &acc[side ^ 1]);
    for i in 0..HIDDEN {
        sum += (us[i].clamp(0, QA as i16) as i32) * n.w2[i] as i32;
        sum += (them[i].clamp(0, QA as i16) as i32) * n.w2[HIDDEN + i] as i32;
    }
    (sum + n.b2 as i32) * SCALE / (QA * QB)
}

/// Full (non-incremental) evaluation, for tools and tests.
pub fn evaluate_pos(n: &Network, pos: &Position) -> i32 {
    let mut acc = [[0i16; HIDDEN]; 2];
    refresh(n, pos, &mut acc);
    evaluate(n, &acc, pos.side)
}

/// Training record: 32 bytes.
/// occ (u64), up to 32 piece nibbles in occupancy order (16 bytes), score (i16, White's view, cp),
/// result (u8: 0 Black wins, 1 draw, 2 White wins), side to move (u8), 4 spare bytes.
pub const RECORD: usize = 32;

pub fn pack(pos: &Position, score_white: i16, result: u8) -> [u8; RECORD] {
    let mut r = [0u8; RECORD];
    let occ = pos.occupied();
    r[..8].copy_from_slice(&occ.to_le_bytes());
    let mut b = occ;
    let mut i = 0;
    while b != 0 {
        let sq = pop_lsb(&mut b);
        let p = pos.board[sq];
        r[8 + i / 2] |= p << (4 * (i % 2));
        i += 1;
    }
    r[24..26].copy_from_slice(&score_white.to_le_bytes());
    r[26] = result;
    r[27] = pos.side as u8;
    r
}

/// Unpack into (pieces as (color, kind, sq), score_white, result, side).
pub fn unpack(r: &[u8]) -> (Vec<(usize, usize, usize)>, i16, u8, usize) {
    let mut occ = u64::from_le_bytes(r[..8].try_into().unwrap());
    let mut out = Vec::with_capacity(32);
    let mut i = 0;
    while occ != 0 {
        let sq = pop_lsb(&mut occ);
        let p = (r[8 + i / 2] >> (4 * (i % 2))) & 15;
        out.push((color_of(p), kind_of(p), sq));
        i += 1;
    }
    (out, i16::from_le_bytes([r[24], r[25]]), r[26], r[27] as usize)
}
