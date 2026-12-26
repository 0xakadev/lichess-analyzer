import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { LichessGameRaw } from "../analyzer/types";
import { createPool, initPostgresSchema, type PgPool } from "../db/postgres";
import { upsertAnalyzedGame } from "../db/queries";
import {
  getGameCacheVersion,
  getVersionMapSizes,
  invalidateGameCache,
  JsonResponseCache,
} from "../services/cache";
import { createApp } from "./api";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL || "postgresql://postgres@127.0.0.1:5432/lichess_analyzer_test";

let pool: PgPool;

const unanalyzedGame: LichessGameRaw = {
  id: "apiTest99",
  rated: true,
  variant: "standard",
  speed: "blitz",
  perf: "blitz",
  createdAt: Date.now() - 5000,
  lastMoveAt: Date.now() - 1000,
  status: "resign",
  players: {
    white: { user: { name: "ApiUser", id: "apiuser" }, rating: 1300 },
    black: { user: { name: "OppUser", id: "oppuser" }, rating: 1310 },
  },
  winner: "white",
  opening: { eco: "C20", name: "King's Pawn Game", ply: 2 },
  moves: "e4 e5 Nf3 Nc6",
  clock: { initial: 180, increment: 2 },
};

beforeAll(async () => {
  pool = createPool(TEST_DB_URL);
  await initPostgresSchema(pool);
  const res = analyzeGame(unanalyzedGame, "ApiUser")!;
  await upsertAnalyzedGame(pool, res);
});

afterAll(async () => {
  await pool.end();
});

describe("API Security, Validation & Rate Limiting", () => {
  test("sets security headers and restricts CORS origins", async () => {
    const app = createApp({ pool, disableRateLimit: true });
    const resAllowed = await app.request("/api/health", {
      headers: { Origin: "http://localhost:3000" },
    });
    expect(resAllowed.status).toBe(200);
    expect(resAllowed.headers.get("x-content-type-options")).toBe("nosniff");
    expect(resAllowed.headers.get("x-frame-options")).toBe("DENY");
    expect(resAllowed.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");

    const resEvil = await app.request("/api/health", {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(resEvil.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("rejects malformed usernames, game IDs, and FENs with 400", async () => {
    const app = createApp({ pool, disableRateLimit: true });

    const badUser = await app.request("/api/users/bad<script>user/overview");
    expect(badUser.status).toBe(400);

    const shortUser = await app.request("/api/users/a/overview");
    expect(shortUser.status).toBe(400);

    const badGame = await app.request("/api/games/not-valid-id!!");
    expect(badGame.status).toBe(400);

    const badFen = await app.request("/api/cloud-eval?fen=not-a-fen");
    expect(badFen.status).toBe(400);

    const badOpeningFen = await app.request("/api/users/ApiUser/openings?fen=evil;DROP TABLE games");
    expect(badOpeningFen.status).toBe(400);
  });

  test("validates and sanitizes POST /api/games/:id/analysis payloads", async () => {
    const app = createApp({ pool, disableRateLimit: true });

    const emptyRes = await app.request("/api/games/apiTest99/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ analysis: [] }),
    });
    expect(emptyRes.status).toBe(400);

    const hugeRes = await app.request("/api/games/apiTest99/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": String(900 * 1024) },
      body: JSON.stringify({ analysis: [{ eval: 10 }] }),
    });
    expect(hugeRes.status).toBe(413);

    const validRes = await app.request("/api/games/apiTest99/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        analysis: [
          { eval: 20 },
          { eval: 25 },
          { eval: 30, best: "g1f3", variation: "Nf3 <script>alert(1)</script>" },
          { eval: 18 },
        ],
      }),
    });
    expect(validRes.status).toBe(200);
    const json = (await validRes.json()) as {
      meta: { has_analysis: boolean };
      analyzed: { moves: { variation: string | null }[]; analysisSource: string };
    };
    expect(json.meta.has_analysis).toBe(true);
    expect(json.analyzed.analysisSource).toBe("stockfish");
    expect(json.analyzed.moves[2].variation).not.toContain("<script>");
  });

  test("enforces rate limiting and returns 429 with Retry-After", async () => {
    const app = createApp({ pool, readRateLimit: 3, writeRateLimit: 2 });
    const headers = { "x-forwarded-for": "10.99.99.1" };
    expect((await app.request("/api/users/ApiUser/overview", { headers })).status).toBe(200);
    expect((await app.request("/api/users/ApiUser/overview", { headers })).status).toBe(200);
    expect((await app.request("/api/users/ApiUser/overview", { headers })).status).toBe(200);
    const fourth = await app.request("/api/users/ApiUser/overview", { headers });
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get("retry-after")).toBeTruthy();
  });

  test("invalidates cached overview and game detail immediately after POST /api/games/:id/analysis", async () => {
    const app = createApp({ pool, disableRateLimit: true });

    const beforeGame = await app.request("/api/games/apiTest99");
    expect(beforeGame.status).toBe(200);
    const beforeOverview = await app.request("/api/users/ApiUser/overview");
    expect(beforeOverview.status).toBe(200);

    const postRes = await app.request("/api/games/apiTest99/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        analysis: [
          { eval: 15, best: "e2e4" },
          { eval: 10, best: "e7e5" },
          { eval: 22, best: "g1f3", variation: "Nf3 Nc6" },
          { eval: 20, best: "b8c6" },
        ],
      }),
    });
    expect(postRes.status).toBe(200);

    const afterGame = await app.request("/api/games/apiTest99");
    expect(afterGame.status).toBe(200);
    const json = (await afterGame.json()) as {
      analyzed: { moves: { variation: string | null }[] };
    };
    expect(json.analyzed.moves[2].variation).toBe("Nf3 Nc6");
  });

  test("POST /api/users/:username/sync/cancel returns 200 with valid SyncState", async () => {
    const app = createApp({ pool, disableRateLimit: true });
    const res = await app.request("/api/users/ApiUser/sync/cancel", { method: "POST" });
    expect(res.status).toBe(200);
    const state = (await res.json()) as { usernameLower: string; status: string };
    expect(state.usernameLower).toBe("apiuser");
    expect(["idle", "done", "running", "error"]).toContain(state.status);
  });

  test("ignores spoofed X-Forwarded-For and X-Internal-SSR headers from untrusted remote IP", async () => {
    const app = createApp({ pool, readRateLimit: 2, writeRateLimit: 2 });
    const makeReq = (xff: string) =>
      new Request("http://localhost/api/users/ApiUser/overview", {
        headers: { "x-forwarded-for": xff, "x-internal-ssr": "1" },
      });
    const env = { remoteAddress: "203.0.113.42" };
    expect((await app.fetch(makeReq("198.51.100.1"), env)).status).toBe(200);
    expect((await app.fetch(makeReq("198.51.100.2"), env)).status).toBe(200);
    const blocked = await app.fetch(makeReq("198.51.100.3"), env);
    expect(blocked.status).toBe(429);
  });

  test("keys loopback X-Internal-SSR requests per visitor IP and exempts loopback SSR without XFF", async () => {
    const app = createApp({ pool, readRateLimit: 2, writeRateLimit: 2 });
    const loopback = { remoteAddress: "127.0.0.1" };
    const reqFor = (headers: Record<string, string>) =>
      new Request("http://localhost/api/users/ApiUser/overview", { headers });

    // Visitor A gets its own bucket
    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.1" }), loopback)).status).toBe(200);
    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.1" }), loopback)).status).toBe(200);
    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.1" }), loopback)).status).toBe(429);

    // Visitor B is unaffected
    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.2" }), loopback)).status).toBe(200);

    // Direct loopback SSR without XFF does not exhaust the read bucket
    for (let i = 0; i < 4; i++) {
      expect((await app.fetch(reqFor({ "x-internal-ssr": "1" }), loopback)).status).toBe(200);
    }
    // Non-SSR loopback client still gets its own full bucket
    expect((await app.fetch(reqFor({}), loopback)).status).toBe(200);
  });

  test("emits ETag, serves 304 on If-None-Match, and serves pre-gzipped cached JSON", async () => {
    const app = createApp({ pool, disableRateLimit: true });
    const first = await app.request("/api/users/ApiUser/overview", {
      headers: { "Accept-Encoding": "gzip" },
    });
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    expect(first.headers.get("vary")).toContain("Accept-Encoding");
    expect(first.headers.get("content-encoding")).toBe("gzip");
    const rawBuf = new Uint8Array(await first.arrayBuffer());
    const decoded = new TextDecoder().decode(Bun.gunzipSync(rawBuf));
    const json = JSON.parse(decoded) as { username: string };
    expect(json.username.toLowerCase()).toBe("apiuser");

    const notModified = await app.request("/api/users/ApiUser/overview", {
      headers: { "If-None-Match": etag! },
    });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("etag")).toBe(etag);
    expect(await notModified.text()).toBe("");
  });

  test("JsonResponseCache coalesces concurrent cold misses and bounds gameVersions map", async () => {
    const cache = new JsonResponseCache(60_000, 10);
    let calls = 0;
    const loader = async () => {
      calls++;
      await Bun.sleep(20);
      return { ok: true, payload: "x".repeat(2048) };
    };
    const [a, b, c] = await Promise.all([
      cache.getOrCompute("same-key", loader),
      cache.getOrCompute("same-key", loader),
      cache.getOrCompute("same-key", loader),
    ]);
    expect(calls).toBe(1);
    expect(a?.etag).toBe(b?.etag);
    expect(b?.etag).toBe(c?.etag);
    expect(a?.gzip).not.toBeNull();

    const beforeVer = getGameCacheVersion("evictTest0");
    for (let i = 0; i < 2100; i++) {
      invalidateGameCache(`evictTest${i}`);
    }
    expect(getVersionMapSizes().games).toBeLessThanOrEqual(2048);
    expect(getGameCacheVersion("evictTest0")).toBeGreaterThanOrEqual(beforeVer);
  });
});
