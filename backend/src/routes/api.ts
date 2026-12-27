import { Hono, type Context } from "hono";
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
import type { FilterParams } from "../analyzer/types";
import { fetchCloudEval, fetchSingleGame } from "../lichess/client";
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
  JsonResponseCache,
  ResponseCache,
} from "../services/cache";
import { getGameStore, type GameStore } from "../services/gameStore";
import {
  cancelSync,
  ensureGamesForPage,
  ensureInitialGames,
  fetchAndAnalyzeSingleGame,
  getSyncState,
  startSync,
  subscribeSync,
} from "../services/syncService";

const ALLOWED_SPEEDS = new Set(["all", "ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence"]);
const ALLOWED_COLORS = new Set(["all", "white", "black"]);

function parsePositiveTimestamp(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

function parseFilters(url: URL): FilterParams {
  const speedRaw = url.searchParams.get("speed") || "all";
  const colorRaw = url.searchParams.get("color") || "all";
  const daysRaw = url.searchParams.get("days");
  const days = daysRaw && daysRaw !== "all" ? parseInt(daysRaw, 10) : null;
  const since = parsePositiveTimestamp(url.searchParams.get("since"));
  const until = parsePositiveTimestamp(url.searchParams.get("until"));

  return {
    speed: ALLOWED_SPEEDS.has(speedRaw) ? speedRaw : "all",
    color: ALLOWED_COLORS.has(colorRaw) ? colorRaw : "all",
    days: days && !Number.isNaN(days) && days > 0 && days <= 3650 ? days : null,
    since,
    until,
  };
}

/**
 * Build a canonical cache key from parsed/validated filters + known extra params only,
 * preventing cache fragmentation from parameter order or unknown query params.
 */
function canonicalCacheKey(
  lower: string,
  endpoint: string,
  filters: FilterParams,
  extra: Record<string, string | number | null | undefined> = {}
): string {
  const parts = [
    `s=${filters.speed ?? "all"}`,
    `c=${filters.color ?? "all"}`,
    `d=${filters.days ?? "all"}`,
    `from=${filters.since ?? ""}`,
    `to=${filters.until ?? ""}`,
  ];
  for (const k of Object.keys(extra).sort()) {
    const v = extra[k];
    if (v !== undefined && v !== null && v !== "") {
      parts.push(`${k}=${v}`);
    }
  }
  return `${lower}:${endpoint}?${parts.join("&")}|v=${getUserCacheVersion(lower)}`;
}

export interface ApiOptions {
  store?: GameStore;
  readRateLimit?: number;
  writeRateLimit?: number;
  disableRateLimit?: boolean;
  /** Disable auto-fetching 30 games from Lichess on empty cache (useful in unit tests) */
  disableAutoFetch?: boolean;
}

export function createApiRoutes(opts: ApiOptions = {}): Hono {
  const api = new Hono();
  const store = () => opts.store ?? getGameStore();
  const jsonCache = new JsonResponseCache(60_000, 250);
  const cloudEvalMemCache = new ResponseCache(10 * 60_000, 500);
  const compressMiddleware = compress();

  const maybeEnsureInitial = async (username: string, filters: FilterParams) => {
    if (opts.disableAutoFetch) return;
    await ensureInitialGames(store(), username, {
      since: filters.since,
      until: filters.until,
    });
  };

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
    api.use("/games/:id/analysis", writeLimiter);
    api.use("*", async (c, next) => {
      if (c.req.path.endsWith("/sync/events") || c.req.path.endsWith("/health")) {
        return next();
      }
      return readLimiter(c, next);
    });
  }

  api.get("/health", (c) => {
    const stats = store().getStats();
    return c.json({
      ok: true,
      storage: stats.storage,
      redisConnected: stats.redisConnected,
      users: stats.cachedUsers,
      games: stats.cachedGames,
      time: Date.now(),
    });
  });

  api.post("/users/:username/sync", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) {
      return c.json({ error: "Invalid Lichess username (must be 2-30 alphanumeric, _ or - characters)" }, 400);
    }
    let full = false;
    let since: number | null = null;
    let until: number | null = null;
    let maxGames: number | undefined;
    try {
      const body = await c.req.json();
      full = Boolean(body?.full);
      if (typeof body?.since === "number" && body.since > 0) since = Math.floor(body.since);
      if (typeof body?.until === "number" && body.until > 0) until = Math.floor(body.until);
      if (typeof body?.maxGames === "number" && body.maxGames > 0) maxGames = Math.floor(body.maxGames);
    } catch {
      full = c.req.query("full") === "true";
      since = parsePositiveTimestamp(c.req.query("since") ?? null);
      until = parsePositiveTimestamp(c.req.query("until") ?? null);
      const mg = Number(c.req.query("maxGames"));
      if (Number.isFinite(mg) && mg > 0) maxGames = Math.floor(mg);
    }
    const result = await startSync(store(), username, { full, since, until, maxGames });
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
    return c.json(await getSyncState(store(), username));
  });

  api.get("/users/:username/sync/status", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    return c.json(await getSyncState(store(), username));
  });

  api.get("/users/:username/sync/events", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const st = store();
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    c.header("Connection", "keep-alive");
    return streamSSE(c, async (stream) => {
      const initial = await getSyncState(st, username);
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
    const lower = username.toLowerCase();
    const filters = parseFilters(new URL(c.req.url));
    await maybeEnsureInitial(username, filters);
    const key = canonicalCacheKey(lower, "overview", filters);
    const entry = await jsonCache.getOrCompute(key, () => getOverview(store(), username, filters));
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/users/:username/reports", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const lower = username.toLowerCase();
    const filters = parseFilters(new URL(c.req.url));
    await maybeEnsureInitial(username, filters);
    const key = canonicalCacheKey(lower, "reports", filters);
    const entry = await jsonCache.getOrCompute(key, () => getTimeControlReports(store(), username, filters));
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/users/:username/losses", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const lower = username.toLowerCase();
    const url = new URL(c.req.url);
    const filters = parseFilters(url);
    await maybeEnsureInitial(username, filters);
    const reason = url.searchParams.get("reason") || "all";
    const phase = url.searchParams.get("phase") || "all";
    const page = parseInt(url.searchParams.get("page") || "1", 10) || 1;
    const pageSize = parseInt(url.searchParams.get("pageSize") || "20", 10) || 20;
    const key = canonicalCacheKey(lower, "losses", filters, { reason, phase, page, pageSize });
    const entry = await jsonCache.getOrCompute(key, () =>
      getLossesReport(store(), username, filters, { reason, phase, page, pageSize })
    );
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/users/:username/patterns", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const lower = username.toLowerCase();
    const filters = parseFilters(new URL(c.req.url));
    await maybeEnsureInitial(username, filters);
    const key = canonicalCacheKey(lower, "patterns", filters);
    const entry = await jsonCache.getOrCompute(key, () => getPatternsReport(store(), username, filters));
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/users/:username/openings", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const lower = username.toLowerCase();
    const url = new URL(c.req.url);
    const rawFen = url.searchParams.get("fen");
    let fen: string | undefined;
    if (rawFen && rawFen.trim()) {
      const validFen = validateFenInput(rawFen);
      if (!validFen) return c.json({ error: "Invalid FEN parameter" }, 400);
      fen = validFen;
    }
    const filters = parseFilters(url);
    await maybeEnsureInitial(username, filters);
    const side = url.searchParams.get("side") === "black" ? "black" : "white";
    const key = canonicalCacheKey(lower, "openings", filters, { side, fen });
    const entry = await jsonCache.getOrCompute(key, () =>
      getOpeningsReport(store(), username, filters, { side, fen })
    );
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/users/:username/trades", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const lower = username.toLowerCase();
    const url = new URL(c.req.url);
    const filters = parseFilters(url);
    await maybeEnsureInitial(username, filters);
    const type = url.searchParams.get("type") || "all";
    const quality = url.searchParams.get("quality") || "all";
    const initiator = url.searchParams.get("initiator") || "all";
    const page = parseInt(url.searchParams.get("page") || "1", 10) || 1;
    const pageSize = parseInt(url.searchParams.get("pageSize") || "20", 10) || 20;
    const key = canonicalCacheKey(lower, "trades", filters, { type, quality, initiator, page, pageSize });
    const entry = await jsonCache.getOrCompute(key, () =>
      getTradesReport(store(), username, filters, { type, quality, initiator, page, pageSize })
    );
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/users/:username/games", async (c) => {
    const username = validateUsername(c.req.param("username"));
    if (!username) return c.json({ error: "Invalid username" }, 400);
    const lower = username.toLowerCase();
    const url = new URL(c.req.url);
    const filters = parseFilters(url);
    const result = url.searchParams.get("result") || "all";
    const status = url.searchParams.get("status") || "all";
    const analyzed = url.searchParams.get("analyzed") || "all";
    const search = url.searchParams.get("search") || "";
    const sort = url.searchParams.get("sort") || "newest";
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("pageSize") || "30", 10) || 30));

    if (!opts.disableAutoFetch) {
      await ensureGamesForPage(store(), username, page, pageSize, {
        since: filters.since,
        until: filters.until,
      });
    }

    const key = canonicalCacheKey(lower, "games", filters, {
      result,
      status,
      analyzed,
      search,
      sort,
      page,
      pageSize,
    });
    const entry = await jsonCache.getOrCompute(key, () =>
      getGamesList(store(), username, filters, {
        result,
        status,
        analyzed,
        search,
        sort,
        page,
        pageSize,
      })
    );
    return jsonCache.toResponse(c, entry!);
  });

  api.get("/games/:id", async (c) => {
    const id = validateGameId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid game ID" }, 400);
    const preferredUser = c.req.query("user") || null;

    if (!opts.disableAutoFetch && !(await store().getGame(id))) {
      await fetchAndAnalyzeSingleGame(store(), id, preferredUser);
    }

    const key = `game:${id}|v=${getGameCacheVersion(id)}`;
    const entry = await jsonCache.getOrCompute(key, () => getGameDetail(store(), id));
    if (!entry) return c.json({ error: "Game not found" }, 404);
    return jsonCache.toResponse(c, entry);
  });

  api.post("/games/:id/analysis", async (c) => {
    const id = validateGameId(c.req.param("id"));
    if (!id) return c.json({ error: "Invalid game ID" }, 400);

    let body: { analysis?: unknown };
    try {
      body = (await c.req.json()) as { analysis?: unknown };
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const sanitized = sanitizeSubmittedAnalysis(body.analysis);
    if (!sanitized.ok) {
      return c.json({ error: sanitized.error }, 400);
    }

    const st = store();
    const existing = await st.getGame(id);
    const raw = existing?.raw ?? (opts.disableAutoFetch ? null : await fetchSingleGame(id));
    if (!raw) {
      return c.json({ error: "Game not found" }, 404);
    }

    const targetUser =
      existing?.result.game.username_lower ||
      raw.players?.white?.user?.name ||
      raw.players?.black?.user?.name ||
      "Anonymous";

    const updatedRaw = { ...raw, analysis: sanitized.data };
    const result = analyzeGame(updatedRaw, targetUser, "stockfish");
    if (!result) {
      return c.json({ error: "Failed to re-analyze game" }, 500);
    }
    result.game.has_analysis = 2;
    await st.saveGame(result, updatedRaw);
    invalidateGameCache(id);
    invalidateUserCache(result.game.username_lower);

    const detail = await getGameDetail(st, id);
    return c.json(detail);
  });

  const cloudEvalHandler = async (c: Context) => {
    const fen = validateFenInput(c.req.query("fen") ?? "");
    if (!fen) return c.json({ error: "Invalid FEN parameter" }, 400);
    const multiPvRaw = parseInt(c.req.query("multiPv") || "3", 10);
    const multiPv = Number.isFinite(multiPvRaw) ? Math.min(5, Math.max(1, multiPvRaw)) : 3;
    const fen4 = fen.split(" ").slice(0, 4).join(" ");
    const cacheKey = `cloud-eval:${fen4}|${multiPv}`;

    const memHit = cloudEvalMemCache.get<{ source: string; data: unknown }>(cacheKey);
    if (memHit) return c.json(memHit);

    const st = store();
    const cached = await st.getCloudEval(fen4, multiPv);
    if (cached) {
      const resp = { source: "cache", data: cached };
      cloudEvalMemCache.set(cacheKey, resp);
      return c.json(resp);
    }

    try {
      const live = await fetchCloudEval(fen, multiPv);
      if (!live) {
        const noneResp = { source: "none", data: null };
        cloudEvalMemCache.set(cacheKey, noneResp, 60_000);
        return c.json(noneResp);
      }
      await st.setCloudEval(fen4, multiPv, live);
      const resp = { source: "lichess", data: live };
      cloudEvalMemCache.set(cacheKey, resp);
      return c.json(resp);
    } catch {
      return c.json({ source: "error", data: null }, 200);
    }
  };

  api.get("/cloud-eval", cloudEvalHandler);
  api.get("/analysis/cloud-eval", cloudEvalHandler);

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
      maxAge: 600,
    })
  );

  app.route("/api", createApiRoutes(opts));
  app.get("/", (c) => c.json({ name: "lichess-analyzer-api", ok: true }));
  return app;
}
