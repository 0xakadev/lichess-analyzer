"use client";

import React from "react";
import { CheckCircle2, Cpu, Eye, Loader2, RotateCcw, Sparkles, X, XCircle } from "lucide-react";
import { BADGE_CONFIG, formatEvalScore } from "@/lib/format";
import type { AnalyzedMove } from "@/lib/types";
import { MoveBadge, SpecialChessBadge, patternToSpecialBadge } from "@/components/chess/MoveBadge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";

export function CoachPanel({
  move,
  hasAnalysis,
  retryState,
  onStartRetry,
  onCancelRetry,
  onShowBestLine,
  showingBestLine,
  onRunStockfish,
  onCancelStockfish,
  stockfishProgress,
  isTurningPoint = false,
  patternType = null,
}: {
  move: AnalyzedMove | null;
  hasAnalysis: boolean;
  retryState: "idle" | "waiting" | "correct" | "wrong";
  onStartRetry: () => void;
  onCancelRetry: () => void;
  onShowBestLine: () => void;
  showingBestLine: boolean;
  onRunStockfish: () => void;
  onCancelStockfish?: () => void;
  stockfishProgress: { current: number; total: number } | null;
  isTurningPoint?: boolean;
  patternType?: string | null;
}) {
  if (stockfishProgress) {
    const pct = Math.round((stockfishProgress.current / Math.max(1, stockfishProgress.total)) * 100);
    return (
      <div className="rounded-2xl border border-brand/35 bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-brand">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Running in-browser Stockfish WASM...
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <span className="tabular-nums text-muted-foreground font-mono">
              Ply {stockfishProgress.current}/{stockfishProgress.total} ({pct}%)
            </span>
            {onCancelStockfish && (
              <Button
                variant="outline"
                size="xs"
                onClick={onCancelStockfish}
                title="Cancel Stockfish analysis"
                className="h-5 px-1.5 border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-500/15"
              >
                <X className="w-3 h-3" />
                Cancel
              </Button>
            )}
          </div>
        </div>
        <Progress value={pct} />
      </div>
    );
  }

  if (!hasAnalysis) {
    return (
      <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="font-heading text-sm font-semibold flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-brand" />
            No Lichess Server Analysis Yet
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Run Stockfish in your browser and save the review to PostgreSQL.
          </p>
        </div>
        <Button variant="brand" onClick={onRunStockfish}>
          <Sparkles className="w-3.5 h-3.5" />
          Run Stockfish Review
        </Button>
      </div>
    );
  }

  if (!move) {
    return (
      <div className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] p-3 text-xs text-muted-foreground">
        Starting position. Use ← / → or click a move to review.
      </div>
    );
  }

  const isBad =
    move.classification === "inaccuracy" ||
    move.classification === "mistake" ||
    move.classification === "miss" ||
    move.classification === "blunder";
  const cfg = move.classification ? BADGE_CONFIG[move.classification] : null;

  return (
    <div
      className="rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] p-3 transition-colors"
      style={cfg ? { borderLeftWidth: 3, borderLeftColor: cfg.color } : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex-1 min-w-[200px]">
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <MoveBadge classification={move.classification} size="md" />
            {isTurningPoint && <SpecialChessBadge type="critical" size="sm" showLabel />}
            {patternType && (
              <SpecialChessBadge type={patternToSpecialBadge(patternType)} size="sm" />
            )}
            <span className="font-mono font-bold text-sm">
              {move.moveNumber}
              {move.color === "white" ? "." : "..."} {move.san}
            </span>
            <Badge variant="outline" className="font-mono tabular-nums">
              {formatEvalScore(move.evalAfterCp, move.mateAfter)}
            </Badge>
            {move.cpLoss !== null && move.cpLoss >= 20 && (
              <span className="text-[11px] text-red-600 dark:text-red-400 font-mono tabular-nums">
                -{(move.cpLoss / 100).toFixed(2)}
              </span>
            )}
          </div>

          {retryState === "waiting" ? (
            <p className="text-xs text-brand font-medium">
              Retry mode: play a better move on the board instead of {move.san}!
            </p>
          ) : retryState === "correct" ? (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Nailed it! {move.bestSan} is the best move.
            </p>
          ) : retryState === "wrong" ? (
            <p className="text-xs text-red-600 dark:text-red-400 font-medium flex items-center gap-1">
              <XCircle className="w-3.5 h-3.5" /> Not quite — try again or click Show Best.
            </p>
          ) : (
            <p className="text-xs text-foreground/90 leading-relaxed">{move.coachNote}</p>
          )}

          {move.variationMovesSan && move.variationMovesSan.length > 0 && isBad && retryState !== "waiting" && (
            <div className="mt-2 text-[11px] text-muted-foreground font-mono">
              Best line:{" "}
              <span className="text-emerald-600 dark:text-emerald-400">
                {move.variationMovesSan.slice(0, 6).join(" ")}
              </span>
            </div>
          )}
        </div>

        {isBad && move.bestUci && (
          <div className="flex items-center gap-1.5 shrink-0">
            {retryState === "waiting" || retryState === "wrong" ? (
              <Button variant="outline" size="sm" onClick={onCancelRetry}>
                Exit Retry
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={onStartRetry}>
                <RotateCcw className="w-3 h-3" />
                Retry Mistake
              </Button>
            )}
            <Button
              variant={showingBestLine ? "brand" : "outline"}
              size="sm"
              onClick={onShowBestLine}
            >
              <Eye className="w-3 h-3" />
              {showingBestLine ? "Hide Line" : "Show Best"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
