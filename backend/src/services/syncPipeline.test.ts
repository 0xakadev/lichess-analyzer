import { describe, expect, test } from "bun:test";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { LichessGameRaw } from "../analyzer/types";
import { buildTimeChunks } from "../lichess/client";
import { analyzeBatchParallel } from "./analysisPool";

function makeSampleGame(id: string): LichessGameRaw {
  return {
    id,
    rated: true,
    variant: "standard",
    speed: "blitz",
    perf: "blitz",
    createdAt: Date.now() - 10_000,
    lastMoveAt: Date.now() - 2_000,
    status: "resign",
    players: {
      white: { user: { name: "PoolUser", id: "pooluser" }, rating: 1500 },
      black: { user: { name: "OppUser", id: "oppuser" }, rating: 1495 },
    },
    winner: "white",
    opening: { eco: "C50", name: "Italian Game", ply: 4 },
    moves: "e4 e5 Nf3 Nc6 Bc4 Bc5",
    clock: { initial: 180, increment: 2 },
  };
}

describe("parallel sync pipeline", () => {
  test("buildTimeChunks keeps small histories single-chunk and splits 1000+ games cleanly", () => {
    const start = Date.UTC(2023, 0, 1);
    const end = Date.UTC(2026, 0, 1);

    const small = buildTimeChunks(start, end, 120);
    expect(small).toHaveLength(1);
    expect(small[0]).toEqual({ since: start, until: end });

    const large = buildTimeChunks(start, end, 1800);
    expect(large.length).toBeGreaterThanOrEqual(3);
    expect(large.length).toBeLessThanOrEqual(8);

    // Chunks are returned most-recent-first; sort ascending to verify full gap-free coverage
    const asc = [...large].sort((a, b) => a.since - b.since);
    expect(asc[0].since).toBe(start);
    expect(asc[asc.length - 1].until).toBe(end);
    for (let i = 1; i < asc.length; i++) {
      expect(asc[i].since).toBe(asc[i - 1].until);
      expect(asc[i].until).toBeGreaterThan(asc[i].since);
    }
  });

  test("analyzeBatchParallel matches single-threaded analyzeGame output across multiple games", async () => {
    const games = ["g1", "g2", "g3", "g4", "g5"].map(makeSampleGame);
    const results = await analyzeBatchParallel(
      games.map((raw) => ({ raw, username: "PoolUser" }))
    );

    expect(results).toHaveLength(5);
    for (let i = 0; i < games.length; i++) {
      const expected = analyzeGame(games[i], "PoolUser");
      expect(results[i].rawId).toBe(games[i].id);
      expect(results[i].result?.game.id).toBe(expected?.game.id);
      expect(results[i].result?.game.ply_count).toBe(expected?.game.ply_count);
      expect(results[i].result?.openingPositions.length).toBe(expected?.openingPositions.length);
    }
  });
});
