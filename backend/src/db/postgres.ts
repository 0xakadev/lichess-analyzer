import pg from "pg";

// Parse PostgreSQL INT8 (BIGINT / COUNT / SUM) and NUMERIC (AVG) into JS numbers
// Timestamps in ms (~1.8e12) fit well below Number.MAX_SAFE_INTEGER (9e15).
pg.types.setTypeParser(20, (val: string) => Number(val));
pg.types.setTypeParser(1700, (val: string) => Number(val));

export type PgPool = pg.Pool;
export type PgQueryable = pg.Pool | pg.PoolClient;

const DEFAULT_DATABASE_URL = "postgresql://postgres@127.0.0.1:5432/lichess_analyzer";

let defaultPool: pg.Pool | null = null;
let initializedPromise: Promise<pg.Pool> | null = null;

export function createPool(connectionString = process.env.DATABASE_URL || DEFAULT_DATABASE_URL): pg.Pool {
  return new pg.Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export function getPool(): pg.Pool {
  if (!defaultPool) {
    defaultPool = createPool();
  }
  return defaultPool;
}

export async function initPostgresSchema(db: PgQueryable): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      username_lower TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      profile_json JSONB,
      perfs_json JSONB,
      last_synced_at BIGINT,
      newest_game_at BIGINT,
      updated_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      username_lower TEXT NOT NULL,
      rated SMALLINT NOT NULL DEFAULT 1,
      variant TEXT NOT NULL DEFAULT 'standard',
      speed TEXT NOT NULL,
      perf TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      last_move_at BIGINT NOT NULL,
      status TEXT NOT NULL,
      user_color TEXT NOT NULL,
      result TEXT NOT NULL,
      user_rating INTEGER,
      user_rating_diff INTEGER,
      opponent_name TEXT NOT NULL,
      opponent_rating INTEGER,
      opening_eco TEXT,
      opening_name TEXT,
      opening_ply INTEGER,
      clock_initial INTEGER,
      clock_increment INTEGER,
      ply_count INTEGER NOT NULL DEFAULT 0,
      has_analysis SMALLINT NOT NULL DEFAULT 0,
      user_accuracy DOUBLE PRECISION,
      opponent_accuracy DOUBLE PRECISION,
      user_acpl DOUBLE PRECISION,
      opening_accuracy DOUBLE PRECISION,
      middlegame_accuracy DOUBLE PRECISION,
      endgame_accuracy DOUBLE PRECISION,
      estimated_rating INTEGER,
      inaccuracies INTEGER NOT NULL DEFAULT 0,
      mistakes INTEGER NOT NULL DEFAULT 0,
      blunders INTEGER NOT NULL DEFAULT 0,
      misses INTEGER NOT NULL DEFAULT 0,
      brilliants INTEGER NOT NULL DEFAULT 0,
      greats INTEGER NOT NULL DEFAULT 0,
      books INTEGER NOT NULL DEFAULT 0,
      bests INTEGER NOT NULL DEFAULT 0,
      excellents INTEGER NOT NULL DEFAULT 0,
      goods INTEGER NOT NULL DEFAULT 0,
      loss_reason TEXT,
      loss_phase TEXT,
      turning_point_ply INTEGER,
      max_advantage_cp INTEGER,
      eval_at_move10_cp INTEGER,
      castled_move INTEGER,
      developed_minors_m10 INTEGER,
      early_queen_move INTEGER,
      time_trouble_blunders INTEGER NOT NULL DEFAULT 0,
      raw_json JSONB NOT NULL,
      analyzed_json JSONB NOT NULL
    );

    ALTER TABLE games ADD COLUMN IF NOT EXISTS books INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE games ADD COLUMN IF NOT EXISTS bests INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE games ADD COLUMN IF NOT EXISTS excellents INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE games ADD COLUMN IF NOT EXISTS goods INTEGER NOT NULL DEFAULT 0;

    CREATE INDEX IF NOT EXISTS idx_games_user_created ON games(username_lower, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_games_user_speed_created ON games(username_lower, speed, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_games_user_color_created ON games(username_lower, user_color, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_games_user_analyzed ON games(username_lower, has_analysis);
    CREATE INDEX IF NOT EXISTS idx_games_user_result_created ON games(username_lower, result, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_games_user_eco ON games(username_lower, opening_eco);
    CREATE INDEX IF NOT EXISTS idx_games_user_speed_rating ON games(username_lower, speed, user_rating DESC);

    CREATE TABLE IF NOT EXISTS pattern_events (
      id BIGSERIAL PRIMARY KEY,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      username_lower TEXT NOT NULL,
      speed TEXT NOT NULL,
      user_color TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      category TEXT NOT NULL,
      pattern_type TEXT NOT NULL,
      ply INTEGER NOT NULL,
      phase TEXT NOT NULL,
      fen_before TEXT NOT NULL,
      played_san TEXT NOT NULL,
      played_uci TEXT NOT NULL,
      best_san TEXT NOT NULL,
      best_uci TEXT NOT NULL,
      variation TEXT,
      eval_before_cp INTEGER NOT NULL,
      eval_after_cp INTEGER NOT NULL,
      cp_loss INTEGER NOT NULL,
      win_pct_loss DOUBLE PRECISION NOT NULL,
      clock_remaining_sec DOUBLE PRECISION,
      explanation TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_patterns_user_cat_type ON pattern_events(username_lower, category, pattern_type);
    CREATE INDEX IF NOT EXISTS idx_patterns_user_cat_type_created ON pattern_events(username_lower, category, pattern_type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_patterns_user_drills ON pattern_events(username_lower, category, cp_loss DESC) WHERE best_uci != '';
    CREATE INDEX IF NOT EXISTS idx_patterns_user_created ON pattern_events(username_lower, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_patterns_game ON pattern_events(game_id);

    CREATE TABLE IF NOT EXISTS trade_events (
      id BIGSERIAL PRIMARY KEY,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      username_lower TEXT NOT NULL,
      speed TEXT NOT NULL,
      user_color TEXT NOT NULL,
      game_result TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      ply INTEGER NOT NULL,
      phase TEXT NOT NULL,
      trade_type TEXT NOT NULL,
      initiator TEXT NOT NULL,
      material_context TEXT NOT NULL,
      material_diff_before INTEGER NOT NULL,
      quality TEXT NOT NULL,
      eval_before_cp INTEGER NOT NULL,
      eval_after_cp INTEGER NOT NULL,
      eval_delta_cp INTEGER NOT NULL,
      fen_before TEXT NOT NULL,
      played_san TEXT NOT NULL,
      played_uci TEXT NOT NULL,
      best_san TEXT,
      best_uci TEXT,
      recapture_san TEXT,
      explanation TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trades_user_type ON trade_events(username_lower, trade_type);
    CREATE INDEX IF NOT EXISTS idx_trades_user_init_type ON trade_events(username_lower, initiator, trade_type);
    CREATE INDEX IF NOT EXISTS idx_trades_user_quality_delta ON trade_events(username_lower, quality, eval_delta_cp);
    CREATE INDEX IF NOT EXISTS idx_trades_user_created ON trade_events(username_lower, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_trades_game ON trade_events(game_id);

    CREATE TABLE IF NOT EXISTS opening_positions (
      id BIGSERIAL PRIMARY KEY,
      game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      username_lower TEXT NOT NULL,
      speed TEXT NOT NULL,
      user_color TEXT NOT NULL,
      game_result TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      ply INTEGER NOT NULL,
      fen_before TEXT NOT NULL,
      move_san TEXT NOT NULL,
      move_uci TEXT NOT NULL,
      fen_after TEXT NOT NULL,
      is_user_move SMALLINT NOT NULL,
      eval_after_cp INTEGER,
      cp_loss DOUBLE PRECISION,
      best_san TEXT,
      best_uci TEXT,
      classification TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_opening_user_color_fen ON opening_positions(username_lower, user_color, fen_before);
    CREATE INDEX IF NOT EXISTS idx_opening_leaks ON opening_positions(username_lower, user_color, is_user_move) WHERE cp_loss >= 75;
    CREATE INDEX IF NOT EXISTS idx_opening_game ON opening_positions(game_id);

    CREATE TABLE IF NOT EXISTS cloud_eval_cache (
      fen TEXT PRIMARY KEY,
      response_json JSONB NOT NULL,
      fetched_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    );
  `);
}

export async function ensureDbReady(): Promise<pg.Pool> {
  if (!initializedPromise) {
    initializedPromise = (async () => {
      const pool = getPool();
      await initPostgresSchema(pool);
      return pool;
    })();
  }
  return initializedPromise;
}

export async function closeDefaultPool(): Promise<void> {
  if (defaultPool) {
    await defaultPool.end();
    defaultPool = null;
    initializedPromise = null;
  }
}
