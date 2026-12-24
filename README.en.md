# Arab Chess · شطرنج العرب

[العربية](README.md) · [License](LICENSE) · [Contributing](CONTRIBUTING.md)

**▶ Try it now, free in your browser: https://arab-chess.pages.dev** — no install and no account, on desktop and mobile. Primary hosting is free Cloudflare Pages; deployment steps are in [docs/DEPLOY.md](docs/DEPLOY.md).

An open-source Arabic chess platform, built for Arabic speakers everywhere: play against the computer, a friend, or online, and learn for free in Arabic, from the browser on desktop and mobile.

It has a fast competitive 2D board and a realistic 3D over-the-board table, and you can switch between them mid-game without losing the clock or the move list. Learning is always free: openings explained in Arabic, 4,549 tactical puzzles, game analysis by the project's own chess engine (Arab Engine), and a personal coach that tracks your mistakes and trains you on them.

**Open source under the MIT License** — Copyright (c) 2026 novence974. You may use, modify, distribute, and even sell it, as long as you keep the copyright and license notice. See [LICENSE](LICENSE) (Arabic translation: [LICENSE.ar.md](LICENSE.ar.md)).

## Quick links

- [How to play](#how-to-play) · [Run it locally](#run-it-locally) · [Contribute](#contribute) · [Build on it](#build-on-it)
- [Contributing guide](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Documentation](docs/README.md) · [Activating accounts](docs/ACCOUNTS.md) · [Security](docs/SECURITY.md) · [Asset licenses](ASSETS_LICENSES.md)

## How to play

1. Open the site in your browser (or run it locally, next section).
2. Choose **Play**: a quick game, against the computer at eight levels, with a friend on the same device, or online via Lichess.
3. Switch between 2D and 3D at any time, and pick your room and piece set from "Rooms and sets".
4. After the game, press **Analyze the game** to see your mistakes and the best moves, explained in Arabic.
5. To learn: **Puzzles** for tactical training, and **Openings** for Arabic explanations of ideas, plans, and traps.

Arabic is the primary language; you can switch to English in Settings.

## Run it locally

You need [Node.js](https://nodejs.org) 20 or newer. Then:

```bash
git clone https://github.com/novence974/chess-com.git
cd chess-com
npm install
npm run dev
```

Open `http://localhost:5173`. To try it on your phone on the same Wi-Fi network, open the network address the command prints.

Useful commands:

```bash
npm test           # all tests
npm run typecheck  # type checking
npm run build      # production build in apps/web/dist
npm run e2e        # browser tests (after building)
npm start -w @arab-chess/server   # game server on port 8787
```

URL options: `?gl=webgl2` forces WebGL2 instead of WebGPU, and `?model=full|lite` picks the full or lite piece model.

## Contribute

Welcome, beginners included. Start with [CONTRIBUTING.md](CONTRIBUTING.md): open an issue before large changes, keep pull requests small, and run the tests before submitting. Questions in Arabic and English are welcome.

Easy first contributions: translate a string, fix a small bug, explain an opening in Arabic, or improve a document.

## Build on it

The project is split into independent packages you can reuse in your own project:

| Package | What it does |
| --- | --- |
| `packages/chess-core` | Chess rules, state, and FEN/PGN, with no graphics |
| `packages/game-controller` | Game session: clock, take-back, draws, save/restore |
| `packages/engine` + `engine/` | A unified engine interface and Arab Engine in Rust, compiled to WebAssembly |
| `packages/analysis` | Move analysis, move classification, tactical pattern detection |
| `packages/coach` | Player profile, mistake memory, training plan |
| `packages/rating` | Glicko-2 ratings |
| `packages/protocol` | Client/server network messages with validation |
| `packages/render` | The Babylon.js 3D scene |
| `apps/web` | The browser app (Vite) |
| `apps/server` | The Node + WebSocket game server |

Architecture details are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), progress in [`docs/PROGRESS.md`](docs/PROGRESS.md), and all documents are indexed in [`docs/README.md`](docs/README.md).

## What is in it today

- **Play:** four rooms, five 3D boards and five 3D piece sets, plus 12 2D board themes and 10 2D piece styles, a 3D chess clock, time controls from bullet to classical, premoves, take-back, resign and draw offers, automatic save/resume, and an installable PWA that works offline after the first visit.
- **Online:** via Lichess (secure OAuth sign-in from the browser): opponent search, friend challenges, chat, and draw offers. The project's own game server is in development and not deployed yet.
- **Learn:** 13 openings with original Arabic explanations and a line explorer, 4,549 puzzles in 13 categories plus a daily puzzle, ten-grade move analysis with tactical pattern detection and accuracy, and a personal coach with mistake memory and spaced repetition.
- **Import/export:** FIDE-standard PGN/FEN, and importing your games from Lichess and Chess.com.

## Deploy

The site is fully static after building, so it deploys to Vercel, Netlify, or Cloudflare Pages and publishes automatically on every push to `main`:

- **Vercel:** import the repository; settings are read from `vercel.json`.
- **Netlify:** import the repository; settings are read from `netlify.toml`.
- **Cloudflare Pages:** build command `npm run build`, output directory `apps/web/dist`.

## Licenses

- Code: open source under the [MIT License](LICENSE) (Arabic translation: [LICENSE.ar.md](LICENSE.ar.md)), Copyright (c) 2026 novence974.
- Arab Engine is covered by the same MIT License, with no Stockfish and no GPL in the project code. See `engine/README.md` and `engine/docs/LICENSES.md`.
- External assets and data keep their own licenses and are not covered by MIT: the piece model is CC BY 4.0 with attribution to its authors, and the HDRI and Lichess data (openings and puzzles) are CC0. See [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md).
- External GPL programs (such as Stockfish) are not part of this project and are not distributed with it.
