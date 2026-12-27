"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  Play,
  SkipForward,
  Target,
  TrendingDown,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { playChessSound } from "@/lib/chessAudio";
import { useApp } from "@/lib/context";
import { formatEvalScore, speedLabel } from "@/lib/format";
import type { GlobalFilters, PatternEventItem } from "@/lib/types";
import { FilterBar } from "@/components/layout/FilterBar";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { ChessBoard, type BoardArrow } from "@/components/chess/ChessBoard";
import { MiniBoardPreview } from "@/components/chess/MiniBoardPreview";
import { SpecialChessBadge, patternToSpecialBadge } from "@/components/chess/MoveBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { cn } from "@/lib/utils";

export interface PatternGroup {
  category: "mistake" | "missed_pattern";
  pattern_type: string;
  label: string;
  tip: string;
  count: number;
  per10Games: number;
  avgCpLoss: number;
  totalCpLoss: number;
  avgWinPctLoss: number | null;
  trend: "improving" | "worsening" | "steady";
  recentRate: number | null;
  olderRate: number | null;
  examples: PatternEventItem[];
}

export interface PatternsResponse {
  analyzedGames: number;
  mistakes: PatternGroup[];
  missedPatterns: PatternGroup[];
  drills: PatternEventItem[];
}

export function PatternsClient({
  initialData,
  initialUsername,
  initialFilters,
  initialTab = "mistakes",
  initialType = null,
}: {
  initialData: PatternsResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
  initialTab?: "mistakes" | "missed" | "drills";
  initialType?: string | null;
}) {
  const { username, filters, refreshTick, settings } = useApp();
  const [tab, setTab] = useState<"mistakes" | "missed" | "drills">(initialTab);
  const [selectedType, setSelectedType] = useState<string | null>(initialType);
  const [data, setData] = useState<PatternsResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);

  const [drillIdx, setDrillIdx] = useState(0);
  const [drillStatus, setDrillStatus] = useState<"solving" | "correct" | "wrong" | "revealed">("solving");
  const [showHint, setShowHint] = useState(false);
  const [score, setScore] = useState({ solved: 0, attempts: 0 });
  const [drillFenOverride, setDrillFenOverride] = useState<string | null>(null);
  const [drillLastMove, setDrillLastMove] = useState<[string, string] | null>(null);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${refreshTick}`;
  const skippedHydrationFetch = useRef(false);

  useEffect(() => {
    if (initialData && !skippedHydrationFetch.current && currentKey === initialKey) {
      skippedHydrationFetch.current = true;
      return;
    }
    let active = true;
    setLoading(true);
    apiGet<PatternsResponse>(`/api/users/${encodeURIComponent(username)}/patterns${filterQuery(filters)}`)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, filters, refreshTick, initialData, currentKey, initialKey]);

  const groups = tab === "mistakes" ? data?.mistakes ?? [] : data?.missedPatterns ?? [];
  const activeGroup = groups.find((g) => g.pattern_type === selectedType) ?? groups[0] ?? null;

  const drills = data?.drills ?? [];
  const currentDrill = drills[drillIdx % Math.max(1, drills.length)] ?? null;

  const resetDrillState = (nextIdx: number) => {
    setDrillIdx(nextIdx);
    setDrillStatus("solving");
    setShowHint(false);
    setDrillFenOverride(null);
    setDrillLastMove(null);
  };

  const handleDrillMove = (from: string, to: string, san: string, uci: string, fenAfter: string) => {
    if (!currentDrill) return;
    if (drillStatus === "correct" || drillStatus === "revealed") return;
    const opts = { enabled: settings.soundEnabled, volume: settings.soundVolume };
    setScore((s) => ({ ...s, attempts: s.attempts + 1 }));
    if (uci.slice(0, 4) === currentDrill.best_uci.slice(0, 4)) {
      playChessSound(san.endsWith("#") ? "checkmate" : "correct", opts);
      setDrillStatus("correct");
      setScore((s) => ({ ...s, solved: s.solved + 1 }));
      setDrillFenOverride(fenAfter);
      setDrillLastMove([from, to]);
    } else {
      playChessSound("wrong", opts);
      setDrillStatus("wrong");
    }
  };

  const drillArrows: BoardArrow[] = [];
  if (currentDrill) {
    if (showHint && drillStatus !== "correct" && drillStatus !== "revealed") {
      drillArrows.push({
        orig: currentDrill.best_uci.slice(0, 2),
        dest: currentDrill.best_uci.slice(0, 2),
        brush: "yellow",
      });
    }
    if (drillStatus === "revealed" || drillStatus === "correct") {
      drillArrows.push({
        orig: currentDrill.best_uci.slice(0, 2),
        dest: currentDrill.best_uci.slice(2, 4),
        brush: "green",
      });
    }
  }

  const renderExamplesGrid = (rows: PatternEventItem[]) => (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
      {rows.map((ex, i) => (
        <Card key={ex.id ?? i}>
          <CardContent className="p-2.5 flex gap-2.5 items-start">
            <MiniBoardPreview
              fen={ex.fen_before}
              orientation={ex.user_color}
              size={112}
              arrows={[
                { orig: ex.played_uci.slice(0, 2), dest: ex.played_uci.slice(2, 4), brush: "red" },
                { orig: ex.best_uci.slice(0, 2), dest: ex.best_uci.slice(2, 4), brush: "green" },
              ]}
            />
            <div className="flex-1 min-w-0 text-xs">
              <div className="flex items-center justify-between gap-1 mb-0.5">
                <span className="font-semibold truncate">vs {ex.opponent_name ?? "Opponent"}</span>
                <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground shrink-0">
                  <TimeControlIcon speed={ex.speed} size={13} />
                  {speedLabel(ex.speed)}
                </span>
              </div>
              <div className="font-mono text-[11px] mb-1">
                <span className="text-red-600 dark:text-red-400">Played {ex.played_san}</span>
                {" · "}
                <span className="text-emerald-600 dark:text-emerald-400">Best {ex.best_san}</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-snug mb-1.5">{ex.explanation}</p>
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-muted-foreground tabular-nums font-mono">
                  {formatEvalScore(ex.eval_before_cp, null)} → {formatEvalScore(ex.eval_after_cp, null)}
                </span>
                <Link
                  href={`/games/${ex.game_id}?ply=${ex.ply}`}
                  className="text-foreground hover:underline inline-flex items-center gap-0.5 font-medium"
                >
                  Open Review <ExternalLink className="w-2.5 h-2.5" />
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Patterns"
        subtitle={`Recurring mistakes and drills from ${data?.analyzedGames ?? 0} analyzed games.`}
      />

      <FilterBar />

      <div className="mb-3">
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as "mistakes" | "missed" | "drills");
            setSelectedType(null);
          }}
        >
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="mistakes">Mistakes You Repeat ({data?.mistakes.length ?? 0})</TabsTrigger>
            <TabsTrigger value="missed">Tactics You Miss ({data?.missedPatterns.length ?? 0})</TabsTrigger>
            <TabsTrigger value="drills">
              <Play className="w-3.5 h-3.5 text-brand" />
              Drill Your Own Mistakes ({drills.length})
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {loading && !data ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">Detecting recurring patterns...</Card>
      ) : null}

      {data && (tab === "mistakes" || tab === "missed") && (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-3 items-start">
          <ExpandablePanel
            title={tab === "mistakes" ? "Mistakes" : "Missed Tactics"}
            subtitle={`${groups.length} types`}
            noPadding
            previewMaxHeight="max-h-[420px]"
          >
            <div className="divide-y divide-border">
              {groups.length === 0 ? (
                <div className="p-6 text-xs text-muted-foreground text-center">No patterns detected for this filter.</div>
              ) : (
                groups.map((g) => {
                  const isActive = activeGroup?.pattern_type === g.pattern_type;
                  return (
                    <button
                      key={g.pattern_type}
                      onClick={() => setSelectedType(g.pattern_type)}
                      className={cn(
                        "w-full text-left p-3 transition-colors cursor-pointer",
                        isActive ? "bg-secondary/80 border-l-[3px] border-l-brand" : "hover:bg-muted/40"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <span className="inline-flex items-center gap-2 font-semibold text-xs min-w-0">
                          <SpecialChessBadge type={patternToSpecialBadge(g.pattern_type)} size="sm" showLabel={false} />
                          <span className="truncate">{g.label}</span>
                        </span>
                        <span className="font-mono font-bold text-xs tabular-nums text-brand shrink-0">{g.count}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                        <span>{g.per10Games}/10g</span>
                        <span>Avg -{(g.avgCpLoss / 100).toFixed(1)}</span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-0.5 font-medium",
                            g.trend === "improving"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : g.trend === "worsening"
                                ? "text-red-600 dark:text-red-400"
                                : "text-muted-foreground"
                          )}
                        >
                          {g.trend === "improving" ? (
                            <TrendingDown className="w-3 h-3" />
                          ) : g.trend === "worsening" ? (
                            <TrendingUp className="w-3 h-3" />
                          ) : null}
                          {g.trend}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </ExpandablePanel>

          {activeGroup && (
            <div className="space-y-3">
              <Card className="border-l-[3px] border-l-brand">
                <CardContent className="p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 mb-1.5">
                    <div>
                      <h2 className="font-heading text-base font-bold inline-flex items-center gap-2">
                        <SpecialChessBadge type={patternToSpecialBadge(activeGroup.pattern_type)} size="sm" showLabel={false} />
                        {activeGroup.label}
                      </h2>
                      <div className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                        <strong className="text-foreground">{activeGroup.count}×</strong> ({activeGroup.per10Games}/10g) · Avg{" "}
                        <strong className="text-red-600 dark:text-red-400">
                          -{(activeGroup.avgCpLoss / 100).toFixed(2)}
                        </strong>{" "}
                        · Total{" "}
                        <strong className="text-red-600 dark:text-red-400">
                          -{(activeGroup.totalCpLoss / 100).toFixed(0)}p
                        </strong>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-[10px] py-0.5 px-2 font-normal">
                      Recent 30: <strong className="tabular-nums mx-0.5">{activeGroup.recentRate ?? 0}/10g</strong> vs
                      Earlier: <strong className="tabular-nums ml-0.5">{activeGroup.olderRate ?? 0}/10g</strong>
                    </Badge>
                  </div>
                  <p className="text-xs text-foreground/90 bg-secondary/60 p-2 rounded-lg border border-border">
                    <strong className="text-foreground">Habit:</strong> {activeGroup.tip}
                  </p>
                </CardContent>
              </Card>

              <ExpandablePanel
                title={`${activeGroup.label} Examples`}
                subtitle={`${activeGroup.examples.length} positions`}
                previewMaxHeight="max-h-[340px]"
                footerHint={
                  activeGroup.examples.length > 4
                    ? `Showing 4 of ${activeGroup.examples.length} examples · Open full view`
                    : undefined
                }
                expandedContent={renderExamplesGrid(activeGroup.examples)}
              >
                {renderExamplesGrid(activeGroup.examples.slice(0, 4))}
              </ExpandablePanel>
            </div>
          )}
        </div>
      )}

      {data && tab === "drills" && (
        <div>
          {!currentDrill ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">
              Not enough analyzed positions yet to build drills. Sync more games or run Stockfish analysis on a game!
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,560px)_1fr] gap-5 items-start">
              <div>
                <ChessBoard
                  fen={drillFenOverride ?? currentDrill.fen_before}
                  orientation={currentDrill.user_color}
                  lastMove={drillLastMove}
                  arrows={drillArrows}
                  interactive={drillStatus === "solving" || drillStatus === "wrong"}
                  onMove={handleDrillMove}
                />
              </div>

              <Card>
                <CardContent className="p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div className="flex items-center gap-2">
                      <Target className="w-4 h-4 text-brand" />
                      <span className="font-heading font-bold text-sm">
                        Drill {(drillIdx % drills.length) + 1} of {drills.length}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-muted-foreground">
                      Score: <strong className="text-emerald-600 dark:text-emerald-400">{score.solved}</strong>/
                      {score.attempts}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-2">
                      <SpecialChessBadge
                        type={patternToSpecialBadge(currentDrill.pattern_type)}
                        size="sm"
                        showLabel={false}
                      />
                      <Badge variant="brand" className="uppercase tracking-wider">
                        {currentDrill.label ?? currentDrill.pattern_type}
                      </Badge>
                    </div>
                    <h2 className="font-heading text-base font-bold mt-2">
                      Find the best move for <span className="capitalize">{currentDrill.user_color}</span>
                    </h2>
                    <p className="text-xs text-muted-foreground mt-1">
                      From your {speedLabel(currentDrill.speed)} game vs{" "}
                      <strong className="text-foreground">{currentDrill.opponent_name ?? "Opponent"}</strong>
                      {currentDrill.opening_name ? ` (${currentDrill.opening_name})` : ""} — move{" "}
                      {Math.floor(currentDrill.ply / 2) + 1}.
                    </p>
                  </div>

                  {drillStatus === "solving" && (
                    <p className="text-xs text-muted-foreground bg-muted/50 p-3 rounded-lg border border-border">
                      In the real game, you played{" "}
                      <strong className="text-red-600 dark:text-red-400 font-mono">{currentDrill.played_san}</strong>{" "}
                      (which cost <strong>{(currentDrill.cp_loss / 100).toFixed(1)}</strong> pawns). Play a better move on the board!
                    </p>
                  )}

                  {drillStatus === "wrong" && (
                    <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/40 text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
                      <XCircle className="w-4 h-4 shrink-0" />
                      Not the engine&apos;s best move — try again or use a hint!
                    </div>
                  )}

                  {(drillStatus === "correct" || drillStatus === "revealed") && (
                    <div
                      className={cn(
                        "p-3 rounded-lg border text-xs space-y-1.5",
                        drillStatus === "correct"
                          ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                          : "bg-muted/50 border-border text-foreground/90"
                      )}
                    >
                      <div className="font-bold flex items-center gap-1.5">
                        {drillStatus === "correct" && <CheckCircle2 className="w-4 h-4" />}
                        Best move: <span className="font-mono text-sm">{currentDrill.best_san}</span>
                      </div>
                      <p className="leading-relaxed">{currentDrill.explanation}</p>
                      {currentDrill.variation && (
                        <div className="text-[11px] font-mono text-muted-foreground">
                          Line: {currentDrill.variation.split(/\s+/).slice(0, 6).join(" ")}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {drillStatus !== "correct" && drillStatus !== "revealed" && (
                      <>
                        <Button variant="secondary" onClick={() => setShowHint(true)}>
                          <HelpCircle className="w-3.5 h-3.5" />
                          Hint (Highlight Piece)
                        </Button>
                        <Button variant="outline" onClick={() => setDrillStatus("revealed")}>
                          Reveal Solution
                        </Button>
                      </>
                    )}
                    <Button variant="brand" onClick={() => resetDrillState((drillIdx + 1) % drills.length)}>
                      Next Drill <SkipForward className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="outline" asChild className="ml-auto">
                      <Link href={`/games/${currentDrill.game_id}?ply=${currentDrill.ply}`}>
                        Full Game <ExternalLink className="w-3 h-3" />
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
