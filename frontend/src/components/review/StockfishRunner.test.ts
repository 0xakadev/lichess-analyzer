import { describe, expect, test } from "bun:test";
import { clearStockfishEvalCache } from "@/lib/stockfishEvalCache";
import {
  StockfishClient,
  isCrossOriginIsolated,
  type MultiPvResult,
  type WorkerLike,
} from "./StockfishRunner";

type EvalReply = {
  score: string;
  best: string;
  pv: string;
  depth?: number;
  delayMs?: number;
  lines?: Array<{ multipv: number; score: string; pv: string; nodes?: number; nps?: number }>;
};

class MockStockfishWorker implements WorkerLike {
  private listeners = new Set<(e: { data: unknown }) => void>();
  public commands: string[] = [];
  public terminated = false;
  public multiPv = 1;
  private currentFen = "";
  private activeTimer: ReturnType<typeof setTimeout> | null = null;
  private activeReply: EvalReply | null = null;
  private resolver: (fen: string) => EvalReply;

  constructor(resolver: (fen: string) => EvalReply) {
    this.resolver = resolver;
  }

  private emit(line: string) {
    for (const fn of [...this.listeners]) {
      fn({ data: line });
    }
  }

  public addEventListener(_type: "message", listener: (e: { data: unknown }) => void) {
    this.listeners.add(listener);
  }

  public removeEventListener(_type: "message", listener: (e: { data: unknown }) => void) {
    this.listeners.delete(listener);
  }

  public postMessage(msg: string) {
    this.commands.push(msg);
    if (msg === "uci") {
      queueMicrotask(() => this.emit("uciok"));
      return;
    }
    if (msg === "isready") {
      queueMicrotask(() => this.emit("readyok"));
      return;
    }
    if (msg.startsWith("position fen ")) {
      this.currentFen = msg.slice("position fen ".length);
      return;
    }
    if (msg.startsWith("setoption name MultiPV value ")) {
      this.multiPv = parseInt(msg.slice("setoption name MultiPV value ".length), 10) || 1;
      return;
    }
    if (msg.startsWith("go depth ")) {
      const reply = this.resolver(this.currentFen);
      this.activeReply = reply;
      const delay = reply.delayMs ?? 1;
      this.activeTimer = setTimeout(() => {
        this.activeTimer = null;
        if (reply.lines && reply.lines.length > 0) {
          for (const ln of reply.lines.slice(0, this.multiPv)) {
            this.emit(
              `info depth ${reply.depth ?? 10} multipv ${ln.multipv} score ${ln.score} nodes ${ln.nodes ?? 12000} nps ${ln.nps ?? 450000} pv ${ln.pv}`
            );
          }
        } else {
          this.emit(`info depth ${reply.depth ?? 10} score ${reply.score} pv ${reply.pv}`);
        }
        this.emit(`bestmove ${reply.best}`);
        this.activeReply = null;
      }, delay);
      return;
    }
    if (msg === "stop") {
      if (this.activeTimer && this.activeReply) {
        clearTimeout(this.activeTimer);
        this.activeTimer = null;
        const reply = this.activeReply;
        this.activeReply = null;
        queueMicrotask(() => {
          this.emit(`info depth 4 score ${reply.score} pv ${reply.pv}`);
          this.emit(`bestmove ${reply.best}`);
        });
      }
    }
  }

  public terminate() {
    if (this.activeTimer) clearTimeout(this.activeTimer);
    this.terminated = true;
    this.listeners.clear();
  }
}

describe("StockfishClient", () => {
  test("normalizes side-to-move centipawn and mate scores to White perspective", async () => {
    const blackTurnFen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const mateFen = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";

    const worker = new MockStockfishWorker((fen) => {
      if (fen === blackTurnFen) {
        return { score: "cp 120", best: "e7e5", pv: "e7e5 g1f3", depth: 12 };
      }
      return { score: "mate -2", best: "e1f2", pv: "e1f2", depth: 12 };
    });

    const sf = new StockfishClient(() => worker);
    const resBlack = await sf.evaluateFen(blackTurnFen, 12);
    expect(resBlack.cpWhite).toBe(-120);
    expect(resBlack.mateWhite).toBeNull();
    expect(resBlack.bestUci).toBe("e7e5");
    expect(resBlack.depth).toBe(12);

    const resMate = await sf.evaluateFen(mateFen, 12);
    expect(resMate.cpWhite).toBeNull();
    expect(resMate.mateWhite).toBe(-2);

    sf.destroy();
    expect(worker.terminated).toBe(true);
  });

  test("serializes concurrent evaluateFen calls so bestmove events never cross-talk", async () => {
    const fen1 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const fen2 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

    const worker = new MockStockfishWorker((fen) => {
      if (fen === fen1) {
        return { score: "cp 30", best: "e2e4", pv: "e2e4 e7e5", depth: 10, delayMs: 25 };
      }
      return { score: "cp -45", best: "c7c5", pv: "c7c5 g1f3", depth: 10, delayMs: 2 };
    });

    const sf = new StockfishClient(() => worker);
    const p1 = sf.evaluateFen(fen1, 10);
    // Allow first search to start before issuing second evaluateFen
    await new Promise((r) => setTimeout(r, 5));
    const p2 = sf.evaluateFen(fen2, 10);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.bestUci).toBe("e2e4");
    expect(r2.bestUci).toBe("c7c5");
    expect(r2.cpWhite).toBe(45);
    expect(worker.commands).toContain("stop");

    sf.destroy();
  });

  test("analyzeGame evaluates START_FEN baseline so ply 0 errors get judgment and best line", async () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const seenFens: string[] = [];

    const worker = new MockStockfishWorker((fen) => {
      seenFens.push(fen);
      if (fen === startFen) {
        return { score: "cp 25", best: "e2e4", pv: "e2e4 e7e5 g1f3", depth: 10 };
      }
      // After terrible 1. f3 (black to move), black is +300cp -> white is -300cp
      if (fen.includes("5P2")) {
        return { score: "cp 300", best: "e7e5", pv: "e7e5 g2g4", depth: 10 };
      }
      return { score: "cp -20", best: "g1f3", pv: "g1f3", depth: 10 };
    });

    const progress: Array<[number, number]> = [];
    const sf = new StockfishClient(() => worker);
    const evals = await sf.analyzeGame(["f3", "e5"], 10, (cur, tot) => {
      progress.push([cur, tot]);
    });

    // Starting position MUST be evaluated first before ply 0
    expect(seenFens[0]).toBe(startFen);
    expect(evals).toHaveLength(2);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);

    // Ply 0 (1. f3) should be flagged as a Blunder with best move e2e4 and SAN variation
    expect(evals[0].best).toBe("e2e4");
    expect(evals[0].variation).toBe("e4 e5 Nf3");
    expect(evals[0].judgment?.name).toBe("Blunder");

    sf.destroy();
  });

  test("parallel worker pool deduplicates repeated FENs and always sets entry.best", async () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    let workersCreated = 0;
    const evaluatedFens: string[] = [];

    const factory = () => {
      workersCreated++;
      return new MockStockfishWorker((fen) => {
        evaluatedFens.push(fen);
        if (fen === startFen) {
          return { score: "cp 20", best: "g1f3", pv: "g1f3 g8f6", depth: 12, delayMs: 8 };
        }
        return { score: "cp -15", best: "g8f6", pv: "g8f6 g1f3", depth: 12, delayMs: 8 };
      });
    };

    const progress: Array<[number, number]> = [];
    const sf = new StockfishClient(factory, 3);
    // Nf3 Nf6 Ng1 Ng8 returns to the exact starting FEN at ply 3
    const evals = await sf.analyzeGame(["Nf3", "Nf6", "Ng1", "Ng8"], 12, (cur, tot) => {
      progress.push([cur, tot]);
    });

    expect(workersCreated).toBeGreaterThanOrEqual(2);
    expect(evals).toHaveLength(4);
    // Start position + 3 distinct intermediate positions (ply 3 reuses startFen cache!)
    expect(evaluatedFens.length).toBe(4);
    // Best move MUST always be populated even when the played move matches engine best
    expect(evals[0].best).toBe("g1f3");
    expect(progress).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);

    sf.destroy();
  });

  test("analyzePosition returns sorted MultiPV lines in White perspective, converts PV to SAN, and caches repeat FENs", async () => {
    const blackTurnFen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    let goCalls = 0;

    const worker = new MockStockfishWorker(() => {
      goCalls++;
      return {
        score: "cp -25",
        best: "c7c5",
        pv: "c7c5 g1f3 d7d6",
        depth: 16,
        lines: [
          { multipv: 2, score: "cp -32", pv: "e7e5 g1f3 b8c6", nodes: 50000, nps: 420000 },
          { multipv: 1, score: "cp -20", pv: "c7c5 g1f3 d7d6", nodes: 52000, nps: 430000 },
          { multipv: 3, score: "mate 2", pv: "e7e6 d2d4 d7d5", nodes: 54000, nps: 440000 },
        ],
      };
    });

    const updates: number[] = [];
    const sf = new StockfishClient(() => worker);
    const res1 = await sf.analyzePosition(blackTurnFen, {
      depth: 16,
      multiPv: 3,
      onUpdate: (snap) => updates.push(snap.lines.length),
    });

    expect(goCalls).toBe(1);
    expect(worker.commands).toContain("setoption name Contempt value 0");
    expect(worker.commands).toContain("setoption name Analysis Contempt value Off");
    expect(worker.commands).toContain("setoption name MultiPV value 3");
    expect(res1.done).toBe(true);
    expect(res1.lines).toHaveLength(3);
    // Sorted by multipv 1, 2, 3
    expect(res1.lines.map((l) => l.multipv)).toEqual([1, 2, 3]);
    // Normalized from Black to move -> White perspective
    expect(res1.lines[0].cpWhite).toBe(20);
    expect(res1.lines[0].pvSan).toEqual(["c5", "Nf3", "d6"]);
    expect(res1.lines[1].cpWhite).toBe(32);
    expect(res1.lines[2].mateWhite).toBe(-2);
    expect(updates.length).toBeGreaterThanOrEqual(1);

    // Repeat call must hit in-memory LRU cache without querying worker again
    const res2 = await sf.analyzePosition(blackTurnFen, { depth: 16, multiPv: 3 });
    expect(goCalls).toBe(1);
    expect(res2.lines[0].bestUci).toBe("c7c5");

    // evaluateFen must reset MultiPV back to 1
    await sf.evaluateFen(blackTurnFen, 10);
    expect(worker.commands).toContain("setoption name MultiPV value 1");

    sf.destroy();
  });

  test("analyzeGame requests MultiPV 2 and attaches secondEval for strict only-move detection", async () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const worker = new MockStockfishWorker((fen) => {
      if (fen === startFen) {
        return {
          score: "cp 30",
          best: "e2e4",
          pv: "e2e4 e7e5",
          depth: 14,
          lines: [
            { multipv: 1, score: "cp 30", pv: "e2e4 e7e5" },
            { multipv: 2, score: "cp -95", pv: "a2a3 e7e5" },
          ],
        };
      }
      return {
        score: "cp -20",
        best: "e7e5",
        pv: "e7e5 g1f3",
        depth: 14,
        lines: [
          { multipv: 1, score: "cp -20", pv: "e7e5 g1f3" },
          { multipv: 2, score: "cp -40", pv: "c7c5 g1f3" },
        ],
      };
    });

    const sf = new StockfishClient(() => worker);
    const evals = await sf.analyzeGame(["e4", "e5"], 14);
    expect(worker.commands).toContain("setoption name MultiPV value 2");
    expect(evals[0].best).toBe("e2e4");
    expect(evals[0].secondEval).toBe(-95);
    // Black to move after 1. e4: cp -40 => White perspective +40
    expect(evals[1].secondEval).toBe(40);

    sf.destroy();
  });

  test("right-sizes WASM Hash to 32 MB for poolSize <= 2 and 16 MB for poolSize >= 3 without sending Threads for classic workers", async () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const singleWorker = new MockStockfishWorker(() => ({
      score: "cp 20",
      best: "e2e4",
      pv: "e2e4",
      depth: 10,
    }));
    const sfSingle = new StockfishClient(() => singleWorker, 1);
    await sfSingle.evaluateFen(startFen, 10);
    expect(singleWorker.commands).toContain("setoption name Hash value 32");
    expect(singleWorker.commands.some((c) => c.startsWith("setoption name Threads "))).toBe(false);
    sfSingle.destroy();

    const poolWorkers: MockStockfishWorker[] = [];
    const sfPool = new StockfishClient(() => {
      const w = new MockStockfishWorker(() => ({
        score: "cp 15",
        best: "e2e4",
        pv: "e2e4",
        depth: 10,
        delayMs: 5,
      }));
      poolWorkers.push(w);
      return w;
    }, 4);
    await sfPool.analyzeGame(["e4", "e5", "Nf3", "Nc6"], 10);
    expect(poolWorkers.length).toBeGreaterThanOrEqual(2);
    for (const w of poolWorkers) {
      expect(w.commands).toContain("setoption name Hash value 16");
      expect(w.commands.some((c) => c.startsWith("setoption name Threads "))).toBe(false);
    }
    sfPool.destroy();
  });

  test("isolates custom workerFactory cache per client instance", async () => {
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    let callsA = 0;
    let callsB = 0;

    const sfA = new StockfishClient(() => new MockStockfishWorker(() => {
      callsA++;
      return {
        score: "cp -15",
        best: "e7e5",
        pv: "e7e5 g1f3",
        depth: 14,
        lines: [{ multipv: 1, score: "cp -15", pv: "e7e5 g1f3" }],
      };
    }));
    const sfB = new StockfishClient(() => new MockStockfishWorker(() => {
      callsB++;
      return {
        score: "cp -40",
        best: "c7c5",
        pv: "c7c5 g1f3",
        depth: 14,
        lines: [{ multipv: 1, score: "cp -40", pv: "c7c5 g1f3" }],
      };
    }));

    const rA = await sfA.analyzePosition(fen, { depth: 14, multiPv: 1 });
    const rB = await sfB.analyzePosition(fen, { depth: 14, multiPv: 1 });
    expect(callsA).toBe(1);
    expect(callsB).toBe(1);
    expect(rA.lines[0].bestUci).toBe("e7e5");
    expect(rB.lines[0].bestUci).toBe("c7c5");
    sfA.destroy();
    sfB.destroy();
  });

  test("analyzePosition emits cached shallower result immediately as preview while searching to target depth", async () => {
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    let currentDepth = 10;
    let goCalls = 0;

    const worker = new MockStockfishWorker(() => {
      goCalls++;
      return {
        score: "cp -20",
        best: "c7c5",
        pv: "c7c5 g1f3",
        depth: currentDepth,
        lines: [{ multipv: 1, score: "cp -20", pv: "c7c5 g1f3" }],
      };
    });

    const sf = new StockfishClient(() => worker);
    const first = await sf.analyzePosition(fen, { depth: 10, multiPv: 2 });
    expect(goCalls).toBe(1);
    expect(first.depth).toBe(10);
    expect(first.done).toBe(true);

    // Deeper request must emit the depth-10 preview (done: false), then search to depth 16
    currentDepth = 16;
    const snapshots: MultiPvResult[] = [];
    const second = await sf.analyzePosition(fen, {
      depth: 16,
      multiPv: 2,
      onUpdate: (snap) => snapshots.push(snap),
    });

    expect(goCalls).toBe(2);
    expect(snapshots[0]?.depth).toBe(10);
    expect(snapshots[0]?.done).toBe(false);
    expect(second.depth).toBe(16);
    expect(second.done).toBe(true);

    // Shallower request now hits the depth-16 cached entry with 0 worker calls
    const third = await sf.analyzePosition(fen, { depth: 12, multiPv: 2 });
    expect(goCalls).toBe(2);
    expect(third.depth).toBe(16);
    expect(third.done).toBe(true);

    sf.destroy();
  });

  test("memoizes pvUciToSan per multipv slot across streaming info updates with unchanged PV", async () => {
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const listeners = new Set<(e: { data: unknown }) => void>();
    const emit = (line: string) => {
      for (const fn of [...listeners]) fn({ data: line });
    };

    const streamingWorker: WorkerLike = {
      addEventListener: (_t, fn) => listeners.add(fn),
      removeEventListener: (_t, fn) => listeners.delete(fn),
      terminate: () => listeners.clear(),
      postMessage: (msg) => {
        if (msg === "uci") queueMicrotask(() => emit("uciok"));
        if (msg === "isready") queueMicrotask(() => emit("readyok"));
        if (msg.startsWith("go depth ")) {
          emit("info depth 8 multipv 1 score cp -18 nodes 1000 nps 100000 pv c7c5 g1f3");
          setTimeout(() => {
            emit("info depth 10 multipv 1 score cp -22 nodes 5000 nps 200000 pv c7c5 g1f3");
            setTimeout(() => {
              emit("info depth 12 multipv 1 score cp -24 nodes 9000 nps 300000 pv c7c5 g1f3 d7d6");
              emit("bestmove c7c5");
            }, 85);
          }, 85);
        }
      },
    };

    const sf = new StockfishClient(() => streamingWorker);
    const updates: MultiPvResult[] = [];
    await sf.analyzePosition(fen, {
      depth: 12,
      multiPv: 1,
      onUpdate: (s) => updates.push(s),
    });

    expect(updates.length).toBeGreaterThanOrEqual(3);
    // Unchanged PV between depth 8 and depth 10 must reuse the exact memoized pvSan array
    expect(updates[0].lines[0].pvSan).toEqual(["c5", "Nf3"]);
    expect(updates[1].lines[0].pvSan).toBe(updates[0].lines[0].pvSan);
    // Changed PV at depth 12 must recompute SAN
    const finalUpdate = updates[updates.length - 1];
    expect(finalUpdate.lines[0].pvSan).toEqual(["c5", "Nf3", "d6"]);
    expect(finalUpdate.lines[0].pvSan).not.toBe(updates[0].lines[0].pvSan);

    sf.destroy();
  });

  test("analyzeGame reuses persistent stockfishEvalCache across client instances", async () => {
    await clearStockfishEvalCache();
    let goCalls = 0;

    const factory = () =>
      new MockStockfishWorker(() => {
        goCalls++;
        return {
          score: "cp 25",
          best: "e2e4",
          pv: "e2e4 e7e5",
          depth: 12,
          lines: [
            { multipv: 1, score: "cp 25", pv: "e2e4 e7e5" },
            { multipv: 2, score: "cp -10", pv: "d2d4 d7d5" },
          ],
        };
      });

    const sf1 = new StockfishClient(factory, 1, {
      usePersistentCache: true,
      engineId: "sf-test-persist",
    });
    const evals1 = await sf1.analyzeGame(["e4", "e5"], 12);
    expect(evals1).toHaveLength(2);
    expect(goCalls).toBe(3); // START_FEN + after e4 + after e5
    sf1.destroy();

    // Second client must hit persistent cache with zero new worker searches
    const sf2 = new StockfishClient(factory, 2, {
      usePersistentCache: true,
      engineId: "sf-test-persist",
    });
    const progress: Array<[number, number]> = [];
    const evals2 = await sf2.analyzeGame(["e4", "e5"], 12, (cur, tot) => {
      progress.push([cur, tot]);
    });
    expect(evals2).toHaveLength(2);
    expect(goCalls).toBe(3);
    expect(evals2[0].best).toBe("e2e4");
    expect(evals2[0].secondEval).toBe(-10);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
    sf2.destroy();

    await clearStockfishEvalCache();
  });

  test("isCrossOriginIsolated reflects globalThis.crossOriginIsolated", () => {
    const g = globalThis as { crossOriginIsolated?: boolean };
    const prev = g.crossOriginIsolated;
    try {
      g.crossOriginIsolated = false;
      expect(isCrossOriginIsolated()).toBe(false);
      g.crossOriginIsolated = true;
      expect(isCrossOriginIsolated()).toBe(true);
    } finally {
      if (prev === undefined) {
        delete g.crossOriginIsolated;
      } else {
        g.crossOriginIsolated = prev;
      }
    }
  });
});
