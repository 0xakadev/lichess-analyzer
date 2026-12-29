import { mkdirSync } from "node:fs";
import { readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzip as gunzipCb, gzip as gzipCb } from "node:zlib";
import { RedisClient } from "bun";
import type { GameAnalysisResult, LichessGameRaw, OpeningPositionEvent } from "../analyzer/types";

const gzipAsync = promisify(gzipCb);
const gunzipAsync = promisify(gunzipCb);
const textDecoder = new TextDecoder();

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
  /** True when openingPositions are populated in RAM; false after cold load until ensureUserOpenings() runs */
  openingsLoaded?: boolean;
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

interface CompactOpeningEvent {
  ply: number;
  /** Integer index into SerializedOpeningsSidecar.fens for fen_before */
  fb: number;
  san: string;
  uci: string;
  /** Integer index into SerializedOpeningsSidecar.fens for fen_after */
  fa: number;
  u: number;
  ev: number | null;
  cpl: number | null;
  bs: string | null;
  bu: string | null;
  cls: OpeningPositionEvent["classification"];
}

interface SerializedOpeningsSidecar {
  v: 1;
  usernameLower: string;
  fens: string[];
  games: Record<string, CompactOpeningEvent[]>;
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
const GAME_WRITE_CONCURRENCY = 12;
const PRUNE_INTERVAL_MS = 5 * 60_000;
const USER_WRITE_DEBOUNCE_MS = 1500;
const MAX_REDIS_VALUE_BYTES = 200 * 1024; // 200 KB hard cap per Redis key to stay well inside 30 MB plan
const REDIS_OP_TIMEOUT_MS = 1500;
const REDIS_OOM_COOLDOWN_MS = 10 * 60_000; // 10 min write cooldown if Redis reports OOM
const KEY_PREFIX = "lc:v1:";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DISK_DIR = join(MODULE_DIR, "..", "..", "data", "cache");

function safeFileKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
}

function makeTempPath(filePath: string): string {
  return `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
}

async function atomicWriteGzip(filePath: string, payloadJson: string): Promise<void> {
  const gz = await gzipAsync(Buffer.from(payloadJson));
  const tmpPath = makeTempPath(filePath);
  try {
    await writeFile(tmpPath, gz);
    await rename(tmpPath, filePath);
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function readGunzipJson<T>(filePath: string): Promise<T | null> {
  try {
    const compressed = await readFile(filePath);
    const inflated = await gunzipAsync(compressed);
    return JSON.parse(textDecoder.decode(inflated)) as T;
  } catch {
    return null;
  }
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
  private lastPruneAt = 0;
  private pruneInFlight = false;
  private readonly pendingUserWrites = new Map<string, { timer: ReturnType<typeof setTimeout>; data: UserCacheData }>();
  private readonly inflightUserWrites = new Set<Promise<void>>();
  private readonly openingsInflight = new Map<string, Promise<void>>();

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
        mkdirSync(join(this.diskDir, "openings"), { recursive: true });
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

  private openingsDiskPath(usernameLower: string): string | null {
    if (!this.diskDir) return null;
    return join(this.diskDir, "openings", `${safeFileKey(usernameLower)}.json.gz`);
  }

  private gameDiskPath(gameId: string): string | null {
    if (!this.diskDir) return null;
    return join(this.diskDir, "games", `${safeFileKey(gameId)}.json.gz`);
  }

  private async readGameFromDisk(gameId: string): Promise<StoredGameEntry | null> {
    const filePath = this.gameDiskPath(gameId);
    if (!filePath) return null;
    const parsed = await readGunzipJson<StoredGameEntry>(filePath);
    if (!parsed?.result?.game?.id) return null;
    return parsed;
  }

  private async writeGameToDisk(entry: StoredGameEntry): Promise<void> {
    const filePath = this.gameDiskPath(entry.result.game.id);
    if (!filePath || !this.diskDir) return;
    try {
      await atomicWriteGzip(filePath, JSON.stringify({ result: this.stripHeavyJson(entry.result) }));
    } catch {
      // Non-fatal
    }
  }

  private buildOpeningsSidecar(data: UserCacheData): SerializedOpeningsSidecar {
    const fens: string[] = [];
    const fenToIdx = new Map<string, number>();
    const internFen = (fen: string): number => {
      const existing = fenToIdx.get(fen);
      if (existing !== undefined) return existing;
      const idx = fens.length;
      fens.push(fen);
      fenToIdx.set(fen, idx);
      return idx;
    };

    const games: Record<string, CompactOpeningEvent[]> = {};
    for (const [gameId, res] of data.games.entries()) {
      const ops = res.openingPositions;
      if (!ops || ops.length === 0) continue;
      games[gameId] = ops.map((op) => ({
        ply: op.ply,
        fb: internFen(op.fen_before),
        san: op.move_san,
        uci: op.move_uci,
        fa: internFen(op.fen_after),
        u: op.is_user_move,
        ev: op.eval_after_cp,
        cpl: op.cp_loss,
        bs: op.best_san,
        bu: op.best_uci,
        cls: op.classification,
      }));
    }

    return {
      v: 1,
      usernameLower: data.usernameLower.toLowerCase(),
      fens,
      games,
      savedAt: Date.now(),
    };
  }

  private async readUserFromDisk(usernameLower: string): Promise<UserCacheData | null> {
    const filePath = this.userDiskPath(usernameLower);
    if (!filePath) return null;
    const parsed = await readGunzipJson<SerializedUserCache>(filePath);
    if (!parsed) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > DEFAULT_USER_TTL_SEC * 1000) {
      await unlink(filePath).catch(() => {});
      const openingsPath = this.openingsDiskPath(usernameLower);
      if (openingsPath) await unlink(openingsPath).catch(() => {});
      return null;
    }
    const gamesMap = new Map<string, GameAnalysisResult>();
    let hasInlineOpenings = false;
    for (const g of parsed.games ?? []) {
      const ops = Array.isArray(g.openingPositions) ? g.openingPositions : [];
      if (ops.length > 0) hasInlineOpenings = true;
      gamesMap.set(g.game.id, ops === g.openingPositions ? g : { ...g, openingPositions: ops });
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
      openingsLoaded: hasInlineOpenings,
    };
  }

  private async writeUserToDisk(data: UserCacheData): Promise<void> {
    const filePath = this.userDiskPath(data.usernameLower);
    if (!filePath || !this.diskDir) return;
    try {
      const compactGames = Array.from(data.games.values()).map((g) => {
        const summary = this.toUserSummaryResult(g);
        if (summary.openingPositions.length === 0) return summary;
        return { ...summary, openingPositions: [] };
      });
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

      const writes: Promise<void>[] = [atomicWriteGzip(filePath, JSON.stringify(payload))];
      if (data.openingsLoaded !== false) {
        const openingsPath = this.openingsDiskPath(data.usernameLower);
        if (openingsPath) {
          const sidecar = this.buildOpeningsSidecar(data);
          writes.push(atomicWriteGzip(openingsPath, JSON.stringify(sidecar)));
        }
      }

      await Promise.all(writes);
      this.maybePruneDiskCache();
    } catch {
      // Non-fatal: L1 RAM cache still holds fresh state
    }
  }

  public async ensureUserOpenings(user: UserCacheData): Promise<void> {
    if (user.openingsLoaded === true) return;
    if (!this.diskDir || user.games.size === 0) {
      user.openingsLoaded = true;
      return;
    }

    const lower = user.usernameLower.toLowerCase();
    const existing = this.openingsInflight.get(lower);
    if (existing) {
      await existing;
      return;
    }

    const loadPromise = (async () => {
      try {
        const openingsPath = this.openingsDiskPath(lower);
        if (!openingsPath) {
          user.openingsLoaded = true;
          return;
        }
        const sidecar = await readGunzipJson<SerializedOpeningsSidecar>(openingsPath);
        if (sidecar && sidecar.v === 1 && Array.isArray(sidecar.fens) && sidecar.games) {
          const { fens, games } = sidecar;
          for (const [gameId, compactList] of Object.entries(games)) {
            const gameEntry = user.games.get(gameId);
            if (!gameEntry || !Array.isArray(compactList)) continue;
            const g = gameEntry.game;
            const hydrated: OpeningPositionEvent[] = new Array(compactList.length);
            for (let i = 0; i < compactList.length; i++) {
              const ev = compactList[i];
              hydrated[i] = {
                game_id: g.id,
                username_lower: g.username_lower,
                speed: g.speed,
                user_color: g.user_color,
                game_result: g.result,
                created_at: g.created_at,
                ply: ev.ply,
                fen_before: fens[ev.fb] ?? "",
                move_san: ev.san,
                move_uci: ev.uci,
                fen_after: fens[ev.fa] ?? "",
                is_user_move: ev.u,
                eval_after_cp: ev.ev,
                cp_loss: ev.cpl,
                best_san: ev.bs,
                best_uci: ev.bu,
                classification: ev.cls,
              };
            }
            gameEntry.openingPositions = hydrated;
          }
        }
        user.openingsLoaded = true;
      } catch {
        user.openingsLoaded = true;
      } finally {
        this.openingsInflight.delete(lower);
      }
    })();

    this.openingsInflight.set(lower, loadPromise);
    await loadPromise;
  }

  private cancelPendingUserWrite(usernameLower: string): void {
    const pending = this.pendingUserWrites.get(usernameLower);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingUserWrites.delete(usernameLower);
    }
  }

  private scheduleUserDiskWrite(data: UserCacheData, delayMs = USER_WRITE_DEBOUNCE_MS): void {
    const lower = data.usernameLower.toLowerCase();
    this.cancelPendingUserWrite(lower);
    const timer = setTimeout(() => {
      this.pendingUserWrites.delete(lower);
      const p = this.writeUserToDisk(data).finally(() => {
        this.inflightUserWrites.delete(p);
      });
      this.inflightUserWrites.add(p);
    }, delayMs);
    this.pendingUserWrites.set(lower, { timer, data });
  }

  public async flushPendingWrites(): Promise<void> {
    const entries = Array.from(this.pendingUserWrites.entries());
    this.pendingUserWrites.clear();
    const writes: Promise<void>[] = [];
    for (const [, entry] of entries) {
      clearTimeout(entry.timer);
      writes.push(this.writeUserToDisk(entry.data));
    }
    await Promise.all([...writes, ...this.inflightUserWrites]);
  }

  private async pruneDiskDir(subdir: string, maxFiles: number): Promise<void> {
    if (!this.diskDir) return;
    try {
      const targetDir = join(this.diskDir, subdir);
      const allFiles = await readdir(targetDir);
      const files = allFiles.filter((f) => f.endsWith(".json.gz"));
      if (files.length <= maxFiles) return;
      const withMtime = await Promise.all(
        files.map(async (f) => {
          const full = join(targetDir, f);
          try {
            const st = await stat(full);
            return { full, mtime: st.mtimeMs };
          } catch {
            return { full, mtime: 0 };
          }
        })
      );
      withMtime.sort((a, b) => a.mtime - b.mtime);
      const toRemove = withMtime.length - maxFiles;
      await Promise.all(
        withMtime.slice(0, toRemove).map((item) => unlink(item.full).catch(() => {}))
      );
    } catch {
      // ignore
    }
  }

  private maybePruneDiskCache(): void {
    if (!this.diskDir || this.pruneInFlight) return;
    const now = Date.now();
    if (this.lastPruneAt > 0 && now - this.lastPruneAt < PRUNE_INTERVAL_MS) return;
    this.lastPruneAt = now;
    this.pruneInFlight = true;
    void this.pruneDiskCache().finally(() => {
      this.pruneInFlight = false;
    });
  }

  private async pruneDiskCache(): Promise<void> {
    await Promise.all([
      this.pruneDiskDir("users", MAX_DISK_USER_FILES),
      this.pruneDiskDir("openings", MAX_DISK_USER_FILES),
      this.pruneDiskDir("games", MAX_DISK_GAME_FILES),
    ]);
  }

  public async getUser(usernameLower: string): Promise<UserCacheData | null> {
    const lower = usernameLower.toLowerCase();
    const ramHit = this.getLru(this.userLru, lower);
    if (ramHit) return ramHit;

    // L2: Local gzipped disk cache (fast, unlimited, survives restarts)
    const diskHit = await this.readUserFromDisk(lower);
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
      this.cancelPendingUserWrite(lower);
      await this.writeUserToDisk(data);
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
      /** Set false during streaming batches to avoid O(N^2) user summary rewrites; flush once at end */
      persist?: boolean;
      /** Persists each game's full games/<id>.json.gz file (default true) independent of persist */
      persistGames?: boolean;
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
        openingsLoaded: true,
      };
    } else {
      if (results.length > 0 && user.openingsLoaded === false) {
        if (user.games.size > 0) {
          await this.ensureUserOpenings(user);
        } else {
          user.openingsLoaded = true;
        }
      }
      if (username) user.username = username;
      if (meta?.profile !== undefined) user.profile = meta.profile;
      if (meta?.perfs !== undefined) user.perfs = meta.perfs;
      if (meta?.hasMoreOnLichess !== undefined) user.hasMoreOnLichess = meta.hasMoreOnLichess;
      if (meta?.fullAnalyzed !== undefined) user.fullAnalyzed = meta.fullAnalyzed;
      if (meta?.analyzedRange !== undefined) user.analyzedRange = meta.analyzedRange;
      user.lastSyncedAt = Date.now();
    }

    const shouldPersistGames = meta?.persistGames !== false;
    const gameEntriesToWrite: StoredGameEntry[] = [];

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
      if (shouldPersistGames) {
        gameEntriesToWrite.push(gameEntry);
      }
    }

    if (gameEntriesToWrite.length > 0 && this.diskDir) {
      for (let i = 0; i < gameEntriesToWrite.length; i += GAME_WRITE_CONCURRENCY) {
        const chunk = gameEntriesToWrite.slice(i, i + GAME_WRITE_CONCURRENCY);
        await Promise.all(chunk.map((entry) => this.writeGameToDisk(entry)));
      }
    }

    await this.saveUser(user, { persistDisk: meta?.persist !== false });
    return user;
  }

  public async getGame(gameId: string): Promise<StoredGameEntry | null> {
    const ramHit = this.getLru(this.gameLru, gameId);
    if (ramHit) return ramHit;

    // L2: Lazy per-game disk cache (full analyzed.moves[])
    const diskHit = await this.readGameFromDisk(gameId);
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
    await this.writeGameToDisk(entry);

    const user = this.getUserSync(compact.game.username_lower);
    if (user) {
      user.games.set(compact.game.id, this.toUserSummaryResult(compact));
      await this.saveUser(user, { persistDisk: false });
      this.scheduleUserDiskWrite(user, USER_WRITE_DEBOUNCE_MS);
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
    for (const pending of this.pendingUserWrites.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingUserWrites.clear();
    this.openingsInflight.clear();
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
