"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Chess } from "chess.js";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  Eye,
  Flame,
  GraduationCap,
  Lightbulb,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Undo2,
  XCircle,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { playMoveAudio } from "@/lib/chessAudio";
import {
  computeRepertoireHealth,
  diagnoseOpeningDeviation,
  getOpeningPlan,
  normalizeMoveUci,
  type OpeningLessonDiagnostic,
} from "@/lib/chessCoachTeaching";
import { useFilters, useSettings } from "@/lib/context";
import { formatEvalScore } from "@/lib/format";
import type { GlobalFilters } from "@/lib/types";
import { FilterBar } from "@/components/layout/FilterBar";
import { ChessBoard, type BoardArrow } from "@/components/chess/ChessBoard";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { cn } from "@/lib/utils";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface OpeningVariation {
  eco: string;
  name: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  avgEval10: number | null;
  avgOpeningAcc: number | null;
}

export interface OpeningFamily {
  family: string;
  eco: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  avgEval10: number | null;
  avgOpeningAcc: number | null;
  variations: OpeningVariation[];
}

export interface OpeningsResponse {
  color: "white" | "black";
  development: {
    totalGames: number;
    castledCount: number;
    castledRate: number;
    castledWinRate: number;
    uncastledLongWinRate: number;
    avgCastleMove: number | null;
    avgDevelopedMinors: number | null;
    earlyQueenGames: number;
    earlyQueenRate: number;
    earlyQueenWinRate: number;
    avgEval10: number | null;
    avgOpeningAcc: number | null;
  };
  families: OpeningFamily[];
  treeFen: string;
  treeMoves: {
    san: string;
    uci: string;
    fenAfter: string;
    isUserMove: boolean;
    games: number;
    share: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    avgEvalAfterCp: number | null;
    avgCpLoss: number | null;
    sampleBestSan: string | null;
  }[];
  leaks: {
    fenBefore: string;
    moveSan: string;
    moveUci: string;
    bestSan: string | null;
    bestUci: string | null;
    ply: number;
    moveNumber: number;
    count: number;
    avgCpLoss: number;
    sampleGameId: string;
    openingName: string;
    winRate: number;
  }[];
  studyPlan: { priority: number; title: string; detail: string; targetFen?: string; gameId?: string }[];
}

interface CloudEvalPv {
  moves: string;
  cp?: number;
  mate?: number;
}

type DrillStatus = "idle" | "correct" | "wrong" | "revealed";

function severityBadgeVariant(severity: OpeningLessonDiagnostic["severity"]): "destructive" | "warning" | "secondary" {
  if (severity === "high") return "destructive";
  if (severity === "medium") return "warning";
  return "secondary";
}

function fullFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length === 4) return `${fen.trim()} 0 1`;
  return fen;
}

export function OpeningsClient({
  initialData,
  initialUsername,
  initialFilters,
  initialSide = "white",
  initialEco = null,
}: {
  initialData: OpeningsResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
  initialSide?: "white" | "black";
  initialEco?: string | null;
}) {
  const { username, filters, refreshTick } = useFilters();
  const { settings } = useSettings();
  const [side, setSide] = useState<"white" | "black">(initialSide);
  const [currentFen, setCurrentFen] = useState(START_FEN);
  const [history, setHistory] = useState<string[]>([START_FEN]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    if (!initialEco || !initialData) return {};
    const match = initialData.families.find(
      (f) => f.eco === initialEco || f.variations.some((v) => v.eco === initialEco)
    );
    return match ? { [match.family]: true } : {};
  });
  const [cloudPvs, setCloudPvs] = useState<CloudEvalPv[] | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);

  // Coach Lesson & Practice Drill state
  const [drillIdx, setDrillIdx] = useState(0);
  const [drillStatus, setDrillStatus] = useState<DrillStatus>("idle");
  const [drillHintLevel, setDrillHintLevel] = useState<0 | 1 | 2>(0);
  const [drillLastPlayed, setDrillLastPlayed] = useState<string | null>(null);
  const [drillBoardFen, setDrillBoardFen] = useState<string | null>(null);
  const [solvedKeys, setSolvedKeys] = useState<Record<string, boolean>>({});
  const [drillAttempts, setDrillAttempts] = useState(0);
  const [drillCorrectCount, setDrillCorrectCount] = useState(0);
  const [drillStreak, setDrillStreak] = useState(0);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.days}:${initialFilters.from ?? ""}:${initialFilters.to ?? ""}:${initialSide}:${START_FEN}:0`;
  const currentKey = `${username}:${filters.speed}:${filters.days}:${filters.from ?? ""}:${filters.to ?? ""}:${side}:${currentFen}:${refreshTick}`;
  const isInitialMatch = Boolean(initialData) && currentKey === initialKey;

  const query = useQuery({
    queryKey: ["user", username.toLowerCase(), "openings", filters, side, currentFen, refreshTick],
    queryFn: ({ signal }) =>
      apiGet<OpeningsResponse>(
        `/api/users/${encodeURIComponent(username)}/openings${filterQuery(filters, {
          side,
          fen: currentFen,
        })}`,
        signal
      ),
    initialData: isInitialMatch ? initialData! : undefined,
    placeholderData: keepPreviousData,
  });

  const otherSide: "white" | "black" = side === "white" ? "black" : "white";
  const otherSideQuery = useQuery({
    queryKey: ["user", username.toLowerCase(), "openings-summary", filters, otherSide, refreshTick],
    queryFn: ({ signal }) =>
      apiGet<OpeningsResponse>(
        `/api/users/${encodeURIComponent(username)}/openings${filterQuery(filters, {
          side: otherSide,
          fen: START_FEN,
        })}`,
        signal
      ),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const data = query.data ?? null;
  const loading = query.isPending || (query.isFetching && !data);

  const whiteData = side === "white" ? data : (otherSideQuery.data ?? null);
  const blackData = side === "black" ? data : (otherSideQuery.data ?? null);

  const lessons = useMemo(() => {
    if (!data?.leaks) return [];
    return data.leaks
      .map((l) => diagnoseOpeningDeviation(l, side))
      .sort((a, b) => b.priorityScore - a.priorityScore);
  }, [data, side]);

  const repertoireHealth = useMemo(
    () => computeRepertoireHealth(whiteData, blackData, data),
    [whiteData, blackData, data]
  );

  const safeDrillIdx = lessons.length > 0 ? Math.min(drillIdx, lessons.length - 1) : 0;
  const activeLesson = lessons[safeDrillIdx] ?? null;
  const activeLessonKey = activeLesson
    ? `${side}:${activeLesson.leak.fenBefore}:${activeLesson.leak.moveUci}`
    : "";
  const activeDrillFen = activeLesson ? (drillBoardFen ?? fullFen(activeLesson.leak.fenBefore)) : START_FEN;

  const navigateFen = (fen4: string) => {
    const full = fullFen(fen4);
    setCurrentFen(full);
    setHistory((h) => [...h, full]);
    setCloudPvs(null);
  };

  const handleBack = () => {
    setHistory((h) => {
      if (h.length <= 1) return h;
      const next = h.slice(0, -1);
      setCurrentFen(next[next.length - 1]);
      return next;
    });
    setCloudPvs(null);
  };

  const handleReset = () => {
    setCurrentFen(START_FEN);
    setHistory([START_FEN]);
    setCloudPvs(null);
  };

  const selectLesson = (idx: number) => {
    setDrillIdx(idx);
    setDrillStatus("idle");
    setDrillHintLevel(0);
    setDrillLastPlayed(null);
    setDrillBoardFen(null);
  };

  const resetCurrentDrill = () => {
    setDrillStatus("idle");
    setDrillHintLevel(0);
    setDrillLastPlayed(null);
    setDrillBoardFen(null);
  };

  const handleDrillMove = (from: string, to: string, san: string, uci: string, fenAfter: string) => {
    if (!activeLesson || drillStatus === "correct" || drillStatus === "revealed") return;
    playMoveAudio({ san }, { enabled: settings.soundEnabled, volume: settings.soundVolume });

    const playedNorm = normalizeMoveUci(activeLesson.leak.fenBefore, uci) ?? `${from}${to}`;
    const expectedNorm = activeLesson.drillBestUci;
    const isCorrect =
      (expectedNorm && playedNorm === expectedNorm) ||
      (expectedNorm && playedNorm.slice(0, 4) === expectedNorm.slice(0, 4)) ||
      (activeLesson.leak.bestSan && san.replace(/[+#]/g, "") === activeLesson.leak.bestSan.replace(/[+#]/g, ""));

    setDrillAttempts((a) => a + 1);
    setDrillLastPlayed(san);

    if (isCorrect) {
      setDrillStatus("correct");
      setDrillBoardFen(fenAfter);
      setDrillCorrectCount((c) => c + 1);
      setDrillStreak((s) => s + 1);
      setSolvedKeys((prev) => ({ ...prev, [activeLessonKey]: true }));
    } else {
      setDrillStatus("wrong");
      setDrillStreak(0);
      setDrillBoardFen(null);
    }
  };

  const handleRevealDrill = () => {
    if (!activeLesson) return;
    setDrillStatus("revealed");
    setDrillHintLevel(2);
    setDrillStreak(0);
    try {
      const c = new Chess(fullFen(activeLesson.leak.fenBefore));
      if (activeLesson.drillBestUci && activeLesson.drillBestUci.length >= 4) {
        const mv = c.move({
          from: activeLesson.drillBestUci.slice(0, 2),
          to: activeLesson.drillBestUci.slice(2, 4),
          promotion: activeLesson.drillBestUci[4] || undefined,
        });
        if (mv) {
          setDrillBoardFen(c.fen());
          setDrillLastPlayed(mv.san);
        }
      }
    } catch {
      // keep base fen
    }
  };

  const drillArrows: BoardArrow[] = [];
  if (activeLesson) {
    if ((drillStatus === "correct" || drillStatus === "revealed" || drillHintLevel >= 2) && activeLesson.drillBestUci) {
      drillArrows.push({
        orig: activeLesson.drillBestUci.slice(0, 2),
        dest: activeLesson.drillBestUci.slice(2, 4),
        brush: "green",
      });
    } else if (drillHintLevel === 1 && activeLesson.drillBestUci) {
      drillArrows.push({
        orig: activeLesson.drillBestUci.slice(0, 2),
        dest: activeLesson.drillBestUci.slice(0, 2),
        brush: "yellow",
      });
    }
    if (drillStatus === "idle" && drillHintLevel === 0 && activeLesson.leak.moveUci.length >= 4) {
      drillArrows.push({
        orig: activeLesson.leak.moveUci.slice(0, 2),
        dest: activeLesson.leak.moveUci.slice(2, 4),
        brush: "red",
      });
    }
  }

  const askCloudEval = async () => {
    setCloudLoading(true);
    try {
      const res = await apiGet<{ data: { pvs?: CloudEvalPv[] } | null }>(
        `/api/cloud-eval?fen=${encodeURIComponent(currentFen)}`
      );
      setCloudPvs(res.data?.pvs ?? []);
    } catch {
      setCloudPvs([]);
    } finally {
      setCloudLoading(false);
    }
  };

  const handleBoardMove = (_from: string, _to: string, san: string, _uci: string, fenAfter: string) => {
    playMoveAudio({ san }, { enabled: settings.soundEnabled, volume: settings.soundVolume });
    navigateFen(fenAfter);
  };

  const arrows: BoardArrow[] = [];
  if (cloudPvs && cloudPvs.length > 0) {
    const brushes: BoardArrow["brush"][] = ["green", "blue", "yellow"];
    cloudPvs.slice(0, 3).forEach((pv, idx) => {
      const firstUci = pv.moves.split(/\s+/)[0];
      if (firstUci && firstUci.length >= 4) {
        arrows.push({ orig: firstUci.slice(0, 2), dest: firstUci.slice(2, 4), brush: brushes[idx] });
      }
    });
  }

  const dev = data?.development;
  const drillableCount = lessons.filter((l) => Boolean(l.drillBestUci)).length;
  const solvedCount = lessons.filter(
    (l) => solvedKeys[`${side}:${l.leak.fenBefore}:${l.leak.moveUci}`]
  ).length;
  const drillAccuracy = drillAttempts > 0 ? Math.round((drillCorrectCount / drillAttempts) * 100) : null;

  const renderLeaks = (rows: OpeningsResponse["leaks"]) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
      {rows.map((l, idx) => {
        const diag = diagnoseOpeningDeviation(l, side);
        const lessonIdx = lessons.findIndex(
          (item) => item.leak.fenBefore === l.fenBefore && item.leak.moveUci === l.moveUci
        );
        const solved = Boolean(solvedKeys[`${side}:${l.fenBefore}:${l.moveUci}`]);
        return (
          <div
            key={`${l.fenBefore}-${l.moveUci}-${idx}`}
            onClick={() => {
              navigateFen(l.fenBefore);
              if (lessonIdx >= 0) selectLesson(lessonIdx);
            }}
            className={cn(
              "rounded-xl bg-secondary/60 border p-3 hover:border-brand cursor-pointer transition-colors flex flex-col gap-1.5",
              solved ? "border-emerald-500/50 bg-emerald-500/5" : "border-border"
            )}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono font-bold">
                {l.moveNumber}. <span className="text-red-600 dark:text-red-400">{l.moveSan}</span> →{" "}
                <span className="text-emerald-600 dark:text-emerald-400">{l.bestSan ?? "?"}</span>
              </span>
              <div className="flex items-center gap-1">
                {solved && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                <Badge variant="destructive">{l.count}×</Badge>
              </div>
            </div>
            <div className="text-[11px] font-medium text-foreground/90 truncate">{l.openingName}</div>
            <div className="flex items-center gap-1.5">
              <Badge variant={severityBadgeVariant(diag.severity)} className="text-[10px] px-2 py-0">
                {diag.principleLabel}
              </Badge>
            </div>
            <div className="flex items-center justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>
                Avg -{(l.avgCpLoss / 100).toFixed(2)} · {l.winRate}% W
              </span>
              <div className="flex items-center gap-2">
                {lessonIdx >= 0 && l.bestUci && (
                  <span className="text-brand font-semibold">Drill →</span>
                )}
                <Link
                  href={`/games/${l.sampleGameId}?ply=${l.ply}`}
                  onClick={(e) => e.stopPropagation()}
                  className="text-foreground hover:underline inline-flex items-center gap-0.5"
                >
                  Sample <ExternalLink className="w-2.5 h-2.5" />
                </Link>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderFamiliesTable = (rows: OpeningsResponse["families"]) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Opening</TableHead>
          <TableHead className="text-center">Games</TableHead>
          <TableHead className="w-44">W / D / L</TableHead>
          <TableHead className="text-center">Win %</TableHead>
          <TableHead className="text-center">Eval @m10</TableHead>
          <TableHead className="text-center">Op Acc</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((f) => {
          const isOpen = !!expanded[f.family];
          const plan = getOpeningPlan(f.eco, f.family);
          const isHighlighted = Boolean(
            initialEco && (f.eco === initialEco || f.variations.some((v) => v.eco === initialEco))
          );
          return (
            <React.Fragment key={f.family}>
              <TableRow
                onClick={() => setExpanded((e) => ({ ...e, [f.family]: !e[f.family] }))}
                className={cn("cursor-pointer", isHighlighted && "bg-brand/10")}
              >
                <TableCell className="font-semibold flex items-center gap-1.5">
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
                  )}
                  <span className="text-brand font-mono">{f.eco}</span>
                  <span>{f.family}</span>
                  <Badge variant="outline" className="text-[9px] px-1.5 py-0 ml-1 hidden sm:inline-flex">
                    {plan.character}
                  </Badge>
                </TableCell>
                <TableCell className="text-center tabular-nums">{f.games}</TableCell>
                <TableCell>
                  <BarBreakdown wins={f.wins} draws={f.draws} losses={f.losses} height={6} />
                </TableCell>
                <TableCell className="text-center tabular-nums font-bold">
                  <span
                    className={
                      f.winRate >= 52
                        ? "text-emerald-600 dark:text-emerald-400"
                        : f.winRate >= 40
                          ? "text-brand"
                          : "text-red-600 dark:text-red-400"
                    }
                  >
                    {f.winRate}%
                  </span>
                </TableCell>
                <TableCell className="text-center font-mono tabular-nums">
                  {formatEvalScore(f.avgEval10, null)}
                </TableCell>
                <TableCell className="text-center tabular-nums">
                  {f.avgOpeningAcc !== null ? `${f.avgOpeningAcc}%` : "—"}
                </TableCell>
              </TableRow>
              {isOpen && (
                <TableRow className="bg-muted/20 hover:bg-muted/20">
                  <TableCell colSpan={6} className="py-2.5 px-6">
                    <div className="rounded-lg border border-border bg-card/80 p-2.5 text-[11px] grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      <div>
                        <div className="font-semibold text-foreground mb-0.5 flex items-center gap-1">
                          <Lightbulb className="w-3 h-3 text-brand" />
                          {side === "white" ? "White Plan" : "Black Plan"}
                        </div>
                        <p className="text-muted-foreground leading-snug">
                          {side === "white" ? plan.whitePlan : plan.blackPlan}
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-foreground mb-0.5">Pawn Structure &amp; Breaks</div>
                        <p className="text-muted-foreground leading-snug mb-1">{plan.pawnStructure}</p>
                        <div className="flex flex-wrap gap-1">
                          {plan.pawnBreaks.map((brk) => (
                            <span
                              key={brk}
                              className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-secondary border border-border text-foreground"
                            >
                              {brk}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="font-semibold text-amber-700 dark:text-amber-400 mb-0.5 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          Common Trap to Avoid
                        </div>
                        <p className="text-muted-foreground leading-snug">{plan.commonTraps[0]}</p>
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              )}
              {isOpen &&
                f.variations.map((v) => (
                  <TableRow key={`${v.eco}-${v.name}`} className="bg-muted/30 text-[11px]">
                    <TableCell className="pl-9 text-muted-foreground">
                      <span className="font-mono mr-1.5">{v.eco}</span>
                      {v.name}
                    </TableCell>
                    <TableCell className="text-center tabular-nums">{v.games}</TableCell>
                    <TableCell>
                      <BarBreakdown wins={v.wins} draws={v.draws} losses={v.losses} height={5} />
                    </TableCell>
                    <TableCell className="text-center tabular-nums">{v.winRate}%</TableCell>
                    <TableCell className="text-center font-mono tabular-nums">
                      {formatEvalScore(v.avgEval10, null)}
                    </TableCell>
                    <TableCell className="text-center tabular-nums">
                      {v.avgOpeningAcc !== null ? `${v.avgOpeningAcc}%` : "—"}
                    </TableCell>
                  </TableRow>
                ))}
            </React.Fragment>
          );
        })}
      </TableBody>
    </Table>
  );

  return (
    <div>
      <PageHeader
        title="Openings"
        subtitle="Explore your move tree, master strategic plans, and drill recurring book deviations."
        rightSlot={
          <div className="flex items-center gap-1 bg-card border border-border rounded-lg p-1 shadow-xs">
            <Button
              size="xs"
              variant={side === "white" ? "default" : "ghost"}
              onClick={() => {
                setSide("white");
                setDrillIdx(0);
                resetCurrentDrill();
                handleReset();
              }}
            >
              <span className="w-2.5 h-2.5 rounded-sm bg-white border border-neutral-400 dark:bg-neutral-100" />
              White
            </Button>
            <Button
              size="xs"
              variant={side === "black" ? "brand" : "ghost"}
              onClick={() => {
                setSide("black");
                setDrillIdx(0);
                resetCurrentDrill();
                handleReset();
              }}
            >
              <span className="w-2.5 h-2.5 rounded-sm bg-neutral-900 border border-neutral-500" />
              Black
            </Button>
          </div>
        }
      />

      <FilterBar hideColor />

      {dev && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[10px] uppercase text-muted-foreground">Opening Accuracy</div>
              <div className="font-heading text-xl font-bold tabular-nums text-brand">
                {dev.avgOpeningAcc !== null ? `${dev.avgOpeningAcc}%` : "—"}
              </div>
              <div className="text-[10px] text-muted-foreground">
                Avg eval @m10: {formatEvalScore(dev.avgEval10, null)}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[10px] uppercase text-muted-foreground">Castled Rate</div>
              <div className="font-heading text-xl font-bold tabular-nums">{dev.castledRate}%</div>
              <div className="text-[10px] text-muted-foreground">
                Avg move {dev.avgCastleMove ?? "—"} · W:{" "}
                <span className="text-emerald-600 dark:text-emerald-400">{dev.castledWinRate}%</span>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[10px] uppercase text-muted-foreground">Uncastled Win %</div>
              <div className="font-heading text-xl font-bold tabular-nums text-red-600 dark:text-red-400">
                {dev.uncastledLongWinRate}%
              </div>
              <div className="text-[10px] text-muted-foreground">Long games (≥10 moves) uncastled</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[10px] uppercase text-muted-foreground">Minors Developed @m10</div>
              <div className="font-heading text-xl font-bold tabular-nums">
                {dev.avgDevelopedMinors ?? "—"} <span className="text-xs text-muted-foreground">/ 4</span>
              </div>
              <div className="text-[10px] text-muted-foreground">Goal: 3+ minor pieces developed</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3.5">
              <div className="text-[10px] uppercase text-muted-foreground">Early Queen Sorties</div>
              <div className="font-heading text-xl font-bold tabular-nums">{dev.earlyQueenRate}%</div>
              <div className="text-[10px] text-muted-foreground">
                Queen moved ≤m6 ({dev.earlyQueenWinRate}% W)
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Repertoire Health & Survival Funnel */}
      {data && dev && dev.totalGames > 0 && (
        <Card className="mb-4 rounded-[18px] overflow-hidden border border-border">
          <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 bg-muted/30">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-heading text-[13px] font-semibold tracking-tight text-foreground">
                Repertoire Health &amp; Survival Funnel
              </h3>
            </div>
            <Badge variant={repertoireHealth.exitPositiveRate >= 55 ? "success" : "warning"}>
              {repertoireHealth.exitPositiveRate}% exit ≥ 0.0 eval
            </Badge>
          </div>
          <CardContent className="p-4 grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* White vs Black Mastery */}
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                White vs Black Mastery
              </div>
              <div className="space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span className="w-2.5 h-2.5 rounded-sm bg-white border border-neutral-400" />
                      White Repertoire
                    </span>
                    <span className="font-mono font-bold tabular-nums">
                      {repertoireHealth.whiteMastery !== null ? `${repertoireHealth.whiteMastery}/100` : "—"}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-secondary overflow-hidden border border-border/50">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${repertoireHealth.whiteMastery ?? 0}%` }}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span className="w-2.5 h-2.5 rounded-sm bg-neutral-900 border border-neutral-500" />
                      Black Repertoire
                    </span>
                    <span className="font-mono font-bold tabular-nums">
                      {repertoireHealth.blackMastery !== null ? `${repertoireHealth.blackMastery}/100` : "—"}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-secondary overflow-hidden border border-border/50">
                    <div
                      className="h-full rounded-full bg-amber-500 transition-all duration-300"
                      style={{ width: `${repertoireHealth.blackMastery ?? 0}%` }}
                    />
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Score blends opening accuracy, castling speed, minor-piece development, queen discipline, and eval @m10.
              </p>
            </div>

            {/* Survival Funnel */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Opening Survival Funnel ({side})
              </div>
              <div className="space-y-1.5">
                {repertoireHealth.funnel.map((step, i) => (
                  <div key={step.stage} className="flex items-center gap-2 text-xs">
                    <span className="w-28 text-muted-foreground truncate shrink-0" title={step.hint}>
                      {i + 1}. {step.stage}
                    </span>
                    <div className="flex-1 h-4 rounded-md bg-secondary/80 overflow-hidden relative border border-border/40">
                      <div
                        className={cn(
                          "h-full rounded-md transition-all duration-300",
                          i === 0
                            ? "bg-blue-500/80"
                            : i === 1
                              ? "bg-sky-500/80"
                              : i === 2
                                ? "bg-emerald-500/85"
                                : "bg-amber-500/85"
                        )}
                        style={{ width: `${Math.max(4, step.rate)}%` }}
                      />
                    </div>
                    <span className="w-16 text-right font-mono text-[11px] tabular-nums shrink-0">
                      {step.rate}% <span className="text-muted-foreground">({step.count})</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Top 3 Priority Lines to Study */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                <Target className="w-3.5 h-3.5 text-brand" />
                Top 3 Priority Lines to Study
              </div>
              {repertoireHealth.topPriorityLessons.length === 0 ? (
                <div className="rounded-lg border border-border bg-secondary/40 p-3 text-xs text-muted-foreground">
                  No recurring opening leaks detected for {side} in this filter range.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {repertoireHealth.topPriorityLessons.map((lesson, idx) => {
                    const targetIdx = lessons.findIndex(
                      (item) =>
                        item.leak.fenBefore === lesson.leak.fenBefore && item.leak.moveUci === lesson.leak.moveUci
                    );
                    const solved = Boolean(
                      solvedKeys[`${side}:${lesson.leak.fenBefore}:${lesson.leak.moveUci}`]
                    );
                    return (
                      <button
                        key={`${lesson.leak.fenBefore}-${lesson.leak.moveUci}`}
                        type="button"
                        onClick={() => {
                          if (targetIdx >= 0) selectLesson(targetIdx);
                          navigateFen(lesson.leak.fenBefore);
                        }}
                        className={cn(
                          "w-full text-left rounded-lg border px-2.5 py-1.5 text-xs transition-colors cursor-pointer flex items-center justify-between gap-2",
                          solved
                            ? "border-emerald-500/40 bg-emerald-500/5"
                            : "border-border bg-secondary/50 hover:border-brand"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate flex items-center gap-1.5">
                            <span className="text-[10px] font-mono px-1.5 rounded bg-brand/15 text-brand">
                              #{idx + 1}
                            </span>
                            <span className="truncate">{lesson.leak.openingName}</span>
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {lesson.leak.moveNumber}. {lesson.leak.moveSan} ({lesson.leak.count}× · -
                            {(lesson.leak.avgCpLoss / 100).toFixed(2)}) · {lesson.principleLabel}
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-brand shrink-0">
                          {solved ? "Done ✓" : "Drill →"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Chess.com-style Coach Lesson & Practice Book Move Drill */}
      {activeLesson && (
        <Card className="mb-4 rounded-[18px] overflow-hidden border border-border">
          <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/30">
            <div className="flex items-center gap-2 min-w-0">
              <GraduationCap className="w-4 h-4 text-brand shrink-0" />
              <h3 className="font-heading text-[13px] font-semibold tracking-tight text-foreground truncate">
                Coach Lesson &amp; Practice Book Move Drill
              </h3>
              <Badge variant={severityBadgeVariant(activeLesson.severity)} className="text-[10px]">
                {activeLesson.principleLabel}
              </Badge>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                {solvedCount}/{drillableCount} drilled
              </span>
              {drillStreak > 0 && (
                <Badge variant="brand" className="text-[10px] gap-1">
                  <Flame className="w-3 h-3" /> {drillStreak} streak
                </Badge>
              )}
              {drillAccuracy !== null && (
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {drillAccuracy}% acc
                </span>
              )}
            </div>
          </div>

          <CardContent className="p-4 grid grid-cols-1 lg:grid-cols-[minmax(0,360px)_1fr] gap-4 items-start">
            {/* Interactive Drill Board */}
            <div className="space-y-2">
              <ChessBoard
                fen={activeDrillFen}
                orientation={side}
                arrows={drillArrows}
                interactive={drillStatus !== "correct" && drillStatus !== "revealed" && Boolean(activeLesson.drillBestUci)}
                onMove={handleDrillMove}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => selectLesson(Math.max(0, safeDrillIdx - 1))}
                  disabled={safeDrillIdx === 0}
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </Button>
                <span className="text-[11px] font-mono text-muted-foreground px-1 tabular-nums">
                  {safeDrillIdx + 1} / {lessons.length}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => selectLesson(Math.min(lessons.length - 1, safeDrillIdx + 1))}
                  disabled={safeDrillIdx >= lessons.length - 1}
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </Button>

                <div className="ml-auto flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => setDrillHintLevel((h) => (h === 0 ? 1 : 2))}
                    disabled={drillStatus === "correct" || drillStatus === "revealed" || !activeLesson.drillBestUci}
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    {drillHintLevel === 0 ? "Hint" : drillHintLevel === 1 ? "Show Arrow" : "Hint Shown"}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={handleRevealDrill}
                    disabled={drillStatus === "correct" || drillStatus === "revealed" || !activeLesson.drillBestUci}
                  >
                    <Eye className="w-3.5 h-3.5" /> Answer
                  </Button>
                  {(drillStatus !== "idle" || drillHintLevel > 0) && (
                    <Button size="xs" variant="ghost" onClick={resetCurrentDrill} aria-label="Retry drill">
                      <RotateCcw className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Coach Speech Bubble + Strategic Plan + Feedback */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-foreground">{activeLesson.leak.openingName}</div>
                  <div className="text-[11px] text-muted-foreground">
                    Move {activeLesson.leak.moveNumber} · Repeated{" "}
                    <strong className="text-foreground">{activeLesson.leak.count}×</strong> · Avg{" "}
                    <span className="text-red-600 dark:text-red-400 font-mono font-semibold">
                      -{(activeLesson.leak.avgCpLoss / 100).toFixed(2)}
                    </span>{" "}
                    · {activeLesson.leak.winRate}% win rate
                  </div>
                </div>
                <Link
                  href={`/games/${activeLesson.leak.sampleGameId}?ply=${activeLesson.leak.ply}`}
                  className="text-xs font-medium text-foreground hover:underline inline-flex items-center gap-1"
                >
                  Open Sample Game <ExternalLink className="w-3 h-3" />
                </Link>
              </div>

              {/* Drill Status Banner */}
              <div
                className={cn(
                  "rounded-xl border p-3 text-xs flex items-start gap-2.5",
                  drillStatus === "correct"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
                    : drillStatus === "wrong"
                      ? "border-red-500/40 bg-red-500/10 text-red-950 dark:text-red-100"
                      : drillStatus === "revealed"
                        ? "border-blue-500/40 bg-blue-500/10 text-blue-950 dark:text-blue-100"
                        : "border-border bg-secondary/60 text-foreground"
                )}
              >
                {drillStatus === "correct" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : drillStatus === "wrong" ? (
                  <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                ) : (
                  <Sparkles className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 flex-1">
                  {drillStatus === "correct" ? (
                    <>
                      <div className="font-bold">
                        Excellent! You found <span className="font-mono">{activeLesson.leak.bestSan}</span>!
                      </div>
                      <p className="opacity-90 leading-snug">{activeLesson.whyBestWorks}</p>
                    </>
                  ) : drillStatus === "wrong" ? (
                    <>
                      <div className="font-bold">
                        Not quite — <span className="font-mono">{drillLastPlayed}</span> isn&apos;t the book recommendation.
                      </div>
                      <p className="opacity-90 leading-snug">
                        Try again on the board, or click <strong>Hint</strong> to highlight the piece to move.
                      </p>
                    </>
                  ) : drillStatus === "revealed" ? (
                    <>
                      <div className="font-bold">
                        Coach&apos;s Book Move: <span className="font-mono">{activeLesson.leak.bestSan}</span>
                      </div>
                      <p className="opacity-90 leading-snug">{activeLesson.whyBestWorks}</p>
                    </>
                  ) : (
                    <>
                      <div className="font-bold">
                        Practice Challenge: Find a stronger move than{" "}
                        <span className="font-mono text-red-600 dark:text-red-400">{activeLesson.leak.moveSan}</span>
                      </div>
                      <p className="text-muted-foreground leading-snug">
                        Play the recommended move directly on the board to build muscle memory. Red arrow marks your recurring mistake.
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Coach Explanation Card */}
              <div className="rounded-xl border border-border bg-card p-3.5 space-y-2.5 text-xs shadow-2xs">
                <div className="flex items-start gap-2.5">
                  <div className="w-7 h-7 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                    <GraduationCap className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-foreground">
                      Why <span className="font-mono text-red-600 dark:text-red-400">{activeLesson.leak.moveSan}</span> lost ground
                    </div>
                    <p className="text-muted-foreground leading-relaxed">{activeLesson.whyPlayedLostGround}</p>
                    <p className="text-foreground/90 font-medium pt-0.5">
                      Coach Rule: <span className="font-normal text-muted-foreground">{activeLesson.coachTip}</span>
                    </p>
                  </div>
                </div>

                {/* Strategic Family Plan */}
                <div className="pt-2.5 border-t border-border grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
                  <div className="rounded-lg bg-secondary/50 p-2.5 space-y-1">
                    <div className="font-semibold text-foreground">
                      {activeLesson.plan.familyName} — {side === "white" ? "White Plan" : "Black Plan"}
                    </div>
                    <p className="text-muted-foreground leading-snug">
                      {side === "white" ? activeLesson.plan.whitePlan : activeLesson.plan.blackPlan}
                    </p>
                    <div className="text-[10px] text-muted-foreground pt-1">
                      <strong className="text-foreground">Key Breaks:</strong>{" "}
                      {activeLesson.plan.pawnBreaks.join(" · ")}
                    </div>
                  </div>
                  <div className="rounded-lg bg-secondary/50 p-2.5 space-y-1">
                    <div className="font-semibold text-foreground">Structure &amp; Common Trap</div>
                    <p className="text-muted-foreground leading-snug">{activeLesson.plan.pawnStructure}</p>
                    <p className="text-amber-700 dark:text-amber-400 text-[10px] leading-snug pt-1">
                      Trap: {activeLesson.plan.commonTraps[0]}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,460px)_1fr] gap-4 mb-4 items-start">
        <div className="space-y-2">
          <ChessBoard fen={currentFen} orientation={side} arrows={arrows} interactive onMove={handleBoardMove} />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleBack} disabled={history.length <= 1}>
              <Undo2 className="w-3.5 h-3.5" /> Back
            </Button>
            <Button variant="outline" size="sm" onClick={handleReset}>
              <RotateCcw className="w-3.5 h-3.5" /> Start
            </Button>
            <Button variant="brand" size="sm" onClick={() => void askCloudEval()} disabled={cloudLoading} className="ml-auto">
              <Cpu className="w-3.5 h-3.5" />
              {cloudLoading ? "Querying..." : "Ask Cloud Stockfish"}
            </Button>
          </div>
          {cloudPvs !== null && (
            <Card>
              <CardContent className="p-3 text-xs space-y-1.5">
                <div className="text-[10px] uppercase font-bold text-muted-foreground">
                  Lichess Cloud Eval (Top 3)
                </div>
                {cloudPvs.length === 0 ? (
                  <div className="text-muted-foreground">No cloud eval cached on Lichess for this position yet.</div>
                ) : (
                  cloudPvs.slice(0, 3).map((pv, i) => {
                    const firstUci = pv.moves.split(/\s+/)[0];
                    let san = firstUci;
                    try {
                      const c = new Chess(currentFen);
                      const mv = c.move({ from: firstUci.slice(0, 2), to: firstUci.slice(2, 4), promotion: firstUci[4] });
                      if (mv) san = mv.san;
                    } catch {
                      // keep uci
                    }
                    const label = pv.mate ? `M${pv.mate}` : formatEvalScore(pv.cp ?? 0, null);
                    return (
                      <div key={i} className="flex items-center justify-between bg-muted/50 px-2.5 py-1 rounded-md font-mono">
                        <span>
                          <strong style={{ color: i === 0 ? "#22c55e" : i === 1 ? "#3b82f6" : "#f59e0b" }}>{san}</strong>{" "}
                          <span className="text-muted-foreground text-[10px]">
                            {pv.moves.split(/\s+/).slice(1, 5).join(" ")}
                          </span>
                        </span>
                        <span className="font-bold">{label}</span>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-3">
          <ExpandablePanel
            title={`Your Move Tree (${side})`}
            subtitle="Click any move to explore"
            noPadding
            previewMaxHeight="max-h-[250px]"
          >
            {loading && !data ? (
              <div className="p-6 text-xs text-muted-foreground text-center">Loading tree...</div>
            ) : !data || data.treeMoves.length === 0 ? (
              <div className="p-6 text-xs text-muted-foreground text-center">
                No synced games reached this position yet. Step back or switch color.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Move</TableHead>
                    <TableHead className="text-center">Games</TableHead>
                    <TableHead className="w-40">W / D / L</TableHead>
                    <TableHead className="text-center">Avg Eval</TableHead>
                    <TableHead className="text-center">Avg CP Loss</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.treeMoves.map((m) => (
                    <TableRow key={m.uci} onClick={() => navigateFen(m.fenAfter)} className="cursor-pointer">
                      <TableCell className="font-mono font-bold">
                        {m.san}
                        {!m.isUserMove && (
                          <span className="ml-1.5 text-[9px] font-sans text-muted-foreground font-normal">opp</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {m.games} <span className="text-muted-foreground">({m.share}%)</span>
                      </TableCell>
                      <TableCell>
                        <BarBreakdown wins={m.wins} draws={m.draws} losses={m.losses} height={7} />
                        <div className="text-[10px] text-muted-foreground mt-0.5 tabular-nums">{m.winRate}% win</div>
                      </TableCell>
                      <TableCell className="text-center font-mono tabular-nums">
                        {formatEvalScore(m.avgEvalAfterCp, null)}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {m.avgCpLoss !== null ? (
                          <span
                            className={
                              m.avgCpLoss >= 80
                                ? "text-red-600 dark:text-red-400 font-bold"
                                : "text-muted-foreground"
                            }
                          >
                            {m.avgCpLoss}
                          </span>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </ExpandablePanel>

          {data && data.studyPlan.length > 0 && (
            <ExpandablePanel
              title={`Personalized ${side === "white" ? "White" : "Black"} Study Plan`}
              icon={<Sparkles className="w-3.5 h-3.5 text-brand" />}
              previewMaxHeight="max-h-[210px]"
            >
              <div className="space-y-2">
                {data.studyPlan.map((step) => (
                  <div key={step.priority} className="rounded-lg bg-secondary/60 border border-border p-2.5 flex items-start gap-2.5 text-xs">
                    <span className="w-5 h-5 rounded-full bg-brand/20 text-brand font-bold flex items-center justify-center shrink-0 text-[11px]">
                      {step.priority}
                    </span>
                    <div className="flex-1">
                      <div className="font-semibold">{step.title}</div>
                      <p className="text-muted-foreground mt-0.5 leading-snug">{step.detail}</p>
                      {step.targetFen && (
                        <Button
                          variant="link"
                          size="xs"
                          onClick={() => navigateFen(step.targetFen!)}
                          className="px-0 h-auto mt-1 text-foreground"
                        >
                          Load position on board →
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </ExpandablePanel>
          )}
        </div>
      </div>

      {data && data.leaks.length > 0 && (
        <ExpandablePanel
          title="Recurring Opening Leaks"
          subtitle="Click any leak to load it into the Coach Drill & Move Tree"
          icon={<BookOpen className="w-3.5 h-3.5 text-red-500" />}
          className="mb-3"
          footerHint={
            data.leaks.length > 3
              ? `Showing 3 of ${data.leaks.length} leaks · Open full view`
              : undefined
          }
          expandedContent={renderLeaks(data.leaks)}
        >
          {renderLeaks(data.leaks.slice(0, 3))}
        </ExpandablePanel>
      )}

      {data && (
        <ExpandablePanel
          title={`Opening Families (${data.families.length})`}
          subtitle="Expand any row to see its strategic plan & pawn breaks"
          noPadding
          previewMaxHeight="max-h-[290px]"
          footerHint={
            data.families.length > 6
              ? `Showing 6 of ${data.families.length} families · Open full view`
              : undefined
          }
          expandedContent={renderFamiliesTable(data.families.slice(0, 25))}
        >
          {renderFamiliesTable(data.families.slice(0, 6))}
        </ExpandablePanel>
      )}
    </div>
  );
}
