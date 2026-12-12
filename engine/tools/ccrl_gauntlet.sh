#!/usr/bin/env bash
# Gauntlet of محرك العرب against Stash versions with published CCRL Blitz ratings, run with cutechess-cli.
# Stash (GPL) and cutechess (GPL) are built from source into git-ignored engine/third_party/ and only run as
# separate processes. Openings: Stockfish's balanced 8moves_v3 book, random order, each opening twice with colours
# swapped. 10+0.1, 1 thread, Hash 16 for every engine, concurrency 3 (4-core machine).
#
# Anchors (CCRL Blitz 2'+1", see docs/ELO_LOG.md): Stash 17.0 2298, 20.0.1 2509, 21.0 2714, 25.0 2937, 27.0 3057, 29.0 3137.
#
# Usage: engine/tools/ccrl_gauntlet.sh [ROUNDS=65] [CONCURRENCY=3]   (games per opponent = 2 x ROUNDS)
# Needs: git, a C compiler, cmake and Qt6 (qt6-base-dev qt6-svg-dev qt6-5compat-dev) for cutechess.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TP="$ROOT/third_party"; mkdir -p "$TP"
ROUNDS="${1:-65}"; CONC="${2:-3}"
if [ ! -x "$TP/cutechess/build/cutechess-cli" ]; then
  [ -d "$TP/cutechess" ] || git clone --depth 1 https://github.com/cutechess/cutechess.git "$TP/cutechess"
  cmake -S "$TP/cutechess" -B "$TP/cutechess/build" -DCMAKE_BUILD_TYPE=Release
  make -C "$TP/cutechess/build" -j"$(nproc)" cli
fi
for v in v17.0 v20.0.1 v21.0 v25.0 v27.0 v29.0; do
  if [ ! -x "$TP/stash-$v/src/stash-bot" ]; then
    [ -d "$TP/stash-$v" ] || git clone --depth 1 --branch "$v" https://github.com/mhouppin/stash-bot.git "$TP/stash-$v"
    make -C "$TP/stash-$v/src" -j"$(nproc)" ARCH=x86-64-bmi2
  fi
done
if [ ! -f "$TP/8moves_v3.pgn" ]; then
  git clone --depth 1 --filter=blob:none --sparse https://github.com/official-stockfish/books.git "$TP/sfbooks"
  git -C "$TP/sfbooks" sparse-checkout set --no-cone /8moves_v3.pgn.zip
  unzip -o "$TP/sfbooks/8moves_v3.pgn.zip" -d "$TP"
fi
OUT="$ROOT/results/ccrl/gauntlet-$(date +%Y-%m-%d)"; mkdir -p "$ROOT/results/ccrl"
"$TP/cutechess/build/cutechess-cli" -tournament gauntlet -concurrency "$CONC" \
  -engine name="Arab Engine" cmd="$ROOT/target/release/arab-engine" \
  -engine name="Stash 17.0" cmd="$TP/stash-v17.0/src/stash-bot" \
  -engine name="Stash 20.0.1" cmd="$TP/stash-v20.0.1/src/stash-bot" \
  -engine name="Stash 21.0" cmd="$TP/stash-v21.0/src/stash-bot" \
  -engine name="Stash 25.0" cmd="$TP/stash-v25.0/src/stash-bot" \
  -engine name="Stash 27.0" cmd="$TP/stash-v27.0/src/stash-bot" \
  -engine name="Stash 29.0" cmd="$TP/stash-v29.0/src/stash-bot" \
  -each proto=uci tc=10+0.1 option.Hash=16 option.Threads=1 \
  -openings file="$TP/8moves_v3.pgn" format=pgn order=random plies=16 -repeat -games 2 -rounds "$ROUNDS" \
  -recover -srand 20261212 -ratinginterval 20 -pgnout "$OUT.pgn" | tee "$OUT.log"
python3 "$ROOT/tools/ccrl_rating.py" "$OUT.pgn"
