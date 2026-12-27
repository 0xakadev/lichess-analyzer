"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, ChevronLeft, ChevronRight, Flame } from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useApp } from "@/lib/context";
import { formatClock, formatEvalScore, formatRelativeDate, speedLabel, statusLabel } from "@/lib/format";
import type { GlobalFilters } from "@/lib/types";
import { FilterBar } from "@/components/layout/FilterBar";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { SpecialChessBadge } from "@/components/chess/MoveBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { cn } from "@/lib/utils";

export interface LossesResponse {
  totalLosses: number;
  thrownGamesCount: number;
  thrownRate: number;
  byReason: {
    reason: string;
    label: string;
    count: number;
    share: number;
    avgAccuracy: number | null;
    avgBlunders: number | null;
  }[];
  byPhase: { phase: string; count: number; share: number }[];
  moveHistogram: { label: string; count: number }[];
  biggestThrows: {
    id: string;
    speed: string;
    created_at: number;
    opponent_name: string;
    opponent_rating: number | null;
    user_color: string;
    max_advantage_cp: number;
    turning_point_ply: number | null;
    loss_phase: string | null;
    opening_name: string | null;
  }[];
  losses: {
    id: string;
    speed: string;
    created_at: number;
    status: string;
    user_color: string;
    opponent_name: string;
    opponent_rating: number | null;
    opening_name: string | null;
    has_analysis: number;
    user_accuracy: number | null;
    blunders: number;
    loss_reason: string;
    loss_reason_label: string;
    loss_phase: string;
    turning_point_ply: number | null;
    max_advantage_cp: number | null;
    summary: string | null;
    turningMove: {
      ply: number;
      moveNumber: number;
      san: string;
      bestSan: string | null;
      evalBeforeCp: number | null;
      evalAfterCp: number | null;
      winPctLoss: number | null;
      clockRemainingSec: number | null;
      coachNote: string;
    } | null;
  }[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export function LossesClient({
  initialData,
  initialUsername,
  initialFilters,
  initialReason = "all",
  initialPhase = "all",
}: {
  initialData: LossesResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
  initialReason?: string;
  initialPhase?: string;
}) {
  const { username, filters, refreshTick } = useApp();
  const [reason, setReason] = useState(initialReason);
  const [phase, setPhase] = useState(initialPhase);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LossesResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialReason}:${initialPhase}:1:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${reason}:${phase}:${page}:${refreshTick}`;
  const skippedHydrationFetch = useRef(false);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setPage(1);
  }, [username, filters, reason, phase]);

  useEffect(() => {
    if (initialData && !skippedHydrationFetch.current && currentKey === initialKey) {
      skippedHydrationFetch.current = true;
      return;
    }
    let active = true;
    setLoading(true);
    apiGet<LossesResponse>(
      `/api/users/${encodeURIComponent(username)}/losses${filterQuery(filters, {
        reason,
        phase,
        page,
        pageSize: 20,
      })}`
    )
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, filters, reason, phase, page, refreshTick, initialData, currentKey, initialKey]);

  const renderHistogram = (h: number) => (
    <div style={{ width: "100%", height: h }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data?.moveHistogram ?? []} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
          <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.35 }}
            contentStyle={{
              backgroundColor: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              fontSize: 12,
              color: "var(--popover-foreground)",
            }}
            itemStyle={{ color: "var(--popover-foreground)" }}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
            formatter={(v: unknown) => [`${v} losses`, "Decisive turn"]}
          />
          <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {(data?.moveHistogram ?? []).map((b, i) => (
              <Cell
                key={b.label}
                fill={i === 1 ? "#ef4444" : i === 2 ? "#f59e0b" : "#3b82f6"}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  const renderThrows = (rows: LossesResponse["biggestThrows"]) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
      {rows.map((g) => (
        <Link
          key={g.id}
          href={g.turning_point_ply !== null ? `/games/${g.id}?ply=${g.turning_point_ply}` : `/games/${g.id}`}
          className="rounded-lg bg-secondary/60 text-card-foreground hover:text-card-foreground border border-border p-3 hover:border-red-500/60 transition-colors block"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
              <SpecialChessBadge type="critical" size="xs" showLabel={false} />
              Peak +{(g.max_advantage_cp / 100).toFixed(1)}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
              <TimeControlIcon speed={g.speed} size={13} />
              {speedLabel(g.speed)}
            </span>
          </div>
          <div className="text-xs font-semibold truncate">
            vs {g.opponent_name} {g.opponent_rating ? `(${g.opponent_rating})` : ""}
          </div>
          <div className="text-[11px] text-muted-foreground truncate mt-0.5">
            {g.opening_name ?? "—"} · threw in {g.loss_phase ?? "middlegame"}
          </div>
        </Link>
      ))}
    </div>
  );

  return (
    <div>
      <PageHeader title="Losses" subtitle="See why you lost and jump to the turning point." />

      <FilterBar />

      {loading && !data ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">Analyzing losses...</Card>
      ) : null}

      {data && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <button
              onClick={() => setReason("all")}
              className={cn(
                "rounded-xl border border-border bg-card text-card-foreground hover:text-card-foreground p-3.5 text-left cursor-pointer transition-colors shadow-xs",
                reason === "all" ? "border-brand bg-secondary/70" : "hover:bg-accent/50"
              )}
            >
              <div className="text-[10px] uppercase text-muted-foreground font-medium">All Losses</div>
              <div className="font-heading text-2xl font-bold tabular-nums">{data.totalLosses}</div>
              <div className="text-[10px] text-muted-foreground">Click any card to filter</div>
            </button>

            <button
              onClick={() => setReason("thrown")}
              className={cn(
                "rounded-xl border border-border border-l-[3px] border-l-red-500 bg-card text-card-foreground hover:text-card-foreground p-3.5 text-left cursor-pointer transition-colors shadow-xs",
                reason === "thrown" ? "border-brand bg-secondary/70" : "hover:bg-accent/50"
              )}
            >
              <div className="text-[10px] uppercase text-red-600 dark:text-red-400 font-medium">
                Thrown Winning Games
              </div>
              <div className="font-heading text-2xl font-bold tabular-nums text-red-600 dark:text-red-400">
                {data.thrownGamesCount}
              </div>
              <div className="text-[10px] text-muted-foreground">{data.thrownRate}% of all losses (had ≥ +2.0)</div>
            </button>

            {data.byReason.slice(0, 8).map((r) => (
              <button
                key={r.reason}
                onClick={() => setReason(reason === r.reason ? "all" : r.reason)}
                className={cn(
                  "rounded-xl border border-border bg-card text-card-foreground hover:text-card-foreground p-3.5 text-left cursor-pointer transition-colors shadow-xs",
                  reason === r.reason ? "border-brand bg-secondary/70" : "hover:bg-accent/50"
                )}
              >
                <div className="text-[10px] uppercase text-muted-foreground truncate font-medium">{r.label}</div>
                <div className="font-heading text-xl font-bold tabular-nums mt-0.5">{r.count}</div>
                <div className="text-[10px] text-brand tabular-nums">
                  {r.share}% of losses{r.avgAccuracy !== null ? ` · ${r.avgAccuracy}% acc` : ""}
                </div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <ExpandablePanel
              title="Phase Where Game Was Lost"
              headerRight={
                phase !== "all" ? (
                  <Button variant="link" size="xs" onClick={() => setPhase("all")}>
                    Clear
                  </Button>
                ) : undefined
              }
            >
              <div className="space-y-1.5">
                {data.byPhase.map((p) => {
                  const cls =
                    p.phase === "opening"
                      ? "bg-amber-500"
                      : p.phase === "middlegame"
                        ? "bg-red-500"
                        : p.phase === "endgame"
                          ? "bg-blue-500"
                          : "bg-muted-foreground";
                  return (
                    <button
                      key={p.phase}
                      onClick={() => setPhase(phase === p.phase ? "all" : p.phase)}
                      className={cn(
                        "w-full text-left p-2 rounded-lg border text-card-foreground hover:text-card-foreground transition-colors cursor-pointer",
                        phase === p.phase ? "border-brand bg-secondary/70" : "border-transparent hover:bg-muted/50"
                      )}
                    >
                      <div className="flex justify-between text-xs mb-1">
                        <span className="capitalize font-medium">{p.phase}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {p.count} losses ({p.share}%)
                        </span>
                      </div>
                      <Progress value={p.share} indicatorClassName={cls} />
                    </button>
                  );
                })}
              </div>
            </ExpandablePanel>

            <ExpandablePanel
              title="Decisive Mistakes by Move #"
              expandedContent={renderHistogram(400)}
            >
              {renderHistogram(165)}
            </ExpandablePanel>
          </div>

          {data.biggestThrows.length > 0 && (
            <ExpandablePanel
              title="Biggest Thrown Games"
              icon={<Flame className="w-3.5 h-3.5 text-red-500" />}
              footerHint={
                data.biggestThrows.length > 3
                  ? `Showing 3 of ${data.biggestThrows.length} throws · Open full view`
                  : undefined
              }
              expandedContent={renderThrows(data.biggestThrows)}
            >
              {renderThrows(data.biggestThrows.slice(0, 3))}
            </ExpandablePanel>
          )}

          <ExpandablePanel
            title={`Lost Games Autopsy (${data.pagination.total})`}
            icon={<AlertTriangle className="w-3.5 h-3.5 text-brand" />}
            noPadding
            previewMaxHeight="max-h-[300px]"
            headerRight={
              reason !== "all" || phase !== "all" ? (
                <Button
                  variant="link"
                  size="xs"
                  onClick={() => {
                    setReason("all");
                    setPhase("all");
                  }}
                >
                  Reset
                </Button>
              ) : undefined
            }
          >
            <div className="divide-y divide-border">
              {data.losses.map((l) => (
                <div
                  key={l.id}
                  className="p-3.5 hover:bg-muted/30 flex flex-wrap items-start justify-between gap-3 transition-colors"
                >
                  <div className="flex-1 min-w-[260px]">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <Badge variant="destructive" className="uppercase">
                        {l.loss_reason_label}
                      </Badge>
                      {l.status === "mate" && (
                        <SpecialChessBadge type="checkmate_dark" size="xs" showLabel={false} />
                      )}
                      <Badge variant="outline" className="capitalize font-normal text-muted-foreground">
                        {l.loss_phase}
                      </Badge>
                      <span className="text-xs font-semibold">
                        vs {l.opponent_name} {l.opponent_rating ? `(${l.opponent_rating})` : ""}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {speedLabel(l.speed)} · {statusLabel(l.status)} · {formatRelativeDate(l.created_at)}
                      </span>
                    </div>
                    <p className="text-xs text-foreground/90 leading-relaxed">{l.summary}</p>
                    {l.turningMove && (
                      <div className="text-[11px] text-muted-foreground mt-1 flex flex-wrap items-center gap-3 font-mono">
                        <span className="inline-flex items-center gap-1.5">
                          <SpecialChessBadge type="critical" size="xs" showLabel={false} />
                          <span>
                            Turning point:{" "}
                            <strong className="text-red-600 dark:text-red-400">
                              {l.turningMove.moveNumber}. {l.turningMove.san}
                            </strong>
                          </span>
                          {l.turningMove.bestSan ? (
                            <>
                              {" "}
                              (best:{" "}
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                {l.turningMove.bestSan}
                              </strong>
                              )
                            </>
                          ) : null}
                        </span>
                        <span>
                          Eval: {formatEvalScore(l.turningMove.evalBeforeCp, null)} →{" "}
                          {formatEvalScore(l.turningMove.evalAfterCp, null)}
                        </span>
                        {l.turningMove.clockRemainingSec !== null && (
                          <span>Clock left: {formatClock(l.turningMove.clockRemainingSec)}</span>
                        )}
                      </div>
                    )}
                  </div>
                  <Button variant="outline" size="sm" asChild>
                    <Link
                      href={l.turning_point_ply !== null ? `/games/${l.id}?ply=${l.turning_point_ply}` : `/games/${l.id}`}
                    >
                      Review Turning Point →
                    </Link>
                  </Button>
                </div>
              ))}
            </div>

            {data.pagination.totalPages > 1 && (
              <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Page {data.pagination.page} of {data.pagination.totalPages}
                </span>
                <div className="flex gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.min(data.pagination.totalPages, p + 1))}
                    disabled={page >= data.pagination.totalPages}
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </ExpandablePanel>
        </div>
      )}
    </div>
  );
}
