import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { MultiPvResult } from "@/components/review/StockfishRunner";
import {
  SF_EVAL_DB_NAME,
  SF_EVAL_L1_MAX_ENTRIES,
  SF_EVAL_MAX_ENTRIES,
  SF_EVAL_PRUNE_INTERVAL,
  SF_EVAL_STORE_NAME,
  SF_EVAL_TTL_MS,
  buildStockfishEvalKey,
  clearStockfishEvalCache,
  getCachedStockfishEval,
  setCachedStockfishEval,
} from "./stockfishEvalCache";

function makeResult(fen: string, depth: number, cpWhite = 35): MultiPvResult {
  return {
    fen,
    depth,
    nodes: depth * 1000,
    nps: 250000,
    done: true,
    lines: [
      {
        multipv: 1,
        cpWhite,
        mateWhite: null,
        bestUci: "e2e4",
        pvUci: ["e2e4", "e7e5"],
        pvSan: ["e4", "e5"],
        depth,
      },
    ],
  };
}

interface FakeRecord {
  key: string;
  value: MultiPvResult;
  updatedAt: number;
  expiresAt: number;
}

class FakeIndexedDB {
  public records = new Map<string, FakeRecord>();
  public openedName: string | null = null;
  public countCalls = 0;

  private makeRequest<T>(executor: () => T): IDBRequest<T> {
    const req: {
      result: T | undefined;
      onsuccess: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
    } = {
      result: undefined,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      req.result = executor();
      req.onsuccess?.({} as Event);
    });
    return req as unknown as IDBRequest<T>;
  }

  public open(name: string) {
    this.openedName = name;
    const self = this;
    const store = {
      put(rec: FakeRecord) {
        self.records.set(rec.key, rec);
        return self.makeRequest(() => rec.key);
      },
      get(key: string) {
        return self.makeRequest(() => self.records.get(key));
      },
      delete(key: string) {
        return self.makeRequest(() => {
          self.records.delete(key);
          return undefined;
        });
      },
      clear() {
        return self.makeRequest(() => {
          self.records.clear();
          return undefined;
        });
      },
      count() {
        self.countCalls++;
        return self.makeRequest(() => self.records.size);
      },
      index() {
        return {
          openCursor() {
            const sorted = Array.from(self.records.values()).sort(
              (a, b) => a.updatedAt - b.updatedAt
            );
            let idx = 0;
            const req: {
              result: { value: FakeRecord; delete: () => void; continue: () => void } | null;
              onsuccess: ((ev: Event) => void) | null;
            } = {
              result: null,
              onsuccess: null,
            };
            const advance = () => {
              queueMicrotask(() => {
                if (idx >= sorted.length) {
                  req.result = null;
                  req.onsuccess?.({} as Event);
                  return;
                }
                const current = sorted[idx++];
                req.result = {
                  value: current,
                  delete: () => {
                    self.records.delete(current.key);
                  },
                  continue: advance,
                };
                req.onsuccess?.({} as Event);
              });
            };
            advance();
            return req;
          },
        };
      },
    };

    const db = {
      objectStoreNames: { contains: (n: string) => n === SF_EVAL_STORE_NAME },
      createObjectStore: () => ({ createIndex: () => {} }),
      close: () => {},
      onversionchange: null,
      transaction: () => {
        const tx: {
          objectStore: () => typeof store;
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          objectStore: () => store,
          oncomplete: null,
          onerror: null,
        };
        setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      },
    };

    const openReq: {
      result: typeof db;
      onupgradeneeded: (() => void) | null;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
    } = {
      result: db,
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      openReq.onupgradeneeded?.();
      openReq.onsuccess?.();
    });
    return openReq as unknown as IDBOpenDBRequest;
  }
}

describe("stockfishEvalCache", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(async () => {
    delete (globalThis as { window?: unknown }).window;
    await clearStockfishEvalCache();
  });

  afterEach(async () => {
    await clearStockfishEvalCache();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  test("builds keys normalized to 4-field FEN with engineId and multiPv", () => {
    const fullFen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const key = buildStockfishEvalKey(fullFen, 3, "sf-wasm");
    expect(key).toBe("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -|sf-wasm|3");
  });

  test("falls back gracefully to L1 LRU when window.indexedDB is unavailable", async () => {
    const fen4 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
    expect(await getCachedStockfishEval(fen4, 3, "sf-wasm")).toBeNull();

    await setCachedStockfishEval(fen4, 3, "sf-wasm", makeResult(fen4, 16, 42));
    const hit = await getCachedStockfishEval(fen4, 3, "sf-wasm");
    expect(hit).not.toBeNull();
    expect(hit?.depth).toBe(16);
    expect(hit?.lines[0].cpWhite).toBe(42);

    // Different multiPv or engineId must miss
    expect(await getCachedStockfishEval(fen4, 2, "sf-wasm")).toBeNull();
    expect(await getCachedStockfishEval(fen4, 3, "sf-nnue-16-mt")).toBeNull();
  });

  test("enforces depth monotonicity (never downgrades deeper cached entries)", async () => {
    const fen4 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
    await setCachedStockfishEval(fen4, 2, "sf-wasm", makeResult(fen4, 18, 55));

    // Shallower write must be ignored
    await setCachedStockfishEval(fen4, 2, "sf-wasm", makeResult(fen4, 12, 10));
    const afterShallow = await getCachedStockfishEval(fen4, 2, "sf-wasm");
    expect(afterShallow?.depth).toBe(18);
    expect(afterShallow?.lines[0].cpWhite).toBe(55);

    // Equal depth write overwrites with newer result
    await setCachedStockfishEval(fen4, 2, "sf-wasm", makeResult(fen4, 18, 60));
    const afterEqual = await getCachedStockfishEval(fen4, 2, "sf-wasm");
    expect(afterEqual?.depth).toBe(18);
    expect(afterEqual?.lines[0].cpWhite).toBe(60);

    // Deeper write overwrites
    await setCachedStockfishEval(fen4, 2, "sf-wasm", makeResult(fen4, 22, 72));
    const afterDeeper = await getCachedStockfishEval(fen4, 2, "sf-wasm");
    expect(afterDeeper?.depth).toBe(22);
    expect(afterDeeper?.lines[0].cpWhite).toBe(72);
  });

  test("evicts least-recently-used entries past L1 cap", async () => {
    for (let i = 0; i < SF_EVAL_L1_MAX_ENTRIES; i++) {
      await setCachedStockfishEval(`pos-${i} w - -`, 1, "sf-wasm", makeResult(`pos-${i}`, 10, i));
    }
    // Touch pos-0 so pos-1 becomes oldest
    expect(await getCachedStockfishEval("pos-0 w - -", 1, "sf-wasm")).not.toBeNull();
    // Adding one more should evict pos-1, keeping pos-0
    await setCachedStockfishEval("pos-new w - -", 1, "sf-wasm", makeResult("pos-new", 10, 999));

    expect(await getCachedStockfishEval("pos-0 w - -", 1, "sf-wasm")).not.toBeNull();
    expect(await getCachedStockfishEval("pos-1 w - -", 1, "sf-wasm")).toBeNull();
  });

  test("persists to IndexedDB, enforces monotonic depth against IDB, expires TTL, and prunes lazily every 40 writes", async () => {
    const fakeIdb = new FakeIndexedDB();
    (globalThis as { window?: unknown }).window = { indexedDB: fakeIdb };

    const fen4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
    await setCachedStockfishEval(fen4, 3, "sf-wasm", makeResult(fen4, 20, -15));
    expect(fakeIdb.openedName).toBe(SF_EVAL_DB_NAME);

    // Clear L1 by switching window off, wait — simulate cold reload by inserting deeper record directly
    const deeperKey = buildStockfishEvalKey("cold w - -", 2, "sf-wasm");
    const now = Date.now();
    fakeIdb.records.set(deeperKey, {
      key: deeperKey,
      value: makeResult("cold", 20, 88),
      updatedAt: now,
      expiresAt: now + SF_EVAL_TTL_MS,
    });
    // Attempting a shallower write must NOT overwrite the persisted depth-20 record
    await setCachedStockfishEval("cold w - -", 2, "sf-wasm", makeResult("cold", 10, 12));
    expect(fakeIdb.records.get(deeperKey)?.value.depth).toBe(20);
    expect(fakeIdb.records.get(deeperKey)?.value.lines[0].cpWhite).toBe(88);

    // Expired entry returns null and is removed lazily
    const expiredKey = buildStockfishEvalKey("expired w - -", 2, "sf-wasm");
    fakeIdb.records.set(expiredKey, {
      key: expiredKey,
      value: makeResult("expired", 14, 5),
      updatedAt: now - SF_EVAL_TTL_MS - 5000,
      expiresAt: now - 1000,
    });
    expect(await getCachedStockfishEval("expired w - -", 2, "sf-wasm")).toBeNull();
    await new Promise((r) => setTimeout(r, 10));
    expect(fakeIdb.records.has(expiredKey)).toBe(false);

    // Reset and verify lazy pruning triggers only every SF_EVAL_PRUNE_INTERVAL (40) writes
    await clearStockfishEvalCache();
    fakeIdb.countCalls = 0;

    // Seed over SF_EVAL_MAX_ENTRIES records so prune actually trims
    for (let i = 0; i < SF_EVAL_MAX_ENTRIES + 5; i++) {
      const k = buildStockfishEvalKey(`seed-${i} w - -`, 1, "sf-wasm");
      fakeIdb.records.set(k, {
        key: k,
        value: makeResult(`seed-${i}`, 8, i),
        updatedAt: now - 100_000 + i,
        expiresAt: now + SF_EVAL_TTL_MS,
      });
    }

    for (let i = 0; i < SF_EVAL_PRUNE_INTERVAL - 1; i++) {
      await setCachedStockfishEval(`w-${i} w - -`, 1, "sf-wasm", makeResult(`w-${i}`, 12, i));
    }
    expect(fakeIdb.countCalls).toBe(0);

    // The 40th write triggers exactly one prune pass bringing store down to SF_EVAL_MAX_ENTRIES
    await setCachedStockfishEval(`w-last w - -`, 1, "sf-wasm", makeResult("w-last", 12, 40));
    await new Promise((r) => setTimeout(r, 15));
    expect(fakeIdb.countCalls).toBe(1);
    expect(fakeIdb.records.size).toBe(SF_EVAL_MAX_ENTRIES);
  });
});
