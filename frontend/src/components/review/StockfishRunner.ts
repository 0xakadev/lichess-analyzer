"use client";

import { Chess } from "chess.js";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface StockfishEvalEntry {
  eval?: number;
  mate?: number;
  secondEval?: number;
  secondMate?: number;
  best?: string;
  variation?: string;
  judgment?: {
    name: "Inaccuracy" | "Mistake" | "Blunder";
    comment: string;
  };
}

export interface LiveEvalResult {
  cpWhite: number | null;
  mateWhite: number | null;
  secondCpWhite?: number | null;
  secondMateWhite?: number | null;
  bestUci: string | null;
  pvUci: string[];
  depth: number;
}

export interface MultiPvLine {
  multipv: number;
  cpWhite: number | null;
  mateWhite: number | null;
  bestUci: string | null;
  pvUci: string[];
  pvSan: string[];
  depth: number;
  nodes?: number;
  nps?: number;
}

export interface MultiPvResult {
  fen: string;
  depth: number;
  nodes: number;
  nps: number;
  lines: MultiPvLine[];
  done: boolean;
}

export interface WorkerLike {
  postMessage: (msg: string) => void;
  addEventListener: (type: "message", listener: (e: { data: unknown }) => void) => void;
  removeEventListener: (type: "message", listener: (e: { data: unknown }) => void) => void;
  terminate: () => void;
  onerror?: ((err: unknown) => void) | null;
}

interface WorkerSlot {
  worker: WorkerLike | null;
  readyPromise: Promise<WorkerLike> | null;
  queue: Promise<unknown>;
  busy: boolean;
  multiPv: number;
}

const MAX_POS_CACHE = 120;

function defaultWorkerFactory(): WorkerLike {
  try {
    return new Worker("/stockfish/stockfish.wasm.js") as unknown as WorkerLike;
  } catch {
    return new Worker("/stockfish/stockfish.js") as unknown as WorkerLike;
  }
}

function normalizeFen4(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

function pvUciToSan(fen: string, pvUci: string[], limit = 12): string[] {
  const out: string[] = [];
  if (pvUci.length === 0) return out;
  try {
    const chess = new Chess(fen);
    for (const u of pvUci.slice(0, limit)) {
      if (!u || u.length < 4) break;
      const mv = chess.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u[4],
      });
      if (!mv) break;
      out.push(mv.san);
    }
  } catch {
    // stop cleanly on invalid PV move
  }
  return out;
}

function winPctFromWhiteEval(entry: StockfishEvalEntry): number {
  if (typeof entry.mate === "number") {
    if (entry.mate > 0) return 100;
    if (entry.mate < 0) return 0;
    return 50;
  }
  const cp = entry.eval ?? 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export class StockfishClient {
  private workerFactory: () => WorkerLike;
  private poolSize: number;
  private slots: WorkerSlot[] = [];
  private cancelRequested = false;
  private searchToken = 0;
  private posCache = new Map<string, MultiPvResult>();

  constructor(workerFactory?: () => WorkerLike, maxConcurrency?: number) {
    const hasCustomFactory = typeof workerFactory === "function";
    this.workerFactory = workerFactory ?? defaultWorkerFactory;
    if (typeof maxConcurrency === "number" && maxConcurrency >= 1) {
      this.poolSize = Math.floor(maxConcurrency);
    } else if (hasCustomFactory) {
      // Preserve deterministic single-worker behavior when a custom factory is injected (e.g., tests)
      this.poolSize = 1;
    } else {
      const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 1;
      this.poolSize = Math.min(4, Math.max(1, cores - 1));
    }
  }

  private getSlot(index: number): WorkerSlot {
    while (this.slots.length <= index) {
      this.slots.push({
        worker: null,
        readyPromise: null,
        queue: Promise.resolve(),
        busy: false,
        multiPv: 1,
      });
    }
    return this.slots[index];
  }

  private ensureSlotWorker(slot: WorkerSlot): Promise<WorkerLike> {
    if (slot.readyPromise) return slot.readyPromise;
    slot.readyPromise = new Promise<WorkerLike>((resolve, reject) => {
      try {
        const w = this.workerFactory();
        slot.worker = w;
        slot.multiPv = 1;
        const onMsg = (e: { data: unknown }) => {
          const line = String(e.data ?? "");
          if (line.includes("uciok")) {
            w.postMessage("setoption name Hash value 32");
            w.postMessage("setoption name Contempt value 0");
            w.postMessage("setoption name Analysis Contempt value Off");
            w.postMessage("isready");
          } else if (line.includes("readyok")) {
            w.removeEventListener("message", onMsg);
            resolve(w);
          }
        };
        w.addEventListener("message", onMsg);
        w.onerror = (err) => {
          slot.readyPromise = null;
          reject(err);
        };
        w.postMessage("uci");
      } catch (err) {
        slot.readyPromise = null;
        reject(err);
      }
    });
    return slot.readyPromise;
  }

  private setSlotMultiPv(slot: WorkerSlot, w: WorkerLike, multiPv: number): void {
    const clamped = Math.max(1, Math.min(5, Math.floor(multiPv)));
    if (slot.multiPv !== clamped) {
      w.postMessage(`setoption name MultiPV value ${clamped}`);
      slot.multiPv = clamped;
    }
  }

  private cacheGet(key: string): MultiPvResult | undefined {
    const hit = this.posCache.get(key);
    if (!hit) return undefined;
    // Refresh LRU order
    this.posCache.delete(key);
    this.posCache.set(key, hit);
    return hit;
  }

  private cacheSet(key: string, val: MultiPvResult): void {
    if (this.posCache.has(key)) {
      this.posCache.delete(key);
    } else if (this.posCache.size >= MAX_POS_CACHE) {
      const oldest = this.posCache.keys().next().value;
      if (oldest !== undefined) this.posCache.delete(oldest);
    }
    this.posCache.set(key, val);
  }

  public cancel(): void {
    this.cancelRequested = true;
    this.searchToken++;
    for (const slot of this.slots) {
      if (slot.worker && slot.busy) {
        slot.worker.postMessage("stop");
      }
    }
  }

  public destroy(): void {
    this.cancelRequested = true;
    this.searchToken++;
    for (const slot of this.slots) {
      if (slot.worker) {
        slot.worker.terminate();
        slot.worker = null;
        slot.readyPromise = null;
        slot.busy = false;
        slot.multiPv = 1;
      }
    }
    this.slots = [];
  }

  private runEvalOnSlot(
    slotIndex: number,
    fen: string,
    depth: number,
    multiPv = 1
  ): Promise<LiveEvalResult> {
    const slot = this.getSlot(slotIndex);
    const task = async (): Promise<LiveEvalResult> => {
      const w = await this.ensureSlotWorker(slot);
      this.setSlotMultiPv(slot, w, multiPv);
      const turn = fen.split(" ")[1] === "b" ? "b" : "w";
      slot.busy = true;

      return new Promise<LiveEvalResult>((resolve) => {
        let cpWhite: number | null = 0;
        let mateWhite: number | null = null;
        let secondCpWhite: number | null = null;
        let secondMateWhite: number | null = null;
        let pvUci: string[] = [];
        let reachedDepth = 0;
        const exactDepthByPv = new Map<number, number>();

        const onMsg = (e: { data: unknown }) => {
          const line = String(e.data ?? "");
          if (line.startsWith("info ") && line.includes(" score ")) {
            const dMatch = line.match(/\bdepth (\d+)/);
            const curDepth = dMatch ? parseInt(dMatch[1], 10) : 0;

            const mpvMatch = line.match(/\bmultipv (\d+)/);
            const mpv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;

            const isBound = line.includes(" upperbound") || line.includes(" lowerbound");
            const prevExact = exactDepthByPv.get(mpv) ?? -1;
            if (isBound && prevExact >= curDepth) return;
            if (!isBound && curDepth >= prevExact) exactDepthByPv.set(mpv, curDepth);

            const cpMatch = line.match(/score cp (-?\d+)/);
            const mateMatch = line.match(/score mate (-?\d+)/);
            if (mpv === 1) {
              if (curDepth > reachedDepth) reachedDepth = curDepth;
              if (mateMatch) {
                const rawMate = parseInt(mateMatch[1], 10);
                mateWhite = turn === "b" ? -rawMate : rawMate;
                cpWhite = null;
              } else if (cpMatch) {
                const rawCp = parseInt(cpMatch[1], 10);
                cpWhite = turn === "b" ? -rawCp : rawCp;
                mateWhite = null;
              }
              const pvMatch = line.match(/\bpv (.+)$/);
              if (pvMatch) {
                pvUci = pvMatch[1].trim().split(/\s+/).slice(0, 8);
              }
            } else if (mpv === 2) {
              if (mateMatch) {
                const rawMate = parseInt(mateMatch[1], 10);
                secondMateWhite = turn === "b" ? -rawMate : rawMate;
                secondCpWhite = null;
              } else if (cpMatch) {
                const rawCp = parseInt(cpMatch[1], 10);
                secondCpWhite = turn === "b" ? -rawCp : rawCp;
                secondMateWhite = null;
              }
            }
          } else if (line.startsWith("bestmove")) {
            const bm = line.split(/\s+/)[1];
            w.removeEventListener("message", onMsg);
            slot.busy = false;
            resolve({
              cpWhite,
              mateWhite,
              secondCpWhite,
              secondMateWhite,
              bestUci: bm && bm !== "(none)" ? bm : (pvUci[0] ?? null),
              pvUci,
              depth: reachedDepth,
            });
          }
        };

        w.addEventListener("message", onMsg);
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${depth}`);
      });
    };

    // Serialize per slot so a cancelled search finishes its `bestmove` before the next search starts
    const next = slot.queue.then(task, task);
    slot.queue = next.catch(() => {});
    return next;
  }

  public evaluateFen(fen: string, depth = 12): Promise<LiveEvalResult> {
    const primary = this.getSlot(0);
    if (primary.busy && primary.worker) {
      primary.worker.postMessage("stop");
    }
    return this.runEvalOnSlot(0, fen, depth, 1);
  }

  public analyzePosition(
    fen: string,
    opts: {
      depth?: number;
      multiPv?: number;
      onUpdate?: (res: MultiPvResult) => void;
    } = {}
  ): Promise<MultiPvResult> {
    const depth = Math.max(1, Math.min(30, Math.floor(opts.depth ?? 18)));
    const multiPv = Math.max(1, Math.min(5, Math.floor(opts.multiPv ?? 3)));
    const cacheKey = `${normalizeFen4(fen)}|${multiPv}|${depth}`;

    const cached = this.cacheGet(cacheKey);
    if (cached) {
      const result: MultiPvResult = { ...cached, fen, done: true };
      opts.onUpdate?.(result);
      return Promise.resolve(result);
    }

    const token = ++this.searchToken;
    this.cancelRequested = false;

    const primary = this.getSlot(0);
    if (primary.busy && primary.worker) {
      primary.worker.postMessage("stop");
    }

    const task = async (): Promise<MultiPvResult> => {
      if (token !== this.searchToken) {
        return { fen, depth: 0, nodes: 0, nps: 0, lines: [], done: false };
      }

      const w = await this.ensureSlotWorker(primary);
      if (token !== this.searchToken) {
        return { fen, depth: 0, nodes: 0, nps: 0, lines: [], done: false };
      }

      this.setSlotMultiPv(primary, w, multiPv);
      const turn = fen.split(" ")[1] === "b" ? "b" : "w";
      primary.busy = true;

      return new Promise<MultiPvResult>((resolve) => {
        const lineMap = new Map<number, MultiPvLine>();
        const exactDepthByPv = new Map<number, number>();
        let maxDepth = 0;
        let nodes = 0;
        let nps = 0;
        let lastEmitMs = 0;

        const buildSnapshot = (done: boolean, bestmoveFallback?: string): MultiPvResult => {
          const lines = Array.from(lineMap.values())
            .sort((a, b) => a.multipv - b.multipv)
            .slice(0, multiPv)
            .map((l) => {
              const best = l.bestUci ?? (l.multipv === 1 ? (bestmoveFallback ?? null) : null);
              const pvSan = l.pvSan.length > 0 ? l.pvSan : pvUciToSan(fen, l.pvUci, 12);
              return { ...l, bestUci: best, pvSan };
            });
          return {
            fen,
            depth: maxDepth,
            nodes,
            nps,
            lines,
            done,
          };
        };

        const onMsg = (e: { data: unknown }) => {
          const rawLine = String(e.data ?? "");
          if (rawLine.startsWith("info ") && rawLine.includes(" score ")) {
            if (token !== this.searchToken) return;

            const dMatch = rawLine.match(/\bdepth (\d+)/);
            const curDepth = dMatch ? parseInt(dMatch[1], 10) : 0;
            if (curDepth > maxDepth) maxDepth = curDepth;

            const mpvMatch = rawLine.match(/\bmultipv (\d+)/);
            const mpv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;

            const isBound = rawLine.includes(" upperbound") || rawLine.includes(" lowerbound");
            const prevExactDepth = exactDepthByPv.get(mpv) ?? -1;
            if (isBound && prevExactDepth >= curDepth) {
              return;
            }
            if (!isBound && curDepth >= prevExactDepth) {
              exactDepthByPv.set(mpv, curDepth);
            }

            const nMatch = rawLine.match(/\bnodes (\d+)/);
            if (nMatch) nodes = parseInt(nMatch[1], 10);
            const npsMatch = rawLine.match(/\bnps (\d+)/);
            if (npsMatch) nps = parseInt(npsMatch[1], 10);

            let cpWhite: number | null = null;
            let mateWhite: number | null = null;
            const mateMatch = rawLine.match(/score mate (-?\d+)/);
            const cpMatch = rawLine.match(/score cp (-?\d+)/);
            if (mateMatch) {
              const rawMate = parseInt(mateMatch[1], 10);
              mateWhite = turn === "b" ? -rawMate : rawMate;
            } else if (cpMatch) {
              const rawCp = parseInt(cpMatch[1], 10);
              cpWhite = turn === "b" ? -rawCp : rawCp;
            }

            const pvMatch = rawLine.match(/\bpv (.+)$/);
            const pvUci = pvMatch ? pvMatch[1].trim().split(/\s+/).slice(0, 12) : [];
            if (pvUci.length === 0) return;

            lineMap.set(mpv, {
              multipv: mpv,
              cpWhite,
              mateWhite,
              bestUci: pvUci[0] ?? null,
              pvUci,
              pvSan: [],
              depth: curDepth,
              nodes,
              nps,
            });

            const now = Date.now();
            if (opts.onUpdate && now - lastEmitMs >= 75) {
              lastEmitMs = now;
              opts.onUpdate(buildSnapshot(false));
            }
          } else if (rawLine.startsWith("bestmove")) {
            w.removeEventListener("message", onMsg);
            primary.busy = false;
            const bm = rawLine.split(/\s+/)[1];
            const bestmoveFallback = bm && bm !== "(none)" ? bm : undefined;
            const completed = token === this.searchToken && !this.cancelRequested;
            const snap = buildSnapshot(completed, bestmoveFallback);
            if (completed) {
              if (snap.lines.length > 0 && snap.depth >= depth) {
                this.cacheSet(cacheKey, snap);
              }
              opts.onUpdate?.(snap);
            }
            resolve(snap);
          }
        };

        w.addEventListener("message", onMsg);
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${depth}`);
      });
    };

    const next = primary.queue.then(task, task);
    primary.queue = next.catch(() => {});
    return next;
  }

  public async analyzeGame(
    sanMoves: string[],
    depth = 14,
    onProgress?: (current: number, total: number) => void
  ): Promise<StockfishEvalEntry[]> {
    this.cancelRequested = false;
    const chess = new Chess();
    const fensBefore: string[] = [];
    const fensAfter: string[] = [];
    const ucis: string[] = [];
    const terminalEvalByPly: Array<LiveEvalResult | null> = [];

    for (let i = 0; i < sanMoves.length; i++) {
      fensBefore.push(chess.fen());
      const mv = chess.move(sanMoves[i]);
      if (!mv) break;
      ucis.push(`${mv.from}${mv.to}${mv.promotion ?? ""}`);
      fensAfter.push(chess.fen());
      if (chess.isCheckmate()) {
        const moverWhite = i % 2 === 0;
        terminalEvalByPly.push({ cpWhite: null, mateWhite: moverWhite ? 1 : -1, bestUci: null, pvUci: [], depth: 0 });
      } else if (chess.isDraw()) {
        terminalEvalByPly.push({ cpWhite: 0, mateWhite: null, bestUci: null, pvUci: [], depth: 0 });
      } else {
        terminalEvalByPly.push(null);
      }
    }

    const total = fensAfter.length;
    if (total === 0) return [];

    // Deduplicate non-terminal positions by 4-field FEN
    const evalByFen4 = new Map<string, LiveEvalResult>();
    const startKey = normalizeFen4(START_FEN);
    const tasks: Array<{ key: string; fen: string; depth: number; plies: number[] }> = [
      { key: startKey, fen: START_FEN, depth: Math.min(depth, 10), plies: [] },
    ];
    const taskByKey = new Map<string, (typeof tasks)[number]>();
    taskByKey.set(startKey, tasks[0]);

    for (let i = 0; i < total; i++) {
      if (terminalEvalByPly[i]) continue;
      const key = normalizeFen4(fensAfter[i]);
      const existing = taskByKey.get(key);
      if (existing) {
        existing.plies.push(i);
      } else {
        const t = { key, fen: fensAfter[i], depth, plies: [i] };
        tasks.push(t);
        taskByKey.set(key, t);
      }
    }

    let completed = 0;
    const reportPliesDone = (count: number) => {
      for (let k = 0; k < count; k++) {
        completed++;
        onProgress?.(completed, total);
      }
    };

    if (this.poolSize === 1) {
      // Sequential execution preserves exact order (START_FEN first, then plies 0..total-1)
      const startRes = await this.runEvalOnSlot(0, START_FEN, Math.min(depth, 10), 2);
      evalByFen4.set(startKey, startRes);

      for (let i = 0; i < total; i++) {
        if (this.cancelRequested) break;
        reportPliesDone(1);
        if (terminalEvalByPly[i]) continue;
        const key = normalizeFen4(fensAfter[i]);
        if (!evalByFen4.has(key)) {
          const res = await this.runEvalOnSlot(0, fensAfter[i], depth, 2);
          evalByFen4.set(key, res);
        }
      }
    } else {
      // Parallel worker pool across unique FEN tasks
      let nextIdx = 0;
      const terminalCount = terminalEvalByPly.filter((x) => x !== null).length;
      if (terminalCount > 0) reportPliesDone(terminalCount);

      const workerCount = Math.min(this.poolSize, tasks.length);
      const runners = Array.from({ length: workerCount }, async (_, slotIdx) => {
        while (!this.cancelRequested) {
          const myIdx = nextIdx++;
          if (myIdx >= tasks.length) break;
          const task = tasks[myIdx];
          const res = await this.runEvalOnSlot(slotIdx, task.fen, task.depth, 2);
          evalByFen4.set(task.key, res);
          if (task.plies.length > 0) {
            reportPliesDone(task.plies.length);
          }
        }
      });
      await Promise.all(runners);
    }

    const startRes = evalByFen4.get(startKey);
    let prevBest: LiveEvalResult = startRes ?? { cpWhite: 18, mateWhite: null, bestUci: null, pvUci: [], depth: 0 };
    let prevEval: StockfishEvalEntry =
      prevBest.mateWhite !== null ? { mate: prevBest.mateWhite } : { eval: prevBest.cpWhite ?? 18 };

    const results: StockfishEvalEntry[] = [];
    for (let i = 0; i < total; i++) {
      const term = terminalEvalByPly[i];
      const nextBest = term ?? evalByFen4.get(normalizeFen4(fensAfter[i]));
      if (!nextBest) break;

      const entry: StockfishEvalEntry =
        nextBest.mateWhite !== null ? { mate: nextBest.mateWhite } : { eval: nextBest.cpWhite ?? 0 };

      // Always populate best move and MultiPV-2 score so backend can compute strict only-move & brilliant gaps
      if (prevBest.bestUci) {
        entry.best = prevBest.bestUci;
      }
      if (typeof prevBest.secondMateWhite === "number") {
        entry.secondMate = prevBest.secondMateWhite;
      } else if (typeof prevBest.secondCpWhite === "number") {
        entry.secondEval = prevBest.secondCpWhite;
      }

      const moverWhite = i % 2 === 0;
      const wBefore = moverWhite ? winPctFromWhiteEval(prevEval) : 100 - winPctFromWhiteEval(prevEval);
      const wAfter = moverWhite ? winPctFromWhiteEval(entry) : 100 - winPctFromWhiteEval(entry);
      const loss = wBefore - wAfter;

      if (prevBest.bestUci && prevBest.bestUci !== ucis[i] && loss >= 10) {
        const sanList = pvUciToSan(fensBefore[i], prevBest.pvUci, 6);
        if (sanList.length > 0) {
          entry.variation = sanList.join(" ");
        }
        const bestSan = sanList[0] ?? prevBest.bestUci;
        if (loss >= 20) {
          entry.judgment = { name: "Blunder", comment: `Blunder. ${bestSan} was best.` };
        } else {
          entry.judgment = { name: "Mistake", comment: `Mistake. ${bestSan} was best.` };
        }
      }

      results.push(entry);
      prevEval = entry;
      prevBest = nextBest;
    }

    return results;
  }
}
