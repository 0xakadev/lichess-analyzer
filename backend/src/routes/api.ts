import { Hono } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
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
import type { FilterParams, LichessGameRaw } from "../analyzer/types";
import { getPool, type PgPool } from "../db/postgres";
import {
  getCachedCloudEval,
  getGameRowById,
  reanalyzeStoredGames,
  setCachedCloudEval,
  upsertAnalyzedGame,
} from "../db/queries";
import { fetchCloudEval } from "../lichess/client";
import {
  createBodyLimitMiddleware,
  createRateLimiter,
  getAllowedOrigins,
  sanitizeSubmittedAnalysis,
  securityHeadersMiddleware,
  validateFenInput,
  validateGameId,
  validateUsername,
} from "../security";
import {
  getGameCacheVersion,
  getUserCacheVersion,
  invalidateGameCache,
  invalidateUserCache,
  ResponseCache,
} from "../services/cache";
import { cancelSync, getSyncState, startSync, subscribeSync } from "../services/syncService";

const ALLOWED_SPEEDS = new Set(["all", "ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence"]);
const ALLOWED_COLORS = new Set(["all", "white", "black"]);

function parseFilters(url: URL): FilterParams {
  const speedRaw = url.searchParams.get("speed") || "all";
  const colorRaw = url.searchParams.get("color") || "all";
  const daysRaw = url.searchParams.get("days");
  const days = daysRaw && daysRaw !== "all" ? parseInt(daysRaw, 10) : null;
  return {
    speed: ALLOWED_SPEEDS.has(speedRaw) ? speedRaw : "all",
    color: ALLOWED_COLORS.has(colorRaw) ? colorRaw : "all",
    days: days && !Number.isNaN(days) && days > 0 && days <= 3650 ? days : null,
  };
}

export interface ApiOptions {
  pool?: PgPool;
  readRateLimit?: number;
  writeRateLimit?: number;
  disableRateLimit?: boolean;
}

export function createApiRoutes(opts: ApiOptions = {}): Hono {
  const api = new Hono();
  const db = () => opts.pool ?? getPool();
  const cache = new ResponseCache(60_000, 250);
  const cloudEvalMemCache = new ResponseCache(10 * 60_000, 500);
  const compressMiddleware = compress();

  api.use("*", async (c, next) => {
    if (c.req.path.endsWith("/sync/events")) {
      return next();
    }
    return compressMiddleware(c, next);
  });
  api.use("*", createBodyLimitMiddleware(512 * 1024));

  if (!opts.disableRateLimit) {
    const readLimiter = createRateLimiter({
      windowMs: 60_000,
      max: opts.readRateLimit ?? 240,
      bucket: "read",
    });
    const writeLimiter = createRateLimiter({
      windowMs: 60_000,
      max: opts.writeRateLimit ?? 15,
      bucket: "write",
    });
    api.use("/users/:username/sync", async (c, next) => {
      if (c.req.method === "POST") return writeLimiter(c, next);
      return readLimiter(c, next);
    });
    api.use("/users/:username/reanalyze", writeLimiter);
    api.use("/games/:id/analysis", writeLimiter);
    api.use("*", async (c, next) => {
      if (c.req.path.endsWith("/sync/events") || c.req.path.endsWith("/health")) {
        return next();
      }
      return readLimiter(c, next);
    });
  }

  api.get("/health", async (c) => {
    const pool = db();
    const [gRes, uRes] = await Promise.all([
      pool.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM games"),
      pool.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM users"),
    ]);
    return c.json({
      ok: true,
      database: "postgresql",
      games: gRes.rows[0]?.c ?? 0,
      users: uRes.rows[0]?.c ?? 0,
      time: Date.now(),
    });
  });

  api.post("/users/:username/sync", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) {
      return c.json({ error: "Invalid Lichess username (must be 2-30 alphanumeric, _ or - characters)" }, 400);
    }
    let full = false;
    try {
      const body = await c.req.json();
      full = Boolean(body?.full);
    } catch {
      full = c.req.query("full") === "true";
    }
    const result = await startSync(db(), username, { full });
    if ("busy" in result) {
      return c.json({ error: result.error }, 429);
    }
    return c.json(result);
  });

  api.post("/users/:username/sync/cancel", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) {
      return c.json({ error: "Invalid Lichess username" }, 400);
    }
    const cancelled = cancelSync(username);
    if (cancelled) return c.json(cancelled);
    return c.json(await getSyncState(db(), username));
  });

  api.post("/users/:username/reanalyze", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) {
      return c.json({ error: "Invalid Lichess username (must be 2-30 alphanumeric, _ or - characters)" }, 400);
    }
    const reanalyzedCount = await reanalyzeStoredGames(db(), { username });
    invalidateUserCache(username);
    return c.json({ ok: true, username, reanalyzedCount });
  });

  api.get("/users/:username/sync/status", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    return c.json(await getSyncState(db(), username));
  });

  api.get("/users/:username/sync/events", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const pool = db();
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    c.header("Connection", "keep-alive");
    return streamSSE(c, async (stream) => {
      const initial = await getSyncState(pool, username);
      await stream.writeSSE({ event: "sync", data: JSON.stringify(initial) });

      let closed = false;
      const unsub = subscribeSync(username, (state) => {
        if (closed) return;
        void stream.writeSSE({ event: "sync", data: JSON.stringify(state) });
      });

      stream.onAbort(() => {
        closed = true;
        unsub();
      });

      while (!closed) {
        await stream.sleep(5000);
        if (!closed) {
          await stream.writeSSE({ event: "ping", data: String(Date.now()) });
        }
      }
      unsub();
    });
  });

  api.get("/users/:username/overview", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getOverview(db(), username, parseFilters(url));
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/users/:username/reports", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getTimeControlReports(db(), username, parseFilters(url));
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/users/:username/losses", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getLossesReport(db(), username, parseFilters(url), {
      reason: url.searchParams.get("reason") || "all",
      phase: url.searchParams.get("phase") || "all",
      page: parseInt(url.searchParams.get("page") || "1", 10) || 1,
      pageSize: parseInt(url.searchParams.get("pageSize") || "20", 10) || 20,
    });
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/users/:username/patterns", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getPatternsReport(db(), username, parseFilters(url));
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/users/:username/openings", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const filters = parseFilters(url);
    const sideParam = url.searchParams.get("side") || (filters.color === "black" ? "black" : "white");
    const color = sideParam === "black" ? "black" : "white";
    const rawFen = url.searchParams.get("fen");
    let fen: string | undefined;
    if (rawFen) {
      const validFen = validateFenInput(rawFen);
      if (!validFen) return c.json({ error: "Invalid FEN parameter" }, 400);
      fen = validFen;
    }
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getOpeningsReport(db(), username, filters, color, fen);
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/users/:username/trades", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getTradesReport(db(), username, parseFilters(url), {
      type: url.searchParams.get("type") || "all",
      quality: url.searchParams.get("quality") || "all",
      initiator: url.searchParams.get("initiator") || "all",
      page: parseInt(url.searchParams.get("page") || "1", 10) || 1,
      pageSize: parseInt(url.searchParams.get("pageSize") || "20", 10) || 20,
    });
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/users/:username/games", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const url = new URL(c.req.url);
    const key = `${url.pathname}?${url.searchParams.toString()}|v=${getUserCacheVersion(username)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const data = await getGamesList(db(), username, parseFilters(url), {
      result: url.searchParams.get("result") || "all",
      status: url.searchParams.get("status") || "all",
      analyzed: url.searchParams.get("analyzed") || "all",
      search: url.searchParams.get("search") || "",
      sort: url.searchParams.get("sort") || "newest",
      page: parseInt(url.searchParams.get("page") || "1", 10) || 1,
      pageSize: parseInt(url.searchParams.get("pageSize") || "25", 10) || 25,
    });
    cache.set(key, data);
    return c.json(data);
  });

  api.get("/games/:id", async (c) => {
    const id = validateGameId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid game ID" }, 400);
    const key = `game:${id}|v=${getGameCacheVersion(id)}`;
    const cached = cache.get<unknown>(key);
    if (cached !== undefined) return c.json(cached);
    const detail = await getGameDetail(db(), id);
    if (!detail) return c.json({ error: "Game not found" }, 404);
    cache.set(key, detail);
    return c.json(detail);
  });

  api.post("/games/:id/analysis", async (c) => {
    const id = validateGameId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid game ID" }, 400);

    const pool = db();
    const row = await getGameRowById(pool, id);
    if (!row) return c.json({ error: "Game not found" }, 404);

    let body: { analysis?: unknown };
    try {
      body = (await c.req.json()) as { analysis?: unknown };
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const sanitized = sanitizeSubmittedAnalysis(body?.analysis);
    if (!sanitized.ok) {
      return c.json({ error: sanitized.error }, 400);
    }

    const raw = JSON.parse(row.raw_json) as LichessGameRaw;
    raw.analysis = sanitized.data;

    const reanalyzed = analyzeGame(raw, row.username_lower, "stockfish");
    if (!reanalyzed) {
      return c.json({ error: "Failed to re-analyze game" }, 500);
    }

    await upsertAnalyzedGame(pool, reanalyzed);
    invalidateGameCache(id);
    invalidateUserCache(row.username_lower);
    return c.json(await getGameDetail(pool, id));
  });

  api.get("/cloud-eval", async (c) => {
    const rawFen = c.req.query("fen");
    if (!rawFen) return c.json({ error: "fen query param required" }, 400);
    const fen = validateFenInput(rawFen);
    if (!fen) return c.json({ error: "Invalid FEN format" }, 400);

    const memCached = cloudEvalMemCache.get<Record<string, unknown> | null>(fen);
    if (memCached !== undefined) {
      return c.json({ source: memCached ? "cache" : "none", data: memCached });
    }

    const pool = db();
    const cached = await getCachedCloudEval(pool, fen);
    if (cached && Date.now() - cached.fetched_at < 7 * 86400 * 1000) {
      cloudEvalMemCache.set(fen, cached.response_json);
      return c.json({ source: "cache", data: cached.response_json });
    }

    try {
      const data = await fetchCloudEval(fen, 3);
      if (!data) {
        cloudEvalMemCache.set(fen, null, 2 * 60_000);
        return c.json({ source: "none", data: null }, 200);
      }
      await setCachedCloudEval(pool, fen, data);
      cloudEvalMemCache.set(fen, data);
      return c.json({ source: "lichess", data });
    } catch (err) {
      return c.json(
        { source: "error", data: null, error: err instanceof Error ? err.message : String(err) },
        200
      );
    }
  });

  return api;
}

export function createApp(opts: ApiOptions = {}): Hono {
  const app = new Hono();
  const allowedOrigins = new Set(getAllowedOrigins());

  app.use("*", securityHeadersMiddleware);
  app.use(
    "/api/*",
    cors({
      origin: (origin) => {
        if (!origin) return "";
        return allowedOrigins.has(origin) ? origin : "";
      },
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type"],
    })
  );

  app.route("/api", createApiRoutes(opts));
  return app;
}
