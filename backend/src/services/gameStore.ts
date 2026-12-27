import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RedisClient } from "bun";
import type { GameAnalysisResult, LichessGameRaw } from "../analyzer/types";

export interface UserCacheData {
  username: string;
  usernameLower: string;
  profile: Record<string, unknown> | null;
  perfs: Record<string, unknown> | null;
  lastSyncedAt: number | null;
  games: Map<string, GameAnalysisResult>;
  /** Oldest game created_at timestamp fetched so far for cursor-based 30-game pagination */
  oldestFetchedAt: number | null;
  /** True if Lichess may have more older games beyond oldestFetchedAt */
  hasMoreOnLichess: boolean;
  /** True when user explicitly ran full/period analysis beyond the initial 30 games */
  fullAnalyzed: boolean;
  /** Active period covered if user ran a period-scoped analysis */
  analyzedRange: {
    since?: number | null;
    until?: number | null;
    maxGames?: number;
  } | null;
}

interface SerializedUserCache {
  username: string;
  usernameLower: string;
  profile: Record<string, unknown> | null;
  perfs: Record<string, unknown> | null;
  lastSyncedAt: number | null;
  games: GameAnalysisResult[];
  oldestFetchedAt: number | null;
  hasMoreOnLichess: boolean;
  fullAnalyzed: boolean;
  analyzedRange: UserCacheData["analyzedRange"];
  savedAt: number;
}

interface StoredGameEntry {
  result: GameAnalysisResult;
  raw?: LichessGameRaw | null;
}

interface LruItem<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_USER_TTL_SEC = Number(process.env.CACHE_USER_TTL_SEC || 6 * 3600); // 6 hours on local disk
const DEFAULT_GAME_TTL_SEC = Number(process.env.CACHE_GAME_TTL_SEC || 2 * 3600); // 2 hours
const DEFAULT_CLOUD_EVAL_TTL_SEC = Number(process.env.CACHE_CLOUD_EVAL_TTL_SEC || 86400); // 24 hours
const MAX_RAM_USERS = Number(process.env.CACHE_MAX_RAM_USERS || 30);
const MAX_RAM_GAMES = Number(process.env.CACHE_MAX_RAM_GAMES || 300);
const MAX_RAM_CLOUD_EVALS = 500;
const MAX_DISK_USER_FILES = 60;
const MAX_DISK_GAME_FILES = 2500;
const MAX_REDIS_VALUE_BYTES = 200 * 1024; // 200 KB hard cap per Redis key to stay well inside 30 MB plan
const REDIS_OP_TIMEOUT_MS = 1500;
const REDIS_OOM_COOLDOWN_MS = 10 * 60_000; // 10 min write cooldown if Redis reports OOM
const KEY_PREFIX = "lc:v1:";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DISK_DIR = join(MODULE_DIR, "..", "..", "data", "cache");

function safeFileKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
}

function resolveRedisUrl(explicit?: string | null): string | null {
  const raw = (explicit ?? process.env.REDIS_URL ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("redis://") || raw.startsWith("rediss://")) {
    return raw;
  }
  const host = raw.replace(/\/+$/, "");
  const port = (process.env.REDIS_PORT || "6379").trim();
  const user = (process.env.REDIS_USERNAME || "default").trim();
  const pass = (process.env.REDIS_PASSWORD || "").trim();
  if (pass) {
    return `redis://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
  }
  return `redis://${host}:${port}`;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 3-tier ephemeral game store:
 *  - L1: Bounded in-memory RAM LRU (sub-millisecond hot access)
 *  - L2: Local gzipped disk cache in backend/data/cache/ (handles 1000+ games effortlessly at $0)
 *  - L3: Redis TTL cache strictly for small, lightweight keys (< 200 KB: cloud evals, profiles, single games)
 *        with automatic timeout + OOM circuit breaker so Redis 30 MB limits can NEVER stall a sync.
 */
export class GameStore {
  private readonly userLru = new Map<string, LruItem<UserCacheData>>();
  private readonly gameLru = new Map<string, LruItem<StoredGameEntry>>();
  private readonly cloudEvalLru = new Map<string, LruItem<Record<string, unknown>>>();

  private redis: RedisClient | null = null;
  private redisReady = false;
  private redisInitAttempted = false;
  private redisOomUntil = 0;
  private readonly redisUrl: string | null;
  private readonly diskDir: string | null;

  constructor(opts: { redisUrl?: string | null; disableRedis?: boolean; diskDir?: string | null; disableDisk?: boolean } = {}) {
    if (opts.disableRedis) {
      this.redisUrl = null;
    } else if (opts.redisUrl !== undefined) {
      this.redisUrl = resolveRedisUrl(opts.redisUrl);
    } else {
      this.redisUrl = resolveRedisUrl(null);
    }

    if (opts.disableDisk) {
      this.diskDir = null;
    } else {
      this.diskDir = opts.diskDir ?? DEFAULT_DISK_DIR;
      try {
        mkdirSync(join(this.diskDir, "users"), { recursive: true });
        mkdirSync(join(this.diskDir, "games"), { recursive: true });
      } catch {
        // Ignore if read-only fs
      }
    }
  }

  public async connectRedis(): Promise<boolean> {
    if (this.redisReady && this.redis) return true;
    if (this.redisInitAttempted) return this.redisReady;
    this.redisInitAttempted = true;

    if (!this.redisUrl) {
      return false;
    }

    try {
      const client = new RedisClient(this.redisUrl, {
        connectionTimeout: 4000,
        maxRetries: 2,
        autoReconnect: true,
      });
      await client.connect();
      await client.ping();
      this.redis = client;
      this.redisReady = true;
      const safeHost = this.redisUrl.replace(/\/\/[^@]+@/, "//***@");
      console.log(`[store] Connected to Redis lightweight cache (${safeHost})`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[store] Redis unavailable (${msg}); using RAM + local disk cache.`);
      this.redis = null;
      this.redisReady = false;
      return false;
    }
  }

  public isRedisConnected(): boolean {
    return this.redisReady && this.redis !== null;
  }

  private canWriteRedis(): boolean {
    return this.redisReady && this.redis !== null && Date.now() >= this.redisOomUntil;
  }

  private async safeRedisSet(key: string, value: string, ttlSec: number): Promise<void> {
    if (!this.canWriteRedis() || !this.redis) return;
    if (Buffer.byteLength(value, "utf8") > MAX_REDIS_VALUE_BYTES) {
      return; // Never push oversized payloads into 30 MB Redis
    }
    try {
      await withTimeout(this.redis.set(key, value, "EX", ttlSec), REDIS_OP_TIMEOUT_MS);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/OOM|maxmemory/i.test(msg)) {
        this.redisOomUntil = Date.now() + REDIS_OOM_COOLDOWN_MS;
        console.warn(`[store] Redis memory limit reached; pausing Redis writes for 10m (local disk + RAM active).`);
      }
    }
  }

  private async safeRedisGet(key: string): Promise<string | null> {
    if (!this.redisReady || !this.redis) return null;
    try {
      const res = await withTimeout(this.redis.get(key), REDIS_OP_TIMEOUT_MS);
      return typeof res === "string" ? res : null;
    } catch {
      return null;
    }
  }

  private getLru<T>(map: Map<string, LruItem<T>>, key: string): T | undefined {
    const item = map.get(key);
    if (!item) return undefined;
    if (Date.now() > item.expiresAt) {
      map.delete(key);
      return undefined;
    }
    map.delete(key);
    map.set(key, item);
    return item.value;
  }

  private setLru<T>(map: Map<string, LruItem<T>>, key: string, value: T, ttlSec: number, maxSize: number): void {
    if (map.has(key)) {
      map.delete(key);
    } else if (map.size >= maxSize) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
  }

  private stripHeavyJson(res: GameAnalysisResult): GameAnalysisResult {
    if (!res.game.raw_json && !res.game.analyzed_json) return res;
    return {
      ...res,
      game: {
        ...res.game,
        raw_json: "",
        analyzed_json: "",
      },
    };
  }

  /**
   * Compact summary stored in users/<user>.json.gz: keeps all metadata, patterns, trades,
   * openings, and the single turning-point move (for /losses), while omitting the heavy
   * full analyzed.moves[] array (stored lazily per-game in games/<id>.json.gz).
   */
  private toUserSummaryResult(res: GameAnalysisResult): GameAnalysisResult {
    const base = this.stripHeavyJson(res);
    const tpPly = base.game.turning_point_ply;
    const tpMove =
      tpPly !== null ? base.analyzed.moves.find((m) => m.ply === tpPly) ?? null : null;
    return {
      ...base,
      analyzed: {
        ...base.analyzed,
        moves: tpMove ? [tpMove] : [],
      },
    };
  }

  private userDiskPath(usernameLower: string): string | null {
    if (!this.diskDir) return null;
    return join(this.diskDir, "users", `${safeFileKey(usernameLower)}.json.gz`);
  }

  private gameDiskPath(gameId: string): string | null {
    if (!this.diskDir) return null;
    return join(this.diskDir, "games", `${safeFileKey(gameId)}.json.gz`);
  }

  private readGameFromDisk(gameId: string): StoredGameEntry | null {
    const filePath = this.gameDiskPath(gameId);
    if (!filePath || !existsSync(filePath)) return null;
    try {
      const compressed = readFileSync(filePath);
      const jsonStr = new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(compressed)));
      const parsed = JSON.parse(jsonStr) as StoredGameEntry;
      if (!parsed?.result?.game?.id) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private writeGameToDisk(entry: StoredGameEntry): void {
    const filePath = this.gameDiskPath(entry.result.game.id);
    if (!filePath || !this.diskDir) return;
    try {
      const gz = Bun.gzipSync(Buffer.from(JSON.stringify({ result: this.stripHeavyJson(entry.result) })));
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmpPath, gz);
      renameSync(tmpPath, filePath);
    } catch {
      // Non-fatal
    }
  }

  private readUserFromDisk(usernameLower: string): UserCacheData | null {
    const filePath = this.userDiskPath(usernameLower);
    if (!filePath || !existsSync(filePath)) return null;
    try {
      const compressed = readFileSync(filePath);
      const jsonStr = new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(compressed)));
      const parsed = JSON.parse(jsonStr) as SerializedUserCache;
      if (parsed.savedAt && Date.now() - parsed.savedAt > DEFAULT_USER_TTL_SEC * 1000) {
        try {
          unlinkSync(filePath);
        } catch {
          // ignore
        }
        return null;
      }
      const gamesMap = new Map<string, GameAnalysisResult>();
      for (const g of parsed.games ?? []) {
        gamesMap.set(g.game.id, g);
      }
      return {
        username: parsed.username,
        usernameLower: parsed.usernameLower,
        profile: parsed.profile ?? null,
        perfs: parsed.perfs ?? null,
        lastSyncedAt: parsed.lastSyncedAt ?? null,
        games: gamesMap,
        oldestFetchedAt: parsed.oldestFetchedAt ?? null,
        hasMoreOnLichess: parsed.hasMoreOnLichess ?? true,
        fullAnalyzed: parsed.fullAnalyzed ?? false,
        analyzedRange: parsed.analyzedRange ?? null,
      };
    } catch {
      return null;
    }
  }

  private writeUserToDisk(data: UserCacheData): void {
    const filePath = this.userDiskPath(data.usernameLower);
    if (!filePath || !this.diskDir) return;
    try {
      const compactGames = Array.from(data.games.values()).map((g) => this.toUserSummaryResult(g));
      const payload: SerializedUserCache = {
        username: data.username,
        usernameLower: data.usernameLower.toLowerCase(),
        profile: data.profile,
        perfs: data.perfs,
        lastSyncedAt: data.lastSyncedAt,
        games: compactGames,
        oldestFetchedAt: data.oldestFetchedAt,
        hasMoreOnLichess: data.hasMoreOnLichess,
        fullAnalyzed: data.fullAnalyzed,
        analyzedRange: data.analyzedRange,
        savedAt: Date.now(),
      };
      const gz = Bun.gzipSync(Buffer.from(JSON.stringify(payload)));
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmpPath, gz);
      renameSync(tmpPath, filePath);
      this.pruneDiskCache();
    } catch {
      // Non-fatal: L1 RAM cache still holds fresh state
    }
  }

  private pruneDiskDir(subdir: string, maxFiles: number): void {
    if (!this.diskDir) return;
    try {
      const targetDir = join(this.diskDir, subdir);
      const files = readdirSync(targetDir).filter((f) => f.endsWith(".json.gz"));
      if (files.length <= maxFiles) return;
      const withMtime = files
        .map((f) => {
          const full = join(targetDir, f);
          try {
            return { full, mtime: statSync(full).mtimeMs };
          } catch {
            return { full, mtime: 0 };
          }
        })
        .sort((a, b) => a.mtime - b.mtime);
      const toRemove = withMtime.length - maxFiles;
      for (let i = 0; i < toRemove; i++) {
        try {
          unlinkSync(withMtime[i].full);
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  private pruneDiskCache(): void {
    this.pruneDiskDir("users", MAX_DISK_USER_FILES);
    this.pruneDiskDir("games", MAX_DISK_GAME_FILES);
  }

  public async getUser(usernameLower: string): Promise<UserCacheData | null> {
    const lower = usernameLower.toLowerCase();
    const ramHit = this.getLru(this.userLru, lower);
    if (ramHit) return ramHit;

    // L2: Local gzipped disk cache (fast, unlimited, survives restarts)
    const diskHit = this.readUserFromDisk(lower);
    if (diskHit) {
      this.setLru(this.userLru, lower, diskHit, DEFAULT_USER_TTL_SEC, MAX_RAM_USERS);
      return diskHit;
    }

    return null;
  }

  public getUserSync(usernameLower: string): UserCacheData | null {
    return this.getLru(this.userLru, usernameLower.toLowerCase()) ?? null;
  }

  public async saveUser(data: UserCacheData, opts: { persistDisk?: boolean } = {}): Promise<void> {
    const lower = data.usernameLower.toLowerCase();
    this.setLru(this.userLru, lower, data, DEFAULT_USER_TTL_SEC, MAX_RAM_USERS);

    if (opts.persistDisk !== false) {
      this.writeUserToDisk(data);
    }

    // Store ONLY lightweight profile metadata in Redis (< 10 KB, never full game arrays!)
    if (data.profile && this.canWriteRedis()) {
      const meta = JSON.stringify({
        username: data.username,
        lastSyncedAt: data.lastSyncedAt,
        gamesCount: data.games.size,
        fullAnalyzed: data.fullAnalyzed,
      });
      void this.safeRedisSet(`${KEY_PREFIX}meta:${lower}`, meta, 1800);
    }
  }

  public async upsertUserGames(
    username: string,
    results: GameAnalysisResult[],
    meta?: {
      profile?: Record<string, unknown> | null;
      perfs?: Record<string, unknown> | null;
      hasMoreOnLichess?: boolean;
      fullAnalyzed?: boolean;
      analyzedRange?: UserCacheData["analyzedRange"];
      rawById?: Map<string, LichessGameRaw>;
      /** Set false during streaming batches to avoid O(N^2) disk serialization; flush once at end */
      persist?: boolean;
    }
  ): Promise<UserCacheData> {
    const lower = username.toLowerCase();
    let user = await this.getUser(lower);
    if (!user) {
      user = {
        username,
        usernameLower: lower,
        profile: meta?.profile ?? null,
        perfs: meta?.perfs ?? null,
        lastSyncedAt: Date.now(),
        games: new Map(),
        oldestFetchedAt: null,
        hasMoreOnLichess: meta?.hasMoreOnLichess ?? true,
        fullAnalyzed: meta?.fullAnalyzed ?? false,
        analyzedRange: meta?.analyzedRange ?? null,
      };
    } else {
      if (username) user.username = username;
      if (meta?.profile !== undefined) user.profile = meta.profile;
      if (meta?.perfs !== undefined) user.perfs = meta.perfs;
      if (meta?.hasMoreOnLichess !== undefined) user.hasMoreOnLichess = meta.hasMoreOnLichess;
      if (meta?.fullAnalyzed !== undefined) user.fullAnalyzed = meta.fullAnalyzed;
      if (meta?.analyzedRange !== undefined) user.analyzedRange = meta.analyzedRange;
      user.lastSyncedAt = Date.now();
    }

    for (const res of results) {
      const compact = this.stripHeavyJson(res);
      const summary = this.toUserSummaryResult(compact);
      user.games.set(compact.game.id, summary);
      if (user.oldestFetchedAt === null || compact.game.created_at < user.oldestFetchedAt) {
        user.oldestFetchedAt = compact.game.created_at;
      }
      const rawGame = meta?.rawById?.get(compact.game.id) ?? null;
      const gameEntry: StoredGameEntry = { result: compact, raw: rawGame };
      this.setLru(this.gameLru, compact.game.id, gameEntry, DEFAULT_GAME_TTL_SEC, MAX_RAM_GAMES);
      if (meta?.persist !== false && results.length <= 60) {
        this.writeGameToDisk(gameEntry);
      }
    }

    await this.saveUser(user, { persistDisk: meta?.persist !== false });
    return user;
  }

  public async getGame(gameId: string): Promise<StoredGameEntry | null> {
    const ramHit = this.getLru(this.gameLru, gameId);
    if (ramHit) return ramHit;

    // L2: Lazy per-game disk cache (full analyzed.moves[])
    const diskHit = this.readGameFromDisk(gameId);
    if (diskHit) {
      this.setLru(this.gameLru, gameId, diskHit, DEFAULT_GAME_TTL_SEC, MAX_RAM_GAMES);
      return diskHit;
    }

    // L3: Redis single-game cache (< 200 KB)
    const redisRaw = await this.safeRedisGet(`${KEY_PREFIX}game:${gameId}`);
    if (redisRaw) {
      try {
        const parsed = JSON.parse(redisRaw) as StoredGameEntry;
        this.setLru(this.gameLru, gameId, parsed, DEFAULT_GAME_TTL_SEC, MAX_RAM_GAMES);
        return parsed;
      } catch {
        // ignore
      }
    }

    return null;
  }

  public async saveGame(result: GameAnalysisResult, raw?: LichessGameRaw | null): Promise<void> {
    const compact = this.stripHeavyJson(result);
    const entry: StoredGameEntry = { result: compact, raw: raw ?? null };
    this.setLru(this.gameLru, compact.game.id, entry, DEFAULT_GAME_TTL_SEC, MAX_RAM_GAMES);
    this.writeGameToDisk(entry);

    const user = this.getUserSync(compact.game.username_lower);
    if (user) {
      user.games.set(compact.game.id, this.toUserSummaryResult(compact));
      void this.saveUser(user, { persistDisk: true });
    }

    // Store compact single-game analysis in Redis only if under 200 KB cap (without raw blob)
    void this.safeRedisSet(
      `${KEY_PREFIX}game:${compact.game.id}`,
      JSON.stringify({ result: compact }),
      DEFAULT_GAME_TTL_SEC
    );
  }

  public async getCloudEval(fen4: string, multiPv: number): Promise<Record<string, unknown> | null> {
    const key = `${fen4}|${multiPv}`;
    const ramHit = this.getLru(this.cloudEvalLru, key);
    if (ramHit) return ramHit;

    const redisRaw = await this.safeRedisGet(`${KEY_PREFIX}cloud:${key}`);
    if (redisRaw) {
      try {
        const parsed = JSON.parse(redisRaw) as Record<string, unknown>;
        this.setLru(this.cloudEvalLru, key, parsed, DEFAULT_CLOUD_EVAL_TTL_SEC, MAX_RAM_CLOUD_EVALS);
        return parsed;
      } catch {
        // ignore
      }
    }
    return null;
  }

  public async setCloudEval(fen4: string, multiPv: number, payload: Record<string, unknown>): Promise<void> {
    const key = `${fen4}|${multiPv}`;
    this.setLru(this.cloudEvalLru, key, payload, DEFAULT_CLOUD_EVAL_TTL_SEC, MAX_RAM_CLOUD_EVALS);
    void this.safeRedisSet(`${KEY_PREFIX}cloud:${key}`, JSON.stringify(payload), DEFAULT_CLOUD_EVAL_TTL_SEC);
  }

  public clear(): void {
    this.userLru.clear();
    this.gameLru.clear();
    this.cloudEvalLru.clear();
  }

  public getStats(): {
    storage: "disk+redis+lru" | "disk+lru" | "memory-lru";
    redisConnected: boolean;
    diskEnabled: boolean;
    cachedUsers: number;
    cachedGames: number;
  } {
    let cachedGames = 0;
    const now = Date.now();
    for (const item of this.userLru.values()) {
      if (now <= item.expiresAt) {
        cachedGames += item.value.games.size;
      }
    }
    const diskEnabled = Boolean(this.diskDir);
    const redisConnected = this.isRedisConnected();
    return {
      storage: diskEnabled ? (redisConnected ? "disk+redis+lru" : "disk+lru") : "memory-lru",
      redisConnected,
      diskEnabled,
      cachedUsers: this.userLru.size,
      cachedGames: Math.max(cachedGames, this.gameLru.size),
    };
  }
}

let defaultStore: GameStore | null = null;

export function getGameStore(): GameStore {
  if (!defaultStore) {
    defaultStore = new GameStore();
  }
  return defaultStore;
}
