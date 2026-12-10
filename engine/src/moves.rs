//! Move encoding: 16 bits = from (6) | to (6) | flag (4).

use crate::position::sq_name;

pub const FLAG_QUIET: u16 = 0;
pub const FLAG_DOUBLE: u16 = 1;
pub const FLAG_KCASTLE: u16 = 2;
pub const FLAG_QCASTLE: u16 = 3;
pub const FLAG_CAPTURE: u16 = 4;
pub const FLAG_EP: u16 = 5;
/// 8..11: promotion to N, B, R, Q. 12..15: the same with a capture.
pub const FLAG_PROMO: u16 = 8;

#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
pub struct Move(pub u16);

impl Move {
    pub const NULL: Move = Move(0);
    #[inline(always)]
    pub fn new(from: usize, to: usize, flag: u16) -> Move { Move(from as u16 | (to as u16) << 6 | flag << 12) }
    #[inline(always)]
    pub fn from(self) -> usize { (self.0 & 63) as usize }
    #[inline(always)]
    pub fn to(self) -> usize { ((self.0 >> 6) & 63) as usize }
    #[inline(always)]
    pub fn flag(self) -> u16 { self.0 >> 12 }
    #[inline(always)]
    pub fn is_capture(self) -> bool { self.flag() & FLAG_CAPTURE != 0 }
    #[inline(always)]
    pub fn is_promo(self) -> bool { self.flag() & FLAG_PROMO != 0 }
    /// Piece kind promoted to (KNIGHT..QUEEN).
    #[inline(always)]
    pub fn promo_kind(self) -> usize { (self.flag() & 3) as usize + 1 }
    #[inline(always)]
    pub fn is_null(self) -> bool { self.0 == 0 }
    #[inline(always)]
    pub fn is_quiet(self) -> bool { !self.is_capture() && !self.is_promo() }

    pub fn to_uci(self) -> String {
        if self.is_null() { return "0000".into(); }
        let mut s = sq_name(self.from()) + &sq_name(self.to());
        if self.is_promo() { s.push(b"nbrq"[self.promo_kind() - 1] as char); }
        s
    }
}

pub const MAX_MOVES: usize = 256;

pub struct MoveList { pub moves: [Move; MAX_MOVES], pub len: usize }

impl MoveList {
    #[inline(always)]
    pub fn new() -> Self { MoveList { moves: [Move::NULL; MAX_MOVES], len: 0 } }
    #[inline(always)]
    pub fn push(&mut self, m: Move) { self.moves[self.len] = m; self.len += 1; }
    pub fn iter(&self) -> impl Iterator<Item = Move> + '_ { self.moves[..self.len].iter().copied() }
}

impl Default for MoveList { fn default() -> Self { Self::new() } }
