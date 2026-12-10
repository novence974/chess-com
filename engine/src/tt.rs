//! Transposition table: one 16-byte entry per slot, always-replace unless a deeper entry for the
//! same position is already there.

use crate::moves::Move;

pub const BOUND_NONE: u8 = 0;
pub const BOUND_UPPER: u8 = 1;
pub const BOUND_LOWER: u8 = 2;
pub const BOUND_EXACT: u8 = 3;

#[derive(Clone, Copy, Default)]
pub struct Entry {
    pub key: u64,
    pub mv: Move,
    pub score: i16,
    pub eval: i16,
    pub depth: i8,
    /// bound (2 bits) | age << 2
    pub meta: u8,
}

impl Entry {
    #[inline(always)]
    pub fn bound(&self) -> u8 { self.meta & 3 }
}

pub struct TT { table: Vec<Entry>, mask: usize, age: u8 }

impl TT {
    pub fn new(mb: usize) -> TT {
        let n = (mb.max(1) * 1024 * 1024 / std::mem::size_of::<Entry>()).next_power_of_two() / 2;
        TT { table: vec![Entry::default(); n.max(1024)], mask: n.max(1024) - 1, age: 0 }
    }
    pub fn resize(&mut self, mb: usize) { *self = TT::new(mb); }
    pub fn clear(&mut self) { self.table.iter_mut().for_each(|e| *e = Entry::default()); self.age = 0; }
    pub fn new_search(&mut self) { self.age = (self.age + 1) & 63; }

    #[inline(always)]
    pub fn probe(&self, key: u64) -> Option<Entry> {
        let e = self.table[key as usize & self.mask];
        if e.key == key && e.meta & 3 != BOUND_NONE { Some(e) } else { None }
    }

    #[inline(always)]
    pub fn store(&mut self, key: u64, mv: Move, score: i32, eval: i32, depth: i32, bound: u8) {
        let slot = &mut self.table[key as usize & self.mask];
        let same = slot.key == key;
        let old_age = slot.meta >> 2;
        // Keep a deeper result for the same position from this search, unless the new one is exact.
        if same && old_age == self.age && bound != BOUND_EXACT && (slot.depth as i32) > depth + 3 { return; }
        let mv = if mv.is_null() && same { slot.mv } else { mv };
        *slot = Entry { key, mv, score: score as i16, eval: eval as i16, depth: depth.clamp(-1, 127) as i8, meta: bound | (self.age << 2) };
    }

    /// Permille of slots written in the current search (UCI hashfull).
    pub fn hashfull(&self) -> u32 {
        let n = self.table.len().min(1000);
        self.table[..n].iter().filter(|e| e.meta & 3 != 0 && e.meta >> 2 == self.age).count() as u32 * 1000 / n as u32
    }
}
