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
  4,
  Math.max(2, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2) - 1)
);
const IDLE_TTL_MS = 60_000;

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

function ensureWorkers(): WorkerSlot[] {
  if (workerUnavailable) return [];
  if (slots.length > 0) {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    return slots;
  }

  try {
    const workerUrl = new URL("./analyzeWorker.ts", import.meta.url).href;
    for (let i = 0; i < WORKER_COUNT; i++) {
      const worker = new Worker(workerUrl);
      const slot: WorkerSlot = { worker, inflight: 0 };
      worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const entry = pending.get(ev.data.id);
        if (!entry) return;
        pending.delete(ev.data.id);
        entry.slot.inflight = Math.max(0, entry.slot.inflight - 1);
        entry.resolve(ev.data.result ?? null);
        if (pending.size === 0) scheduleIdleCleanup();
      };
      worker.onerror = () => {
        // Resolve any in-flight tasks for this slot as null so callers never hang
        for (const [id, entry] of pending.entries()) {
          if (entry.slot === slot) {
            pending.delete(id);
            slot.inflight = Math.max(0, slot.inflight - 1);
            entry.resolve(null);
          }
        }
      };
      slots.push(slot);
    }
  } catch {
    workerUnavailable = true;
    slots = [];
  }
  return slots;
}

function runOnLeastBusy(item: PoolItem, poolSlots: WorkerSlot[]): Promise<GameAnalysisResult | null> {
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
    chosen.worker.postMessage({
      id,
      raw: item.raw,
      username: item.username,
      source: item.source,
    });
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

  const results = await Promise.all(
    items.map(async (item) => {
      if (signal?.aborted) return { rawId: item.raw.id, result: null };
      const result = await runOnLeastBusy(item, poolSlots);
      return { rawId: item.raw.id, result };
    })
  );
  return results;
}
