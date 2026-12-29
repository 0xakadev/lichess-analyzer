import { afterEach, describe, expect, test } from "bun:test";
import { apiGet, apiGetCached, clearApiMemoryCachePrefix, filterQuery, parseDateRangeTimestamps, readWarmApiCache } from "./api";
import {
  IDB_PRUNE_INTERVAL,
  idbGet,
  idbSet,
  resetIdbCacheStateForTests,
  scheduleIdleIdbSet,
} from "./indexedDbCache";
import { buildServerFilterParams } from "./server-api";
import type { GlobalFilters } from "./types";

interface StoredEntry {
  key: string;
  value: unknown;
  updatedAt: number;
  expiresAt: number;
}

function createFakeIndexedDb(initialEntries: StoredEntry[] = []) {
  const data = new Map<string, StoredEntry>();
  for (const entry of initialEntries) {
    data.set(entry.key, entry);
  }

  let putCalls = 0;
  let countCalls = 0;
  let cursorCalls = 0;
  let deletedKeys: string[] = [];

  const makeReq = <T,>(run: () => T) => {
    const req: {
      result: T | undefined;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
    } = {
      result: undefined,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      req.result = run();
      req.onsuccess?.();
    });
    return req;
  };

  const makeTx = () => {
    const tx: {
      oncomplete: (() => void) | null;
      onerror: (() => void) | null;
      objectStore: (name: string) => unknown;
    } = {
      oncomplete: null,
      onerror: null,
      objectStore: () => ({
        get: (key: string) => makeReq(() => data.get(key)),
        put: (record: StoredEntry) => {
          putCalls += 1;
          data.set(record.key, record);
          return makeReq(() => record.key);
        },
        delete: (key: string) => {
          data.delete(key);
          deletedKeys.push(key);
          return makeReq(() => undefined);
        },
        count: () => {
          countCalls += 1;
          return makeReq(() => data.size);
        },
        openCursor: () => {
          cursorCalls += 1;
          const entries = Array.from(data.entries());
          let i = 0;
          const req: {
            result: { key: string; value: StoredEntry; delete: () => void; continue: () => void } | null;
            onsuccess: (() => void) | null;
          } = { result: null, onsuccess: null };
          const advance = () => {
            if (i >= entries.length) {
              req.result = null;
              req.onsuccess?.();
              return;
            }
            const [k, v] = entries[i++];
            req.result = {
              key: k,
              value: v,
              delete: () => {
                data.delete(k);
                deletedKeys.push(k);
              },
              continue: () => queueMicrotask(advance),
            };
            req.onsuccess?.();
          };
          queueMicrotask(advance);
          return req;
        },
        index: () => ({
          openCursor: () => {
            cursorCalls += 1;
            const entries = Array.from(data.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
            let i = 0;
            const req: {
              result: { key: string; value: StoredEntry; delete: () => void; continue: () => void } | null;
              onsuccess: (() => void) | null;
            } = { result: null, onsuccess: null };
            const advance = () => {
              if (i >= entries.length) {
                req.result = null;
                req.onsuccess?.();
                return;
              }
              const [k, v] = entries[i++];
              req.result = {
                key: k,
                value: v,
                delete: () => {
                  data.delete(k);
                  deletedKeys.push(k);
                },
                continue: () => queueMicrotask(advance),
              };
              req.onsuccess?.();
            };
            queueMicrotask(advance);
            return req;
          },
        }),
      }),
    };
    // Complete transaction after queued microtasks settle
    setTimeout(() => {
      tx.oncomplete?.();
    }, 0);
    return tx;
  };

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({ createIndex: () => {} }),
    transaction: () => makeTx(),
  };

  const fakeIndexedDB = {
    open: () => {
      const req: {
        result: typeof fakeDb;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      } = {
        result: fakeDb,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    fakeIndexedDB,
    data,
    stats: () => ({ putCalls, countCalls, cursorCalls, deletedKeys }),
  };
}

const originalWindow = (globalThis as { window?: unknown }).window;
const originalFetch = globalThis.fetch;

afterEach(() => {
  resetIdbCacheStateForTests();
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  globalThis.fetch = originalFetch;
});

describe("buildServerFilterParams", () => {
  test("converts from/to to UTC since/until and suppresses days (matches filterQuery 1:1)", () => {
    const filters: GlobalFilters = {
      speed: "blitz",
      color: "white",
      days: "90",
      from: "2026-01-01",
      to: "2026-01-31",
    };

    const params = buildServerFilterParams(filters, { page: 1, pageSize: 30 });
    const expected = parseDateRangeTimestamps(filters);

    expect(params).toEqual({
      speed: "blitz",
      color: "white",
      since: expected.since,
      until: expected.until,
      days: undefined,
      page: 1,
      pageSize: 30,
    });
    expect(params.since).toBe(Date.parse("2026-01-01T00:00:00.000Z"));
    expect(params.until).toBe(Date.parse("2026-01-31T23:59:59.999Z"));

    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "" && v !== "all") {
        qs.set(k, String(v));
      }
    }
    expect(`?${qs.toString()}`).toBe(filterQuery(filters, { page: 1, pageSize: 30 }));
  });

  test("suppresses days when only from or only to is provided", () => {
    const onlyFrom = buildServerFilterParams({
      speed: "all",
      color: "all",
      days: "30",
      from: "2026-02-10",
      to: null,
    });
    expect(onlyFrom.since).toBe(Date.parse("2026-02-10T00:00:00.000Z"));
    expect(onlyFrom.until).toBeUndefined();
    expect(onlyFrom.days).toBeUndefined();
    expect(onlyFrom.speed).toBeUndefined();
    expect(onlyFrom.color).toBeUndefined();

    const onlyTo = buildServerFilterParams({
      speed: "rapid",
      color: "black",
      days: "365",
      from: null,
      to: "2026-02-20",
    });
    expect(onlyTo.since).toBeUndefined();
    expect(onlyTo.until).toBe(Date.parse("2026-02-20T23:59:59.999Z"));
    expect(onlyTo.days).toBeUndefined();
    expect(onlyTo.speed).toBe("rapid");
    expect(onlyTo.color).toBe("black");
  });

  test("preserves days when neither from nor to is valid, and merges extra params", () => {
    const params = buildServerFilterParams(
      {
        speed: "bullet",
        color: "all",
        days: "30",
        from: "invalid-date",
        to: null,
      },
      { reason: "blunder", phase: "middlegame", page: 1, pageSize: 20 }
    );

    expect(params).toEqual({
      speed: "bullet",
      color: undefined,
      since: undefined,
      until: undefined,
      days: "30",
      reason: "blunder",
      phase: "middlegame",
      page: 1,
      pageSize: 20,
    });
  });
});

describe("indexedDbCache", () => {
  test("skips count/cursor pruning until every 25th write, then prunes oldest excess entries", async () => {
    const seeded: StoredEntry[] = [];
    const baseTime = Date.now() - 10_000;
    for (let i = 0; i < 140; i++) {
      seeded.push({
        key: `/api/seed/${i}`,
        value: { i },
        updatedAt: baseTime + i,
        expiresAt: baseTime + 3_600_000,
      });
    }

    const fake = createFakeIndexedDb(seeded);
    (globalThis as { window?: unknown }).window = { indexedDB: fake.fakeIndexedDB };
    resetIdbCacheStateForTests();

    for (let i = 0; i < IDB_PRUNE_INTERVAL - 1; i++) {
      await idbSet(`/api/write/${i}`, { ok: i });
    }

    expect(fake.stats().putCalls).toBe(IDB_PRUNE_INTERVAL - 1);
    expect(fake.stats().countCalls).toBe(0);
    expect(fake.stats().cursorCalls).toBe(0);

    // 25th write triggers separate async prune tx (140 + 25 = 165 -> 15 oldest deleted)
    await idbSet(`/api/write/${IDB_PRUNE_INTERVAL - 1}`, { ok: IDB_PRUNE_INTERVAL - 1 });

    expect(fake.stats().putCalls).toBe(IDB_PRUNE_INTERVAL);
    expect(fake.stats().countCalls).toBe(1);
    expect(fake.stats().cursorCalls).toBe(1);
    expect(fake.data.size).toBe(150);
    expect(fake.stats().deletedKeys.length).toBe(15);
    expect(fake.data.has("/api/seed/0")).toBe(false);
    expect(fake.data.has("/api/seed/14")).toBe(false);
    expect(fake.data.has("/api/seed/15")).toBe(true);
  });

  test("idbGet returns fresh values and null for expired entries", async () => {
    const now = Date.now();
    const fake = createFakeIndexedDb([
      { key: "/api/fresh", value: { score: 42 }, updatedAt: now, expiresAt: now + 60_000 },
      { key: "/api/expired", value: { score: 1 }, updatedAt: now - 5_000, expiresAt: now - 1 },
    ]);
    (globalThis as { window?: unknown }).window = { indexedDB: fake.fakeIndexedDB };
    resetIdbCacheStateForTests();

    expect(await idbGet<{ score: number }>("/api/fresh")).toEqual({ score: 42 });
    expect(await idbGet<{ score: number }>("/api/expired")).toBeNull();
  });

  test("scheduleIdleIdbSet defers writes via requestIdleCallback and falls back to setTimeout", async () => {
    const fake = createFakeIndexedDb();
    const scheduled: Array<() => void> = [];
    (globalThis as { window?: unknown }).window = {
      indexedDB: fake.fakeIndexedDB,
      requestIdleCallback: (cb: () => void) => {
        scheduled.push(cb);
        return scheduled.length;
      },
    };
    resetIdbCacheStateForTests();

    scheduleIdleIdbSet("/api/idle/1", { v: 1 });
    expect(fake.stats().putCalls).toBe(0);
    expect(scheduled.length).toBe(1);

    scheduled[0]!();
    await new Promise((r) => setTimeout(r, 15));
    expect(fake.stats().putCalls).toBe(1);
    expect(fake.data.get("/api/idle/1")?.value).toEqual({ v: 1 });

    // Fallback when requestIdleCallback is absent
    (globalThis as { window?: unknown }).window = { indexedDB: fake.fakeIndexedDB };
    scheduleIdleIdbSet("/api/idle/2", { v: 2 });
    expect(fake.stats().putCalls).toBe(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.stats().putCalls).toBe(2);
    expect(fake.data.get("/api/idle/2")?.value).toEqual({ v: 2 });
  });
});

describe("api warm cache", () => {
  test("apiGet resolves without blocking on idle IDB flush and warms readWarmApiCache", async () => {
    const fake = createFakeIndexedDb();
    const scheduled: Array<() => void> = [];
    (globalThis as { window?: unknown }).window = {
      indexedDB: fake.fakeIndexedDB,
      requestIdleCallback: (cb: () => void) => {
        scheduled.push(cb);
        return scheduled.length;
      },
    };
    resetIdbCacheStateForTests();

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ total: 99 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    const path = "/api/users/alice/overview";
    const result = await apiGet<{ total: number }>(path);
    expect(result).toEqual({ total: 99 });
    // IDB write was deferred via requestIdleCallback
    expect(fake.stats().putCalls).toBe(0);
    expect(scheduled.length).toBe(1);

    // Warm in-memory hit works immediately
    expect(await readWarmApiCache<{ total: number }>(path)).toEqual({ total: 99 });
    expect(await apiGetCached<{ total: number }>("/api/users/alice/sync/status")).toBeNull();

    // Clearing prefix evicts memory cache entry
    clearApiMemoryCachePrefix("/api/users/alice");
    expect(await readWarmApiCache<{ total: number }>(path)).toBeNull();
  });
});
