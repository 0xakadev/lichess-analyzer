import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { GameAnalysisResult, LichessGameRaw } from "../analyzer/types";
import type { PgPool } from "./postgres";
import { setCachedCloudEval, upsertAnalyzedGamesBatch, upsertUser } from "./queries";

const DEFAULT_SQLITE_PATH = join(dirname(import.meta.dir), "..", "data", "lichess.db");

export async function migrateSqliteToPostgresIfEmpty(
  pool: PgPool,
  sqlitePath = DEFAULT_SQLITE_PATH
): Promise<{ migratedGames: number; migratedUsers: number }> {
  const { rows } = await pool.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM games");
  if ((rows[0]?.c ?? 0) > 0) {
    return { migratedGames: 0, migratedUsers: 0 };
  }
  if (!existsSync(sqlitePath)) {
    return { migratedGames: 0, migratedUsers: 0 };
  }

  console.log(`[migrate] PostgreSQL is empty; migrating existing data from ${sqlitePath}...`);
  const sqlite = new Database(sqlitePath, { readonly: true });

  try {
    const users = sqlite
      .query("SELECT username_lower, username, profile_json, perfs_json, last_synced_at, newest_game_at FROM users")
      .all() as {
      username_lower: string;
      username: string;
      profile_json: string | null;
      perfs_json: string | null;
      last_synced_at: number | null;
      newest_game_at: number | null;
    }[];

    for (const u of users) {
      await upsertUser(pool, {
        username: u.username,
        profile_json: u.profile_json,
        perfs_json: u.perfs_json,
        last_synced_at: u.last_synced_at,
        newest_game_at: u.newest_game_at,
      });
    }

    const rawGames = sqlite
      .query("SELECT username_lower, raw_json, has_analysis FROM games ORDER BY created_at ASC")
      .all() as { username_lower: string; raw_json: string; has_analysis: number }[];

    const batch: GameAnalysisResult[] = [];
    let migratedGames = 0;

    for (const row of rawGames) {
      try {
        const raw = JSON.parse(row.raw_json) as LichessGameRaw;
        const source = row.has_analysis === 2 ? "stockfish" : undefined;
        const analyzed = analyzeGame(raw, row.username_lower, source);
        if (analyzed) {
          if (row.has_analysis === 2) {
            analyzed.game.has_analysis = 2;
          }
          batch.push(analyzed);
          migratedGames++;
        }
      } catch {
        // Skip corrupt row
      }
      if (batch.length >= 50) {
        await upsertAnalyzedGamesBatch(pool, batch);
        batch.length = 0;
      }
    }
    if (batch.length > 0) {
      await upsertAnalyzedGamesBatch(pool, batch);
      batch.length = 0;
    }

    try {
      const cacheRows = sqlite
        .query("SELECT fen, response_json FROM cloud_eval_cache")
        .all() as { fen: string; response_json: string }[];
      for (const c of cacheRows) {
        await setCachedCloudEval(pool, c.fen, c.response_json);
      }
    } catch {
      // cloud_eval_cache optional
    }

    console.log(`[migrate] Migrated ${users.length} user(s) and ${migratedGames} re-analyzed games to PostgreSQL.`);
    return { migratedGames, migratedUsers: users.length };
  } finally {
    sqlite.close();
  }
}
