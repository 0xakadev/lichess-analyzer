"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { BarChart3, Cpu, Loader2, Play, RotateCcw, X } from "lucide-react";
import { formatEvalScore } from "@/lib/format";
import type { MoveNode } from "@/lib/moveTree";
import type { AnalyzedMove, MoveClassification } from "@/lib/types";
import { MoveBadge } from "@/components/chess/MoveBadge";
import { StockfishClient, type StockfishEvalEntry } from "@/components/review/StockfishRunner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

const EvalGraph = dynamic(
  () => import("@/components/charts/EvalGraph").then((m) => m.EvalGraph),
  { ssr: false, loading: () => <div className="h-[96px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);

function winPctFromEval(cp: number | null, mate: number | null): number {
  if (typeof mate === "number") {
    if (mate > 0) return 100;
    if (mate < 0) return 0;
    return 50;
  }
  const c = cp ?? 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.0032 * c)) - 1);
}

function moveAccuracyFromLoss(winLoss: number): number {
  if (winLoss <= 0) return 100;
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.085 * winLoss) - 3.1669));
}

function classifyByExpectedPoints(opts: {
  ply: number;
  winBefore: number;
  winAfter: number;
  winLoss: number;
  isBest: boolean;
  prevOppWinLoss: number;
  secondGap: number | null;
}): MoveClassification {
  const { ply, winBefore, winAfter, winLoss, isBest, prevOppWinLoss, secondGap } = opts;
  // Early standard opening moves with tiny eval loss -> Book
  if (ply < 6 && winLoss <= 4.0 && winAfter >= 38) return "book";
  // Great (!): only-move or punishing an opponent's major blunder
  if (
    ply >= 6 &&
    (isBest || winLoss <= 0.8) &&
    winBefore <= 90 &&
    ((secondGap !== null && secondGap >= 10) || (prevOppWinLoss >= 18 && winAfter >= 65))
  ) {
    return "great";
  }
  // Miss (x): failed to punish opponent blunder or threw a big advantage without losing outright
  if (
    !isBest &&
    prevOppWinLoss >= 15 &&
    winBefore >= 66 &&
    winAfter >= 38 &&
    winAfter <= 76 &&
    winLoss >= 12
  ) {
    return "miss";
  }
  // Overwhelmingly won / hopelessly lost dampening
  if (winAfter >= 86 || winBefore <= 9) {
    if (isBest || winLoss <= 0.15) return "best";
    if (winLoss <= 2.0) return "excellent";
    if (winLoss <= 5.0) return "good";
    return "inaccuracy";
  }
  if (winLoss > 20.0) return "blunder";
  if (winLoss > 10.0) return "mistake";
  if (winLoss > 5.0) return "inaccuracy";
  if (isBest || winLoss <= 0.15) return "best";
  if (winLoss <= 2.0) return "excellent";
  return "good";
}

function computeCaps2Accuracy(
  accs: number[],
  winPcts: Array<{ before: number; after: number }>
): number {
  if (accs.length === 0) return 0;
  let weightedMean: number;
  if (winPcts.length === accs.length && accs.length >= 2) {
    let wSum = 0;
    let totalW = 0;
    for (let i = 0; i < accs.length; i++) {
      const start = Math.max(0, i - 2);
      const end = Math.min(accs.length - 1, i + 2);
      const samples: number[] = [];
      for (let j = start; j <= end; j++) {
        samples.push(winPcts[j].before, winPcts[j].after);
      }
      const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
      const variance = samples.reduce((s, v) => s + (v - mean) * (v - mean), 0) / samples.length;
      const weight = Math.max(0.5, Math.min(12, Math.sqrt(variance)));
      wSum += accs[i] * weight;
      totalW += weight;
    }
    weightedMean = totalW > 0 ? wSum / totalW : accs.reduce((a, b) => a + b, 0) / accs.length;
  } else {
    weightedMean = accs.reduce((a, b) => a + b, 0) / accs.length;
  }
  const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(18, a), 0);
  return Math.round(Math.max(0, Math.min(100, weightedMean * 0.72 + harmonic * 0.28)) * 10) / 10;
}

function estimateRatingFromAccuracy(accuracy: number): number {
  // Chess.com-style Game Rating curve: 55% ~ 500, 70% ~ 1050, 80% ~ 1450, 90% ~ 1950, 95% ~ 2250
  const est = Math.round((400 + Math.pow(Math.max(0, accuracy - 40) / 60, 1.35) * 2150) / 50) * 50;
  return Math.max(400, Math.min(2800, est));
}

interface ReportMoveSummary {
  nodeId: string;
  ply: number;
  moveNumber: number;
  color: "white" | "black";
  san: string;
  uci: string;
  evalBeforeCp: number | null;
  evalAfterCp: number | null;
  mateBefore: number | null;
  mateAfter: number | null;
  winLoss: number;
  accuracy: number;
  classification: MoveClassification;
  bestUci: string | null;
  variation: string | null;
}

interface ComputedGameReport {
  signature: string;
  depth: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteGameRating: number;
  blackGameRating: number;
  moves: ReportMoveSummary[];
  whiteCounts: Record<MoveClassification, number>;
  blackCounts: Record<MoveClassification, number>;
  keyMoments: ReportMoveSummary[];
  graphMoves: AnalyzedMove[];
}

const REPORT_BADGES: MoveClassification[] = [
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

function emptyCounts(): Record<MoveClassification, number> {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    forced: 0,
    interesting: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

function buildReport(
  nodes: MoveNode[],
  entries: StockfishEvalEntry[],
  depth: number,
  signature: string
): ComputedGameReport {
  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();
  const whiteAccs: number[] = [];
  const blackAccs: number[] = [];
  const whiteWinPcts: Array<{ before: number; after: number }> = [];
  const blackWinPcts: Array<{ before: number; after: number }> = [];
  const moves: ReportMoveSummary[] = [];
  const graphMoves: AnalyzedMove[] = [];

  let prevCp: number | null = 18;
  let prevMate: number | null = null;
  let prevOppWinLoss = 0;

  const count = Math.min(nodes.length, entries.length);
  for (let i = 0; i < count; i++) {
    const node = nodes[i];
    const entry = entries[i];
    const san = node.san ?? "";
    const uci = node.uci ?? "";
    const color: "white" | "black" = node.color === "black" ? "black" : "white";
    const nextCp = typeof entry.eval === "number" ? entry.eval : null;
    const nextMate = typeof entry.mate === "number" ? entry.mate : null;

    const wBeforeWhite = winPctFromEval(prevCp, prevMate);
    const wAfterWhite = winPctFromEval(nextCp, nextMate);
    const moverWhite = color === "white";
    const wBefore = moverWhite ? wBeforeWhite : 100 - wBeforeWhite;
    const wAfter = moverWhite ? wAfterWhite : 100 - wAfterWhite;
    const winLoss = Math.max(0, wBefore - wAfter);
    const accuracy = moveAccuracyFromLoss(winLoss);
    const isBest = Boolean(entry.best && entry.best === uci);

    let secondGap: number | null = null;
    if (typeof entry.secondEval === "number" || typeof entry.secondMate === "number") {
      const wSecondWhite = winPctFromEval(entry.secondEval ?? null, entry.secondMate ?? null);
      const wSecond = moverWhite ? wSecondWhite : 100 - wSecondWhite;
      secondGap = Math.max(0, wBefore - wSecond);
    }

    const classification = classifyByExpectedPoints({
      ply: i,
      winBefore: wBefore,
      winAfter: wAfter,
      winLoss,
      isBest,
      prevOppWinLoss,
      secondGap,
    });
    prevOppWinLoss = winLoss;

    if (moverWhite) {
      whiteCounts[classification]++;
      if (classification !== "book") {
        whiteAccs.push(accuracy);
        whiteWinPcts.push({ before: wBefore, after: wAfter });
      }
    } else {
      blackCounts[classification]++;
      if (classification !== "book") {
        blackAccs.push(accuracy);
        blackWinPcts.push({ before: wBefore, after: wAfter });
      }
    }

    const summary: ReportMoveSummary = {
      nodeId: node.id,
      ply: i,
      moveNumber: node.moveNumber,
      color,
      san,
      uci,
      evalBeforeCp: prevCp,
      evalAfterCp: nextCp,
      mateBefore: prevMate,
      mateAfter: nextMate,
      winLoss: Math.round(winLoss * 10) / 10,
      accuracy: Math.round(accuracy * 10) / 10,
      classification,
      bestUci: entry.best ?? null,
      variation: entry.variation ?? null,
    };
    moves.push(summary);

    graphMoves.push({
      ply: i,
      moveNumber: node.moveNumber,
      color,
      san,
      uci,
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      fenBefore: node.fen,
      fenAfter: node.fen,
      phase: i < 16 ? "opening" : i < 50 ? "middlegame" : "endgame",
      clockRemainingSec: null,
      timeSpentSec: null,
      evalBeforeCp: prevCp,
      evalAfterCp: nextCp,
      mateBefore: prevMate,
      mateAfter: nextMate,
      winPctBefore: Math.round(wBefore * 10) / 10,
      winPctAfter: Math.round(wAfter * 10) / 10,
      winPctLoss: Math.round(winLoss * 10) / 10,
      cpLoss: null,
      accuracy: Math.round(accuracy * 10) / 10,
      classification,
      bestSan: entry.variation?.split(" ")[0] ?? entry.best ?? null,
      bestUci: entry.best ?? null,
      variation: entry.variation ?? null,
      variationMovesSan: entry.variation ? entry.variation.split(" ") : [],
      lichessJudgment: entry.judgment?.name ?? null,
      coachNote: entry.judgment?.comment ?? "",
      isUserMove: true,
      captured: null,
      piece: "p",
      isCheck: san.includes("+") || san.includes("#"),
      isCapture: san.includes("x"),
      materialWhite: 39,
      materialBlack: 39,
    });

    prevCp = nextCp;
    prevMate = nextMate;
  }

  const whiteAccuracy = computeCaps2Accuracy(whiteAccs, whiteWinPcts);
  const blackAccuracy = computeCaps2Accuracy(blackAccs, blackWinPcts);

  const keyMoments = moves
    .filter(
      (m) =>
        m.classification === "blunder" ||
        m.classification === "miss" ||
        m.classification === "mistake" ||
        m.classification === "inaccuracy"
    )
    .sort((a, b) => b.winLoss - a.winLoss)
    .slice(0, 12);

  return {
    signature,
    depth,
    whiteAccuracy,
    blackAccuracy,
    whiteGameRating: estimateRatingFromAccuracy(whiteAccuracy),
    blackGameRating: estimateRatingFromAccuracy(blackAccuracy),
    moves,
    whiteCounts,
    blackCounts,
    keyMoments,
    graphMoves,
  };
}

export function AnalysisGameReport({
  mainlineNodes,
  activeNodeId,
  onSelectNode,
}: {
  mainlineNodes: MoveNode[];
  activeNodeId: string;
  onSelectNode: (nodeId: string) => void;
}) {
  const [depth, setDepth] = useState<number>(12);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [report, setReport] = useState<ComputedGameReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sfRef = useRef<StockfishClient | null>(null);

  const signature = useMemo(
    () => mainlineNodes.map((n) => n.uci).join(" "),
    [mainlineNodes]
  );

  useEffect(() => {
    return () => {
      sfRef.current?.destroy();
      sfRef.current = null;
    };
  }, []);

  const quickStats = useMemo(() => {
    let whiteChecks = 0;
    let blackChecks = 0;
    let whiteCaptures = 0;
    let blackCaptures = 0;
    for (const n of mainlineNodes) {
      const san = n.san ?? "";
      const isCheck = san.includes("+") || san.includes("#");
      const isCapture = san.includes("x");
      if (n.color === "white") {
        if (isCheck) whiteChecks++;
        if (isCapture) whiteCaptures++;
      } else {
        if (isCheck) blackChecks++;
        if (isCapture) blackCaptures++;
      }
    }
    return {
      plies: mainlineNodes.length,
      fullMoves: Math.ceil(mainlineNodes.length / 2),
      whiteChecks,
      blackChecks,
      whiteCaptures,
      blackCaptures,
    };
  }, [mainlineNodes]);

  const activePly = useMemo(() => {
    const idx = mainlineNodes.findIndex((n) => n.id === activeNodeId);
    return idx >= 0 ? idx : -1;
  }, [mainlineNodes, activeNodeId]);

  const handleRunReport = async () => {
    if (mainlineNodes.length === 0 || running) return;
    setError(null);
    setRunning(true);
    setProgress({ current: 0, total: mainlineNodes.length });

    try {
      if (!sfRef.current) {
        sfRef.current = new StockfishClient();
      }
      const sanMoves = mainlineNodes.map((n) => n.san ?? "").filter(Boolean);
      const entries = await sfRef.current.analyzeGame(sanMoves, depth, (cur, tot) => {
        setProgress({ current: cur, total: tot });
      });
      if (entries.length > 0) {
        setReport(buildReport(mainlineNodes, entries, depth, signature));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to analyze game");
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const handleCancel = () => {
    sfRef.current?.cancel();
    setRunning(false);
    setProgress(null);
  };

  const isStale = Boolean(report && report.signature !== signature);

  if (mainlineNodes.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-muted-foreground space-y-2">
        <BarChart3 className="w-6 h-6 mx-auto opacity-45" />
        <p className="font-medium text-foreground/85">No moves to report yet</p>
        <p>Play moves on the board or load a PGN in the FEN / PGN tab to generate a full Game Report.</p>
      </div>
    );
  }

  return (
    <div className="p-3 overflow-y-auto flex-1 space-y-3 text-xs">
      {/* Action Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-border/70">
        <div className="min-w-0">
          <div className="font-semibold text-foreground flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>Game Report</span>
          </div>
          <div className="text-[11px] text-muted-foreground tabular-nums">
            {quickStats.fullMoves} moves ({quickStats.plies} plies)
            {isStale ? " · line changed" : ""}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            aria-label="Report depth"
            value={depth}
            disabled={running}
            onChange={(e) => setDepth(Number(e.target.value))}
            className="h-7 rounded-md bg-background border border-border px-1.5 text-[11px] font-mono text-foreground"
          >
            <option value={10}>d10 Fast</option>
            <option value={12}>d12 Std</option>
            <option value={14}>d14 Deep</option>
            <option value={16}>d16 Max</option>
          </select>

          {running ? (
            <Button variant="outline" size="xs" onClick={handleCancel} className="h-7 gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              Stop
              <X className="w-3 h-3" />
            </Button>
          ) : (
            <Button variant="brand" size="xs" onClick={() => void handleRunReport()} className="h-7 gap-1">
              {report ? <RotateCcw className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {report ? "Re-run" : "Run Report"}
            </Button>
          )}
        </div>
      </div>

      {/* Live Progress */}
      {running && progress && (
        <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">Analyzing mainline with Stockfish WASM...</span>
            <span className="font-mono font-semibold tabular-nums">
              {progress.current}/{progress.total}
            </span>
          </div>
          <Progress value={Math.round((progress.current / Math.max(1, progress.total)) * 100)} />
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Pre-analysis Quick Stats */}
      {!report && !running && (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-border bg-panel/60 dark:bg-[#282828] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">White</div>
            <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              Captures: <strong className="text-foreground">{quickStats.whiteCaptures}</strong> · Checks:{" "}
              <strong className="text-foreground">{quickStats.whiteChecks}</strong>
            </div>
          </div>
          <div className="rounded-lg border border-border bg-panel/60 dark:bg-[#282828] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Black</div>
            <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              Captures: <strong className="text-foreground">{quickStats.blackCaptures}</strong> · Checks:{" "}
              <strong className="text-foreground">{quickStats.blackChecks}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Computed Full Game Report */}
      {report && (
        <>
          {/* Accuracy Comparison */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-border bg-panel/70 dark:bg-[#282828] p-2.5 text-center">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                White Accuracy
              </div>
              <div
                className={cn(
                  "text-xl font-bold tabular-nums mt-0.5",
                  report.whiteAccuracy >= 80
                    ? "text-emerald-600 dark:text-emerald-400"
                    : report.whiteAccuracy >= 65
                      ? "text-primary"
                      : "text-red-600 dark:text-red-400"
                )}
              >
                {report.whiteAccuracy}%
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                Est. Rating <strong className="text-foreground">{report.whiteGameRating}</strong>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-panel/70 dark:bg-[#282828] p-2.5 text-center">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                Black Accuracy
              </div>
              <div
                className={cn(
                  "text-xl font-bold tabular-nums mt-0.5",
                  report.blackAccuracy >= 80
                    ? "text-emerald-600 dark:text-emerald-400"
                    : report.blackAccuracy >= 65
                      ? "text-primary"
                      : "text-red-600 dark:text-red-400"
                )}
              >
                {report.blackAccuracy}%
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                Est. Rating <strong className="text-foreground">{report.blackGameRating}</strong>
              </div>
            </div>
          </div>

          {/* Interactive Eval Graph */}
          <div className="rounded-lg border border-border bg-card p-2">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1 px-1">
              Evaluation Timeline (click to jump)
            </div>
            <EvalGraph
              moves={report.graphMoves}
              activePly={activePly}
              height={92}
              onSelectPly={(ply) => {
                const target = report.moves[ply];
                if (target) onSelectNode(target.nodeId);
              }}
            />
          </div>

          {/* Move Classification Breakdown */}
          <div className="rounded-lg border border-border overflow-hidden">
            <div className="grid grid-cols-[1fr_48px_48px] bg-muted/40 px-2.5 py-1.5 text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">
              <span>Classification</span>
              <span className="text-center">White</span>
              <span className="text-center">Black</span>
            </div>
            <div className="divide-y divide-border/50">
              {REPORT_BADGES.map((cls) => (
                <div key={cls} className="grid grid-cols-[1fr_48px_48px] items-center px-2.5 py-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <MoveBadge classification={cls} size="xs" showLabel />
                  </div>
                  <span className="text-center font-mono tabular-nums font-semibold">
                    {report.whiteCounts[cls]}
                  </span>
                  <span className="text-center font-mono tabular-nums font-semibold">
                    {report.blackCounts[cls]}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Key Moments */}
          {report.keyMoments.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                Key Mistakes & Turning Points
              </div>
              <div className="divide-y divide-border/50 rounded-lg border border-border overflow-hidden">
                {report.keyMoments.map((m) => (
                  <button
                    key={m.nodeId}
                    type="button"
                    onClick={() => onSelectNode(m.nodeId)}
                    className={cn(
                      "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors cursor-pointer",
                      m.nodeId === activeNodeId ? "bg-primary/15" : "hover:bg-muted/40"
                    )}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <MoveBadge classification={m.classification} size="xs" showLabel={false} />
                      <span className="font-mono font-semibold text-foreground shrink-0">
                        {m.moveNumber}
                        {m.color === "white" ? "." : "..."} {m.san}
                      </span>
                      {m.variation && (
                        <span className="text-[11px] text-muted-foreground truncate">
                          Best: <span className="font-mono text-emerald-600 dark:text-emerald-400">{m.variation.split(" ")[0]}</span>
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                      {formatEvalScore(m.evalAfterCp, m.mateAfter)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
