# Chess For Free

A completely free, privacy-first static chess analysis web app that fetches public games from Chess.com, runs Stockfish 19.0.2 WebAssembly directly in your browser, classifies every move using win-probability loss and tactical sacrifice detection, and summarizes player statistics locally in IndexedDB—with no backend, no login, no ads, and no paywalls.

> **Disclaimer:** Chess For Free is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Chess.com.

## Features

- **Official Chess.com Public API only:** Fetches `/pub/player/{username}`, `/pub/player/{username}/games/archives`, and monthly archive URLs sequentially (one request at a time), loading the newest month first and older months on demand. Excludes chess variants (`rules !== 'chess'`), handles HTTP 404/empty archives/HTTP 429 rate limits cleanly, re-checks ended months once for late games, checks stale caches after 1 hour, and enforces a 5-minute manual refresh cooldown.
- **In-browser Stockfish 19.0.2 WASM (`MultiPV 2`):** Uses the `stockfish` npm package (`stockfish-19-lite-single.js` + `.wasm`) inside a Web Worker with `MultiPV 2`, caching both top engine lines cleanly. Single-threaded WASM requires no `SharedArrayBuffer` or special `COOP`/`COEP` server headers.
- **Smart scheduling & performance:** Runs at depth 14 on desktop and depth 11 on mobile phones, skips engine calls on checkmate and stalemate positions, pauses background analysis whenever the tab is hidden, and immediately prioritizes any game opened on the Analysis screen.
- **11-label classification & Accuracy:** Scores are capped at ±1000 centipawns (forced mate treated as ±1000) and evaluated via win-probability drop (`effectiveLoss`) in strict order: `Opening`, `Forced`, `Genius`, `Sharp` (MultiPV 2 gap >= 150, not a simple recapture), `Best`, `Missed chance`, `Superb` (`< 20`), `Good` (`20 to < 50`), `Inaccuracy` (`50 to < 100`), `Mistake` (`100 to < 200`), and `Blunder` (`>= 200`). Per-move accuracy uses `103.1668 * exp(-0.04354 * d) - 3.1669` (clamped 0–100) and averages per player.
- **Interactive Analysis screen:** Original slate-and-ivory board palette with Cburnett pieces, live evaluation bar, best-move arrow, move list, keyboard and button replay controls, progress bar with cancel, and a White/Black Accuracy + 11-label move counter where tapping any count cycles through matching moves.
- **Home totals & friendly commentary:** Shows **totals from N analyzed games** and average player Accuracy (counting only the searched player's moves), analyzes the latest 10 standard games sequentially in the background with an **Analyze more** button, tracks streaks, badges, and week-over-week comparisons, and displays 15+ editable funny move lines per label with a toggle to turn jokes off and plain tips after mistakes, blunders, and missed chances.
- **Local IndexedDB caching:** Caches games and raw MultiPV-2 Stockfish scores (`engineVersion`, `depth`, `cacheVersion`, and `rulesVersion`) so the same game is never analyzed twice and rule changes reclassify immediately without re-running Stockfish.

## Project Configuration

All key settings live in two editable files:

- [`src/config/appConfig.ts`](src/config/appConfig.ts): App name (`Chess For Free`), optional `donationUrl` (hidden in footer and About page while empty), Stockfish 19.0.2 metadata, Cburnett and `lichess-org/chess-openings` attributions, engine depths (`14` desktop / `11` mobile), `MultiPV 2`, `±1000` evaluation cap, Accuracy curve & continuous 11-label thresholds, `cacheVersion`/`rulesVersion`, and sync cooldowns.
- [`src/config/commentaryTemplates.ts`](src/config/commentaryTemplates.ts): 15+ friendly, move-teasing templates for all 11 labels.

## Running Locally

### Prerequisites

- **Node.js 20+** (verified with Node.js 22) and **npm**

### Setup & Commands

```bash
# 1. Install dependencies (postinstall copies Stockfish WASM assets to public/stockfish/)
npm install

# 2. Start the development server
npm run dev

# 3. Run unit and component tests (Vitest)
npm test

# 4. Run the linter
npm run lint

# 5. Build the static production bundle (outputs to dist/)
npm run build

# 6. Preview the production build locally
npm run preview
```

## Deploying for Free

Because Chess For Free is a pure static site using the single-threaded Stockfish WASM build, it requires **no backend**, **no database**, and **no special cross-origin isolation headers**. Any free static host that serves `.js` as `text/javascript` and `.wasm` as `application/wasm` works out of the box.

### Option 1: Cloudflare Pages (Recommended)

1. Push this repository to GitHub or GitLab.
2. Open the Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Use these build settings:
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Deploy. Every push updates automatically on Cloudflare's free tier.

### Option 2: Netlify

1. Connect your repository in Netlify (or drag and drop the built `dist/` folder to Netlify Drop).
2. Use these settings:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
3. Deploy with zero environment variables required.

### Option 3: Vercel

1. Import the repository at [vercel.com/new](https://vercel.com/new).
2. Vercel auto-detects Vite (`npm run build` → `dist`). Click **Deploy**.

### Option 4: GitHub Pages

1. If deploying to a project subpath (`https://<username>.github.io/<repo-name>/`), build with the matching `--base` path:
   ```bash
   npx vite build --base=/<repo-name>/
   ```
   (For a root custom domain or `<username>.github.io` user site, `npm run build` works with the default `/` base.)
2. Publish the generated `dist/` folder via GitHub Actions (`actions/upload-pages-artifact` + `actions/deploy-pages`) or push `dist/` to your `gh-pages` branch.

## License & Attributions

- **Project License:** GNU General Public License v3.0 ([`LICENSE`](LICENSE)) because this repository ships Stockfish.
- **Stockfish 19.0.2:** Licensed under GPL-3.0. Source: [nmrugg/stockfish.js v19.0.2](https://github.com/nmrugg/stockfish.js/tree/v19.0.2), [stockfish@19.0.2 on npm](https://www.npmjs.com/package/stockfish/v/19.0.2), and [official-stockfish/Stockfish](https://github.com/official-stockfish/Stockfish).
- **Opening Book Data:** [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0-1.0).
- **Chess Piece Graphics:** Colin M. L. Burnett (Cburnett), licensed under CC BY-SA 3.0 / GPL-2.0+, bundled via `react-chessboard` (MIT).
- **Chess Rules & PGN Parsing:** `chess.js` (BSD-2-Clause).
