//! Pseudo-legal move generation. Legality (own king not left in check) is checked by make_move.

use crate::bitboard::*;
use crate::moves::*;
use crate::position::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum GenType {
    All,
    /// Captures and queen promotions (quiescence search).
    Noisy,
    /// Everything not in Noisy.
    Quiet,
}

#[inline(always)]
fn push_targets(list: &mut MoveList, from: usize, mut targets: Bitboard, them: Bitboard) {
    while targets != 0 {
        let to = pop_lsb(&mut targets);
        list.push(Move::new(from, to, if them & bit(to) != 0 { FLAG_CAPTURE } else { FLAG_QUIET }));
    }
}

fn push_promos(list: &mut MoveList, from: usize, to: usize, capture: bool, gen: GenType) {
    let base = FLAG_PROMO | if capture { FLAG_CAPTURE } else { 0 };
    // Queen promotions are noisy; under-promotions count as quiet.
    if gen != GenType::Quiet { list.push(Move::new(from, to, base | 3)); }
    if gen != GenType::Noisy {
        list.push(Move::new(from, to, base));
        list.push(Move::new(from, to, base | 2));
        list.push(Move::new(from, to, base | 1));
    }
}

pub fn generate(pos: &Position, list: &mut MoveList, gen: GenType) {
    let us = pos.side;
    let them_c = us ^ 1;
    let occ = pos.occupied();
    let them = pos.colors[them_c];
    let empty = !occ;
    let target = match gen { GenType::All => !pos.us(), GenType::Noisy => them, GenType::Quiet => empty };

    // Pawns
    let pawns = pos.pieces_of(us, PAWN);
    let (promo_rank, start_rank) = if us == WHITE { (RANK_7, RANK_2) } else { (RANK_2, RANK_7) };
    let fwd = |b: Bitboard| if us == WHITE { b << 8 } else { b >> 8 };
    let back = |sq: usize, n: usize| if us == WHITE { sq - 8 * n } else { sq + 8 * n };

    let normal = pawns & !promo_rank;
    let promoting = pawns & promo_rank;
    if gen != GenType::Noisy {
        let mut one = fwd(normal) & empty;
        let mut two = fwd(fwd(normal & start_rank) & empty) & empty;
        while one != 0 { let to = pop_lsb(&mut one); list.push(Move::new(back(to, 1), to, FLAG_QUIET)); }
        while two != 0 { let to = pop_lsb(&mut two); list.push(Move::new(back(to, 2), to, FLAG_DOUBLE)); }
    }
    if gen != GenType::Quiet {
        let mut p = normal;
        while p != 0 {
            let from = pop_lsb(&mut p);
            let mut caps = pawn_attacks(us, from) & them;
            while caps != 0 { let to = pop_lsb(&mut caps); list.push(Move::new(from, to, FLAG_CAPTURE)); }
            if pos.ep != NO_SQ && pawn_attacks(us, from) & bit(pos.ep as usize) != 0 {
                list.push(Move::new(from, pos.ep as usize, FLAG_EP));
            }
        }
    }
    let mut p = promoting;
    while p != 0 {
        let from = pop_lsb(&mut p);
        let to = if us == WHITE { from + 8 } else { from - 8 };
        if empty & bit(to) != 0 { push_promos(list, from, to, false, gen); }
        let mut caps = pawn_attacks(us, from) & them;
        while caps != 0 { let to = pop_lsb(&mut caps); push_promos(list, from, to, true, gen); }
    }

    // Pieces
    let mut b = pos.pieces_of(us, KNIGHT);
    while b != 0 { let s = pop_lsb(&mut b); push_targets(list, s, knight_attacks(s) & target, them); }
    let mut b = pos.pieces_of(us, BISHOP);
    while b != 0 { let s = pop_lsb(&mut b); push_targets(list, s, bishop_attacks(s, occ) & target, them); }
    let mut b = pos.pieces_of(us, ROOK);
    while b != 0 { let s = pop_lsb(&mut b); push_targets(list, s, rook_attacks(s, occ) & target, them); }
    let mut b = pos.pieces_of(us, QUEEN);
    while b != 0 { let s = pop_lsb(&mut b); push_targets(list, s, queen_attacks(s, occ) & target, them); }
    let k = pos.king_sq(us);
    push_targets(list, k, king_attacks(k) & target, them);

    // Castling
    if gen != GenType::Noisy && pos.castling != 0 {
        let (ks, qs, base) = if us == WHITE { (CASTLE_WK, CASTLE_WQ, 0) } else { (CASTLE_BK, CASTLE_BQ, 56) };
        if pos.castling & ks != 0 && occ & (bit(base + 5) | bit(base + 6)) == 0
            && !pos.is_attacked(base + 4, them_c) && !pos.is_attacked(base + 5, them_c) && !pos.is_attacked(base + 6, them_c) {
            list.push(Move::new(base + 4, base + 6, FLAG_KCASTLE));
        }
        if pos.castling & qs != 0 && occ & (bit(base + 1) | bit(base + 2) | bit(base + 3)) == 0
            && !pos.is_attacked(base + 4, them_c) && !pos.is_attacked(base + 3, them_c) && !pos.is_attacked(base + 2, them_c) {
            list.push(Move::new(base + 4, base + 2, FLAG_QCASTLE));
        }
    }
}

pub fn perft(pos: &Position, depth: u32) -> u64 {
    if depth == 0 { return 1; }
    let mut list = MoveList::new();
    generate(pos, &mut list, GenType::All);
    let mut n = 0;
    for m in list.iter() {
        let mut c = *pos;
        if !c.make_move(m) { continue; }
        n += if depth == 1 { 1 } else { perft(&c, depth - 1) };
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(fen: &str, d: u32) -> u64 { crate::bitboard::init(); perft(&Position::from_fen(fen).unwrap(), d) }
    #[test] fn start() { assert_eq!(p(START_FEN, 4), 197_281); assert_eq!(p(START_FEN, 5), 4_865_609); }
    #[test] fn kiwipete() { assert_eq!(p("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 4), 4_085_603); }
    #[test] fn pos3() { assert_eq!(p("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 5), 674_624); }
    #[test] fn pos4() { assert_eq!(p("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 4), 422_333); }
    #[test] fn pos5() { assert_eq!(p("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 4), 2_103_487); }
    #[test] fn pos6() { assert_eq!(p("r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", 4), 3_894_594); }
}
