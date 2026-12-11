# Game server + Stockfish 19 (unmodified official binary, run as a separate UCI process).
# Build from the repository root:  docker build -f apps/server/Dockerfile .
# Stockfish 19 built from the official sf_19 source tag (same recipe as engine/tools/get_stockfish.sh).
# Building from source avoids depending on release asset names, which changed in Stockfish 19.
FROM debian:bookworm-slim AS stockfish
ARG STOCKFISH_TAG=sf_19
ARG STOCKFISH_NET=nn-1a298aa575a0.nnue
# x86-64-avx2: Fly.io machines (AMD EPYC) support it.
ARG STOCKFISH_ARCH=x86-64-avx2
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN set -eux; \
    git clone --depth 1 --branch "$STOCKFISH_TAG" https://github.com/official-stockfish/Stockfish.git /sf; \
    cd /sf/src; \
    curl -fsSL --retry 3 --max-time 600 -o "$STOCKFISH_NET" "https://data.stockfishchess.org/nn/$STOCKFISH_NET"; \
    test "nn-$(sha256sum "$STOCKFISH_NET" | cut -c1-12).nnue" = "$STOCKFISH_NET"; \
    make -j"$(nproc)" build ARCH="$STOCKFISH_ARCH"; \
    strip stockfish; \
    printf 'uci\nquit\n' | ./stockfish | grep -m1 '^id name Stockfish'

FROM node:22-bookworm-slim
COPY --from=stockfish /sf/src/stockfish /usr/local/bin/stockfish

WORKDIR /app
COPY . .
RUN npm ci --omit=dev --workspace @arab-chess/server --include-workspace-root=false --ignore-scripts \
 && npm cache clean --force

ENV NODE_ENV=production \
    PORT=8080 \
    STOCKFISH_PATH=/usr/local/bin/stockfish
EXPOSE 8080
CMD ["node", "--experimental-strip-types", "--no-warnings", "apps/server/src/main.ts"]
