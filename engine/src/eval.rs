//! Hand-crafted evaluation (phase 1). Every number here is our own; the structure is ready to be
//! tuned on self-play data (Texel method) and later replaced by our own NNUE.
//!
//! Scores are in centipawns from the side to move's point of view. Middle-game and end-game terms
//! are kept separately and blended by game phase.

use crate::bitboard::*;
use crate::position::*;
use std::sync::OnceLock;

#[derive(Clone, Copy, Default)]
struct S(i32, i32);
impl std::ops::Add for S { type Output = S; fn add(self, o: S) -> S { S(self.0 + o.0, self.1 + o.1) } }
impl std::ops::Sub for S { type Output = S; fn sub(self, o: S) -> S { S(self.0 - o.0, self.1 - o.1) } }
impl std::ops::AddAssign for S { fn add_assign(&mut self, o: S) { self.0 += o.0; self.1 += o.1; } }
impl std::ops::SubAssign for S { fn sub_assign(&mut self, o: S) { self.0 -= o.0; self.1 -= o.1; } }
impl std::ops::Mul<i32> for S { type Output = S; fn mul(self, k: i32) -> S { S(self.0 * k, self.1 * k) } }

/// Material, middle game / end game.
const MATERIAL: [S; 6] = [S(90, 115), S(330, 310), S(345, 330), S(470, 540), S(980, 1010), S(0, 0)];
/// Plain piece values for move ordering and SEE.
pub const SEE_VALUE: [i32; 6] = [100, 320, 330, 500, 950, 20000];

const PHASE_WEIGHT: [i32; 6] = [0, 1, 1, 2, 4, 0];
const MAX_PHASE: i32 = 24;

const BISHOP_PAIR: S = S(28, 52);
const TEMPO: i32 = 12;

const DOUBLED: S = S(-8, -22);
const ISOLATED: S = S(-11, -14);
const BACKWARD: S = S(-6, -9);
const CONNECTED: [S; 8] = [S(0, 0), S(3, 1), S(6, 3), S(9, 6), S(16, 14), S(28, 30), S(45, 55), S(0, 0)];
const PASSED: [S; 8] = [S(0, 0), S(2, 8), S(5, 12), S(10, 24), S(24, 44), S(48, 80), S(80, 130), S(0, 0)];
const PASSED_FREE_PATH: [i32; 8] = [0, 0, 2, 6, 14, 26, 42, 0];

const ROOK_OPEN: S = S(26, 10);
const ROOK_SEMI: S = S(12, 7);
const ROOK_SEVENTH: S = S(14, 24);
const KNIGHT_OUTPOST: S = S(22, 12);
const BISHOP_OUTPOST: S = S(12, 6);
const THREAT_BY_PAWN: S = S(48, 30);
const THREAT_BY_MINOR: S = S(22, 18);
const HANGING: S = S(18, 12);

/// Mobility: bonus per reachable square, centred on a typical count.
const MOB_W: [S; 6] = [S(0, 0), S(4, 4), S(5, 5), S(2, 5), S(1, 3), S(0, 0)];
const MOB_BASE: [i32; 6] = [0, 4, 6, 6, 12, 0];

/// King attack weight per attacking piece kind.
const KING_ATTACK_W: [i32; 6] = [0, 20, 20, 40, 80, 0];
const SHIELD_NEAR: i32 = 14;
const SHIELD_FAR: i32 = 7;
const SHIELD_MISSING: i32 = -16;
const KING_OPEN_FILE: i32 = -20;

struct Tables {
    /// Piece-square tables from White's point of view, indexed [kind][sq].
    pst: [[S; 64]; 6],
    passed_mask: [[Bitboard; 64]; 2],
    adjacent_files: [Bitboard; 8],
    forward_file: [[Bitboard; 64]; 2],
    king_zone: [Bitboard; 64],
}

static T: OnceLock<Tables> = OnceLock::new();
fn t() -> &'static Tables { T.get_or_init(build) }

fn build() -> Tables {
    let mut pst = [[S(0, 0); 64]; 6];
    for sq in 0..64 {
        let (f, r) = (file_of(sq) as i32, rank_of(sq) as i32);
        // Distances measured in half-squares from the centre, 1..7.
        let fd = (2 * f - 7).abs();
        let rd = (2 * r - 7).abs();
        let centre = (fd + rd) / 2; // 1..7
        let cheb = fd.max(rd) / 2; // 0..3

        // Pawns: push toward promotion, central pawns matter in the middle game.
        let central = if (f == 3 || f == 4) && (r == 3 || r == 4) { 14 } else if (2..=5).contains(&f) && (2..=4).contains(&r) { 5 } else { 0 };
        let flank_push = if r >= 4 && (f <= 1 || f >= 6) { -4 } else { 0 };
        let pawn_mg = [0, 0, 2, 5, 10, 18, 30, 0][r as usize] + central + flank_push;
        let pawn_eg = [0, 0, 4, 10, 20, 36, 60, 0][r as usize];
        pst[PAWN][sq] = if r == 0 || r == 7 { S(0, 0) } else { S(pawn_mg, pawn_eg) };

        pst[KNIGHT][sq] = S(28 - 9 * centre + if r == 0 { -8 } else { 0 }, 22 - 7 * centre);
        let long_diag = if f == r || f + r == 7 { 8 } else { 0 };
        pst[BISHOP][sq] = S(12 - 4 * centre + long_diag + if r == 0 { -6 } else { 0 }, 8 - 3 * centre);
        let rook_centre = if f == 3 || f == 4 { 6 } else if f == 2 || f == 5 { 2 } else { -2 };
        pst[ROOK][sq] = S(rook_centre + if r == 6 { 12 } else { 0 }, if r == 6 { 8 } else { 0 });
        pst[QUEEN][sq] = S(4 - 2 * cheb + if r == 0 { 0 } else if r >= 2 && r <= 5 { 2 } else { 0 }, 18 - 6 * cheb);

        // King: shelter on the back rank in the middle game, walk to the centre in the end game.
        let king_mg = match r {
            0 => [18, 30, 8, -6, -6, 8, 32, 20][f as usize],
            1 => [6, 6, -10, -20, -20, -10, 6, 6][f as usize],
            _ => -30 - 12 * (r - 2),
        };
        pst[KING][sq] = S(king_mg, 30 - 10 * cheb - 3 * centre);
    }
    for kind in 0..6 {
        for sq in 0..64 {
            pst[kind][sq] += S(crate::pst_tuned::TUNED_MG[kind * 64 + sq], crate::pst_tuned::TUNED_EG[kind * 64 + sq]);
        }
    }

    let mut adjacent_files = [0u64; 8];
    for f in 0..8 {
        if f > 0 { adjacent_files[f] |= FILE_A << (f - 1); }
        if f < 7 { adjacent_files[f] |= FILE_A << (f + 1); }
    }
    let mut passed_mask = [[0u64; 64]; 2];
    let mut forward_file = [[0u64; 64]; 2];
    let mut king_zone = [0u64; 64];
    for sq in 0..64 {
        let (f, r) = (file_of(sq), rank_of(sq));
        let files = (FILE_A << f) | adjacent_files[f];
        let ahead_w: Bitboard = if r < 7 { !0u64 << (8 * (r + 1)) } else { 0 };
        let ahead_b: Bitboard = if r > 0 { !0u64 >> (8 * (8 - r)) } else { 0 };
        passed_mask[WHITE][sq] = files & ahead_w;
        passed_mask[BLACK][sq] = files & ahead_b;
        forward_file[WHITE][sq] = (FILE_A << f) & ahead_w;
        forward_file[BLACK][sq] = (FILE_A << f) & ahead_b;
        king_zone[sq] = king_attacks(sq) | bit(sq);
    }
    Tables { pst, passed_mask, adjacent_files, forward_file, king_zone }
}

pub fn init() { let _ = t(); }

#[inline(always)]
fn rel_sq(color: usize, sq: usize) -> usize { if color == WHITE { sq } else { sq ^ 56 } }
#[inline(always)]
fn rel_rank(color: usize, sq: usize) -> usize { if color == WHITE { rank_of(sq) } else { 7 - rank_of(sq) } }

fn pawn_attack_span(color: usize, pawns: Bitboard) -> Bitboard {
    if color == WHITE { ((pawns << 9) & !FILE_A) | ((pawns << 7) & !FILE_H) }
    else { ((pawns >> 7) & !FILE_A) | ((pawns >> 9) & !FILE_H) }
}

/// Evaluate one side (White's terms added, Black's subtracted by the caller).
fn side_terms(pos: &Position, us: usize, attacks: &mut [Bitboard; 2], king_attack: &mut [i32; 2], phase_out: &mut i32) -> S {
    let tb = t();
    let them = us ^ 1;
    let occ = pos.occupied();
    let our_pawns = pos.pieces_of(us, PAWN);
    let their_pawns = pos.pieces_of(them, PAWN);
    let their_pawn_att = pawn_attack_span(them, their_pawns);
    let our_pawn_att = pawn_attack_span(us, our_pawns);
    let their_king = pos.king_sq(them);
    let their_zone = tb.king_zone[their_king];
    let mobility_area = !(pos.colors[us] & (pos.pieces[KING] | our_pawns)) & !their_pawn_att;

    let mut s = S(0, 0);
    let mut att_count = 0;
    let mut att_weight = 0;
    attacks[us] |= our_pawn_att;

    // Material + PST
    for kind in 0..6 {
        let mut b = pos.pieces_of(us, kind);
        *phase_out += PHASE_WEIGHT[kind] * popcnt(b) as i32;
        while b != 0 {
            let sq = pop_lsb(&mut b);
            s += MATERIAL[kind] + tb.pst[kind][rel_sq(us, sq)];
            if kind == PAWN || kind == KING { continue; }
            let att = match kind {
                KNIGHT => knight_attacks(sq),
                // X-ray through our own queen/rook/bishop so batteries count.
                BISHOP => bishop_attacks(sq, occ & !pos.pieces_of(us, QUEEN)),
                ROOK => rook_attacks(sq, occ & !(pos.pieces_of(us, QUEEN) | pos.pieces_of(us, ROOK))),
                _ => queen_attacks(sq, occ),
            };
            attacks[us] |= att;
            let mob = popcnt(att & mobility_area) as i32;
            s += MOB_W[kind] * (mob - MOB_BASE[kind]);
            let zone_hits = popcnt(att & their_zone) as i32;
            if zone_hits > 0 { att_count += 1; att_weight += KING_ATTACK_W[kind] * zone_hits; }

            let rr = rel_rank(us, sq);
            if kind == KNIGHT || kind == BISHOP {
                // Outpost: on the enemy half, defended by a pawn, never attackable by enemy pawns.
                let safe = tb.passed_mask[us][sq] & tb.adjacent_files[file_of(sq)] & their_pawns == 0;
                if (3..=5).contains(&rr) && safe && our_pawn_att & bit(sq) != 0 {
                    s += if kind == KNIGHT { KNIGHT_OUTPOST } else { BISHOP_OUTPOST };
                }
            }
            if kind == ROOK {
                let file = FILE_A << file_of(sq);
                if file & our_pawns == 0 { s += if file & their_pawns == 0 { ROOK_OPEN } else { ROOK_SEMI }; }
                if rr == 6 && (rel_rank(us, their_king) == 7 || their_pawns & if us == WHITE { RANK_7 } else { RANK_2 } != 0) {
                    s += ROOK_SEVENTH;
                }
            }
        }
    }
    if popcnt(pos.pieces_of(us, BISHOP)) >= 2 { s += BISHOP_PAIR; }

    // Pawn structure
    let mut b = our_pawns;
    while b != 0 {
        let sq = pop_lsb(&mut b);
        let f = file_of(sq);
        let rr = rel_rank(us, sq);
        let adj = tb.adjacent_files[f];
        if tb.forward_file[us][sq] & our_pawns != 0 { s += DOUBLED; }
        if adj & our_pawns == 0 { s += ISOLATED; }
        else {
            let phalanx = adj & our_pawns & (RANK_1 << (8 * rank_of(sq)));
            let supported = pawn_attacks(them, sq) & our_pawns;
            if phalanx | supported != 0 { s += CONNECTED[rr]; }
            else {
                // Backward: no friendly pawn beside or behind on adjacent files and the stop square is hit by an enemy pawn.
                let stop = if us == WHITE { sq + 8 } else { sq - 8 };
                let behind = tb.passed_mask[them][sq] & adj & our_pawns;
                if behind == 0 && rr < 6 && their_pawn_att & bit(stop) != 0 { s += BACKWARD; }
            }
        }
        if tb.passed_mask[us][sq] & their_pawns == 0 && tb.forward_file[us][sq] & our_pawns == 0 {
            s += PASSED[rr];
            let stop = if us == WHITE { sq + 8 } else { sq.wrapping_sub(8) };
            if stop < 64 {
                if occ & tb.forward_file[us][sq] == 0 { s += S(PASSED_FREE_PATH[rr] / 2, PASSED_FREE_PATH[rr]); }
                // King proximity to the stop square matters in the end game.
                let dist = |a: usize, b: usize| (file_of(a) as i32 - file_of(b) as i32).abs().max((rank_of(a) as i32 - rank_of(b) as i32).abs());
                let w = [0, 0, 0, 2, 4, 7, 10, 0][rr];
                s += S(0, w * (dist(their_king, stop) * 2 - dist(pos.king_sq(us), stop)));
            }
        }
    }

    king_attack[us] = if att_count >= 2 && pos.pieces_of(us, QUEEN) != 0 { att_weight * att_count } else if att_count >= 2 { att_weight * att_count / 2 } else { 0 };
    s
}

fn king_shelter(pos: &Position, us: usize) -> i32 {
    let k = pos.king_sq(us);
    if rel_rank(us, k) > 1 { return -20; }
    let our_pawns = pos.pieces_of(us, PAWN);
    let all_pawns = pos.pieces[PAWN];
    let kf = file_of(k).clamp(1, 6);
    let kr = rank_of(k) as i32;
    let dir = if us == WHITE { 1 } else { -1 };
    let mut score = 0;
    for f in kf - 1..=kf + 1 {
        let file = FILE_A << f;
        let at = |dr: i32| { let r = kr + dr * dir; (0..8).contains(&r) && our_pawns & file & (RANK_1 << (8 * r)) != 0 };
        if at(1) { score += SHIELD_NEAR; } else if at(2) { score += SHIELD_FAR; } else { score += SHIELD_MISSING; }
        if file & all_pawns == 0 { score += KING_OPEN_FILE; }
    }
    score
}

/// Threats: our attacks on their pieces that are under-defended or attacked by something cheaper.
fn threats(pos: &Position, us: usize, attacks: &[Bitboard; 2]) -> S {
    let them = us ^ 1;
    let mut s = S(0, 0);
    let their_non_pawns = pos.colors[them] & !(pos.pieces[PAWN] | pos.pieces[KING]);
    let by_pawn = pawn_attack_span(us, pos.pieces_of(us, PAWN)) & their_non_pawns;
    s += THREAT_BY_PAWN * popcnt(by_pawn) as i32;
    let mut minor_att = 0;
    let occ = pos.occupied();
    let mut b = pos.pieces_of(us, KNIGHT);
    while b != 0 { minor_att |= knight_attacks(pop_lsb(&mut b)); }
    let mut b = pos.pieces_of(us, BISHOP);
    while b != 0 { minor_att |= bishop_attacks(pop_lsb(&mut b), occ); }
    s += THREAT_BY_MINOR * popcnt(minor_att & pos.colors[them] & (pos.pieces[ROOK] | pos.pieces[QUEEN])) as i32;
    let hanging = pos.colors[them] & !pos.pieces[KING] & attacks[us] & !attacks[them];
    s += HANGING * popcnt(hanging) as i32;
    s
}

/// Static evaluation from the side to move's point of view.
pub fn evaluate(pos: &Position) -> i32 {
    if pos.insufficient_material() { return 0; }
    let mut attacks = [0u64; 2];
    let mut king_attack = [0i32; 2];
    let mut phase = 0;
    let mut s = side_terms(pos, WHITE, &mut attacks, &mut king_attack, &mut phase);
    s -= side_terms(pos, BLACK, &mut attacks, &mut king_attack, &mut phase);
    s += threats(pos, WHITE, &attacks);
    s -= threats(pos, BLACK, &attacks);
    // King safety: middle-game only; attack weight grows faster than linearly.
    let danger = |w: i32| ((w * w) / 1800).min(700);
    s.0 += king_shelter(pos, WHITE) - king_shelter(pos, BLACK);
    s.0 += danger(king_attack[WHITE]) - danger(king_attack[BLACK]);
    s.1 += (danger(king_attack[WHITE]) - danger(king_attack[BLACK])) / 4;

    let phase = phase.min(MAX_PHASE);
    let mut score = (s.0 * phase + s.1 * (MAX_PHASE - phase)) / MAX_PHASE;

    score = scale_endgame(pos, score);
    if pos.side == WHITE { score + TEMPO } else { -score + TEMPO }
}

/// Pull drawish end games toward zero and help convert won ones (White's point of view).
fn scale_endgame(pos: &Position, score: i32) -> i32 {
    let strong = if score > 0 { WHITE } else { BLACK };
    let weak = strong ^ 1;
    let strong_pawns = popcnt(pos.pieces_of(strong, PAWN));
    let np = |c: usize| {
        popcnt(pos.pieces_of(c, KNIGHT)) as i32 * 3 + popcnt(pos.pieces_of(c, BISHOP)) as i32 * 3
            + popcnt(pos.pieces_of(c, ROOK)) as i32 * 5 + popcnt(pos.pieces_of(c, QUEEN)) as i32 * 9
    };
    let (sm, wm) = (np(strong), np(weak));
    // No pawns and at most a minor piece up: very hard to win.
    if strong_pawns == 0 && sm - wm <= 3 { return score / 8; }
    // Opposite-coloured bishops with nothing else: drawish.
    if sm == 3 && wm == 3 && pos.pieces[KNIGHT] == 0 && popcnt(pos.pieces[BISHOP]) == 2 {
        const LIGHT: Bitboard = 0x55AA_55AA_55AA_55AA;
        let wb = pos.pieces_of(WHITE, BISHOP); let bb = pos.pieces_of(BLACK, BISHOP);
        if (wb & LIGHT != 0) != (bb & LIGHT != 0) { return score / 2; }
    }
    // Lone king against material: drive it to the edge and bring our king closer.
    if pos.colors[weak] == pos.pieces_of(weak, KING) && sm >= 5 {
        let wk = pos.king_sq(weak); let sk = pos.king_sq(strong);
        let edge = (2 * file_of(wk) as i32 - 7).abs() + (2 * rank_of(wk) as i32 - 7).abs();
        let close = 14 - ((file_of(wk) as i32 - file_of(sk) as i32).abs() + (rank_of(wk) as i32 - rank_of(sk) as i32).abs());
        let bonus = 200 + edge * 12 + close * 8;
        return score + if strong == WHITE { bonus } else { -bonus };
    }
    score
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ev(fen: &str) -> i32 { crate::bitboard::init(); evaluate(&Position::from_fen(fen).unwrap()) }
    #[test]
    fn symmetric() {
        // Mirrored positions must score the same for the side to move.
        let a = ev("r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4");
        let b = ev("rnbqk2r/pppp1ppp/5n2/2b1p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R b KQkq - 4 4");
        assert_eq!(a, b);
    }
    #[test]
    fn material_counts() { assert!(ev("4k3/8/8/8/8/8/8/3QK3 w - - 0 1") > 800); }
    #[test]
    fn draws() { assert_eq!(ev("4k3/8/8/8/8/8/8/3NK3 w - - 0 1"), 0); }
}
