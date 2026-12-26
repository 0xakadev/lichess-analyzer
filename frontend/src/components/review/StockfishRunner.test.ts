import { describe, expect, test } from "bun:test";
import { StockfishClient, type WorkerLike } from "./StockfishRunner";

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
});
