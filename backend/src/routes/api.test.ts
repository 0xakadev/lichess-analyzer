import { beforeAll, describe, expect, test } from "bun:test";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { LichessGameRaw } from "../analyzer/types";
import {
  getGameCacheVersion,
  getVersionMapSizes,
  invalidateGameCache,
  JsonResponseCache,
} from "../services/cache";
import { GameStore } from "../services/gameStore";
import { createApp } from "./api";

let store: GameStore;

const octGame: LichessGameRaw = {
  id: "apiTest99",
  rated: true,
  variant: "standard",
  speed: "blitz",
  perf: "blitz",
  createdAt: Date.UTC(2026, 9, 15, 12, 0, 0), // Oct 15, 2026
  lastMoveAt: Date.UTC(2026, 9, 15, 12, 10, 0),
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

const augGame: LichessGameRaw = {
  ...octGame,
  id: "apiTest88",
  createdAt: Date.UTC(2026, 7, 10, 12, 0, 0), // Aug 10, 2026
  lastMoveAt: Date.UTC(2026, 7, 10, 12, 10, 0),
};

beforeAll(async () => {
  store = new GameStore({ disableRedis: true, disableDisk: true });
  const r1 = analyzeGame(octGame, "ApiUser")!;
  const r2 = analyzeGame(augGame, "ApiUser")!;
  const rawById = new Map<string, LichessGameRaw>([
    [octGame.id, octGame],
    [augGame.id, augGame],
  ]);
  await store.upsertUserGames("ApiUser", [r1, r2], { rawById, hasMoreOnLichess: false });
});

describe("API Security, Validation, Caching & Rate Limiting", () => {
  test("sets security headers and restricts CORS origins", async () => {
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });
    const resAllowed = await app.request("/api/health", {
      headers: { Origin: "http://localhost:3000" },
    });
    expect(resAllowed.status).toBe(200);
    expect(resAllowed.headers.get("x-content-type-options")).toBe("nosniff");
    expect(resAllowed.headers.get("x-frame-options")).toBe("DENY");
    expect(resAllowed.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");

    const healthJson = (await resAllowed.json()) as { ok: boolean; storage: string; games: number };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.storage).toBe("memory-lru");
    expect(healthJson.games).toBeGreaterThanOrEqual(2);

    const resEvil = await app.request("/api/health", {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(resEvil.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("rejects malformed usernames, game IDs, and FENs with 400", async () => {
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });

    expect((await app.request("/api/users/bad<script>user/overview")).status).toBe(400);
    expect((await app.request("/api/users/a/overview")).status).toBe(400);
    expect((await app.request("/api/games/not-valid-id!!")).status).toBe(400);
    expect((await app.request("/api/cloud-eval?fen=not-a-fen")).status).toBe(400);
    expect((await app.request("/api/users/ApiUser/openings?fen=evil;DROP TABLE games")).status).toBe(400);
  });

  test("filters overview and games by custom since/until date range", async () => {
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });
    const since = Date.UTC(2026, 9, 1, 0, 0, 0); // Oct 1, 2026
    const until = Date.UTC(2026, 11, 29, 23, 59, 59); // Dec 29, 2026

    const allRes = await app.request("/api/users/ApiUser/overview");
    const allJson = (await allRes.json()) as { summary: { total: number } };
    expect(allJson.summary.total).toBe(2);

    const rangeRes = await app.request(`/api/users/ApiUser/overview?since=${since}&until=${until}`);
    const rangeJson = (await rangeRes.json()) as { summary: { total: number }; recentGames: { id: string }[] };
    expect(rangeJson.summary.total).toBe(1);
    expect(rangeJson.recentGames[0]?.id).toBe("apiTest99");
  });

  test("validates and sanitizes POST /api/games/:id/analysis payloads", async () => {
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });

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
    const app = createApp({ store, readRateLimit: 3, writeRateLimit: 2, disableAutoFetch: true });
    const headers = { "x-forwarded-for": "10.99.99.1" };
    expect((await app.request("/api/users/ApiUser/overview", { headers })).status).toBe(200);
    expect((await app.request("/api/users/ApiUser/overview", { headers })).status).toBe(200);
    expect((await app.request("/api/users/ApiUser/overview", { headers })).status).toBe(200);
    const fourth = await app.request("/api/users/ApiUser/overview", { headers });
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get("retry-after")).toBeTruthy();
  });

  test("invalidates cached overview and game detail immediately after POST /api/games/:id/analysis", async () => {
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });

    expect((await app.request("/api/games/apiTest99")).status).toBe(200);
    expect((await app.request("/api/users/ApiUser/overview")).status).toBe(200);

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
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });
    const res = await app.request("/api/users/ApiUser/sync/cancel", { method: "POST" });
    expect(res.status).toBe(200);
    const state = (await res.json()) as { usernameLower: string; status: string };
    expect(state.usernameLower).toBe("apiuser");
    expect(["idle", "done", "running", "error"]).toContain(state.status);
  });

  test("ignores spoofed X-Forwarded-For and X-Internal-SSR headers from untrusted remote IP", async () => {
    const app = createApp({ store, readRateLimit: 2, writeRateLimit: 2, disableAutoFetch: true });
    const makeReq = (xff: string) =>
      new Request("http://localhost/api/users/ApiUser/overview", {
        headers: { "x-forwarded-for": xff, "x-internal-ssr": "1" },
      });
    const env = { remoteAddress: "203.0.113.42" };
    expect((await app.fetch(makeReq("198.51.100.1"), env)).status).toBe(200);
    expect((await app.fetch(makeReq("198.51.100.2"), env)).status).toBe(200);
    expect((await app.fetch(makeReq("198.51.100.3"), env)).status).toBe(429);
  });

  test("keys loopback X-Internal-SSR requests per visitor IP and exempts loopback SSR without XFF", async () => {
    const app = createApp({ store, readRateLimit: 2, writeRateLimit: 2, disableAutoFetch: true });
    const loopback = { remoteAddress: "127.0.0.1" };
    const reqFor = (headers: Record<string, string>) =>
      new Request("http://localhost/api/users/ApiUser/overview", { headers });

    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.1" }), loopback)).status).toBe(200);
    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.1" }), loopback)).status).toBe(200);
    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.1" }), loopback)).status).toBe(429);

    expect((await app.fetch(reqFor({ "x-internal-ssr": "1", "x-forwarded-for": "10.0.0.2" }), loopback)).status).toBe(200);

    for (let i = 0; i < 4; i++) {
      expect((await app.fetch(reqFor({ "x-internal-ssr": "1" }), loopback)).status).toBe(200);
    }
    expect((await app.fetch(reqFor({}), loopback)).status).toBe(200);
  });

  test("emits Cache-Control + ETag, canonicalizes query params, serves 304 and pre-gzipped JSON", async () => {
    const app = createApp({ store, disableRateLimit: true, disableAutoFetch: true });
    const first = await app.request("/api/users/ApiUser/overview?speed=blitz&color=white&utm_source=test", {
      headers: { "Accept-Encoding": "gzip" },
    });
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"/);
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    expect(first.headers.get("vary")).toContain("Accept-Encoding");
    expect(first.headers.get("content-encoding")).toBe("gzip");

    // Different param order + no unknown param hits the exact same canonical ETag -> 304
    const notModified = await app.request("/api/users/ApiUser/overview?color=white&speed=blitz", {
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
