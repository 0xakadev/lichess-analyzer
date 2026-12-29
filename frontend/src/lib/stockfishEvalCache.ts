"use client";

import type { MultiPvResult } from "@/components/review/StockfishRunner";

export const SF_EVAL_DB_NAME = "lichess_coach_sf_evals_v1";
export const SF_EVAL_STORE_NAME = "evals";
export const SF_EVAL_MAX_ENTRIES = 1500;
export const SF_EVAL_L1_MAX_ENTRIES = 250;
export const SF_EVAL_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const SF_EVAL_PRUNE_INTERVAL = 40;

interface CachedEvalRecord {
  key: string;
  value: MultiPvResult;
  updatedAt: number;
  expiresAt: number;
}

const l1Cache = new Map<string, CachedEvalRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let dbSource: IDBFactory | null = null;
let writesSincePrune = 0;

function normalizeFen4(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

export function buildStockfishEvalKey(fen4: string, multiPv: number, engineId: string): string {
  return `${normalizeFen4(fen4)}|${engineId}|${multiPv}`;
}

function getIndexedDb(): IDBFactory | null {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return null;
  }
  return window.indexedDB ?? null;
}

function l1Get(key: string): CachedEvalRecord | null {
  const hit = l1Cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    l1Cache.delete(key);
    return null;
  }
  // Refresh LRU order
  l1Cache.delete(key);
  l1Cache.set(key, hit);
  return hit;
}

function l1Set(key: string, record: CachedEvalRecord): void {
  if (l1Cache.has(key)) {
    l1Cache.delete(key);
  } else if (l1Cache.size >= SF_EVAL_L1_MAX_ENTRIES) {
    const oldest = l1Cache.keys().next().value;
    if (oldest !== undefined) l1Cache.delete(oldest);
  }
  l1Cache.set(key, record);
}

function openEvalDb(): Promise<IDBDatabase | null> {
  const idb = getIndexedDb();
  if (!idb) return Promise.resolve(null);

  if (dbPromise && dbSource === idb) {
    return dbPromise;
  }

  dbSource = idb;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = idb.open(SF_EVAL_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SF_EVAL_STORE_NAME)) {
          const store = db.createObjectStore(SF_EVAL_STORE_NAME, { keyPath: "key" });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (dbPromise) {
            dbPromise = null;
            dbSource = null;
          }
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        dbSource = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      dbSource = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function deleteFromIdb(key: string): void {
  void openEvalDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(SF_EVAL_STORE_NAME, "readwrite");
      tx.objectStore(SF_EVAL_STORE_NAME).delete(key);
    } catch {
      // ignore best-effort lazy eviction errors
    }
  });
}

function pruneOldEntries(store: IDBObjectStore, now: number): void {
  const countReq = store.count();
  countReq.onsuccess = () => {
    let remaining = countReq.result;
    if (remaining <= 0) return;

    const idx = store.index("updatedAt");
    const cursorReq = idx.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      const rec = cursor.value as CachedEvalRecord;
      const expired = rec.expiresAt <= now;
      const overCap = remaining > SF_EVAL_MAX_ENTRIES;
      if (expired || overCap) {
        cursor.delete();
        remaining--;
        cursor.continue();
      }
      // Records are ordered oldest-first by updatedAt and share a fixed TTL,
      // so the first unexpired record within cap terminates the scan.
    };
  };
}

export async function getCachedStockfishEval(
  fen4: string,
  multiPv: number,
  engineId: string
): Promise<MultiPvResult | null> {
  const key = buildStockfishEvalKey(fen4, multiPv, engineId);
  const l1Hit = l1Get(key);
  if (l1Hit) return l1Hit.value;

  const db = await openEvalDb();
  if (!db) return null;

  return new Promise<MultiPvResult | null>((resolve) => {
    try {
      const tx = db.transaction(SF_EVAL_STORE_NAME, "readonly");
      const req = tx.objectStore(SF_EVAL_STORE_NAME).get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedEvalRecord | undefined;
        if (!rec) {
          resolve(null);
          return;
        }
        if (Date.now() > rec.expiresAt) {
          deleteFromIdb(key);
          resolve(null);
          return;
        }
        l1Set(key, rec);
        resolve(rec.value);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedStockfishEval(
  fen4: string,
  multiPv: number,
  engineId: string,
  result: MultiPvResult
): Promise<void> {
  const key = buildStockfishEvalKey(fen4, multiPv, engineId);
  const now = Date.now();

  // Depth monotonicity: never downgrade a deeper L1 cached entry.
  const existingL1 = l1Get(key);
  if (existingL1 && result.depth < existingL1.value.depth) {
    return;
  }

  const record: CachedEvalRecord = {
    key,
    value: result,
    updatedAt: now,
    expiresAt: now + SF_EVAL_TTL_MS,
  };
  l1Set(key, record);

  const db = await openEvalDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SF_EVAL_STORE_NAME, "readwrite");
      const store = tx.objectStore(SF_EVAL_STORE_NAME);
      const getReq = store.get(key);

      getReq.onsuccess = () => {
        const existing = getReq.result as CachedEvalRecord | undefined;
        // Depth monotonicity against persisted IDB entry (e.g. after cold reload).
        if (existing && now <= existing.expiresAt && existing.value.depth > result.depth) {
          l1Set(key, existing);
          return;
        }

        store.put(record);
        writesSincePrune++;
        if (writesSincePrune >= SF_EVAL_PRUNE_INTERVAL) {
          writesSincePrune = 0;
          pruneOldEntries(store, now);
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearStockfishEvalCache(): Promise<void> {
  l1Cache.clear();
  writesSincePrune = 0;

  const db = await openEvalDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SF_EVAL_STORE_NAME, "readwrite");
      tx.objectStore(SF_EVAL_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
