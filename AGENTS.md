# AGENTS.md — lichess-analyzer (`lichess.coach`)

Guide for AI coding agents working in this repository.

## Project Summary & Stack

`lichess-analyzer` is a two-package monorepo serving a Lichess game review, analytics, and interactive Stockfish analysis web app:

- **`backend/`**: Bun + Hono + PostgreSQL 18 (`pg`) + `chess.js` on `http://127.0.0.1:4000`
- **`frontend/`**: Next.js 16 (App Router + Turbopack) + React 19 + Tailwind CSS v4 + shadcn/ui + Chessground + Stockfish WASM + Recharts v3 on `http://localhost:3000`

> Note: `frontend/AGENTS.md` also exists with Next.js 16 breaking-change guidance and auto-generated comment blocks. **Do not remove or alter those auto-generated blocks** (Next.js re-creates them on `next dev`).

## Architecture Map

### Backend (`backend/src/`)
- `analyzer/` — Core chess evaluation and aggregation logic:
  - `evalMath.ts` — Centipawn/mate conversion, win-percentage curves, move accuracy, UCI normalization, move classification.
  - `patternDetector.ts` — Missed mates, back-rank tactics, forks, hanging pieces.
  - `tradeAnalyzer.ts` — Exchange classification, recapture sequences, trade quality.
  - `gameAnalyzer.ts` — End-to-end game replay and analysis.
  - `aggregator.ts` — Dashboard report aggregations backed by PostgreSQL queries.
  - `types.ts` — Shared backend analysis types.
- `services/` — Async infrastructure:
  - `syncService.ts` — Pipelined game ingestion, SSE event broadcasting, and `AbortController`-based cancellation.
  - `analysisPool.ts` + `analyzeWorker.ts` — Lazy Bun Worker pool for parallel game analysis.
  - `cache.ts` — `ResponseCache` (LRU/TTL) with per-user and per-game version invalidation.
- `db/` — Database layer:
  - `postgres.ts` — `pg` pool initialization and schema bootstrap.
  - `queries.ts` — Parameterized SQL queries, JSONB handling, cloud eval cache.
- `lichess/client.ts` — Chunked concurrent NDJSON streaming (`buildTimeChunks`, `streamUserGamesChunked`) and `fetchCloudEval`.
- `routes/api.ts` — Hono `/api` router, rate limiters, compression middleware (SSE excluded).
- `security.ts` — Security headers, CORS allowlist, body limit, rate limiting, and validators (`validateUsername`, `validateGameId`, `validateFenInput`, `escapeLike`, `sanitizeSubmittedAnalysis`).

### Frontend (`frontend/src/`)
- `app/` — Next.js App Router pages (`/`, `/games`, `/games/[id]`, `/analysis`, `/reports`, `/losses`, `/patterns`, `/openings`, `/trades`), plus SEO/metadata routes (`robots.ts`, `sitemap.ts`, `manifest.ts`, icons).
- `components/`:
  - `chess/` — `ChessBoard`, `EvalBar`, `MoveBadge`, `MiniBoardPreview`.
  - `charts/` — `EvalGraph`, `RatingChart`, `BarBreakdown`.
  - `review/` — `GameReviewClient`, `CoachPanel`, `StockfishRunner` (streaming MultiPV + LRU cache).
  - `analysis/` — `AnalysisBoardClient` (branching variation tree, Cloud Eval, Threat mode, My Book).
  - `layout/` — `RightSidebar`, `SettingsPanel`, `FilterBar`, `SyncBanner`.
  - `ui/` — shadcn/ui primitives and `expandable-panel.tsx` (`PageHeader`, `ExpandablePanel`).
- `lib/` — `context.tsx` (`AppProvider`), `api.ts`, `server-api.ts`, `moveTree.ts`, `format.ts`, `types.ts`.
- `styles/chesscom-board.css` — Board color themes, coordinate positioning, and full-bleed Chessground layout overrides.

### Scripts (`scripts/`)
- `start.ts` — Production supervisor managing backend & frontend and auto-reloading Next.js when `frontend/.next/BUILD_ID` changes.
- `dev.ts` — Starts PostgreSQL and launches backend + frontend dev servers.
- `ensure-postgres.ts` — Starts/stops local PostgreSQL and ensures `lichess_analyzer` and `lichess_analyzer_test` exist.

## Development & Verification Commands

Run from the repository root:

```bash
bun run test           # Starts Postgres (if needed), runs 39 backend + 26 frontend Bun tests
bun run test:backend   # Backend tests only
bun run test:frontend  # Frontend tests only
bun run build          # Backend `tsc --noEmit` + frontend `next build`
bun run dev            # Dev servers on :4000 and :3000
bun run start          # Production supervisor (`./start.sh`) — auto-reloads on BUILD_ID change
bun run start:build    # Build + start production supervisor
```

## Key Conventions & Pitfalls

1. **Next.js 16**: Check `frontend/AGENTS.md` and `frontend/node_modules/next/dist/docs/` before relying on older Next.js conventions. Never delete the auto-generated blocks in `frontend/AGENTS.md`.
2. **Styling & Chessground Sizing**:
   - Follow Tailwind v4 and neutral shadcn/ui tokens in `frontend/src/app/globals.css` (keep both `:root` light and `.dark` themes consistent).
   - Preserve `.cg-wrap cg-container { width: 100% !important; height: 100% !important; inset: 0 !important; }` in `frontend/src/styles/chesscom-board.css` so Chessground does not floor width/height to multiples of `8px` and leave right/bottom gaps.
3. **Recharts v3**:
   - `activeTooltipIndex` can be passed as a string, and `activePayload` was removed. Use `resolvePlyFromChartState` in `EvalGraph.tsx` and index-based lookups in `RatingChart.tsx`.
4. **Backend Caching & SSE**:
   - Always call `invalidateUserCache` and/or `invalidateGameCache` after mutating game or analysis records.
   - Keep `/sync/events` SSE responses excluded from HTTP compression in `backend/src/routes/api.ts`.
5. **Security & Validation**:
   - Pass all external inputs through `backend/src/security.ts` (`validateUsername`, `validateGameId`, `validateFenInput`, `escapeLike`, `sanitizeSubmittedAnalysis`).
   - Do not weaken CORS restrictions, rate limiters, or security headers.
6. **Git Hygiene**:
   - **Never commit** `backend/data/`, `backend/.env`, `node_modules/`, or `frontend/.next/`.
   - Keep commits authored under this repo's local git identity: `Aka Dev <akadev700@gmail.com>`.

## Definition of Done

- After any code change, run `bun run test` (0 failures) and `bun run build` (exit 0).
- Verify no unintended files, secrets, or local database artifacts are staged before committing.
- If a production supervisor (`bun run start`) is running, let `bun run build` trigger its `BUILD_ID` auto-reload rather than killing it unnecessarily.
