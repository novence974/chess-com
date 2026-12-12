//! محرك العرب (Arab Engine): an original chess engine for شطرنج العرب.
//! Written from scratch: no code, tables or networks from Stockfish or any other engine.

pub mod bitboard;
pub mod moves;
pub mod movegen;
pub mod position;
pub mod eval;
pub mod nnue;
pub mod pst_tuned;
pub mod search;
pub mod time;
pub mod tt;
pub mod uci;
#[cfg(target_arch = "wasm32")]
pub mod wasm;
