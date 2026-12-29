import { afterAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { getOpeningsReport } from "../analyzer/aggregator";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { LichessGameRaw } from "../analyzer/types";
import { JsonResponseCache } from "./cache";
import { GameStore } from "./gameStore";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = `/tmp/${prefix}_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function makeGame(id: string, createdAt: number, moves = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6"): LichessGameRaw {
  return {
    id,
    rated: true,
    variant: "standard",
    speed: "blitz",
    perf: "blitz",
    createdAt,
    lastMoveAt: createdAt + 60_000,
    status: "resign",
    players: {
      white: { user: { name: "PerfUser", id: "perfuser" }, rating: 1600 },
      black: { user: { name: "OppUser", id: "oppuser" }, rating: 1590 },
    },
    winner: "white",
    opening: { eco: "C54", name: "Italian Game: Giuoco Piano", ply: 6 },
    moves,
    clock: { initial: 180, increment: 2 },
  };
}

describe("backend Top-5 perf fixes", () => {
  test("upsertUserGames persists all >60 game files when persist=false and persistGames=true", async () => {
    const tmpDir = makeTempDir("lc_perf_games");
    const store = new GameStore({ disableRedis: true, diskDir: tmpDir });
    const baseTs = Date.UTC(2026, 9, 1);

    const results = Array.from({ length: 75 }, (_, i) =>
      analyzeGame(makeGame(`bulk${i}`, baseTs + i * 60_000), "PerfUser")!
    );

    await store.upsertUserGames("PerfUser", results, {
      persist: false,
      persistGames: true,
    });

    const gameFiles = (await readdir(join(tmpDir, "games"))).filter((f) => f.endsWith(".json.gz"));
    expect(gameFiles.length).toBe(75);

    const userFiles = (await readdir(join(tmpDir, "users"))).filter((f) => f.endsWith(".json.gz"));
    expect(userFiles.length).toBe(0);

    // Clear RAM and verify both early and late games reload with full moves
    store.clear();
    const first = await store.getGame("bulk0");
    const last = await store.getGame("bulk74");
    expect(first).not.toBeNull();
    expect(last).not.toBeNull();
    expect(first?.result.analyzed.moves.length).toBe(10);
    expect(last?.result.analyzed.moves.length).toBe(10);
  });

  test("analyzeGame skips raw_json and analyzed_json unless includeSerialized is true", () => {
    const raw = makeGame("ser1", Date.UTC(2026, 10, 1));
    const defaultRes = analyzeGame(raw, "PerfUser")!;
    expect(defaultRes.game.raw_json).toBe("");
    expect(defaultRes.game.analyzed_json).toBe("");

    const serializedRes = analyzeGame(raw, "PerfUser", undefined, { includeSerialized: true })!;
    expect(serializedRes.game.raw_json.length).toBeGreaterThan(0);
    expect(serializedRes.game.analyzed_json.length).toBeGreaterThan(0);
    expect(JSON.parse(serializedRes.game.raw_json).id).toBe("ser1");
    expect(JSON.parse(serializedRes.game.analyzed_json).moves.length).toBe(10);
  });

  test("openings sidecar strips inline openingPositions from user file and lazily rehydrates for getOpeningsReport", async () => {
    const tmpDir = makeTempDir("lc_perf_openings");
    const store = new GameStore({ disableRedis: true, diskDir: tmpDir });
    const baseTs = Date.UTC(2026, 10, 10);

    const results = [
      analyzeGame(makeGame("op1", baseTs, "e4 e5 Nf3 Nc6 Bc4 Bc5"), "PerfUser")!,
      analyzeGame(makeGame("op2", baseTs + 60_000, "e4 e5 Nf3 Nc6 Bc4 Nf6"), "PerfUser")!,
    ];

    await store.upsertUserGames("PerfUser", results, { persist: true, persistGames: false });

    // Inspect raw user cache file: inline openingPositions must be stripped
    const userJsonRaw = JSON.parse(
      gunzipSync(await readFile(join(tmpDir, "users", "perfuser.json.gz"))).toString("utf8")
    ) as { games: Array<{ game: { id: string }; openingPositions: unknown[] }> };
    expect(userJsonRaw.games.length).toBe(2);
    for (const g of userJsonRaw.games) {
      expect(g.openingPositions).toEqual([]);
    }

    // Inspect raw openings sidecar: deduplicated fens table + compact fb/fa indices
    const sidecarRaw = JSON.parse(
      gunzipSync(await readFile(join(tmpDir, "openings", "perfuser.json.gz"))).toString("utf8")
    ) as {
      v: number;
      fens: string[];
      games: Record<string, Array<{ fb: number; fa: number; san: string }>>;
    };
    expect(sidecarRaw.v).toBe(1);
    expect(sidecarRaw.fens.length).toBeGreaterThan(0);
    // Both games share identical starting FEN and first 5 plies, so deduping reduces total entries
    expect(sidecarRaw.fens.length).toBeLessThan(2 * 6 * 2);
    expect(sidecarRaw.games.op1[0].fb).toBe(sidecarRaw.games.op2[0].fb);
    expect(sidecarRaw.games.op1[0].fa).toBe(sidecarRaw.games.op2[0].fa);

    // Cold reload from disk: openingsLoaded starts false, then getOpeningsReport lazily rehydrates
    store.clear();
    const coldUser = await store.getUser("perfuser");
    expect(coldUser).not.toBeNull();
    expect(coldUser?.openingsLoaded).toBe(false);
    expect(coldUser?.games.get("op1")?.openingPositions).toEqual([]);

    const report = await getOpeningsReport(store, "PerfUser", {}, { side: "white" });
    expect(coldUser?.openingsLoaded).toBe(true);
    expect(coldUser?.games.get("op1")?.openingPositions.length).toBe(6);
    expect(report.treeMoves.length).toBeGreaterThan(0);
    expect(report.treeMoves[0].san).toBe("e4");
    expect(report.treeMoves[0].games).toBe(2);

    // Merging a new game after a second cold reload must preserve existing openings
    store.clear();
    const third = analyzeGame(makeGame("op3", baseTs + 120_000, "d4 d5 c4 e6"), "PerfUser")!;
    await store.upsertUserGames("PerfUser", [third], { persist: true, persistGames: false });

    store.clear();
    const mergedReport = await getOpeningsReport(store, "PerfUser", {}, { side: "white" });
    const e4 = mergedReport.treeMoves.find((m) => m.san === "e4");
    const d4 = mergedReport.treeMoves.find((m) => m.san === "d4");
    expect(e4?.games).toBe(2);
    expect(d4?.games).toBe(1);
  });

  test("JsonResponseCache lazy json getter serves both gzipped and non-gzipped clients", async () => {
    const cache = new JsonResponseCache(60_000, 10);
    const largePayload = { ok: true, items: Array.from({ length: 120 }, (_, i) => ({ id: i, text: "chess".repeat(4) })) };
    const smallPayload = { ok: true, n: 42 };

    const largeEntry = await cache.getOrCompute("large", async () => largePayload);
    const smallEntry = await cache.getOrCompute("small", async () => smallPayload);

    expect(largeEntry).not.toBeNull();
    expect(largeEntry!.gzip).not.toBeNull();
    expect(largeEntry!.json).toBe(JSON.stringify(largePayload));

    expect(smallEntry).not.toBeNull();
    expect(smallEntry!.gzip).toBeNull();
    expect(smallEntry!.json).toBe(JSON.stringify(smallPayload));

    const app = new Hono();
    app.get("/large", (c) => cache.toResponse(c, largeEntry!));
    app.get("/small", (c) => cache.toResponse(c, smallEntry!));

    const gzRes = await app.request("/large", { headers: { "Accept-Encoding": "gzip" } });
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers.get("content-encoding")).toBe("gzip");
    expect(gzRes.headers.get("content-length")).toBe(String(largeEntry!.gzip!.byteLength));

    const plainRes = await app.request("/large", { headers: { "Accept-Encoding": "identity" } });
    expect(plainRes.status).toBe(200);
    expect(plainRes.headers.get("content-encoding")).toBeNull();
    expect(await plainRes.json()).toEqual(largePayload);

    const smallRes = await app.request("/small", { headers: { "Accept-Encoding": "gzip" } });
    expect(smallRes.status).toBe(200);
    expect(smallRes.headers.get("content-encoding")).toBeNull();
    expect(await smallRes.json()).toEqual(smallPayload);
  });

  test("saveGame debounces user summary rewrite and flushPendingWrites persists it immediately", async () => {
    const tmpDir = makeTempDir("lc_perf_debounce");
    const store = new GameStore({ disableRedis: true, diskDir: tmpDir });
    const g1 = analyzeGame(makeGame("db1", Date.UTC(2026, 10, 5)), "PerfUser")!;
    await store.upsertUserGames("PerfUser", [g1], { persist: true });

    const g1Updated = analyzeGame(makeGame("db1", Date.UTC(2026, 10, 5)), "PerfUser", "stockfish")!;
    g1Updated.game.has_analysis = 2;
    await store.saveGame(g1Updated, null);
    await store.flushPendingWrites();

    store.clear();
    const reloadedUser = await store.getUser("perfuser");
    expect(reloadedUser?.games.get("db1")?.game.has_analysis).toBe(2);
    const reloadedGame = await store.getGame("db1");
    expect(reloadedGame?.result.game.has_analysis).toBe(2);
  });
});
