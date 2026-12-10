//! Position, FEN, make-move (copy-make) and attack queries.

use crate::bitboard::*;
use crate::moves::*;

pub const WHITE: usize = 0;
pub const BLACK: usize = 1;

pub const PAWN: usize = 0;
pub const KNIGHT: usize = 1;
pub const BISHOP: usize = 2;
pub const ROOK: usize = 3;
pub const QUEEN: usize = 4;
pub const KING: usize = 5;

pub const NO_PIECE: u8 = 12;
#[inline(always)]
pub fn make_piece(color: usize, kind: usize) -> u8 { (color * 6 + kind) as u8 }
#[inline(always)]
pub fn kind_of(p: u8) -> usize { (p % 6) as usize }
#[inline(always)]
pub fn color_of(p: u8) -> usize { (p / 6) as usize }

pub const CASTLE_WK: u8 = 1;
pub const CASTLE_WQ: u8 = 2;
pub const CASTLE_BK: u8 = 4;
pub const CASTLE_BQ: u8 = 8;

/// Castling rights kept when a move touches the square.
const CASTLE_KEEP: [u8; 64] = {
    let mut t = [15u8; 64];
    t[0] = 15 & !CASTLE_WQ; t[7] = 15 & !CASTLE_WK; t[4] = 15 & !(CASTLE_WK | CASTLE_WQ);
    t[56] = 15 & !CASTLE_BQ; t[63] = 15 & !CASTLE_BK; t[60] = 15 & !(CASTLE_BK | CASTLE_BQ);
    t
};

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
pub const NO_SQ: u8 = 64;

#[derive(Clone, Copy)]
pub struct Position {
    pub pieces: [Bitboard; 6],
    pub colors: [Bitboard; 2],
    pub board: [u8; 64],
    pub side: usize,
    pub castling: u8,
    pub ep: u8,
    pub halfmove: u16,
    pub fullmove: u16,
    pub hash: u64,
    /// Pawn-only hash (for a future pawn cache).
    pub pawn_hash: u64,
}

pub fn sq_name(sq: usize) -> String {
    format!("{}{}", (b'a' + file_of(sq) as u8) as char, rank_of(sq) + 1)
}
pub fn parse_sq(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.len() < 2 || !(b'a'..=b'h').contains(&b[0]) || !(b'1'..=b'8').contains(&b[1]) { return None; }
    Some(((b[1] - b'1') * 8 + (b[0] - b'a')) as usize)
}

impl Position {
    pub fn startpos() -> Self { Self::from_fen(START_FEN).unwrap() }

    pub fn from_fen(fen: &str) -> Result<Self, String> {
        let mut parts = fen.split_whitespace();
        let placement = parts.next().ok_or("empty FEN")?;
        let mut p = Position {
            pieces: [0; 6], colors: [0; 2], board: [NO_PIECE; 64], side: WHITE, castling: 0, ep: NO_SQ,
            halfmove: 0, fullmove: 1, hash: 0, pawn_hash: 0,
        };
        let (mut rank, mut file) = (7i32, 0i32);
        for ch in placement.chars() {
            match ch {
                '/' => { rank -= 1; file = 0; }
                '1'..='8' => file += ch as i32 - '0' as i32,
                _ => {
                    let kind = match ch.to_ascii_lowercase() {
                        'p' => PAWN, 'n' => KNIGHT, 'b' => BISHOP, 'r' => ROOK, 'q' => QUEEN, 'k' => KING,
                        _ => return Err(format!("bad piece {ch}")),
                    };
                    let color = if ch.is_ascii_uppercase() { WHITE } else { BLACK };
                    if !(0..8).contains(&rank) || !(0..8).contains(&file) { return Err("bad FEN layout".into()); }
                    p.put(color, kind, (rank * 8 + file) as usize);
                    file += 1;
                }
            }
        }
        if popcnt(p.pieces[KING] & p.colors[WHITE]) != 1 || popcnt(p.pieces[KING] & p.colors[BLACK]) != 1 {
            return Err("each side needs exactly one king".into());
        }
        p.side = if parts.next() == Some("b") { BLACK } else { WHITE };
        let c = parts.next().unwrap_or("-");
        if c.contains('K') { p.castling |= CASTLE_WK; }
        if c.contains('Q') { p.castling |= CASTLE_WQ; }
        if c.contains('k') { p.castling |= CASTLE_BK; }
        if c.contains('q') { p.castling |= CASTLE_BQ; }
        // Drop rights the board contradicts (a missing king or rook).
        let w = p.colors[WHITE]; let b = p.colors[BLACK];
        if p.board[4] != make_piece(WHITE, KING) { p.castling &= !(CASTLE_WK | CASTLE_WQ); }
        if p.board[7] != make_piece(WHITE, ROOK) || w & bit(7) == 0 { p.castling &= !CASTLE_WK; }
        if p.board[0] != make_piece(WHITE, ROOK) { p.castling &= !CASTLE_WQ; }
        if p.board[60] != make_piece(BLACK, KING) { p.castling &= !(CASTLE_BK | CASTLE_BQ); }
        if p.board[63] != make_piece(BLACK, ROOK) || b & bit(63) == 0 { p.castling &= !CASTLE_BK; }
        if p.board[56] != make_piece(BLACK, ROOK) { p.castling &= !CASTLE_BQ; }
        if let Some(e) = parts.next().and_then(parse_sq) {
            // Keep the ep square only if a pawn can actually capture there (consistent hashing).
            if pawn_attacks(p.side ^ 1, e) & p.pieces[PAWN] & p.colors[p.side] != 0 { p.ep = e as u8; }
        }
        p.halfmove = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        p.fullmove = parts.next().and_then(|s| s.parse().ok()).unwrap_or(1).max(1);
        p.hash = p.compute_hash();
        Ok(p)
    }

    pub fn compute_hash(&self) -> u64 {
        let t = tables();
        let mut h = 0;
        let mut ph = 0;
        for sq in 0..64 {
            let pc = self.board[sq];
            if pc != NO_PIECE {
                h ^= t.zobrist_piece[pc as usize][sq];
                if kind_of(pc) == PAWN { ph ^= t.zobrist_piece[pc as usize][sq]; }
            }
        }
        let _ = ph;
        h ^= t.zobrist_castle[self.castling as usize];
        if self.ep != NO_SQ { h ^= t.zobrist_ep[file_of(self.ep as usize)]; }
        if self.side == BLACK { h ^= t.zobrist_side; }
        h
    }

    pub fn fen(&self) -> String {
        let mut s = String::new();
        for rank in (0..8).rev() {
            let mut empty = 0;
            for file in 0..8 {
                let pc = self.board[rank * 8 + file];
                if pc == NO_PIECE { empty += 1; continue; }
                if empty > 0 { s.push_str(&empty.to_string()); empty = 0; }
                let ch = b"PNBRQK"[kind_of(pc)] as char;
                s.push(if color_of(pc) == WHITE { ch } else { ch.to_ascii_lowercase() });
            }
            if empty > 0 { s.push_str(&empty.to_string()); }
            if rank > 0 { s.push('/'); }
        }
        let mut c = String::new();
        if self.castling & CASTLE_WK != 0 { c.push('K'); }
        if self.castling & CASTLE_WQ != 0 { c.push('Q'); }
        if self.castling & CASTLE_BK != 0 { c.push('k'); }
        if self.castling & CASTLE_BQ != 0 { c.push('q'); }
        if c.is_empty() { c.push('-'); }
        let ep = if self.ep == NO_SQ { "-".to_string() } else { sq_name(self.ep as usize) };
        format!("{s} {} {c} {ep} {} {}", if self.side == WHITE { 'w' } else { 'b' }, self.halfmove, self.fullmove)
    }

    #[inline(always)]
    fn put(&mut self, color: usize, kind: usize, sq: usize) {
        let pc = make_piece(color, kind);
        self.board[sq] = pc;
        self.pieces[kind] |= bit(sq);
        self.colors[color] |= bit(sq);
        let z = tables().zobrist_piece[pc as usize][sq];
        self.hash ^= z;
        if kind == PAWN { self.pawn_hash ^= z; }
    }
    #[inline(always)]
    fn remove(&mut self, sq: usize) {
        let pc = self.board[sq];
        let (kind, color) = (kind_of(pc), color_of(pc));
        self.board[sq] = NO_PIECE;
        self.pieces[kind] &= !bit(sq);
        self.colors[color] &= !bit(sq);
        let z = tables().zobrist_piece[pc as usize][sq];
        self.hash ^= z;
        if kind == PAWN { self.pawn_hash ^= z; }
    }

    #[inline(always)]
    pub fn occupied(&self) -> Bitboard { self.colors[0] | self.colors[1] }
    #[inline(always)]
    pub fn us(&self) -> Bitboard { self.colors[self.side] }
    #[inline(always)]
    pub fn them(&self) -> Bitboard { self.colors[self.side ^ 1] }
    #[inline(always)]
    pub fn pieces_of(&self, color: usize, kind: usize) -> Bitboard { self.pieces[kind] & self.colors[color] }
    #[inline(always)]
    pub fn king_sq(&self, color: usize) -> usize { lsb(self.pieces[KING] & self.colors[color]) }

    /// All pieces of either colour attacking `sq` given occupancy `occ`.
    #[inline]
    pub fn attackers_to(&self, sq: usize, occ: Bitboard) -> Bitboard {
        (pawn_attacks(BLACK, sq) & self.pieces_of(WHITE, PAWN))
            | (pawn_attacks(WHITE, sq) & self.pieces_of(BLACK, PAWN))
            | (knight_attacks(sq) & self.pieces[KNIGHT])
            | (king_attacks(sq) & self.pieces[KING])
            | (bishop_attacks(sq, occ) & (self.pieces[BISHOP] | self.pieces[QUEEN]))
            | (rook_attacks(sq, occ) & (self.pieces[ROOK] | self.pieces[QUEEN]))
    }

    #[inline]
    pub fn is_attacked(&self, sq: usize, by: usize) -> bool {
        let them = self.colors[by];
        let occ = self.occupied();
        (pawn_attacks(by ^ 1, sq) & self.pieces[PAWN] & them) != 0
            || (knight_attacks(sq) & self.pieces[KNIGHT] & them) != 0
            || (king_attacks(sq) & self.pieces[KING] & them) != 0
            || (bishop_attacks(sq, occ) & (self.pieces[BISHOP] | self.pieces[QUEEN]) & them) != 0
            || (rook_attacks(sq, occ) & (self.pieces[ROOK] | self.pieces[QUEEN]) & them) != 0
    }

    #[inline]
    pub fn in_check(&self) -> bool { self.is_attacked(self.king_sq(self.side), self.side ^ 1) }

    /// Make a pseudo-legal move in place. Returns false if it leaves the mover's king in check
    /// (the position is then garbage: callers copy before making).
    pub fn make_move(&mut self, m: Move) -> bool {
        let t = tables();
        let (from, to, flag) = (m.from(), m.to(), m.flag());
        let us = self.side;
        let mover = self.board[from];
        let kind = kind_of(mover);

        if self.ep != NO_SQ { self.hash ^= t.zobrist_ep[file_of(self.ep as usize)]; self.ep = NO_SQ; }
        self.halfmove += 1;
        if m.is_capture() {
            let cap_sq = if flag == FLAG_EP { if us == WHITE { to - 8 } else { to + 8 } } else { to };
            self.remove(cap_sq);
            self.halfmove = 0;
        }
        self.remove(from);
        let placed = if m.is_promo() { m.promo_kind() } else { kind };
        self.put(us, placed, to);
        if kind == PAWN {
            self.halfmove = 0;
            if flag == FLAG_DOUBLE {
                let e = (from + to) / 2;
                if pawn_attacks(us, e) & self.pieces_of(us ^ 1, PAWN) != 0 {
                    self.ep = e as u8;
                    self.hash ^= t.zobrist_ep[file_of(e)];
                }
            }
        } else if flag == FLAG_KCASTLE {
            self.remove(from + 3); self.put(us, ROOK, from + 1);
        } else if flag == FLAG_QCASTLE {
            self.remove(from - 4); self.put(us, ROOK, from - 1);
        }
        let nc = self.castling & CASTLE_KEEP[from] & CASTLE_KEEP[to];
        if nc != self.castling {
            self.hash ^= t.zobrist_castle[self.castling as usize] ^ t.zobrist_castle[nc as usize];
            self.castling = nc;
        }
        self.side ^= 1;
        self.hash ^= t.zobrist_side;
        if us == BLACK { self.fullmove += 1; }
        !self.is_attacked(self.king_sq(us), us ^ 1)
    }

    pub fn make_null(&mut self) {
        let t = tables();
        if self.ep != NO_SQ { self.hash ^= t.zobrist_ep[file_of(self.ep as usize)]; self.ep = NO_SQ; }
        self.side ^= 1;
        self.hash ^= t.zobrist_side;
        self.halfmove += 1;
    }

    /// Side has a piece other than pawns and the king.
    #[inline]
    pub fn has_non_pawn(&self, color: usize) -> bool {
        (self.colors[color] & !(self.pieces[PAWN] | self.pieces[KING])) != 0
    }

    pub fn insufficient_material(&self) -> bool {
        if self.pieces[PAWN] | self.pieces[ROOK] | self.pieces[QUEEN] != 0 { return false; }
        let minors = self.pieces[KNIGHT] | self.pieces[BISHOP];
        if popcnt(minors) <= 1 { return true; }
        // Bishops only, all on one colour.
        if self.pieces[KNIGHT] == 0 {
            const LIGHT: Bitboard = 0x55AA_55AA_55AA_55AA;
            let b = self.pieces[BISHOP];
            return b & LIGHT == 0 || b & !LIGHT == 0;
        }
        false
    }

    /// Is this pseudo-legal move legal? (Copies the position; used outside the hot search loop.)
    pub fn is_legal(&self, m: Move) -> bool { let mut c = *self; c.make_move(m) }

    pub fn legal_moves(&self) -> Vec<Move> {
        let mut list = MoveList::new();
        crate::movegen::generate(self, &mut list, crate::movegen::GenType::All);
        list.iter().filter(|&m| self.is_legal(m)).collect()
    }

    pub fn parse_uci(&self, s: &str) -> Option<Move> {
        self.legal_moves().into_iter().find(|m| m.to_uci() == s)
    }

    /// Is a move pseudo-legal in this position? (Validates hash-table moves, which can collide.)
    pub fn is_pseudo_legal(&self, m: Move) -> bool {
        if m.is_null() { return false; }
        let mut list = MoveList::new();
        crate::movegen::generate(self, &mut list, crate::movegen::GenType::All);
        let found = list.iter().any(|x| x == m);
        found
    }
}
