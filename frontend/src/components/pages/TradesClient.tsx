"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import {
  ArrowLeftRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Flame,
  GraduationCap,
  HelpCircle,
  Lightbulb,
  RotateCcw,
  Scale,
  Sparkles,
  XCircle,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { playMoveAudio } from "@/lib/chessAudio";
import {
  buildTradeLesson,
  buildTradePrinciplesScorecard,
  buildTradeQuizPool,
  normalizeMoveUci,
} from "@/lib/chessCoachTeaching";
import { useFilters, useSettings } from "@/lib/context";
import { formatEvalScore, speedLabel } from "@/lib/format";
import type { GlobalFilters, TradeEventItem } from "@/lib/types";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { FilterBar } from "@/components/layout/FilterBar";
import { ChessBoard, type BoardArrow } from "@/components/chess/ChessBoard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { cn } from "@/lib/utils";

const TradeDeltaChart = dynamic(
  () => import("@/components/charts/AnalyticsBarCharts").then((m) => m.TradeDeltaChart),
  { ssr: false, loading: () => <div className="h-[220px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);

export interface TradesResponse {
  scorecard: {
    total: number;
    userInitiated: number;
    good: number;
    neutral: number;
    bad: number;
    blunder: number;
    missedSimplifications: number;
    avgDeltaCp: number;
    avgUserDeltaCp: number;
  };
  byType: {
    trade_type: string;
    label: string;
    count: number;
    userInitiated: number;
    good: number;
    neutral: number;
    bad: number;
    winRate: number;
    avgDeltaCp: number;
  }[];
  matrix: {
    material_context: string;
    initiator: string;
    count: number;
    avgDeltaCp: number;
    badRate: number;
    goodRate: number;
    winRate: number;
  }[];
  insights: string[];
  events: TradeEventItem[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

type CoachMode = "walkthrough" | "quiz";
type QuizBoardStatus = "idle" | "correct" | "wrong" | "revealed";

export function TradesClient({
  initialData,
  initialUsername,
  initialFilters,
  initialType = "all",
  initialQuality = "bad_or_blunder",
}: {
  initialData: TradesResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
  initialType?: string;
  initialQuality?: string;
}) {
  const { username, filters, refreshTick } = useFilters();
  const { settings } = useSettings();
  const [type, setType] = useState(initialType);
  const [quality, setQuality] = useState(initialQuality);
  const [initiator, setInitiator] = useState("all");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<TradeEventItem | null>(initialData?.events?.[0] ?? null);

  // 3-step visual walkthrough state
  const [coachMode, setCoachMode] = useState<CoachMode>("walkthrough");
  const [stepIdx, setStepIdx] = useState<0 | 1 | 2>(0);

  // Quiz mode state
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizDecisionPicked, setQuizDecisionPicked] = useState<"trade" | "avoid_trade" | null>(null);
  const [quizBoardStatus, setQuizBoardStatus] = useState<QuizBoardStatus>("idle");
  const [quizBoardFen, setQuizBoardFen] = useState<string | null>(null);
  const [quizHintShown, setQuizHintShown] = useState(false);
  const [quizLastPlayed, setQuizLastPlayed] = useState<string | null>(null);
  const [quizTotal, setQuizTotal] = useState(0);
  const [quizCorrect, setQuizCorrect] = useState(0);
  const [quizStreak, setQuizStreak] = useState(0);

  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setPage(1);
  }, [username, filters, type, quality, initiator]);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialFilters.from ?? ""}:${initialFilters.to ?? ""}:${initialType}:${initialQuality}:all:1:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${filters.from ?? ""}:${filters.to ?? ""}:${type}:${quality}:${initiator}:${page}:${refreshTick}`;
  const isInitialMatch = Boolean(initialData) && currentKey === initialKey;

  const query = useQuery({
    queryKey: ["user", username.toLowerCase(), "trades", filters, type, quality, initiator, page, refreshTick],
    queryFn: ({ signal }) =>
      apiGet<TradesResponse>(
        `/api/users/${encodeURIComponent(username)}/trades${filterQuery(filters, {
          type,
          quality,
          initiator,
          page,
          pageSize: 15,
        })}`,
        signal
      ),
    initialData: isInitialMatch ? initialData! : undefined,
    placeholderData: keepPreviousData,
  });

  const data = query.data ?? null;
  const loading = query.isPending || (query.isFetching && !data);

  useEffect(() => {
    if (data?.events) {
      setSelected(data.events[0] ?? null);
      setStepIdx(0);
      setQuizIdx(0);
      setQuizDecisionPicked(null);
      setQuizBoardStatus("idle");
      setQuizBoardFen(null);
      setQuizHintShown(false);
      setQuizLastPlayed(null);
    }
  }, [data]);

  const activeLesson = useMemo(() => (selected ? buildTradeLesson(selected) : null), [selected]);
  const principlesScorecard = useMemo(
    () => (data ? buildTradePrinciplesScorecard(data.events, data.byType, data.matrix) : null),
    [data]
  );
  const quizPool = useMemo(() => (data ? buildTradeQuizPool(data.events) : []), [data]);
  const safeQuizIdx = quizPool.length > 0 ? Math.min(quizIdx, quizPool.length - 1) : 0;
  const activeQuiz = quizPool[safeQuizIdx] ?? null;

  const selectTradeEvent = (ev: TradeEventItem) => {
    setSelected(ev);
    setStepIdx(1); // jump straight to played trade & recapture for instant visual feedback
  };

  const resetQuizCard = (nextIdx?: number) => {
    if (typeof nextIdx === "number") setQuizIdx(nextIdx);
    setQuizDecisionPicked(null);
    setQuizBoardStatus("idle");
    setQuizBoardFen(null);
    setQuizHintShown(false);
    setQuizLastPlayed(null);
  };

  const handleDecisionPick = (choice: "trade" | "avoid_trade") => {
    if (!activeQuiz || quizDecisionPicked !== null) return;
    setQuizDecisionPicked(choice);
    const isRight = choice === activeQuiz.correctDecision;
    setQuizTotal((t) => t + 1);
    if (isRight) {
      setQuizCorrect((c) => c + 1);
      setQuizStreak((s) => s + 1);
    } else {
      setQuizStreak(0);
    }
  };

  const handleQuizBoardMove = (from: string, to: string, san: string, uci: string, fenAfter: string) => {
    if (!activeQuiz || quizBoardStatus === "correct" || quizBoardStatus === "revealed") return;
    playMoveAudio({ san }, { enabled: settings.soundEnabled, volume: settings.soundVolume });

    const playedNorm = normalizeMoveUci(activeQuiz.event.fen_before, uci) ?? `${from}${to}`;
    const expectedNorm = activeQuiz.bestUciNorm;
    const isMatch =
      (expectedNorm && playedNorm === expectedNorm) ||
      (expectedNorm && playedNorm.slice(0, 4) === expectedNorm.slice(0, 4)) ||
      (activeQuiz.event.best_san && san.replace(/[+#]/g, "") === activeQuiz.event.best_san.replace(/[+#]/g, ""));

    setQuizLastPlayed(san);
    if (quizDecisionPicked === null) {
      setQuizDecisionPicked(activeQuiz.correctDecision);
      setQuizTotal((t) => t + 1);
      if (isMatch) {
        setQuizCorrect((c) => c + 1);
        setQuizStreak((s) => s + 1);
      } else {
        setQuizStreak(0);
      }
    }

    if (isMatch) {
      setQuizBoardStatus("correct");
      setQuizBoardFen(fenAfter);
    } else {
      setQuizBoardStatus("wrong");
      setQuizBoardFen(null);
    }
  };

  const handleQuizReveal = () => {
    if (!activeQuiz) return;
    setQuizBoardStatus("revealed");
    setQuizHintShown(true);
    try {
      const c = new Chess(activeQuiz.event.fen_before);
      if (activeQuiz.bestUciNorm && activeQuiz.bestUciNorm.length >= 4) {
        const mv = c.move({
          from: activeQuiz.bestUciNorm.slice(0, 2),
          to: activeQuiz.bestUciNorm.slice(2, 4),
          promotion: activeQuiz.bestUciNorm[4] || undefined,
        });
        if (mv) {
          setQuizBoardFen(c.fen());
          setQuizLastPlayed(mv.san);
        }
      }
    } catch {
      // keep base position
    }
  };

  const quizArrows: BoardArrow[] = [];
  if (activeQuiz) {
    if ((quizBoardStatus === "correct" || quizBoardStatus === "revealed") && activeQuiz.bestUciNorm) {
      quizArrows.push({
        orig: activeQuiz.bestUciNorm.slice(0, 2),
        dest: activeQuiz.bestUciNorm.slice(2, 4),
        brush: "green",
      });
    } else if (quizHintShown && activeQuiz.bestUciNorm) {
      quizArrows.push({
        orig: activeQuiz.bestUciNorm.slice(0, 2),
        dest: activeQuiz.bestUciNorm.slice(0, 2),
        brush: "yellow",
      });
    }
    if (quizDecisionPicked !== null && quizBoardStatus === "idle" && activeQuiz.playedUciNorm) {
      quizArrows.push({
        orig: activeQuiz.playedUciNorm.slice(0, 2),
        dest: activeQuiz.playedUciNorm.slice(2, 4),
        brush: activeQuiz.correctDecision === "trade" ? "yellow" : "red",
      });
    }
  }

  const sc = data?.scorecard;
  const quizAcc = quizTotal > 0 ? Math.round((quizCorrect / quizTotal) * 100) : null;
  const activeStep = activeLesson ? activeLesson.steps[stepIdx] : null;
  const renderDeltaChart = (h: number) => <TradeDeltaChart data={data?.byType ?? []} height={h} />;

  return (
    <div>
      <PageHeader title="Trades" subtitle="Master piece exchanges, trade timing, and simplifying when ahead." />

      <FilterBar />

      {loading && !data ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">Analyzing trade sequences...</Card>
      ) : null}

      {data && sc && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[10px] uppercase text-muted-foreground">Total Trades</div>
                <div className="font-heading text-2xl font-bold tabular-nums">{sc.total}</div>
                <div className="text-[10px] text-muted-foreground">{sc.userInitiated} initiated by you</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[10px] uppercase text-emerald-600 dark:text-emerald-400">Good / Neutral</div>
                <div className="font-heading text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {sc.good} <span className="text-base text-muted-foreground">/ {sc.neutral}</span>
                </div>
                <div className="text-[10px] text-muted-foreground">Sound exchanges</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[10px] uppercase text-red-600 dark:text-red-400">Bad / Blunder Trades</div>
                <div className="font-heading text-2xl font-bold tabular-nums text-red-600 dark:text-red-400">
                  {sc.bad + sc.blunder}
                </div>
                <div className="text-[10px] text-muted-foreground">{sc.blunder} blunder-level</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[10px] uppercase text-brand">Missed Simplifications</div>
                <div className="font-heading text-2xl font-bold tabular-nums text-brand">{sc.missedSimplifications}</div>
                <div className="text-[10px] text-muted-foreground">Declined trade while ≥+2</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[10px] uppercase text-muted-foreground">Your Avg Trade Delta</div>
                <div
                  className={`font-heading text-2xl font-bold tabular-nums ${
                    sc.avgUserDeltaCp >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400"
                  }`}
                >
                  {sc.avgUserDeltaCp >= 0 ? "+" : ""}
                  {(sc.avgUserDeltaCp / 100).toFixed(2)}
                </div>
                <div className="text-[10px] text-muted-foreground">pawns per initiated trade</div>
              </CardContent>
            </Card>
          </div>

          {/* Personalized Trade Principles Scorecard */}
          {principlesScorecard && principlesScorecard.rules.length > 0 && (
            <Card className="rounded-[18px] overflow-hidden border border-border">
              <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/30">
                <div className="flex items-center gap-2">
                  <Scale className="w-4 h-4 text-brand" />
                  <h3 className="font-heading text-[13px] font-semibold tracking-tight text-foreground">
                    When to Trade vs Keep Tension — Your Scorecard
                  </h3>
                </div>
                {principlesScorecard.phaseBreakdown.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {principlesScorecard.phaseBreakdown.map((ph) => (
                      <Badge
                        key={ph.phase}
                        variant={ph.avgDeltaCp >= -20 ? "secondary" : "destructive"}
                        className="text-[10px] capitalize"
                      >
                        {ph.phase}: {ph.bad}/{ph.total} bad ({ph.avgDeltaCp >= 0 ? "+" : ""}
                        {(ph.avgDeltaCp / 100).toFixed(2)})
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              <CardContent className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {principlesScorecard.rules.map((r) => (
                  <div
                    key={r.id}
                    className={cn(
                      "rounded-xl border p-3 flex flex-col gap-2 bg-secondary/40",
                      r.status === "strength"
                        ? "border-emerald-500/35"
                        : r.status === "needs_work"
                          ? "border-red-500/35"
                          : "border-amber-500/35"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-bold leading-snug text-foreground">{r.title}</div>
                      <Badge
                        variant={
                          r.status === "strength"
                            ? "success"
                            : r.status === "needs_work"
                              ? "destructive"
                              : "warning"
                        }
                        className="text-[10px] px-2 py-0 shrink-0"
                      >
                        {r.status === "strength" ? "Strong" : r.status === "needs_work" ? "Focus" : "Watch"}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug flex-1">{r.rule}</p>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] tabular-nums">
                        <span className="font-mono font-bold">{r.complianceRate}% sound</span>
                        <span className="text-muted-foreground">
                          {r.badCount}/{r.sampleCount} bad
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-secondary overflow-hidden border border-border/40">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-300",
                            r.status === "strength"
                              ? "bg-emerald-500"
                              : r.status === "needs_work"
                                ? "bg-red-500"
                                : "bg-amber-500"
                          )}
                          style={{ width: `${r.complianceRate}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Chess.com-inspired Trade Coach: 3-Step Walkthrough & Spot the Right Trade Quiz */}
          <ExpandablePanel
            title={
              coachMode === "quiz"
                ? "Spot the Right Trade Decision — Quiz Mode"
                : "Trade Coach & 3-Step Walkthrough"
            }
            icon={
              coachMode === "quiz" ? (
                <HelpCircle className="w-4 h-4 text-brand" />
              ) : (
                <ArrowLeftRight className="w-4 h-4 text-brand" />
              )
            }
            headerRight={
              <div className="flex items-center gap-1.5 mr-1 flex-wrap">
                <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={coachMode === "walkthrough" ? "default" : "ghost"}
                    onClick={() => setCoachMode("walkthrough")}
                    className="h-6 px-2 text-[11px]"
                  >
                    Walkthrough
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={coachMode === "quiz" ? "brand" : "ghost"}
                    onClick={() => {
                      setCoachMode("quiz");
                      resetQuizCard();
                    }}
                    disabled={quizPool.length === 0}
                    className="h-6 px-2 text-[11px]"
                  >
                    Quiz ({quizPool.length})
                  </Button>
                </div>

                {coachMode === "walkthrough" && (
                  <div className="hidden xl:flex items-center gap-1.5">
                    <Select value={quality} onChange={(e) => setQuality(e.target.value)} aria-label="Filter trade quality">
                      <option value="bad_or_blunder">Worst Trades</option>
                      <option value="good">Best Trades</option>
                      <option value="all">All Qualities</option>
                    </Select>
                    <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter trade type">
                      <option value="all">All Types</option>
                      <option value="missed_simplification">Missed Simp.</option>
                      <option value="queen_trade">Queen Trades</option>
                      <option value="bishop_for_knight">Bishop → Knight</option>
                      <option value="knight_for_bishop">Knight → Bishop</option>
                      <option value="rook_trade">Rook ↔ Rook</option>
                      <option value="exchange_sacrifice">Exchange</option>
                    </Select>
                    <Select value={initiator} onChange={(e) => setInitiator(e.target.value)} aria-label="Filter trade initiator">
                      <option value="all">Either Side</option>
                      <option value="user">You</option>
                      <option value="opponent">Opponent</option>
                    </Select>
                  </div>
                )}
              </div>
            }
          >
            {coachMode === "quiz" && activeQuiz ? (
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,400px)_1fr] gap-4 items-start">
                <div className="space-y-2">
                  <ChessBoard
                    fen={quizBoardFen ?? activeQuiz.event.fen_before}
                    orientation={activeQuiz.event.user_color}
                    arrows={quizArrows}
                    interactive={quizBoardStatus !== "correct" && quizBoardStatus !== "revealed"}
                    onMove={handleQuizBoardMove}
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => resetQuizCard(Math.max(0, safeQuizIdx - 1))}
                      disabled={safeQuizIdx === 0}
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Prev
                    </Button>
                    <span className="text-[11px] font-mono text-muted-foreground tabular-nums px-1">
                      {safeQuizIdx + 1} / {quizPool.length}
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => resetQuizCard(Math.min(quizPool.length - 1, safeQuizIdx + 1))}
                      disabled={safeQuizIdx >= quizPool.length - 1}
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </Button>
                    <div className="ml-auto flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => setQuizHintShown(true)}
                        disabled={quizHintShown || quizBoardStatus === "correct" || quizBoardStatus === "revealed"}
                      >
                        <Lightbulb className="w-3.5 h-3.5" /> Hint
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={handleQuizReveal}
                        disabled={quizBoardStatus === "correct" || quizBoardStatus === "revealed"}
                      >
                        <Eye className="w-3.5 h-3.5" /> Reveal
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => resetQuizCard()} aria-label="Retry quiz question">
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="capitalize">
                        {activeQuiz.event.phase}
                      </Badge>
                      <Badge variant="secondary" className="capitalize">
                        {activeQuiz.event.material_context} material
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono text-muted-foreground tabular-nums">
                        Score: {quizCorrect}/{quizTotal}
                        {quizAcc !== null ? ` (${quizAcc}%)` : ""}
                      </span>
                      {quizStreak > 0 && (
                        <Badge variant="brand" className="text-[10px] gap-1">
                          <Flame className="w-3 h-3" /> {quizStreak}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-brand/15 border border-brand/30 flex items-center justify-center shrink-0">
                        <GraduationCap className="w-4 h-4 text-brand" />
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs font-bold text-foreground">Coach Challenge</div>
                        <p className="text-xs text-foreground/90 leading-relaxed">{activeQuiz.prompt}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Pick your strategic decision below, or play the winning move directly on the board!
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant={
                          quizDecisionPicked === "trade"
                            ? activeQuiz.correctDecision === "trade"
                              ? "default"
                              : "destructive"
                            : "outline"
                        }
                        onClick={() => handleDecisionPick("trade")}
                        disabled={quizDecisionPicked !== null}
                        className="justify-center h-10"
                      >
                        Trade / Simplify Down
                      </Button>
                      <Button
                        type="button"
                        variant={
                          quizDecisionPicked === "avoid_trade"
                            ? activeQuiz.correctDecision === "avoid_trade"
                              ? "default"
                              : "destructive"
                            : "outline"
                        }
                        onClick={() => handleDecisionPick("avoid_trade")}
                        disabled={quizDecisionPicked !== null}
                        className="justify-center h-10"
                      >
                        Keep Tension / Avoid Trade
                      </Button>
                    </div>

                    {quizHintShown && quizBoardStatus === "idle" && (
                      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-100">
                        <strong>Hint:</strong> {activeQuiz.hintText}
                      </div>
                    )}

                    {(quizDecisionPicked !== null || quizBoardStatus !== "idle") && (
                      <div
                        className={cn(
                          "rounded-xl border p-3 text-xs space-y-1.5",
                          quizBoardStatus === "correct" || quizDecisionPicked === activeQuiz.correctDecision
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
                            : "border-red-500/40 bg-red-500/10 text-red-950 dark:text-red-100"
                        )}
                      >
                        <div className="flex items-center gap-1.5 font-bold">
                          {quizBoardStatus === "correct" || quizDecisionPicked === activeQuiz.correctDecision ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <XCircle className="w-4 h-4 text-red-600 dark:text-red-400" />
                          )}
                          <span>
                            {quizBoardStatus === "correct"
                              ? `Spot on! ${activeQuiz.event.best_san} was the exact best move!`
                              : quizBoardStatus === "wrong"
                                ? `${quizLastPlayed} wasn't the best choice — keep looking!`
                                : quizDecisionPicked === activeQuiz.correctDecision
                                  ? `Right judgment! Now try playing the best move on the board.`
                                  : `Better plan: ${activeQuiz.correctDecision === "trade" ? "Simplify with a trade" : "Avoid this trade"}.`}
                          </span>
                        </div>
                        {(quizBoardStatus === "correct" || quizBoardStatus === "revealed") && (
                          <p className="opacity-90 leading-relaxed">{activeQuiz.explanation}</p>
                        )}
                        <div className="flex items-center justify-between pt-1 text-[11px]">
                          <Link
                            href={`/games/${activeQuiz.event.game_id}?ply=${activeQuiz.event.ply}`}
                            className="hover:underline inline-flex items-center gap-1 font-medium"
                          >
                            Review Game <ExternalLink className="w-3 h-3" />
                          </Link>
                          {safeQuizIdx < quizPool.length - 1 && (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => resetQuizCard(safeQuizIdx + 1)}
                            >
                              Next Puzzle →
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,410px)_1fr] gap-4 items-start">
                <div className="space-y-2.5">
                  {activeLesson && activeStep ? (
                    <>
                      <ChessBoard
                        fen={activeStep.fen}
                        orientation={activeLesson.event.user_color}
                        lastMove={activeStep.lastMove}
                        arrows={activeStep.arrows}
                        viewOnly
                      />

                      {/* 3-Step Walkthrough Stepper */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {activeLesson.steps.map((s) => (
                          <button
                            key={s.index}
                            type="button"
                            onClick={() => setStepIdx(s.index)}
                            disabled={s.index === 2 && !s.available}
                            className={cn(
                              "rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed",
                              stepIdx === s.index
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-secondary/60 text-foreground border-border hover:border-brand"
                            )}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setStepIdx((i) => Math.max(0, i - 1) as 0 | 1 | 2)}
                          disabled={stepIdx === 0}
                        >
                          <ChevronLeft className="w-3.5 h-3.5" /> Prev Step
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            const next = Math.min(2, stepIdx + 1) as 0 | 1 | 2;
                            if (next === 2 && !activeLesson.steps[2].available) return;
                            setStepIdx(next);
                          }}
                          disabled={stepIdx === 2 || (stepIdx === 1 && !activeLesson.steps[2].available)}
                        >
                          Next Step <ChevronRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>

                      {/* Chess.com Coach Speech Bubble */}
                      <div className="rounded-xl bg-secondary/60 border border-border p-3 text-xs space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-7 h-7 rounded-full bg-brand/15 border border-brand/30 flex items-center justify-center shrink-0">
                              <GraduationCap className="w-4 h-4 text-brand" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-foreground truncate">{activeLesson.verdictTitle}</div>
                              <div className="text-[10px] text-muted-foreground">{activeLesson.strategicMotif}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Badge
                              variant={
                                activeLesson.verdictTone === "good"
                                  ? "success"
                                  : activeLesson.verdictTone === "neutral"
                                    ? "secondary"
                                    : "destructive"
                              }
                              className="font-mono text-[10px]"
                            >
                              {activeLesson.expectedPointsDelta >= 0 ? "+" : ""}
                              {activeLesson.expectedPointsDelta.toFixed(1)}% EP
                            </Badge>
                          </div>
                        </div>

                        <p className="text-foreground font-medium leading-snug">{activeStep.caption}</p>
                        <p className="text-muted-foreground leading-relaxed">{activeLesson.speechBubble}</p>

                        <div className="rounded-lg bg-card border border-border/80 px-2.5 py-2 text-[11px] flex items-start gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-brand shrink-0 mt-0.5" />
                          <span className="text-muted-foreground">{activeLesson.ruleReminder}</span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-0.5 text-muted-foreground">
                          <span className="font-mono">
                            Played:{" "}
                            <span
                              className={
                                activeLesson.verdictTone === "good"
                                  ? "text-emerald-600 dark:text-emerald-400 font-bold"
                                  : "text-red-600 dark:text-red-400 font-bold"
                              }
                            >
                              {activeLesson.event.played_san}
                            </span>
                            {activeLesson.event.best_san && activeLesson.event.best_san !== activeLesson.event.played_san ? (
                              <>
                                {" "}
                                · Best:{" "}
                                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                  {activeLesson.event.best_san}
                                </span>
                              </>
                            ) : null}
                          </span>
                          <Link
                            href={`/games/${activeLesson.event.game_id}?ply=${activeLesson.event.ply}`}
                            className="text-foreground hover:underline inline-flex items-center gap-0.5 font-medium"
                          >
                            Open Game <ExternalLink className="w-3 h-3" />
                          </Link>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg bg-secondary/40 border border-border p-8 text-center text-xs text-muted-foreground">
                      No trades match the selected filters.
                    </div>
                  )}
                </div>

                {/* Scrollable Trades List */}
                <div className="divide-y divide-border border border-border rounded-lg overflow-hidden max-h-[560px] overflow-y-auto">
                  {data.events.map((ev, idx) => {
                    const isActive = selected?.id === ev.id;
                    return (
                      <button
                        key={ev.id ?? idx}
                        type="button"
                        onClick={() => selectTradeEvent(ev)}
                        className={cn(
                          "w-full text-left p-3 text-xs transition-colors cursor-pointer",
                          isActive ? "bg-secondary/80 border-l-[3px] border-l-brand" : "hover:bg-muted/40"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="font-semibold">
                            {ev.trade_label ?? ev.trade_type}{" "}
                            <span className="font-mono text-muted-foreground">({ev.played_san})</span>
                          </span>
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              ev.eval_delta_cp >= 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {ev.eval_delta_cp >= 0 ? "+" : ""}
                            {(ev.eval_delta_cp / 100).toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-1 flex-wrap">
                          <span>vs {ev.opponent_name ?? "Opponent"} ·</span>
                          <span className="inline-flex items-center gap-1">
                            <TimeControlIcon speed={ev.speed} size={13} />
                            {speedLabel(ev.speed)}
                          </span>
                          <span>
                            · m{Math.floor(ev.ply / 2) + 1} · {ev.phase} ·{" "}
                            {ev.initiator === "user" ? "You" : "Opp"} · {ev.material_context} ·{" "}
                            {formatEvalScore(ev.eval_before_cp, null)} → {formatEvalScore(ev.eval_after_cp, null)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  {data.pagination.totalPages > 1 && (
                    <div className="px-3 py-2 bg-muted/40 flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        Page {data.pagination.page}/{data.pagination.totalPages} ({data.pagination.total})
                      </span>
                      <div className="flex gap-1">
                        <Button
                          variant="outline"
                          size="icon"
                          className="size-7"
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          disabled={page <= 1}
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          variant="outline"
                          size="icon"
                          className="size-7"
                          onClick={() => setPage((p) => Math.min(data.pagination.totalPages, p + 1))}
                          disabled={page >= data.pagination.totalPages}
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </ExpandablePanel>

          {data.insights.length > 0 && (
            <Card className="border-l-[3px] border-l-blue-500">
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5">
                  <Lightbulb className="w-4 h-4 text-brand" />
                  Key Trade Strategy Takeaways
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-xs text-foreground/90 list-disc pl-5">
                  {data.insights.map((ins, i) => (
                    <li key={i}>{ins}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <ExpandablePanel
              title="Avg Eval Delta by Trade Type"
              subtitle="in pawns"
              expandedContent={renderDeltaChart(420)}
            >
              {renderDeltaChart(180)}
            </ExpandablePanel>

            <ExpandablePanel
              title="Material Context × Initiator"
              noPadding
              previewMaxHeight="max-h-[220px]"
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Situation</TableHead>
                    <TableHead>Initiator</TableHead>
                    <TableHead className="text-center">Trades</TableHead>
                    <TableHead className="text-center">Avg Δ Eval</TableHead>
                    <TableHead className="text-center">Bad %</TableHead>
                    <TableHead className="text-center">Win %</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.matrix.map((m) => (
                    <TableRow key={`${m.material_context}-${m.initiator}`}>
                      <TableCell className="capitalize font-medium">{m.material_context}</TableCell>
                      <TableCell className="capitalize text-muted-foreground">
                        {m.initiator === "user" ? "You" : "Opponent"}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">{m.count}</TableCell>
                      <TableCell
                        className={`text-center font-mono font-semibold tabular-nums ${
                          m.avgDeltaCp >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400"
                        }`}
                      >
                        {m.avgDeltaCp >= 0 ? "+" : ""}
                        {(m.avgDeltaCp / 100).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">{m.badRate}%</TableCell>
                      <TableCell className="text-center tabular-nums">{m.winRate}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="text-[11px] text-muted-foreground px-4 py-2.5 border-t border-border">
                Rule of thumb: trade when <strong className="text-foreground">ahead</strong>, keep pieces when{" "}
                <strong className="text-foreground">behind</strong>.
              </p>
            </ExpandablePanel>
          </div>
        </div>
      )}
    </div>
  );
}
