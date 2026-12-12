#!/usr/bin/env bash
# Fetch and build Stockfish 19 as a separate opponent binary for rating probes.
# Stockfish is GPL-3.0: it is only ever run as a separate process over UCI, never linked.
# Output: engine/third_party/stockfish/stockfish (git-ignored).
#
# Usage: engine/tools/get_stockfish.sh [ARCH]   (default ARCH=x86-64-avx2)
set -euo pipefail

TAG=sf_19
NET=nn-1a298aa575a0.nnue
ARCH="${1:-x86-64-avx2}"
JOBS="$(nproc 2>/dev/null || echo 4)"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/third_party/stockfish"
SRC="$DEST/src-$TAG"
mkdir -p "$DEST"

if [ -x "$DEST/stockfish" ] && "$DEST/stockfish" <<<"quit" 2>/dev/null | grep -q "Stockfish 19"; then
  echo "Stockfish 19 already built: $DEST/stockfish"
  exit 0
fi

if [ ! -d "$SRC" ]; then
  git clone --depth 1 --branch "$TAG" https://github.com/official-stockfish/stockfish.git "$SRC"
fi

cd "$SRC/src"
if [ ! -f "$NET" ] || [ "nn-$(sha256sum "$NET" | cut -c1-12).nnue" != "$NET" ]; then
  # data.stockfishchess.org works where tests.stockfishchess.org is blocked; the Makefile tries the latter.
  curl -fsSL --max-time 600 -o "$NET" "https://data.stockfishchess.org/nn/$NET"
  [ "nn-$(sha256sum "$NET" | cut -c1-12).nnue" = "$NET" ] || { echo "network hash mismatch" >&2; exit 1; }
fi

make -j"$JOBS" build ARCH="$ARCH"
cp stockfish "$DEST/stockfish"
"$DEST/stockfish" <<<"quit" | head -1
echo "Built: $DEST/stockfish"
