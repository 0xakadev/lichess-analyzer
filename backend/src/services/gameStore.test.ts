import { describe, expect, test } from "bun:test";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import { getGameDetail, getGamesList, getOverview } from "../analyzer/aggregator";
import type { LichessGameRaw } from "../analyzer/types";
import { GameStore } from "./gameStore";

function makeGame(id: string, createdAt: number, rating = 1500): LichessGameRaw {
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
      white: { user: { name: "CachePlayer", id: "cacheplayer" }, rating },
      black: { user: { name: "Rival", id: "rival" }, rating: rating - 10 },
    },
    winner: "white",
    opening: { eco: "C50", name: "Italian Game", ply: 4 },
    moves: "e4 e5 Nf3 Nc6 Bc4 Bc5",
    clock: { initial: 180, increment: 2 },
  };
}

describe("GameStore (Redis/LRU zero-Postgres storage)", () => {
  test("stores analyzed games, tracks oldestFetchedAt cursor, and serves fast reports", async () => {
    const store = new GameStore({ disableRedis: true });
    const t1 = Date.UTC(2026, 9, 5);
    const t2 = Date.UTC(2026, 10, 12);
    const t3 = Date.UTC(2026, 11, 20);

    const results = [makeGame("g1", t1, 1480), makeGame("g2", t2, 1510), makeGame("g3", t3, 1530)].map(
      (raw) => analyzeGame(raw, "CachePlayer")!
    );

    const user = await store.upsertUserGames("CachePlayer", results, { hasMoreOnLichess: true });
    expect(user.games.size).toBe(3);
    expect(user.oldestFetchedAt).toBe(t1);
    expect(user.hasMoreOnLichess).toBe(true);

    const overview = await getOverview(store, "CachePlayer", {});
    expect(overview.summary.total).toBe(3);
    expect(overview.summary.wins).toBe(3);
    expect(overview.hasMoreOnLichess).toBe(true);

    const list = await getGamesList(store, "CachePlayer", {}, { page: 1, pageSize: 2 });
    expect(list.games).toHaveLength(2);
    expect(list.games[0]?.id).toBe("g3");
    expect(list.pagination.hasMoreOnLichess).toBe(true);

    const detail = await getGameDetail(store, "g2");
    expect(detail).not.toBeNull();
    expect(detail?.meta.id).toBe("g2");
    expect(detail?.analyzed.moves.length).toBe(6);
  });

  test("caches cloud evals by fen4 + multiPv", async () => {
    const store = new GameStore({ disableRedis: true, disableDisk: true });
    const fen4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
    expect(await store.getCloudEval(fen4, 3)).toBeNull();
    await store.setCloudEval(fen4, 3, { depth: 32, pvs: [{ moves: "e7e5", cp: 20 }] });
    const hit = await store.getCloudEval(fen4, 3);
    expect(hit?.depth).toBe(32);
  });

  test("persists analyzed user games to local gzipped disk cache and reloads after RAM clear", async () => {
    const tmpDir = `/tmp/lc_disk_test_${Date.now()}`;
    const store = new GameStore({ disableRedis: true, diskDir: tmpDir });
    const res = analyzeGame(makeGame("disk1", Date.UTC(2026, 10, 1), 1600), "CachePlayer")!;
    await store.upsertUserGames("CachePlayer", [res], { persist: true });
    expect(store.getStats().storage).toBe("disk+lru");

    // Clear L1 RAM and verify transparent reload from local .json.gz disk cache
    store.clear();
    expect(store.getUserSync("cacheplayer")).toBeNull();
    const reloaded = await store.getUser("cacheplayer");
    expect(reloaded).not.toBeNull();
    expect(reloaded?.games.size).toBe(1);
    expect(reloaded?.games.get("disk1")?.game.id).toBe("disk1");
  });
});
