import { idbGet, scheduleIdleIdbSet } from "./indexedDbCache";
import type { GlobalFilters } from "./types";

export function parseDateRangeTimestamps(filters: GlobalFilters): {
  since: number | null;
  until: number | null;
} {
  let since: number | null = null;
  let until: number | null = null;
  if (filters.from) {
    const ms = Date.parse(`${filters.from}T00:00:00.000Z`);
    if (Number.isFinite(ms) && ms > 0) since = ms;
  }
  if (filters.to) {
    const ms = Date.parse(`${filters.to}T23:59:59.999Z`);
    if (Number.isFinite(ms) && ms > 0) until = ms;
  }
  return { since, until };
}

export function filterQuery(
  filters: GlobalFilters,
  extra: Record<string, string | number | undefined | null> = {}
): string {
  const params = new URLSearchParams();
  if (filters.speed && filters.speed !== "all") params.set("speed", filters.speed);
  if (filters.color && filters.color !== "all") params.set("color", filters.color);
  const { since, until } = parseDateRangeTimestamps(filters);
  if (since !== null) {
    params.set("since", String(since));
  }
  if (until !== null) {
    params.set("until", String(until));
  }
  if (since === null && until === null && filters.days && filters.days !== "all") {
    params.set("days", filters.days);
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null && v !== "") {
      params.set(k, String(v));
    }
  }
  const str = params.toString();
  return str ? `?${str}` : "";
}

const inflightGets = new Map<string, Promise<unknown>>();
const MEMORY_CACHE_MAX_ENTRIES = 60;
const memoryCache = new Map<string, { value: unknown; expiresAt: number }>();

function getMemoryCache<T>(path: string): T | null {
  const entry = memoryCache.get(path);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(path);
    return null;
  }
  // Refresh LRU recency
  memoryCache.delete(path);
  memoryCache.set(path, entry);
  return entry.value as T;
}

function setMemoryCache<T>(path: string, value: T, ttlMs: number): void {
  if (memoryCache.has(path)) {
    memoryCache.delete(path);
  }
  memoryCache.set(path, { value, expiresAt: Date.now() + ttlMs });
  if (memoryCache.size > MEMORY_CACHE_MAX_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      memoryCache.delete(oldestKey);
    }
  }
}

export function clearApiMemoryCachePrefix(prefix: string): void {
  for (const key of memoryCache.keys()) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
}

function isCacheableApiPath(path: string): boolean {
  return path.startsWith("/api/") && !path.includes("/sync/");
}

function cacheTtlForPath(path: string): number {
  return path.startsWith("/api/games/") ? 60 * 60 * 1000 : 30 * 60 * 1000;
}

export async function readWarmApiCache<T>(path: string): Promise<T | null> {
  if (!isCacheableApiPath(path)) return null;
  const mem = getMemoryCache<T>(path);
  if (mem !== null) return mem;
  const cached = await idbGet<T>(path);
  if (cached !== null) {
    setMemoryCache(path, cached, cacheTtlForPath(path));
  }
  return cached;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    const existing = inflightGets.get(path);
    if (existing) return existing as Promise<T>;
  }

  const req = fetch(path, { cache: "no-cache", signal })
    .then(async (res) => {
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`API ${res.status}: ${text || res.statusText}`);
      }
      const data = (await res.json()) as T;
      if (isCacheableApiPath(path)) {
        const ttl = cacheTtlForPath(path);
        setMemoryCache(path, data, ttl);
        scheduleIdleIdbSet(path, data, ttl);
      }
      return data;
    })
    .catch(async (err) => {
      // Offline / transient network fallback to memory/IndexedDB cache
      if (isCacheableApiPath(path) && !(err instanceof DOMException && err.name === "AbortError")) {
        const cached = await readWarmApiCache<T>(path);
        if (cached !== null) return cached;
      }
      throw err;
    });

  if (!signal) {
    inflightGets.set(path, req);
    void req.finally(() => {
      if (inflightGets.get(path) === req) {
        inflightGets.delete(path);
      }
    });
  }

  return req;
}

export async function apiGetCached<T>(path: string): Promise<T | null> {
  return readWarmApiCache<T>(path);
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  return (await res.json()) as T;
}
