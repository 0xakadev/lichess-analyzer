"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Chess, type Square } from "chess.js";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Flame,
  Lightbulb,
  RotateCcw,
  SkipForward,
  Sparkles,
  Target,
  Trophy,
  XCircle,
} from "lucide-react";
import { playChessSound } from "@/lib/chessAudio";
import { useSettings } from "@/lib/context";
import { formatEvalScore, speedLabel } from "@/lib/format";
import type { PatternEventItem } from "@/lib/types";
import { ChessBoard, type BoardArrow } from "@/components/chess/ChessBoard";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { SpecialChessBadge, patternToSpecialBadge } from "@/components/chess/MoveBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface PuzzleDrillItem extends PatternEventItem {
  quality_score?: number;
  puzzle_rating?: number;
  difficulty?: "easy" | "medium" | "hard" | "master";
  difficulty_label?: "Easy" | "Medium" | "Hard" | "Master";
  expected_points_loss?: number;
  motifs?: string[];
  variation_uci?: string[];
  variation_san?: string[];
  is_multi_move?: boolean;
  time_pressure?: boolean;
  mate_before?: number | null;
  prev_move?: { from: string; to: string; san: string; uci: string } | null;
}

export interface MotifCount {
  motif: string;
  label: string;
  count: number;
}

const PIECE_DISPLAY_NAMES: Record<string, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

const MOTIF_LABEL_FALLBACK: Record<string, string> = {
  missed_mate: "Mate",
  missed_back_rank: "Back Rank",
  missed_fork: "Fork",
  missed_pin: "Pin",
  missed_skewer: "Skewer",
  missed_pin_skewer: "Pin / Skewer",
  missed_discovered_attack: "Discovered Attack",
  trapped_piece: "Trapped Piece",
  missed_hanging_capture: "Free Capture",
  missed_promotion: "Promotion",
  missed_simplification: "Simplification",
  hanging_piece: "Hanging Piece",
  back_rank_vuln: "Back-Rank Defense",
  king_safety: "King Safety",
  bad_trade_blunder: "Trade Precision",
  greedy_pawn_grab: "Poisoned Pawn",
  endgame_error: "Endgame",
  time_trouble_blunder: "Time Trouble",
  missed_threat: "Missed Threat",
};

function difficultyClass(diff?: string): string {
  switch (diff) {
    case "easy":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
    case "medium":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";
    case "hard":
      return "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30";
    case "master":
      return "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30";
    default:
      return "bg-secondary text-muted-foreground border-border";
  }
}

function getSolutionUcis(puzzle: PuzzleDrillItem): string[] {
  if (puzzle.variation_uci && puzzle.variation_uci.length > 0) {
    return puzzle.variation_uci;
  }
  if (puzzle.best_uci && puzzle.best_uci.length >= 4) {
    return [puzzle.best_uci];
  }
  return [];
}

function getSolutionSans(puzzle: PuzzleDrillItem): string[] {
  if (puzzle.variation_san && puzzle.variation_san.length > 0) {
    return puzzle.variation_san;
  }
  if (puzzle.best_san) {
    return [puzzle.best_san];
  }
  return [];
}

function normalizeUciMatch(a: string, b: string): boolean {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la === lb) return true;
  if (la.length === 4 && lb.length === 4) return la === lb;
  if (la.length >= 5 && lb.length >= 5) return la.slice(0, 5) === lb.slice(0, 5);
  return la.slice(0, 4) === lb.slice(0, 4);
}

export function PuzzleBoardTrainer({
  puzzles,
  motifCounts = [],
  initialMotif = "all",
  filteredOutHopelessCount = 0,
}: {
  puzzles: PuzzleDrillItem[];
  motifCounts?: MotifCount[];
  initialMotif?: string;
  filteredOutHopelessCount?: number;
}) {
  const { settings } = useSettings();
  const [selectedMotif, setSelectedMotif] = useState<string>(initialMotif || "all");
  const [puzzleIdx, setPuzzleIdx] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);
  const [status, setStatus] = useState<"solving" | "replying" | "wrong" | "solved" | "revealed">("solving");
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [currentFen, setCurrentFen] = useState<string>("");
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [wrongArrow, setWrongArrow] = useState<BoardArrow | null>(null);
  const [bestBadgeSq, setBestBadgeSq] = useState<string | null>(null);
  const [playedSans, setPlayedSans] = useState<string[]>([]);
  const [showAllMotifs, setShowAllMotifs] = useState(false);

  // Session metrics
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [solvedCount, setSolvedCount] = useState(0);
  const [firstTryCount, setFirstTryCount] = useState(0);
  const [attemptedCount, setAttemptedCount] = useState(0);
  const [outcomeByPuzzleKey, setOutcomeByPuzzleKey] = useState<Record<string, "solved" | "missed">>({});

  const replyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrongFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const filteredPuzzles = useMemo(() => {
    if (selectedMotif === "all") return puzzles;
    return puzzles.filter((p) => {
      if (p.motifs && p.motifs.includes(selectedMotif)) return true;
      return p.pattern_type === selectedMotif;
    });
  }, [puzzles, selectedMotif]);

  const safeIdx = filteredPuzzles.length > 0 ? puzzleIdx % filteredPuzzles.length : 0;
  const activePuzzle = filteredPuzzles[safeIdx] ?? null;
  const puzzleKey = activePuzzle ? `${activePuzzle.game_id}:${activePuzzle.ply}:${activePuzzle.pattern_type}` : "";

  const solutionUcis = useMemo(() => (activePuzzle ? getSolutionUcis(activePuzzle) : []), [activePuzzle]);
  const solutionSans = useMemo(() => (activePuzzle ? getSolutionSans(activePuzzle) : []), [activePuzzle]);
  const expectedUci = solutionUcis[stepIdx] ?? activePuzzle?.best_uci ?? "";
  const playerMovesTotal = Math.max(1, Math.ceil(solutionUcis.length / 2));
  const currentPlayerMoveNum = Math.min(playerMovesTotal, Math.floor(stepIdx / 2) + 1);

  const clearTimers = useCallback(() => {
    if (replyTimerRef.current) {
      clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    if (wrongFlashRef.current) {
      clearTimeout(wrongFlashRef.current);
      wrongFlashRef.current = null;
    }
  }, []);

  const loadPuzzle = useCallback(
    (p: PuzzleDrillItem | null) => {
      clearTimers();
      if (!p) {
        setCurrentFen("");
        setLastMove(null);
        return;
      }
      setCurrentFen(p.fen_before);
      setStepIdx(0);
      setStatus("solving");
      setHintLevel(0);
      setWrongArrow(null);
      setBestBadgeSq(null);
      setPlayedSans([]);
      setLastMove(p.prev_move ? [p.prev_move.from, p.prev_move.to] : null);
    },
    [clearTimers]
  );

  useEffect(() => {
    loadPuzzle(activePuzzle);
    return clearTimers;
  }, [activePuzzle, loadPuzzle, clearTimers]);

  // Sync motif filter if parent changes initialMotif
  useEffect(() => {
    if (initialMotif && initialMotif !== selectedMotif) {
      setSelectedMotif(initialMotif);
      setPuzzleIdx(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMotif]);

  const recordOutcome = useCallback(
    (key: string, solved: boolean) => {
      setOutcomeByPuzzleKey((prev) => {
        if (prev[key]) return prev;
        setAttemptedCount((a) => a + 1);
        if (solved) {
          setFirstTryCount((f) => f + 1);
          setSolvedCount((s) => s + 1);
          setStreak((cur) => {
            const next = cur + 1;
            setBestStreak((b) => Math.max(b, next));
            return next;
          });
        } else {
          setStreak(0);
        }
        return { ...prev, [key]: solved ? "solved" : "missed" };
      });
    },
    []
  );

  const handleSelectMotif = (motif: string) => {
    setSelectedMotif(motif);
    setPuzzleIdx(0);
  };

  const handleNext = useCallback(() => {
    if (filteredPuzzles.length === 0) return;
    setPuzzleIdx((idx) => (idx + 1) % filteredPuzzles.length);
  }, [filteredPuzzles.length]);

  const handlePrev = useCallback(() => {
    if (filteredPuzzles.length === 0) return;
    setPuzzleIdx((idx) => (idx - 1 + filteredPuzzles.length) % filteredPuzzles.length);
  }, [filteredPuzzles.length]);

  const handleRetry = useCallback(() => {
    loadPuzzle(activePuzzle);
  }, [activePuzzle, loadPuzzle]);

  const handleHint = useCallback(() => {
    if (status === "solved" || status === "revealed" || status === "replying") return;
    setWrongArrow(null);
    setHintLevel((lvl) => (lvl < 2 ? ((lvl + 1) as 1 | 2) : 2));
  }, [status]);

  const handleReveal = useCallback(() => {
    if (!activePuzzle || status === "solved" || status === "revealed") return;
    clearTimers();
    setWrongArrow(null);
    setStatus("revealed");
    recordOutcome(puzzleKey, false);
  }, [activePuzzle, clearTimers, puzzleKey, recordOutcome, status]);

  const handleMove = useCallback(
    (from: string, to: string, san: string, uci: string, fenAfter: string) => {
      if (!activePuzzle) return;
      if (status === "solved" || status === "revealed" || status === "replying") return;

      const soundOpts = { enabled: settings.soundEnabled, volume: settings.soundVolume };
      const targetUci = solutionUcis[stepIdx] ?? activePuzzle.best_uci;
      const isMateMove = san.endsWith("#");
      const matchesExpected =
        isMateMove ||
        normalizeUciMatch(uci, targetUci) ||
        (stepIdx === 0 && activePuzzle.best_san && san === activePuzzle.best_san);

      if (!matchesExpected) {
        playChessSound("wrong", soundOpts);
        setStatus("wrong");
        setWrongArrow({ orig: from, dest: to, brush: "red" });
        setBestBadgeSq(null);
        recordOutcome(puzzleKey, false);
        if (wrongFlashRef.current) clearTimeout(wrongFlashRef.current);
        wrongFlashRef.current = setTimeout(() => {
          setWrongArrow(null);
        }, 1600);
        return;
      }

      // Correct move!
      setWrongArrow(null);
      setHintLevel(0);
      setCurrentFen(fenAfter);
      setLastMove([from, to]);
      setBestBadgeSq(to);
      setPlayedSans((prev) => [...prev, san]);

      const nextOpponentStep = stepIdx + 1;
      const hasOpponentReply = !isMateMove && nextOpponentStep < solutionUcis.length;

      if (!hasOpponentReply) {
        playChessSound(isMateMove ? "checkmate" : "correct", soundOpts);
        setStatus("solved");
        if (!outcomeByPuzzleKey[puzzleKey]) {
          recordOutcome(puzzleKey, true);
        } else if (outcomeByPuzzleKey[puzzleKey] === "missed") {
          setSolvedCount((s) => s + 1);
        }
        return;
      }

      // Play opponent's reply along variation line
      const oppUci = solutionUcis[nextOpponentStep];
      playChessSound("correct", soundOpts);
      setStatus("replying");

      replyTimerRef.current = setTimeout(() => {
        try {
          const chess = new Chess(fenAfter);
          const oppMove = chess.move({
            from: oppUci.slice(0, 2),
            to: oppUci.slice(2, 4),
            promotion: oppUci.length > 4 ? oppUci[4] : undefined,
          });
          if (oppMove) {
            playChessSound(oppMove.captured ? "capture" : "move", soundOpts);
            setCurrentFen(chess.fen());
            setLastMove([oppMove.from, oppMove.to]);
            setBestBadgeSq(null);
            setPlayedSans((prev) => [...prev, oppMove.san]);
            const nextPlayerStep = nextOpponentStep + 1;
            if (nextPlayerStep >= solutionUcis.length || chess.isGameOver()) {
              setStatus("solved");
              if (!outcomeByPuzzleKey[puzzleKey]) {
                recordOutcome(puzzleKey, true);
              } else if (outcomeByPuzzleKey[puzzleKey] === "missed") {
                setSolvedCount((s) => s + 1);
              }
            } else {
              setStepIdx(nextPlayerStep);
              setStatus("solving");
            }
            return;
          }
        } catch {
          // If variation reply is somehow unplayable, finish cleanly as solved
        }
        setStatus("solved");
        if (!outcomeByPuzzleKey[puzzleKey]) {
          recordOutcome(puzzleKey, true);
        }
      }, 460);
    },
    [
      activePuzzle,
      outcomeByPuzzleKey,
      puzzleKey,
      recordOutcome,
      settings.soundEnabled,
      settings.soundVolume,
      solutionUcis,
      status,
      stepIdx,
    ]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      } else if (e.key.toLowerCase() === "h") {
        handleHint();
      } else if (e.key.toLowerCase() === "r") {
        handleRetry();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleHint, handleNext, handlePrev, handleRetry]);

  // Build progressive arrows
  const arrows: BoardArrow[] = [];
  if (activePuzzle && expectedUci.length >= 4) {
    if (wrongArrow) arrows.push(wrongArrow);
    if (hintLevel >= 1 && (status === "solving" || status === "wrong")) {
      arrows.push({
        orig: expectedUci.slice(0, 2),
        dest: expectedUci.slice(0, 2),
        brush: "yellow",
      });
    }
    if (hintLevel >= 2 && (status === "solving" || status === "wrong")) {
      arrows.push({
        orig: expectedUci.slice(0, 2),
        dest: expectedUci.slice(2, 4),
        brush: "paleGreen",
      });
    }
    if (status === "revealed") {
      arrows.push({
        orig: expectedUci.slice(0, 2),
        dest: expectedUci.slice(2, 4),
        brush: "green",
      });
    }
  }

  // Build hint idea text
  const hintIdeaText = useMemo(() => {
    if (!activePuzzle || !currentFen || expectedUci.length < 4) return null;
    try {
      const chess = new Chess(currentFen);
      const p = chess.get(expectedUci.slice(0, 2) as Square);
      const pieceName = p ? PIECE_DISPLAY_NAMES[p.type] ?? "piece" : "piece";
      const fromSq = expectedUci.slice(0, 2);
      if (hintLevel === 1) {
        return `Look at your ${pieceName} on ${fromSq}.`;
      }
      const motifLabel = MOTIF_LABEL_FALLBACK[activePuzzle.pattern_type] ?? activePuzzle.label ?? "best move";
      return `Move your ${pieceName} from ${fromSq} (${motifLabel}).`;
    } catch {
      return null;
    }
  }, [activePuzzle, currentFen, expectedUci, hintLevel]);

  const accuracyPct = attemptedCount > 0 ? Math.round((firstTryCount / attemptedCount) * 100) : null;
  const visibleMotifs = showAllMotifs ? motifCounts : motifCounts.slice(0, 8);

  if (puzzles.length === 0) {
    return (
      <Card className="p-8 text-center text-sm text-muted-foreground">
        Not enough instructive tactical positions yet. Sync more games or analyze games with Stockfish to build your personal puzzle deck.
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {/* Live trainer scoreboard + motif filter strip */}
      <div className="rounded-lg border border-border bg-card p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="inline-flex items-center gap-1.5 font-semibold">
              <Flame className={cn("w-4 h-4", streak > 0 ? "text-amber-500" : "text-muted-foreground")} />
              <span className="tabular-nums">
                Streak: <strong className={streak > 0 ? "text-amber-600 dark:text-amber-400" : ""}>{streak}</strong>
              </span>
              {bestStreak > 0 && (
                <span className="text-[11px] text-muted-foreground tabular-nums">(Best {bestStreak})</span>
              )}
            </div>
            <div className="h-3.5 w-px bg-border" />
            <div className="inline-flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-emerald-500" />
              <span className="tabular-nums">
                Solved: <strong className="text-emerald-600 dark:text-emerald-400">{solvedCount}</strong>
              </span>
            </div>
            <div className="h-3.5 w-px bg-border" />
            <div className="inline-flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-brand" />
              <span className="tabular-nums">
                Accuracy: <strong>{accuracyPct !== null ? `${accuracyPct}%` : "—"}</strong>
                {attemptedCount > 0 && (
                  <span className="text-[11px] text-muted-foreground ml-1">
                    ({firstTryCount}/{attemptedCount} 1st try)
                  </span>
                )}
              </span>
            </div>
          </div>

          {filteredOutHopelessCount > 0 && (
            <span className="text-[11px] text-muted-foreground">
              Filtered out {filteredOutHopelessCount} already-lost ({`≤ −5.0`}) position{filteredOutHopelessCount === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {/* Motif filter chips */}
        {motifCounts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/70">
            <button
              type="button"
              onClick={() => handleSelectMotif("all")}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer",
                selectedMotif === "all"
                  ? "bg-brand text-brand-foreground border-brand"
                  : "bg-secondary/60 text-muted-foreground border-border hover:text-foreground"
              )}
            >
              All Motifs ({puzzles.length})
            </button>
            {visibleMotifs.map((m) => (
              <button
                key={m.motif}
                type="button"
                onClick={() => handleSelectMotif(m.motif)}
                className={cn(
                  "px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer",
                  selectedMotif === m.motif
                    ? "bg-brand text-brand-foreground border-brand"
                    : "bg-secondary/60 text-muted-foreground border-border hover:text-foreground"
                )}
              >
                {m.label} <span className="opacity-70 tabular-nums">({m.count})</span>
              </button>
            ))}
            {motifCounts.length > 8 && (
              <button
                type="button"
                onClick={() => setShowAllMotifs((s) => !s)}
                className="px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground underline cursor-pointer"
              >
                {showAllMotifs ? "Less" : `+${motifCounts.length - 8} more`}
              </button>
            )}
          </div>
        )}
      </div>

      {!activePuzzle ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No puzzles match this motif filter. Select &ldquo;All Motifs&rdquo; to continue training.
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,560px)_1fr] gap-4 items-start">
          {/* Interactive Board */}
          <div className="space-y-2">
            <ChessBoard
              fen={currentFen || activePuzzle.fen_before}
              orientation={activePuzzle.user_color}
              lastMove={lastMove}
              arrows={arrows}
              promotionPicker
              badge={bestBadgeSq ? { square: bestBadgeSq, classification: "best" } : null}
              interactive={status === "solving" || status === "wrong"}
              onMove={handleMove}
            />
            <div className="flex items-center justify-between text-[11px] text-muted-foreground px-1">
              <span>
                Playing as <strong className="capitalize text-foreground">{activePuzzle.user_color}</strong>
                {activePuzzle.prev_move && stepIdx === 0 && (
                  <>
                    {" · "}Opponent played{" "}
                    <strong className="font-mono text-foreground">{activePuzzle.prev_move.san}</strong>
                  </>
                )}
              </span>
              <span className="hidden sm:inline font-mono text-[10px]">
                Keys: ←/→ nav · H hint · R retry
              </span>
            </div>
          </div>

          {/* Right Coaching & Controls Panel */}
          <Card>
            <CardContent className="p-4 sm:p-5 space-y-4">
              {/* Top header row */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <Target className="w-4 h-4 text-brand" />
                  <span className="font-heading font-bold text-sm">
                    Puzzle {safeIdx + 1} of {filteredPuzzles.length}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {activePuzzle.difficulty_label && (
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                        difficultyClass(activePuzzle.difficulty)
                      )}
                    >
                      {activePuzzle.difficulty_label}
                      {activePuzzle.puzzle_rating ? ` · ${activePuzzle.puzzle_rating}` : ""}
                    </span>
                  )}
                  {typeof activePuzzle.quality_score === "number" && (
                    <Badge variant="outline" className="text-[10px] tabular-nums py-0.5">
                      Q{activePuzzle.quality_score}
                    </Badge>
                  )}
                </div>
              </div>

              {/* Motif & Game context */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <SpecialChessBadge
                    type={patternToSpecialBadge(activePuzzle.pattern_type)}
                    size="sm"
                    showLabel={false}
                  />
                  <Badge variant="brand" className="uppercase tracking-wider text-[10px]">
                    {MOTIF_LABEL_FALLBACK[activePuzzle.pattern_type] ?? activePuzzle.label ?? activePuzzle.pattern_type}
                  </Badge>
                  {activePuzzle.is_multi_move && (
                    <Badge variant="outline" className="text-[10px]">
                      {playerMovesTotal} moves to find
                    </Badge>
                  )}
                  {activePuzzle.mate_before !== null && activePuzzle.mate_before !== undefined && activePuzzle.mate_before > 0 && (
                    <Badge variant="outline" className="text-[10px] text-emerald-600 dark:text-emerald-400 border-emerald-500/40">
                      Mate in {activePuzzle.mate_before}
                    </Badge>
                  )}
                  {activePuzzle.time_pressure && (
                    <Badge variant="outline" className="text-[10px] text-amber-600 dark:text-amber-400 border-amber-500/40 inline-flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5" /> Time pressure
                    </Badge>
                  )}
                </div>

                <h2 className="font-heading text-base font-bold pt-1">
                  Find the winning move for <span className="capitalize">{activePuzzle.user_color}</span>
                  {activePuzzle.is_multi_move && status !== "solved" && status !== "revealed" && (
                    <span className="text-xs font-normal text-muted-foreground ml-2">
                      (Move {currentPlayerMoveNum}/{playerMovesTotal})
                    </span>
                  )}
                </h2>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <TimeControlIcon speed={activePuzzle.speed} size={13} />
                    {speedLabel(activePuzzle.speed)}
                  </span>
                  <span>vs <strong className="text-foreground">{activePuzzle.opponent_name ?? "Opponent"}</strong></span>
                  {activePuzzle.opening_name && <span className="truncate max-w-[220px]">· {activePuzzle.opening_name}</span>}
                  <span>· Move {Math.floor(activePuzzle.ply / 2) + 1}</span>
                </div>

                {/* Extra motif pills */}
                {activePuzzle.motifs && activePuzzle.motifs.length > 1 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {activePuzzle.motifs
                      .filter((m) => m !== activePuzzle.pattern_type && m !== "missed_pin_skewer")
                      .slice(0, 4)
                      .map((m) => (
                        <span
                          key={m}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground border border-border/70"
                        >
                          {MOTIF_LABEL_FALLBACK[m] ?? m}
                        </span>
                      ))}
                  </div>
                )}
              </div>

              {/* Status Banner */}
              {status === "solving" && (
                <div className="rounded-lg bg-muted/50 border border-border p-3 text-xs text-muted-foreground space-y-1">
                  {stepIdx === 0 ? (
                    <p>
                      In the game, you played{" "}
                      <strong className="font-mono text-red-600 dark:text-red-400">{activePuzzle.played_san}</strong>
                      {typeof activePuzzle.expected_points_loss === "number" ? (
                        <> (swing: <strong>−{activePuzzle.expected_points_loss.toFixed(2)} EP</strong> / {(activePuzzle.cp_loss / 100).toFixed(1)} pawns)</>
                      ) : (
                        <> (−{(activePuzzle.cp_loss / 100).toFixed(1)} pawns)</>
                      )}
                      . Play the best move on the board!
                    </p>
                  ) : (
                    <p className="text-emerald-700 dark:text-emerald-300 font-medium">
                      Good move! Now find the follow-up continuation.
                    </p>
                  )}
                  {hintLevel > 0 && hintIdeaText && (
                    <p className="text-amber-700 dark:text-amber-300 flex items-center gap-1.5 pt-1">
                      <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                      {hintIdeaText}
                    </p>
                  )}
                </div>
              )}

              {status === "replying" && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2 font-medium">
                  <Sparkles className="w-4 h-4 shrink-0 animate-pulse" />
                  Correct! Playing opponent&apos;s reply…
                </div>
              )}

              {status === "wrong" && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/40 p-3 text-xs text-red-600 dark:text-red-400 space-y-1">
                  <div className="flex items-center gap-2 font-semibold">
                    <XCircle className="w-4 h-4 shrink-0" />
                    Not the best move — try again!
                  </div>
                  {hintLevel > 0 && hintIdeaText && (
                    <p className="text-amber-700 dark:text-amber-300 flex items-center gap-1.5 pt-0.5">
                      <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                      {hintIdeaText}
                    </p>
                  )}
                </div>
              )}

              {(status === "solved" || status === "revealed") && (
                <div
                  className={cn(
                    "rounded-lg border p-3.5 text-xs space-y-2",
                    status === "solved"
                      ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-800 dark:text-emerald-200"
                      : "bg-muted/60 border-border text-foreground"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold flex items-center gap-1.5 text-sm">
                      {status === "solved" ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                          Puzzle Solved!
                        </>
                      ) : (
                        <>
                          <Eye className="w-4 h-4 text-muted-foreground" />
                          Solution: <span className="font-mono">{activePuzzle.best_san}</span>
                        </>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                      {formatEvalScore(activePuzzle.eval_before_cp, null)} vs {formatEvalScore(activePuzzle.eval_after_cp, null)}
                    </span>
                  </div>

                  <p className="leading-relaxed opacity-90">{activePuzzle.explanation}</p>

                  {solutionSans.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-1">
                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground mr-1 font-semibold">
                        Line:
                      </span>
                      {solutionSans.map((tok, i) => (
                        <span
                          key={`${tok}-${i}`}
                          className={cn(
                            "font-mono text-[11px] px-1.5 py-0.5 rounded border",
                            i % 2 === 0
                              ? "bg-card border-emerald-500/30 font-semibold text-foreground"
                              : "bg-secondary/60 border-border text-muted-foreground"
                          )}
                        >
                          {i % 2 === 0 ? `${Math.floor(activePuzzle.ply / 2) + 1 + Math.floor(i / 2)}. ` : ""}
                          {tok}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Played moves progress */}
              {playedSans.length > 0 && status !== "solved" && status !== "revealed" && (
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="text-muted-foreground mr-1">Played:</span>
                  {playedSans.map((tok, i) => (
                    <span key={`${tok}-${i}`} className="font-mono px-1.5 py-0.5 rounded bg-secondary border border-border">
                      {tok}
                    </span>
                  ))}
                </div>
              )}

              {/* Action Controls */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {status !== "solved" && status !== "revealed" && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={hintLevel >= 2 || status === "replying"}
                      onClick={handleHint}
                    >
                      <Lightbulb className="w-3.5 h-3.5" />
                      {hintLevel === 0 ? "Hint (Piece)" : hintLevel === 1 ? "Hint (Idea)" : "Hint Shown"}
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleReveal} disabled={status === "replying"}>
                      <Eye className="w-3.5 h-3.5" />
                      Solution
                    </Button>
                  </>
                )}

                <Button variant="outline" size="sm" onClick={handleRetry}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry
                </Button>

                <div className="flex items-center gap-1.5 ml-auto">
                  <Button variant="outline" size="sm" onClick={handlePrev} title="Previous puzzle">
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </Button>
                  <Button variant="brand" size="sm" onClick={handleNext}>
                    Next Puzzle <SkipForward className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>

              {/* Footer link */}
              <div className="flex items-center justify-between pt-2 border-t border-border text-[11px] text-muted-foreground">
                <span>
                  Played <span className="font-mono text-red-600 dark:text-red-400">{activePuzzle.played_san}</span>{" "}
                  instead of <span className="font-mono text-emerald-600 dark:text-emerald-400">{status === "solved" || status === "revealed" ? activePuzzle.best_san : "??"}</span>
                </span>
                <Link
                  href={`/games/${activePuzzle.game_id}?ply=${activePuzzle.ply}`}
                  className="text-foreground hover:underline inline-flex items-center gap-1 font-medium"
                >
                  Open Game Review <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
