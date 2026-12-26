interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class ResponseCache {
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private readonly store = new Map<string, CacheEntry<unknown>>();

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

  public delete(key: string): void {
    this.store.delete(key);
  }

  public clear(): void {
    this.store.clear();
  }
}

const userVersions = new Map<string, number>();
const gameVersions = new Map<string, number>();

export function getUserCacheVersion(username: string): number {
  return userVersions.get(username.toLowerCase()) ?? 0;
}

export function getGameCacheVersion(gameId: string): number {
  return gameVersions.get(gameId) ?? 0;
}

export function invalidateUserCache(username: string): void {
  const key = username.toLowerCase();
  userVersions.set(key, (userVersions.get(key) ?? 0) + 1);
}

export function invalidateGameCache(gameId: string): void {
  gameVersions.set(gameId, (gameVersions.get(gameId) ?? 0) + 1);
}
