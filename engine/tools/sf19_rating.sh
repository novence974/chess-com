#!/usr/bin/env bash
# Rating test of محرك العرب against Stockfish 19 at several UCI_Elo levels near 50%.
# Openings: books/rand8-d8-80cp.epd (2000 positions, seeded shuffle), each played twice with colours swapped.
# Both engines: 1 thread, Hash 16. Time control 10+0.1. Stockfish runs as a separate process (GPL, not linked).
#
# Usage: engine/tools/sf19_rating.sh [CONCURRENCY] LEVEL:GAMES [LEVEL:GAMES ...]
#   e.g. engine/tools/sf19_rating.sh 3 2800:66 2850:68 2900:66
# Prerequisites: cargo build --release (in engine/), engine/tools/get_stockfish.sh.
# Output: engine/results/sf19/rating-<date>-elo<LEVEL>.log/.pgn, then the combined estimate (tools/sf19_rating.py).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONC="${1:-3}"; shift
SF="$ROOT/third_party/stockfish/stockfish"
ENGINE="$ROOT/target/release/arab-engine"
MATCH="$ROOT/target/release/arab-match"
[ -x "$SF" ] || { echo "run tools/get_stockfish.sh first" >&2; exit 1; }
DATE="$(date +%Y-%m-%d)"
LOGS=()
for spec in "$@"; do
  LEVEL="${spec%%:*}"; GAMES="${spec##*:}"
  OUT="$ROOT/results/sf19/rating-$DATE-elo$LEVEL"
  "$MATCH" --engine "$ENGINE" --engine "$SF" --games "$GAMES" --tc 10+0.1 --concurrency "$CONC" \
    --book "$ROOT/books/rand8-d8-80cp.epd" --seed "$LEVEL" --option Hash=16 \
    --option2 Threads=1 --option2 UCI_LimitStrength=true --option2 UCI_Elo="$LEVEL" \
    --pgn "$OUT.pgn" > "$OUT.log" 2>&1
  grep '^games' "$OUT.log" | tail -1
  LOGS+=("$LEVEL=$OUT.log")
done
python3 "$ROOT/tools/sf19_rating.py" "${LOGS[@]}"
