import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { GameAnalysisResult, LichessGameRaw } from "../analyzer/types";

interface PoolItem {
  raw: LichessGameRaw;
  username: string;
  source?: "lichess" | "stockfish";
}

interface WorkerResponse {
  id: number;
  result: GameAnalysisResult | null;
  error?: string;
}

interface WorkerSlot {
  worker: Worker;
  inflight: number;
}

const WORKER_COUNT = Math.min(
  8,
  Math.max(2, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4) - 1)
);
const IDLE_TTL_MS = 300_000;
const MAX_INFLIGHT_PER_WORKER = 2;

let slots: WorkerSlot[] = [];
let workerUnavailable = false;
let reqSeq = 1;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const pending = new Map<
  number,
  { resolve: (res: GameAnalysisResult | null) => void; slot: WorkerSlot }
>();

function scheduleIdleCleanup(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending.size > 0) return;
    for (const s of slots) {
      try {
        s.worker.terminate();
      } catch {
        // ignore
      }
    }
    slots = [];
    idleTimer = null;
  }, IDLE_TTL_MS);
}

function spawnWorkerSlot(): WorkerSlot | null {
  try {
    const workerUrl = new URL("./analyzeWorker.ts", import.meta.url).href;
    const worker = new Worker(workerUrl);
    const slot: WorkerSlot = { worker, inflight: 0 };
    let dead = false;
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const entry = pending.get(ev.data.id);
      if (!entry) return;
      pending.delete(ev.data.id);
      entry.slot.inflight = Math.max(0, entry.slot.inflight - 1);
      entry.resolve(ev.data.result ?? null);
      if (pending.size === 0) scheduleIdleCleanup();
    };
    worker.onerror = () => {
      if (dead) return;
      dead = true;
      // Resolve any in-flight tasks for this slot as null so callers never hang
      for (const [id, entry] of pending.entries()) {
        if (entry.slot === slot) {
          pending.delete(id);
          slot.inflight = Math.max(0, slot.inflight - 1);
          entry.resolve(null);
        }
      }
      try {
        slot.worker.terminate();
      } catch {
        // ignore
      }
      const idx = slots.indexOf(slot);
      if (idx !== -1) slots.splice(idx, 1);

      const replacement = spawnWorkerSlot();
      if (!replacement) {
        workerUnavailable = true;
      }
      if (pending.size === 0) scheduleIdleCleanup();
    };
    slots.push(slot);
    return slot;
  } catch {
    return null;
  }
}

function ensureWorkers(): WorkerSlot[] {
  if (workerUnavailable) return [];
  if (slots.length > 0) {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    return slots;
  }

  for (let i = 0; i < WORKER_COUNT; i++) {
    const slot = spawnWorkerSlot();
    if (!slot) {
      if (slots.length === 0) workerUnavailable = true;
      break;
    }
  }
  return slots;
}

function runOnLeastBusy(item: PoolItem, poolSlots: WorkerSlot[]): Promise<GameAnalysisResult | null> {
  if (poolSlots.length === 0) {
    return Promise.resolve(analyzeGame(item.raw, item.username, item.source));
  }
  let chosen = poolSlots[0];
  for (let i = 1; i < poolSlots.length; i++) {
    if (poolSlots[i].inflight < chosen.inflight) {
      chosen = poolSlots[i];
    }
  }
  const id = reqSeq++;
  chosen.inflight++;
  return new Promise<GameAnalysisResult | null>((resolve) => {
    pending.set(id, { resolve, slot: chosen });
    try {
      chosen.worker.postMessage({
        id,
        raw: item.raw,
        username: item.username,
        source: item.source,
      });
    } catch {
      pending.delete(id);
      chosen.inflight = Math.max(0, chosen.inflight - 1);
      resolve(null);
    }
  });
}

export async function analyzeBatchParallel(
  items: PoolItem[],
  signal?: AbortSignal
): Promise<Array<{ rawId: string; result: GameAnalysisResult | null }>> {
  if (items.length === 0 || signal?.aborted) return [];

  const poolSlots = items.length > 2 ? ensureWorkers() : [];
  if (poolSlots.length === 0) {
    const out: Array<{ rawId: string; result: GameAnalysisResult | null }> = [];
    for (const item of items) {
      if (signal?.aborted) break;
      out.push({
        rawId: item.raw.id,
        result: analyzeGame(item.raw, item.username, item.source),
      });
    }
    return out;
  }

  const results: Array<{ rawId: string; result: GameAnalysisResult | null }> = new Array(items.length);
  const maxConcurrency = Math.max(1, poolSlots.length * MAX_INFLIGHT_PER_WORKER);
  let nextIdx = 0;

  async function workerLoop(): Promise<void> {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      const item = items[idx];
      if (signal?.aborted) {
        results[idx] = { rawId: item.raw.id, result: null };
        continue;
      }
      const activeSlots = ensureWorkers();
      const result =
        activeSlots.length > 0
          ? await runOnLeastBusy(item, activeSlots)
          : analyzeGame(item.raw, item.username, item.source);
      results[idx] = { rawId: item.raw.id, result };
    }
  }

  const runners: Promise<void>[] = [];
  const runnerCount = Math.min(maxConcurrency, items.length);
  for (let i = 0; i < runnerCount; i++) {
    runners.push(workerLoop());
  }
  await Promise.all(runners);
  return results;
}
