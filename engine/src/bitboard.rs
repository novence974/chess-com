//! Bitboards and attack tables (multiply-shift sliding-attack tables, searched at start-up from a fixed seed).
//! Square 0 = a1, 7 = h1, 56 = a8, 63 = h8.

use std::sync::OnceLock;

pub type Bitboard = u64;

pub const FILE_A: Bitboard = 0x0101_0101_0101_0101;
pub const FILE_H: Bitboard = FILE_A << 7;
pub const RANK_1: Bitboard = 0xFF;
pub const RANK_2: Bitboard = RANK_1 << 8;
pub const RANK_4: Bitboard = RANK_1 << 24;
pub const RANK_5: Bitboard = RANK_1 << 32;
pub const RANK_7: Bitboard = RANK_1 << 48;
pub const RANK_8: Bitboard = RANK_1 << 56;

#[inline(always)]
pub fn bit(sq: usize) -> Bitboard { 1u64 << sq }
#[inline(always)]
pub fn lsb(b: Bitboard) -> usize { b.trailing_zeros() as usize }
#[inline(always)]
pub fn pop_lsb(b: &mut Bitboard) -> usize { let s = b.trailing_zeros() as usize; *b &= *b - 1; s }
#[inline(always)]
pub fn popcnt(b: Bitboard) -> u32 { b.count_ones() }
#[inline(always)]
pub fn file_of(sq: usize) -> usize { sq & 7 }
#[inline(always)]
pub fn rank_of(sq: usize) -> usize { sq >> 3 }

pub struct Magic { mask: Bitboard, magic: u64, shift: u32, offset: usize }

pub struct Tables {
    pub pawn: [[Bitboard; 64]; 2],
    pub knight: [Bitboard; 64],
    pub king: [Bitboard; 64],
    bishop_magics: Vec<Magic>,
    rook_magics: Vec<Magic>,
    slider: Vec<Bitboard>,
    /// Squares strictly between two squares on a line (empty if not aligned).
    pub between: Vec<Bitboard>,
    /// Full line through two aligned squares (empty if not aligned).
    pub line: Vec<Bitboard>,
    pub zobrist_piece: [[u64; 64]; 12],
    pub zobrist_castle: [u64; 16],
    pub zobrist_ep: [u64; 8],
    pub zobrist_side: u64,
}

static TABLES: OnceLock<Tables> = OnceLock::new();

#[inline(always)]
pub fn tables() -> &'static Tables { TABLES.get_or_init(build_tables) }

/// Build everything up front (call once at start-up so the first search is not slowed).
pub fn init() { let _ = tables(); }

pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Self { Rng(seed) }
    pub fn next(&mut self) -> u64 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    /// A multiplier with exactly `k` set bits at random positions.
    fn with_bits(&mut self, k: u32) -> u64 {
        let mut m = 0u64;
        while m.count_ones() < k { m |= 1u64 << (self.next() >> 58); }
        m
    }
}

fn ray_attacks(sq: usize, occ: Bitboard, dirs: &[(i32, i32)]) -> Bitboard {
    let mut att = 0;
    let (f0, r0) = (file_of(sq) as i32, rank_of(sq) as i32);
    for &(df, dr) in dirs {
        let (mut f, mut r) = (f0 + df, r0 + dr);
        while (0..8).contains(&f) && (0..8).contains(&r) {
            let s = (r * 8 + f) as usize;
            att |= bit(s);
            if occ & bit(s) != 0 { break; }
            f += df; r += dr;
        }
    }
    att
}

const BISHOP_DIRS: [(i32, i32); 4] = [(1, 1), (1, -1), (-1, 1), (-1, -1)];
const ROOK_DIRS: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

fn relevant_mask(sq: usize, dirs: &[(i32, i32)]) -> Bitboard {
    let mut m = 0;
    let (f0, r0) = (file_of(sq) as i32, rank_of(sq) as i32);
    for &(df, dr) in dirs {
        let (mut f, mut r) = (f0 + df, r0 + dr);
        // Stop one short of the edge: edge squares never block anything beyond them.
        while (0..8).contains(&(f + df)) && (0..8).contains(&(r + dr)) {
            m |= bit((r * 8 + f) as usize);
            f += df; r += dr;
        }
    }
    m
}

/// Every subset of `mask`, in increasing numeric order (bit-by-bit counting inside the mask).
fn subsets(mask: Bitboard) -> Vec<Bitboard> {
    let squares: Vec<usize> = (0..64).filter(|&s| mask & bit(s) != 0).collect();
    (0..1u64 << squares.len())
        .map(|n| squares.iter().enumerate().filter(|(i, _)| n >> i & 1 == 1).fold(0, |acc, (_, &s)| acc | bit(s)))
        .collect()
}

/// Our own multiply-shift index for sliding attacks: for each square, search for a multiplier that maps
/// every blocker set of the square's mask to a table slot holding one attack set (sharing a slot is fine
/// when the attack sets are equal). Candidates are drawn with a fixed number of set bits, cycling 6..=9,
/// from a fixed seed, so the tables are identical on every run and platform.
fn find_magics(dirs: &[(i32, i32)], rng: &mut Rng, slider: &mut Vec<Bitboard>) -> Vec<Magic> {
    let mut out = Vec::with_capacity(64);
    for sq in 0..64 {
        let mask = relevant_mask(sq, dirs);
        let bits = popcnt(mask);
        let shift = 64 - bits;
        let blockers = subsets(mask);
        let attacks: Vec<Bitboard> = blockers.iter().map(|&b| ray_attacks(sq, b, dirs)).collect();
        let mut slots: Vec<Option<Bitboard>> = vec![None; 1 << bits];
        let mut filled: Vec<usize> = Vec::with_capacity(blockers.len());
        let mut tries = 0u32;
        let magic = loop {
            let candidate = rng.with_bits(6 + tries % 4);
            tries += 1;
            // Empty only the slots the previous candidate wrote.
            for &i in &filled { slots[i] = None; }
            filled.clear();
            let fits = blockers.iter().zip(&attacks).all(|(&b, &att)| {
                let i = (b.wrapping_mul(candidate) >> shift) as usize;
                match slots[i] { None => { slots[i] = Some(att); filled.push(i); true } Some(prev) => prev == att }
            });
            if fits { break candidate; }
        };
        let offset = slider.len();
        slider.extend(slots.iter().map(|x| x.unwrap_or(0)));
        out.push(Magic { mask, magic, shift, offset });
    }
    out
}

fn build_tables() -> Tables {
    let mut pawn = [[0u64; 64]; 2];
    let mut knight = [0u64; 64];
    let mut king = [0u64; 64];
    for sq in 0..64 {
        let (f, r) = (file_of(sq) as i32, rank_of(sq) as i32);
        let add = |t: &mut Bitboard, df: i32, dr: i32| {
            let (nf, nr) = (f + df, r + dr);
            if (0..8).contains(&nf) && (0..8).contains(&nr) { *t |= bit((nr * 8 + nf) as usize); }
        };
        add(&mut pawn[0][sq], -1, 1); add(&mut pawn[0][sq], 1, 1);
        add(&mut pawn[1][sq], -1, -1); add(&mut pawn[1][sq], 1, -1);
        for (df, dr) in [(1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)] { add(&mut knight[sq], df, dr); }
        for (df, dr) in [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)] { add(&mut king[sq], df, dr); }
    }
    let mut rng = Rng::new(0x5EED_A2AB_C4E5_5001);
    let mut slider = Vec::with_capacity(5248 + 102400);
    let bishop_magics = find_magics(&BISHOP_DIRS, &mut rng, &mut slider);
    let rook_magics = find_magics(&ROOK_DIRS, &mut rng, &mut slider);

    let mut between = vec![0u64; 64 * 64];
    let mut line = vec![0u64; 64 * 64];
    for a in 0..64 {
        for (dirs, _) in [(&BISHOP_DIRS, 0), (&ROOK_DIRS, 1)] {
            let att_a = ray_attacks(a, 0, dirs);
            for b in 0..64 {
                if a == b || att_a & bit(b) == 0 { continue; }
                let att_b = ray_attacks(b, 0, dirs);
                line[a * 64 + b] = (att_a & att_b) | bit(a) | bit(b);
                between[a * 64 + b] = ray_attacks(a, bit(b), dirs) & ray_attacks(b, bit(a), dirs);
            }
        }
    }
    // Fix `line`: att_a & att_b gives only the in-between part plus unrelated crossings; recompute exactly.
    for a in 0..64 {
        for b in 0..64 {
            if a == b || line[a * 64 + b] == 0 { continue; }
            let (fa, ra, fb, rb) = (file_of(a) as i32, rank_of(a) as i32, file_of(b) as i32, rank_of(b) as i32);
            let (df, dr) = ((fb - fa).signum(), (rb - ra).signum());
            let mut l = bit(a);
            for sgn in [1, -1] {
                let (mut f, mut r) = (fa + df * sgn, ra + dr * sgn);
                while (0..8).contains(&f) && (0..8).contains(&r) { l |= bit((r * 8 + f) as usize); f += df * sgn; r += dr * sgn; }
            }
            line[a * 64 + b] = l;
        }
    }

    let mut zr = Rng::new(0xA7AB_0C4E_55EE_D123);
    let mut zobrist_piece = [[0u64; 64]; 12];
    for p in zobrist_piece.iter_mut() { for s in p.iter_mut() { *s = zr.next(); } }
    let mut zobrist_castle = [0u64; 16];
    for c in zobrist_castle.iter_mut() { *c = zr.next(); }
    let mut zobrist_ep = [0u64; 8];
    for e in zobrist_ep.iter_mut() { *e = zr.next(); }
    let zobrist_side = zr.next();

    Tables { pawn, knight, king, bishop_magics, rook_magics, slider, between, line, zobrist_piece, zobrist_castle, zobrist_ep, zobrist_side }
}

#[inline(always)]
pub fn bishop_attacks(sq: usize, occ: Bitboard) -> Bitboard {
    let t = tables();
    let m = &t.bishop_magics[sq];
    t.slider[m.offset + ((occ & m.mask).wrapping_mul(m.magic) >> m.shift) as usize]
}
#[inline(always)]
pub fn rook_attacks(sq: usize, occ: Bitboard) -> Bitboard {
    let t = tables();
    let m = &t.rook_magics[sq];
    t.slider[m.offset + ((occ & m.mask).wrapping_mul(m.magic) >> m.shift) as usize]
}
#[inline(always)]
pub fn queen_attacks(sq: usize, occ: Bitboard) -> Bitboard { bishop_attacks(sq, occ) | rook_attacks(sq, occ) }
#[inline(always)]
pub fn knight_attacks(sq: usize) -> Bitboard { tables().knight[sq] }
#[inline(always)]
pub fn king_attacks(sq: usize) -> Bitboard { tables().king[sq] }
#[inline(always)]
pub fn pawn_attacks(color: usize, sq: usize) -> Bitboard { tables().pawn[color][sq] }
#[inline(always)]
pub fn between(a: usize, b: usize) -> Bitboard { tables().between[a * 64 + b] }
#[inline(always)]
pub fn line(a: usize, b: usize) -> Bitboard { tables().line[a * 64 + b] }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sliders_match_rays() {
        let mut rng = Rng::new(7);
        for _ in 0..2000 {
            let occ = rng.next() & rng.next();
            for sq in 0..64 {
                assert_eq!(bishop_attacks(sq, occ), ray_attacks(sq, occ, &BISHOP_DIRS));
                assert_eq!(rook_attacks(sq, occ), ray_attacks(sq, occ, &ROOK_DIRS));
            }
        }
    }
}
