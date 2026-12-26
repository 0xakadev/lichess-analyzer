import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { GameAnalysisResult, GameRow, LichessGameRaw } from "../analyzer/types";
import { analyzeBatchParallel } from "../services/analysisPool";
import type { PgPool, PgQueryable } from "./postgres";

export interface UserRow {
  username_lower: string;
  username: string;
  profile_json: Record<string, unknown> | null;
  perfs_json: Record<string, unknown> | null;
  last_synced_at: number | null;
  newest_game_at: number | null;
  updated_at: number;
}

export async function getUser(db: PgQueryable, username: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(
    "SELECT * FROM users WHERE username_lower = $1",
    [username.toLowerCase()]
  );
  return rows[0] ?? null;
}

export async function upsertUser(
  db: PgQueryable,
  data: {
    username: string;
    profile_json?: Record<string, unknown> | string | null;
    perfs_json?: Record<string, unknown> | string | null;
    last_synced_at?: number | null;
    newest_game_at?: number | null;
  }
): Promise<void> {
  const lower = data.username.toLowerCase();
  const now = Date.now();
  const profileJson =
    data.profile_json === undefined || data.profile_json === null
      ? null
      : typeof data.profile_json === "string"
        ? data.profile_json
        : JSON.stringify(data.profile_json);
  const perfsJson =
    data.perfs_json === undefined || data.perfs_json === null
      ? null
      : typeof data.perfs_json === "string"
        ? data.perfs_json
        : JSON.stringify(data.perfs_json);

  await db.query(
    `INSERT INTO users (username_lower, username, profile_json, perfs_json, last_synced_at, newest_game_at, updated_at)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7)
     ON CONFLICT(username_lower) DO UPDATE SET
       username = EXCLUDED.username,
       profile_json = COALESCE(EXCLUDED.profile_json, users.profile_json),
       perfs_json = COALESCE(EXCLUDED.perfs_json, users.perfs_json),
       last_synced_at = COALESCE(EXCLUDED.last_synced_at, users.last_synced_at),
       newest_game_at = GREATEST(COALESCE(users.newest_game_at, 0), COALESCE(EXCLUDED.newest_game_at, 0)),
       updated_at = EXCLUDED.updated_at`,
    [
      lower,
      data.username || lower,
      profileJson,
      perfsJson,
      data.last_synced_at ?? null,
      data.newest_game_at ?? null,
      now,
    ]
  );
}

export async function getGameCountForUser(db: PgQueryable, username: string): Promise<number> {
  const { rows } = await db.query<{ c: number }>(
    "SELECT COUNT(*)::int AS c FROM games WHERE username_lower = $1",
    [username.toLowerCase()]
  );
  return rows[0]?.c ?? 0;
}

export async function getNewestGameAt(db: PgQueryable, username: string): Promise<number | null> {
  const { rows } = await db.query<{ m: number | null }>(
    "SELECT MAX(created_at) AS m FROM games WHERE username_lower = $1",
    [username.toLowerCase()]
  );
  return rows[0]?.m ?? null;
}

export async function getExistingGameAnalysisMap(
  db: PgQueryable,
  username: string
): Promise<Map<string, number>> {
  const { rows } = await db.query<{ id: string; has_analysis: number }>(
    "SELECT id, has_analysis FROM games WHERE username_lower = $1",
    [username.toLowerCase()]
  );
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(r.id, r.has_analysis);
  }
  return map;
}

export async function getGameRowById(db: PgQueryable, id: string): Promise<GameRow | null> {
  const { rows } = await db.query<GameRow>("SELECT * FROM games WHERE id = $1", [id]);
  if (!rows[0]) return null;
  const r = rows[0];
  return {
    ...r,
    raw_json: typeof r.raw_json === "string" ? r.raw_json : JSON.stringify(r.raw_json),
    analyzed_json: typeof r.analyzed_json === "string" ? r.analyzed_json : JSON.stringify(r.analyzed_json),
  };
}

function buildMultiInsert(
  table: string,
  columns: string[],
  rows: unknown[][],
  jsonCols: Set<number> = new Set()
): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const placeholders: string[] = [];
  let idx = 1;
  for (const row of rows) {
    const rowPh: string[] = [];
    for (let c = 0; c < columns.length; c++) {
      rowPh.push(jsonCols.has(c) ? `$${idx++}::jsonb` : `$${idx++}`);
      values.push(row[c]);
    }
    placeholders.push(`(${rowPh.join(",")})`);
  }
  return {
    text: `INSERT INTO ${table} (${columns.join(",")}) VALUES ${placeholders.join(",")}`,
    values,
  };
}

async function runChunkedInsert(
  client: PgQueryable,
  table: string,
  columns: string[],
  rows: unknown[][],
  chunkSize = 200
): Promise<void> {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const { text, values } = buildMultiInsert(table, columns, slice);
    await client.query(text, values);
  }
}

const GAME_COLUMNS = [
  "id",
  "username_lower",
  "rated",
  "variant",
  "speed",
  "perf",
  "created_at",
  "last_move_at",
  "status",
  "user_color",
  "result",
  "user_rating",
  "user_rating_diff",
  "opponent_name",
  "opponent_rating",
  "opening_eco",
  "opening_name",
  "opening_ply",
  "clock_initial",
  "clock_increment",
  "ply_count",
  "has_analysis",
  "user_accuracy",
  "opponent_accuracy",
  "user_acpl",
  "opening_accuracy",
  "middlegame_accuracy",
  "endgame_accuracy",
  "estimated_rating",
  "inaccuracies",
  "mistakes",
  "blunders",
  "misses",
  "brilliants",
  "greats",
  "books",
  "bests",
  "excellents",
  "goods",
  "loss_reason",
  "loss_phase",
  "turning_point_ply",
  "max_advantage_cp",
  "eval_at_move10_cp",
  "castled_move",
  "developed_minors_m10",
  "early_queen_move",
  "time_trouble_blunders",
  "raw_json",
  "analyzed_json",
];

const GAME_JSON_COLS = new Set<number>([
  GAME_COLUMNS.indexOf("raw_json"),
  GAME_COLUMNS.indexOf("analyzed_json"),
]);

const GAME_UPSERT_SUFFIX = `
  ON CONFLICT(id) DO UPDATE SET
    rated = EXCLUDED.rated,
    variant = EXCLUDED.variant,
    speed = EXCLUDED.speed,
    perf = EXCLUDED.perf,
    created_at = EXCLUDED.created_at,
    last_move_at = EXCLUDED.last_move_at,
    status = EXCLUDED.status,
    user_color = EXCLUDED.user_color,
    result = EXCLUDED.result,
    user_rating = EXCLUDED.user_rating,
    user_rating_diff = EXCLUDED.user_rating_diff,
    opponent_name = EXCLUDED.opponent_name,
    opponent_rating = EXCLUDED.opponent_rating,
    opening_eco = EXCLUDED.opening_eco,
    opening_name = EXCLUDED.opening_name,
    opening_ply = EXCLUDED.opening_ply,
    clock_initial = EXCLUDED.clock_initial,
    clock_increment = EXCLUDED.clock_increment,
    ply_count = EXCLUDED.ply_count,
    has_analysis = EXCLUDED.has_analysis,
    user_accuracy = EXCLUDED.user_accuracy,
    opponent_accuracy = EXCLUDED.opponent_accuracy,
    user_acpl = EXCLUDED.user_acpl,
    opening_accuracy = EXCLUDED.opening_accuracy,
    middlegame_accuracy = EXCLUDED.middlegame_accuracy,
    endgame_accuracy = EXCLUDED.endgame_accuracy,
    estimated_rating = EXCLUDED.estimated_rating,
    inaccuracies = EXCLUDED.inaccuracies,
    mistakes = EXCLUDED.mistakes,
    blunders = EXCLUDED.blunders,
    misses = EXCLUDED.misses,
    brilliants = EXCLUDED.brilliants,
    greats = EXCLUDED.greats,
    books = EXCLUDED.books,
    bests = EXCLUDED.bests,
    excellents = EXCLUDED.excellents,
    goods = EXCLUDED.goods,
    loss_reason = EXCLUDED.loss_reason,
    loss_phase = EXCLUDED.loss_phase,
    turning_point_ply = EXCLUDED.turning_point_ply,
    max_advantage_cp = EXCLUDED.max_advantage_cp,
    eval_at_move10_cp = EXCLUDED.eval_at_move10_cp,
    castled_move = EXCLUDED.castled_move,
    developed_minors_m10 = EXCLUDED.developed_minors_m10,
    early_queen_move = EXCLUDED.early_queen_move,
    time_trouble_blunders = EXCLUDED.time_trouble_blunders,
    raw_json = EXCLUDED.raw_json,
    analyzed_json = EXCLUDED.analyzed_json
`;

export async function upsertAnalyzedGamesBatch(
  db: PgPool | PgQueryable,
  results: GameAnalysisResult[]
): Promise<void> {
  if (results.length === 0) return;

  // Deduplicate by game id inside the batch (keep last occurrence)
  const dedupedMap = new Map<string, GameAnalysisResult>();
  for (const r of results) {
    dedupedMap.set(r.game.id, r);
  }
  const batch = Array.from(dedupedMap.values());

  const isPool = "connect" in db && typeof db.connect === "function";
  const client = isPool ? await (db as PgPool).connect() : db;

  try {
    if (isPool) await client.query("BEGIN");

    const gameIds = batch.map((r) => r.game.id);

    const gameRows: unknown[][] = batch.map(({ game: g }) => [
      g.id,
      g.username_lower,
      g.rated,
      g.variant,
      g.speed,
      g.perf,
      g.created_at,
      g.last_move_at,
      g.status,
      g.user_color,
      g.result,
      g.user_rating,
      g.user_rating_diff,
      g.opponent_name,
      g.opponent_rating,
      g.opening_eco,
      g.opening_name,
      g.opening_ply,
      g.clock_initial,
      g.clock_increment,
      g.ply_count,
      g.has_analysis,
      g.user_accuracy,
      g.opponent_accuracy,
      g.user_acpl,
      g.opening_accuracy,
      g.middlegame_accuracy,
      g.endgame_accuracy,
      g.estimated_rating,
      g.inaccuracies,
      g.mistakes,
      g.blunders,
      g.misses,
      g.brilliants,
      g.greats,
      g.books,
      g.bests,
      g.excellents,
      g.goods,
      g.loss_reason,
      g.loss_phase,
      g.turning_point_ply,
      g.max_advantage_cp,
      g.eval_at_move10_cp,
      g.castled_move,
      g.developed_minors_m10,
      g.early_queen_move,
      g.time_trouble_blunders,
      g.raw_json,
      g.analyzed_json,
    ]);

    // Chunked multi-row INSERT ... ON CONFLICT (50 rows * 46 cols = 2,300 params/query)
    const GAME_CHUNK_SIZE = 50;
    for (let i = 0; i < gameRows.length; i += GAME_CHUNK_SIZE) {
      const slice = gameRows.slice(i, i + GAME_CHUNK_SIZE);
      const { text, values } = buildMultiInsert("games", GAME_COLUMNS, slice, GAME_JSON_COLS);
      await client.query(`${text} ${GAME_UPSERT_SUFFIX}`, values);
    }

    // Bulk replace child tables in 3 DELETEs + chunked multi-row INSERTs
    await client.query("DELETE FROM pattern_events WHERE game_id = ANY($1::text[])", [gameIds]);
    await client.query("DELETE FROM trade_events WHERE game_id = ANY($1::text[])", [gameIds]);
    await client.query("DELETE FROM opening_positions WHERE game_id = ANY($1::text[])", [gameIds]);

    const patternRows: unknown[][] = [];
    const tradeRows: unknown[][] = [];
    const openingRows: unknown[][] = [];

    for (const res of batch) {
      for (const p of res.patternEvents) {
        patternRows.push([
          p.game_id,
          p.username_lower,
          p.speed,
          p.user_color,
          p.created_at,
          p.category,
          p.pattern_type,
          p.ply,
          p.phase,
          p.fen_before,
          p.played_san,
          p.played_uci,
          p.best_san,
          p.best_uci,
          p.variation,
          p.eval_before_cp,
          p.eval_after_cp,
          p.cp_loss,
          p.win_pct_loss,
          p.clock_remaining_sec,
          p.explanation,
        ]);
      }
      for (const t of res.tradeEvents) {
        tradeRows.push([
          t.game_id,
          t.username_lower,
          t.speed,
          t.user_color,
          t.game_result,
          t.created_at,
          t.ply,
          t.phase,
          t.trade_type,
          t.initiator,
          t.material_context,
          t.material_diff_before,
          t.quality,
          t.eval_before_cp,
          t.eval_after_cp,
          t.eval_delta_cp,
          t.fen_before,
          t.played_san,
          t.played_uci,
          t.best_san,
          t.best_uci,
          t.recapture_san,
          t.explanation,
        ]);
      }
      for (const o of res.openingPositions) {
        openingRows.push([
          o.game_id,
          o.username_lower,
          o.speed,
          o.user_color,
          o.game_result,
          o.created_at,
          o.ply,
          o.fen_before,
          o.move_san,
          o.move_uci,
          o.fen_after,
          o.is_user_move,
          o.eval_after_cp,
          o.cp_loss,
          o.best_san,
          o.best_uci,
          o.classification,
        ]);
      }
    }

    if (patternRows.length > 0) {
      await runChunkedInsert(
        client,
        "pattern_events",
        [
          "game_id",
          "username_lower",
          "speed",
          "user_color",
          "created_at",
          "category",
          "pattern_type",
          "ply",
          "phase",
          "fen_before",
          "played_san",
          "played_uci",
          "best_san",
          "best_uci",
          "variation",
          "eval_before_cp",
          "eval_after_cp",
          "cp_loss",
          "win_pct_loss",
          "clock_remaining_sec",
          "explanation",
        ],
        patternRows
      );
    }

    if (tradeRows.length > 0) {
      await runChunkedInsert(
        client,
        "trade_events",
        [
          "game_id",
          "username_lower",
          "speed",
          "user_color",
          "game_result",
          "created_at",
          "ply",
          "phase",
          "trade_type",
          "initiator",
          "material_context",
          "material_diff_before",
          "quality",
          "eval_before_cp",
          "eval_after_cp",
          "eval_delta_cp",
          "fen_before",
          "played_san",
          "played_uci",
          "best_san",
          "best_uci",
          "recapture_san",
          "explanation",
        ],
        tradeRows
      );
    }

    if (openingRows.length > 0) {
      await runChunkedInsert(
        client,
        "opening_positions",
        [
          "game_id",
          "username_lower",
          "speed",
          "user_color",
          "game_result",
          "created_at",
          "ply",
          "fen_before",
          "move_san",
          "move_uci",
          "fen_after",
          "is_user_move",
          "eval_after_cp",
          "cp_loss",
          "best_san",
          "best_uci",
          "classification",
        ],
        openingRows
      );
    }

    if (isPool) await client.query("COMMIT");
  } catch (err) {
    if (isPool) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    if (isPool && "release" in client && typeof client.release === "function") {
      client.release();
    }
  }
}

export async function upsertAnalyzedGame(
  db: PgPool | PgQueryable,
  result: GameAnalysisResult
): Promise<void> {
  await upsertAnalyzedGamesBatch(db, [result]);
}

export async function getCachedCloudEval(
  db: PgQueryable,
  fen: string
): Promise<{ response_json: Record<string, unknown>; fetched_at: number } | null> {
  const { rows } = await db.query<{ response_json: Record<string, unknown>; fetched_at: number }>(
    "SELECT response_json, fetched_at FROM cloud_eval_cache WHERE fen = $1",
    [fen]
  );
  return rows[0] ?? null;
}

export async function setCachedCloudEval(
  db: PgQueryable,
  fen: string,
  responseData: Record<string, unknown> | string
): Promise<void> {
  const json = typeof responseData === "string" ? responseData : JSON.stringify(responseData);
  await db.query(
    `INSERT INTO cloud_eval_cache (fen, response_json, fetched_at)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT(fen) DO UPDATE SET response_json = EXCLUDED.response_json, fetched_at = EXCLUDED.fetched_at`,
    [fen, json, Date.now()]
  );
}

export async function getAppMeta(db: PgQueryable, key: string): Promise<string | null> {
  const { rows } = await db.query<{ value: string }>(
    "SELECT value FROM app_meta WHERE key = $1",
    [key]
  );
  return rows[0]?.value ?? null;
}

export async function setAppMeta(db: PgQueryable, key: string, value: string): Promise<void> {
  await db.query(
    `INSERT INTO app_meta (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [key, value, Date.now()]
  );
}

export async function reanalyzeStoredGames(
  pool: PgPool,
  opts: { username?: string } = {}
): Promise<number> {
  const batchSize = 100;
  let offset = 0;
  let reanalyzedCount = 0;

  while (true) {
    const querySql = opts.username
      ? "SELECT id, username_lower, has_analysis, raw_json FROM games WHERE username_lower = $1 ORDER BY created_at ASC LIMIT $2 OFFSET $3"
      : "SELECT id, username_lower, has_analysis, raw_json FROM games ORDER BY created_at ASC LIMIT $1 OFFSET $2";
    const queryParams = opts.username
      ? [opts.username.toLowerCase(), batchSize, offset]
      : [batchSize, offset];

    const { rows } = await pool.query<{
      id: string;
      username_lower: string;
      has_analysis: number;
      raw_json: LichessGameRaw | string;
    }>(querySql, queryParams);

    if (rows.length === 0) break;

    const items: Array<{ raw: LichessGameRaw; username: string; source?: "lichess" | "stockfish"; hasAnalysis: number }> = [];
    for (const row of rows) {
      try {
        const raw = (
          typeof row.raw_json === "string" ? JSON.parse(row.raw_json) : row.raw_json
        ) as LichessGameRaw;
        items.push({
          raw,
          username: row.username_lower,
          source: row.has_analysis === 2 ? "stockfish" : undefined,
          hasAnalysis: row.has_analysis,
        });
      } catch {
        // Skip malformed rows cleanly
      }
    }

    const analyzedBatch = await analyzeBatchParallel(
      items.map((it) => ({ raw: it.raw, username: it.username, source: it.source }))
    );
    const results: GameAnalysisResult[] = [];
    for (let i = 0; i < analyzedBatch.length; i++) {
      const res = analyzedBatch[i]?.result;
      if (res) {
        if (items[i]?.hasAnalysis === 2) {
          res.game.has_analysis = 2;
        }
        results.push(res);
      }
    }

    if (results.length > 0) {
      await upsertAnalyzedGamesBatch(pool, results);
      reanalyzedCount += results.length;
    }

    if (rows.length < batchSize) break;
    offset += batchSize;
  }

  return reanalyzedCount;
}
