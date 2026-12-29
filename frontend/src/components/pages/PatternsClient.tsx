"use client";

import React, { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ExternalLink,
  Play,
  Swords,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useFilters } from "@/lib/context";
import { formatEvalScore, speedLabel } from "@/lib/format";
import type { GlobalFilters, PatternEventItem } from "@/lib/types";
import { FilterBar } from "@/components/layout/FilterBar";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { MiniBoardPreview } from "@/components/chess/MiniBoardPreview";
import { SpecialChessBadge, patternToSpecialBadge } from "@/components/chess/MoveBadge";
import {
  PuzzleBoardTrainer,
  type MotifCount,
  type PuzzleDrillItem,
} from "@/components/chess/PuzzleBoardTrainer";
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
  drills: PuzzleDrillItem[];
  motifCounts?: MotifCount[];
  filteredOutHopelessCount?: number;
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
  const { username, filters, refreshTick } = useFilters();
  const [tab, setTab] = useState<"mistakes" | "missed" | "drills">(initialTab);
  const [selectedType, setSelectedType] = useState<string | null>(initialType);
  const [trainerMotif, setTrainerMotif] = useState<string>("all");

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialFilters.from ?? ""}:${initialFilters.to ?? ""}:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${filters.from ?? ""}:${filters.to ?? ""}:${refreshTick}`;
  const isInitialMatch = Boolean(initialData) && currentKey === initialKey;

  const query = useQuery({
    queryKey: ["user", username.toLowerCase(), "patterns", filters, refreshTick],
    queryFn: ({ signal }) =>
      apiGet<PatternsResponse>(
        `/api/users/${encodeURIComponent(username)}/patterns${filterQuery(filters)}`,
        signal
      ),
    initialData: isInitialMatch ? initialData! : undefined,
    placeholderData: keepPreviousData,
  });

  const data = query.data ?? null;
  const loading = query.isPending || (query.isFetching && !data);

  const groups = tab === "mistakes" ? data?.mistakes ?? [] : data?.missedPatterns ?? [];
  const activeGroup = groups.find((g) => g.pattern_type === selectedType) ?? groups[0] ?? null;
  const drills = data?.drills ?? [];

  const jumpToTrainer = (motif = "all") => {
    setTrainerMotif(motif);
    setTab("drills");
  };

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
        title="Patterns & Puzzle Trainer"
        subtitle={`Break down recurring leaks and solve tactical puzzles from ${data?.analyzedGames ?? 0} analyzed games.`}
      />

      <FilterBar />

      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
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
              Solve Your Missed Tactics ({drills.length})
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {tab !== "drills" && drills.length > 0 && (
          <Button variant="brand" size="sm" onClick={() => jumpToTrainer("all")}>
            <Swords className="w-3.5 h-3.5" />
            Launch Puzzle Trainer
          </Button>
        )}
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="text-[10px] py-0.5 px-2 font-normal">
                        Recent: <strong className="tabular-nums mx-0.5">{activeGroup.recentRate ?? 0}/10g</strong> vs
                        Earlier: <strong className="tabular-nums ml-0.5">{activeGroup.olderRate ?? 0}/10g</strong>
                      </Badge>
                      {drills.some(
                        (d) =>
                          d.pattern_type === activeGroup.pattern_type ||
                          (d.motifs && d.motifs.includes(activeGroup.pattern_type))
                      ) && (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="h-6 text-[11px] px-2"
                          onClick={() => jumpToTrainer(activeGroup.pattern_type)}
                        >
                          <Play className="w-3 h-3 text-brand" />
                          Train this motif
                        </Button>
                      )}
                    </div>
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
        <PuzzleBoardTrainer
          puzzles={drills}
          motifCounts={data.motifCounts ?? []}
          initialMotif={trainerMotif}
          filteredOutHopelessCount={data.filteredOutHopelessCount ?? 0}
        />
      )}
    </div>
  );
}
