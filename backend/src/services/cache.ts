import type { Context } from "hono";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface SerializedCacheEntry {
  json: string;
  gzip: Uint8Array<ArrayBuffer> | null;
  etag: string;
  expiresAt: number;
}

export class ResponseCache {
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(defaultTtlMs = 60_000, maxEntries = 250) {
    this.defaultTtlMs = defaultTtlMs;
    this.maxEntries = maxEntries;
  }

  public get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  public set<T>(key: string, value: T, ttlMs = this.defaultTtlMs): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  public async getOrCompute<T>(
    key: string,
    loader: () => Promise<T>,
    ttlMs = this.defaultTtlMs
  ): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return hit;

    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;

    const promise = loader()
      .then((val) => {
        this.set(key, val, ttlMs);
        return val;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  public delete(key: string): void {
    this.store.delete(key);
  }

  public clear(): void {
    this.store.clear();
    this.inflight.clear();
  }
}

const GZIP_THRESHOLD_BYTES = 1024;
const GZIP_Q0_RE = /\bgzip\s*;\s*q=0(?:\.0+)?\b/i;
const textDecoder = new TextDecoder();

function acceptsGzip(acceptEncoding: string | undefined): boolean {
  if (!acceptEncoding) return false;
  return /\bgzip\b/i.test(acceptEncoding) && !GZIP_Q0_RE.test(acceptEncoding);
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") return true;
  const bare = etag.replace(/^W\//, "");
  return trimmed
    .split(",")
    .map((token) => token.trim())
    .some((token) => token === etag || token === bare || token.replace(/^W\//, "") === bare);
}

export class JsonResponseCache {
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, SerializedCacheEntry>();
  private readonly inflight = new Map<string, Promise<SerializedCacheEntry | null>>();

  constructor(defaultTtlMs = 60_000, maxEntries = 250) {
    this.defaultTtlMs = defaultTtlMs;
    this.maxEntries = maxEntries;
  }

  public get(key: string): SerializedCacheEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry;
  }

  private set(key: string, entry: SerializedCacheEntry): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, entry);
  }

  public async getOrCompute<T>(
    key: string,
    loader: () => Promise<T | null | undefined>,
    ttlMs = this.defaultTtlMs
  ): Promise<SerializedCacheEntry | null> {
    const hit = this.get(key);
    if (hit) return hit;

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const promise = loader()
      .then((val) => {
        if (val === null || val === undefined) {
          return null;
        }
        const json = JSON.stringify(val);
        const rawBytes = Buffer.from(json);
        const etag = `W/"${Bun.hash(json).toString(36)}-${rawBytes.byteLength.toString(36)}"`;
        const gzip = rawBytes.byteLength >= GZIP_THRESHOLD_BYTES ? new Uint8Array(Bun.gzipSync(rawBytes)) : null;
        const rawJson: string | null = gzip ? null : json;
        const entry: SerializedCacheEntry = {
          get json(): string {
            return rawJson !== null ? rawJson : textDecoder.decode(Bun.gunzipSync(gzip!));
          },
          gzip,
          etag,
          expiresAt: Date.now() + ttlMs,
        };
        this.set(key, entry);
        return entry;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  public toResponse(c: Context, entry: SerializedCacheEntry): Response {
    if (etagMatches(c.req.header("if-none-match"), entry.etag)) {
      return new Response(null, {
        status: 304,
        headers: {
          "Cache-Control": "private, no-cache",
          ETag: entry.etag,
          Vary: "Accept-Encoding",
        },
      });
    }

    if (entry.gzip && acceptsGzip(c.req.header("accept-encoding"))) {
      return new Response(entry.gzip, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Content-Encoding": "gzip",
          "Content-Length": String(entry.gzip.byteLength),
          "Cache-Control": "private, no-cache",
          ETag: entry.etag,
          Vary: "Accept-Encoding",
        },
      });
    }

    return new Response(entry.json, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "Cache-Control": "private, no-cache",
        ETag: entry.etag,
        Vary: "Accept-Encoding",
      },
    });
  }

  public clear(): void {
    this.store.clear();
    this.inflight.clear();
  }
}

const MAX_USER_VERSIONS = 512;
const MAX_GAME_VERSIONS = 2048;

let versionEpoch = 0;
let userVersionFloor = 0;
let gameVersionFloor = 0;

const userVersions = new Map<string, number>();
const gameVersions = new Map<string, number>();

export function getUserCacheVersion(username: string): number {
  return userVersions.get(username.toLowerCase()) ?? userVersionFloor;
}

export function getGameCacheVersion(gameId: string): number {
  return gameVersions.get(gameId) ?? gameVersionFloor;
}

export function getVersionMapSizes(): { users: number; games: number } {
  return { users: userVersions.size, games: gameVersions.size };
}

export function invalidateUserCache(username: string): void {
  const key = username.toLowerCase();
  if (userVersions.has(key)) {
    userVersions.delete(key);
  } else if (userVersions.size >= MAX_USER_VERSIONS) {
    const oldest = userVersions.entries().next().value;
    if (oldest) {
      userVersions.delete(oldest[0]);
      userVersionFloor = Math.max(userVersionFloor, oldest[1]);
    }
  }
  userVersions.set(key, ++versionEpoch);
}

export function invalidateGameCache(gameId: string): void {
  if (gameVersions.has(gameId)) {
    gameVersions.delete(gameId);
  } else if (gameVersions.size >= MAX_GAME_VERSIONS) {
    const oldest = gameVersions.entries().next().value;
    if (oldest) {
      gameVersions.delete(oldest[0]);
      gameVersionFloor = Math.max(gameVersionFloor, oldest[1]);
    }
  }
  gameVersions.set(gameId, ++versionEpoch);
}
