# lichess.coach (`lichess-analyzer`)

A full-stack Lichess chess analytics, game review, and interactive Stockfish analysis platform built with **Bun**, **Hono**, **PostgreSQL 18**, and **Next.js 16**.

## Features

- **Parallel Lichess Sync** — Chunked concurrent NDJSON streaming for 1,000+ games with real-time Server-Sent Events (SSE) progress and instant in-button cancel (`POST /api/users/:username/sync/cancel`).
- **Game Review (`/games/[id]`)** — Chess.com-style move classification badges (Brilliant, Great, Best, Excellent, Good, Book, Interesting, Inaccuracy, Mistake, Miss, Blunder), interactive Evaluation Graph & Move Time scrubbing, Coach Panel, and client-side Stockfish WASM analysis.
- **Analysis Board (`/analysis`)** — Lichess-style analysis sandbox with MultiPV Stockfish WASM lines, Lichess Cloud Eval, Threat mode, branching variation tree, **My Book** personal opening explorer, and FEN/PGN import/export.
- **Analytics Dashboards** — Compact overview cards with full-window expandable panels across every view:
  - **Overview (`/`)** — Rating history, accuracy, phase breakdown, and recent games.
  - **Games (`/games`)** — Searchable, filterable game history.
  - **Reports (`/reports`)** — Time-control performance and peak/low game breakdowns.
  - **Losses (`/losses`)** — Turning-point blunders and loss summaries.
  - **Patterns (`/patterns`)** — Tactical mistake and recurring pattern detection.
  - **Openings (`/openings`)** — Personal opening tree and development statistics.
  - **Trades (`/trades`)** — Piece exchange and recapture quality analysis.
- **Customization & UX** — Collapsible right navigation sidebar and Settings drawer (Lichess account, dark/light theme, 5 board color themes, 4 piece styles, 3 border styles, coordinates, animation speed, filter defaults, and engine defaults).

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Backend** | Bun, Hono, PostgreSQL 18 (`pg`), `chess.js`, Bun Worker pool, LRU/TTL response cache, rate limiting & input validation |
| **Frontend** | Next.js 16 (App Router + Turbopack), React 19, Tailwind CSS v4, shadcn/ui, Chessground, Stockfish WASM (`stockfish.js`), Recharts v3, Lucide icons |

## Project Structure

```text
lichess-analyzer/
├── backend/
│   ├── src/
│   │   ├── analyzer/        # Eval math, patterns, trades, game analyzer & aggregators
│   │   ├── db/              # PostgreSQL pool, queries & migrations
│   │   ├── lichess/         # Chunked Lichess NDJSON client & Cloud Eval fetcher
│   │   ├── routes/          # Hono API routes & security tests
│   │   ├── services/        # Parallel sync pipeline, Bun Worker pool & LRU cache
│   │   ├── index.ts         # Server entrypoint (:4000)
│   │   └── security.ts      # Rate limiters, headers, validators & sanitizers
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── public/              # Move badges, Staunty pieces, Stockfish WASM, icons
│   ├── src/
│   │   ├── app/             # Next.js 16 App Router pages, SEO & metadata routes
│   │   ├── components/      # Chess board, charts, review, analysis, layout & ui
│   │   ├── lib/             # App context, API clients, move tree, formatting & types
│   │   └── styles/          # Chessground board themes & CSS overrides
│   ├── AGENTS.md            # Auto-generated Next.js 16 agent rules
│   └── package.json
├── scripts/
│   ├── dev.ts               # Concurrent development launcher
│   ├── ensure-postgres.ts   # Local PostgreSQL start/stop helper
│   └── start.ts             # Production supervisor (auto-reloads on BUILD_ID change)
├── docker-compose.yml       # PostgreSQL 18 service
├── start.sh                 # Convenience wrapper for `bun run scripts/start.ts`
├── AGENTS.md                # Root guide for AI coding agents
└── package.json
```

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) (v1.2+ recommended)
- PostgreSQL 18 (local installation or Docker via `docker compose up -d`)

### Installation

```bash
bun --cwd backend install
bun --cwd frontend install
cp backend/.env.example backend/.env
```

If using Docker for PostgreSQL:

```bash
docker compose up -d
```

### Commands

| Command | Description |
| --- | --- |
| `bun run dev` | Start PostgreSQL, backend (`:4000`), and frontend (`:3000`) in dev mode |
| `bun run build` | Type-check backend (`tsc --noEmit`) and build frontend (`next build`) |
| `bun run start` (or `./start.sh`) | Start production supervisor for backend and frontend (reloads Next.js on `BUILD_ID` change) |
| `bun run start:build` | Build and start production services together |
| `bun run db:start` | Ensure local PostgreSQL is running and databases exist |
| `bun run db:stop` | Stop local PostgreSQL |
| `bun run test` | Start PostgreSQL (if needed) and run backend + frontend test suites |
| `bun run test:backend` | Run backend Bun tests |
| `bun run test:frontend` | Run frontend Bun tests |

### Default Ports

- **Frontend**: `http://localhost:3000`
- **Backend API**: `http://127.0.0.1:4000`
- **PostgreSQL**: `127.0.0.1:5432`

## API Endpoints

All endpoints are mounted under `/api`:

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Health check with database status, game count, and user count |
| `POST` | `/users/:username/sync` | Start chunked parallel Lichess game sync (rate-limited) |
| `POST` | `/users/:username/sync/cancel` | Cancel an active sync job |
| `POST` | `/users/:username/reanalyze` | Re-run analyzer on stored games for a user (rate-limited) |
| `GET` | `/users/:username/sync/status` | Get current sync state snapshot |
| `GET` | `/users/:username/sync/events` | Stream live sync progress over SSE (uncompressed) |
| `GET` | `/users/:username/overview` | Aggregated summary, rating series, phase stats & recent games |
| `GET` | `/users/:username/reports` | Time-control breakdown and peak/low games |
| `GET` | `/users/:username/losses` | Loss summary and turning-point mistakes |
| `GET` | `/users/:username/patterns` | Recurring tactical and positional mistake patterns |
| `GET` | `/users/:username/openings` | Personal opening tree and development metrics |
| `GET` | `/users/:username/trades` | Piece trade and recapture analysis |
| `GET` | `/users/:username/games` | Filtered, paginated game list |
| `GET` | `/games/:id` | Full analyzed game detail, moves, patterns, and trades |
| `POST` | `/games/:id/analysis` | Store client-side Stockfish analysis and invalidate cache |
| `GET` | `/cloud-eval` | Fetch Lichess Cloud Eval (memory + PostgreSQL cached) |

## Credits

- **AI Development Credit:** **Gemini** (Google Gemini) — AI-assisted architecture, implementation, debugging, and performance optimization.
- **Author:** **Aka Dev** ([github.com/0xakadev](https://github.com/0xakadev))
- **Open-Source Projects & APIs:** [Lichess API](https://lichess.org/api), [Stockfish](https://stockfishchess.org/) / `stockfish.js`, [Chessground](https://github.com/lichess-org/chessground), [chess.js](https://github.com/jhlywa/chess.js), and [shadcn/ui](https://ui.shadcn.com/).

## License

This project is licensed under the [MIT License](LICENSE).
