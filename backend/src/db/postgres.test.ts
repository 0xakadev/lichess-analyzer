import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  getGameDetail,
  getGamesList,
  getLossesReport,
  getOpeningsReport,
  getOverview,
  getPatternsReport,
  getTimeControlReports,
  getTradesReport,
} from "../analyzer/aggregator";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { LichessGameRaw } from "../analyzer/types";
import { createPool, initPostgresSchema, type PgPool } from "./postgres";
import { getCachedCloudEval, getGameCountForUser, setCachedCloudEval, upsertAnalyzedGamesBatch, upsertUser } from "./queries";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL || "postgresql://postgres@127.0.0.1:5432/lichess_analyzer_test";

let pool: PgPool;

const sampleLossGame: LichessGameRaw = {
  id: "pgTest01",
  rated: true,
  variant: "standard",
  speed: "blitz",
  perf: "blitz",
  createdAt: Date.now() - 3600_000,
  lastMoveAt: Date.now() - 3500_000,
  status: "mate",
  players: {
    white: {
      user: { name: "TestUser", id: "testuser" },
      rating: 1250,
      ratingDiff: -8,
      analysis: { inaccuracy: 1, mistake: 0, blunder: 1, acpl: 45, accuracy: 79 },
    },
    black: {
      user: { name: "Strong_Opp", id: "strong_opp" },
      rating: 1280,
      ratingDiff: 8,
    },
  },
  winner: "black",
  opening: { eco: "C50", name: "Italian Game: Giuoco Piano", ply: 4 },
  moves: "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 Nc3 d6 Bg5 h6 Bxf6 Qxf6 Nd5 Qd8 g4 Bxg4",
  clocks: [18000, 18000, 17900, 17850, 17800, 17750, 17700, 17650, 17600, 17550, 17500, 17450, 17400, 17350, 17300, 17200, 800, 17100],
  clock: { initial: 180, increment: 0 },
  analysis: [
    { eval: 20 },
    { eval: 22 },
    { eval: 18 },
    { eval: 20 },
    { eval: 12 },
    { eval: 15 },
    { eval: 10 },
    { eval: 14 },
    { eval: 8 },
    { eval: 12 },
    { eval: 15 },
    { eval: 18 },
    { eval: -25 },
    { eval: -20 },
    { eval: 240, best: "d8d8" },
    { eval: 230 },
    {
      eval: -380,
      best: "c2c3",
      variation: "c3 O-O Rg1",
      judgment: { name: "Blunder", comment: "Blunder. c3 was best." },
    },
    { eval: -390 },
  ],
};

const sampleWinGame: LichessGameRaw = {
  id: "pgTest02",
  rated: true,
  variant: "standard",
  speed: "bullet",
  perf: "bullet",
  createdAt: Date.now() - 1800_000,
  lastMoveAt: Date.now() - 1750_000,
  status: "resign",
  players: {
    white: { user: { name: "Bullet_Opp", id: "bullet_opp" }, rating: 1100, ratingDiff: -6 },
    black: { user: { name: "TestUser", id: "testuser" }, rating: 1120, ratingDiff: 6 },
  },
  winner: "black",
  opening: { eco: "B10", name: "Caro-Kann Defense", ply: 2 },
  moves: "e4 c6 d4 d5 e5 Bf5",
  clocks: [3000, 3000, 2900, 2900, 2800, 2800],
  clock: { initial: 30, increment: 0 },
  analysis: [{ eval: 20 }, { eval: 25 }, { eval: 22 }, { eval: 20 }, { eval: 15 }, { eval: 12 }],
};

beforeAll(async () => {
  pool = createPool(TEST_DB_URL);
  await pool.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await initPostgresSchema(pool);

  await upsertUser(pool, {
    username: "TestUser",
    profile_json: { username: "TestUser", count: { all: 2 } },
    perfs_json: { blitz: { percentile: 55 } },
    last_synced_at: Date.now(),
    newest_game_at: sampleWinGame.createdAt,
  });

  const g1 = analyzeGame(sampleLossGame, "TestUser")!;
  const g2 = analyzeGame(sampleWinGame, "TestUser")!;
  await upsertAnalyzedGamesBatch(pool, [g1, g2]);
});

afterAll(async () => {
  await pool.end();
});

describe("PostgreSQL integration & optimized queries", () => {
  test("parses BIGINT and NUMERIC columns into JS numbers", async () => {
    const count = await getGameCountForUser(pool, "TestUser");
    expect(typeof count).toBe("number");
    expect(count).toBe(2);
  });

  test("getOverview returns aggregated summary, per-speed ratings, and recent games", async () => {
    const ov = await getOverview(pool, "TestUser", {});
    expect(ov.totalSyncedGames).toBe(2);
    expect(ov.summary.wins).toBe(1);
    expect(ov.summary.losses).toBe(1);
    expect(typeof ov.summary.avgAccuracy).toBe("number");
    expect(ov.bySpeed.length).toBe(2);
    expect(ov.recentGames.length).toBe(2);
  });

  test("getTimeControlReports formats sub-minute presets as ½+0 and populates peak/low games", async () => {
    const rep = await getTimeControlReports(pool, "TestUser", {});
    expect(rep.comparison.length).toBe(2);
    const blitz = rep.comparison.find((c) => c.speed === "blitz");
    expect(blitz?.peakGame?.id).toBe("pgTest01");
    expect(rep.timePresets.some((p) => p.label === "½+0")).toBe(true);
    expect(rep.timePresets.some((p) => p.label === "3+0")).toBe(true);
  });

  test("getLossesReport extracts JSONB turningMove and summary cleanly", async () => {
    const ls = await getLossesReport(pool, "TestUser", {}, {});
    expect(ls.totalLosses).toBe(1);
    expect(ls.losses[0].id).toBe("pgTest01");
    expect(ls.losses[0].summary).toBeTruthy();
    expect(ls.losses[0].turningMove?.san).toBe("g4");
    expect(ls.losses[0].turningMove?.bestSan).toBe("c3");
  });

  test("getPatternsReport uses window function and returns mistake events", async () => {
    const pt = await getPatternsReport(pool, "TestUser", {});
    expect(pt.analyzedGames).toBe(2);
    expect(pt.mistakes.length).toBeGreaterThanOrEqual(1);
    expect(pt.mistakes[0].examples.length).toBeGreaterThanOrEqual(1);
  });

  test("getOpeningsReport returns White move tree and development stats", async () => {
    const op = await getOpeningsReport(pool, "TestUser", {}, "white");
    expect(op.development.totalGames).toBe(1);
    expect(op.treeMoves[0]?.san).toBe("e4");
    expect(op.families[0]?.family).toBe("Italian Game");
  });

  test("getTradesReport tracks Bxf6 -> Qxf6 bishop-for-knight exchange", async () => {
    const tr = await getTradesReport(pool, "TestUser", {}, {});
    expect(tr.scorecard.total).toBeGreaterThanOrEqual(1);
    expect(tr.byType.some((t) => t.trade_type === "bishop_for_knight")).toBe(true);
  });

  test("getGamesList performs case-insensitive ILIKE and escapes % / _ wildcards", async () => {
    const caseSearch = await getGamesList(pool, "TestUser", {}, { search: "italian" });
    expect(caseSearch.games.length).toBe(1);

    const wildcardSearch = await getGamesList(pool, "TestUser", {}, { search: "100%" });
    expect(wildcardSearch.games.length).toBe(0);

    const underscoreSearch = await getGamesList(pool, "TestUser", {}, { search: "Strong_Opp" });
    expect(underscoreSearch.games.length).toBe(1);
  });

  test("getGameDetail returns full analyzed moves, patterns, and trades", async () => {
    const detail = await getGameDetail(pool, "pgTest01");
    expect(detail).not.toBeNull();
    expect(detail!.analyzed.moves.length).toBe(18);
    expect(detail!.trades.length).toBeGreaterThanOrEqual(1);
  });

  test("cloud_eval_cache stores and retrieves JSONB entries", async () => {
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    await setCachedCloudEval(pool, fen, { depth: 60, pvs: [{ moves: "e7e5", cp: 22 }] });
    const cached = await getCachedCloudEval(pool, fen);
    expect(cached).not.toBeNull();
    expect((cached!.response_json as { depth: number }).depth).toBe(60);
  });
});
