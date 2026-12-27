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
import { Clock, Flame, TrendingDown, TrendingUp } from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useApp } from "@/lib/context";
import { speedLabel, statusLabel } from "@/lib/format";
import type { GlobalFilters, RatingPoint, SpeedFilter } from "@/lib/types";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { FilterBar } from "@/components/layout/FilterBar";
import { RatingChart } from "@/components/charts/RatingChart";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface ReportsResponse {
  comparison: {
    speed: string;
    games: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    analyzedCount: number;
    avgAccuracy: number | null;
    avgAcpl: number | null;
    openingAcc: number | null;
    middlegameAcc: number | null;
    endgameAcc: number | null;
    blundersPerGame: number | null;
    mistakesPerGame: number | null;
    timeTroubleBlunders: number;
    flaggedLosses: number;
    flagLossRate: number;
    flaggedWins: number;
    matedLosses: number;
    resignedLosses: number;
    peakGame: { id: string; user_rating: number; created_at: number } | null;
    lowGame: { id: string; user_rating: number; created_at: number } | null;
    percentile: number | null;
    rank: number | null;
  }[];
  ratingHistory: RatingPoint[];
  colorSplit: {
    white: { games: number; wins: number; losses: number; draws: number; winRate: number; avgAccuracy: number | null };
    black: { games: number; wins: number; losses: number; draws: number; winRate: number; avgAccuracy: number | null };
  };
  terminations: { status: string; wins: number; losses: number; draws: number; total: number }[];
  timePresets: {
    label: string;
    games: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    flags: number;
    flagLossRate: number;
    ttBlunders: number;
  }[];
  tilt: {
    maxWinStreak: number;
    maxLossStreak: number;
    afterWinWinRate: number;
    afterLossWinRate: number;
    afterWinGames: number;
    afterLossGames: number;
    buckets: { label: string; games: number; winRate: number }[];
  };
  hourly: { hour: number; games: number; wins: number; losses: number; draws: number; winRate: number }[];
}

export function ReportsClient({
  initialData,
  initialUsername,
  initialFilters,
  initialSpeedParam,
}: {
  initialData: ReportsResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
  initialSpeedParam?: SpeedFilter;
}) {
  const { username, filters, setFilters, refreshTick } = useApp();
  const [data, setData] = useState<ReportsResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);

  // Sync URL ?speed= deep link (e.g. from Overview per-speed cards) into global filters once
  const appliedSpeedParam = useRef(false);
  useEffect(() => {
    if (initialSpeedParam && initialSpeedParam !== "all" && !appliedSpeedParam.current) {
      appliedSpeedParam.current = true;
      setFilters((f) => (f.speed === initialSpeedParam ? f : { ...f, speed: initialSpeedParam }));
    }
  }, [initialSpeedParam, setFilters]);

  const effectiveSpeed = initialSpeedParam && !appliedSpeedParam.current ? initialSpeedParam : filters.speed;
  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:0`;
  const currentKey = `${username}:${effectiveSpeed}:${filters.color}:${filters.days}:${refreshTick}`;
  const skippedHydrationFetch = useRef(false);

  useEffect(() => {
    if (initialData && !skippedHydrationFetch.current && currentKey === initialKey) {
      skippedHydrationFetch.current = true;
      return;
    }
    let active = true;
    setLoading(true);
    apiGet<ReportsResponse>(
      `/api/users/${encodeURIComponent(username)}/reports${filterQuery({ ...filters, speed: effectiveSpeed })}`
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
  }, [username, filters, effectiveSpeed, refreshTick, initialData, currentKey, initialKey]);

  const renderHourlyChart = (h: number) => (
    <div style={{ width: "100%", height: h }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data?.hourly ?? []} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="hour" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} tickFormatter={(hr) => `${hr}h`} />
          <YAxis domain={[0, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} unit="%" />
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
            labelFormatter={(hr) => `${String(hr).padStart(2, "0")}:00 UTC`}
            formatter={(v: unknown, _n, p) => [`${v}% (${p?.payload?.games ?? 0} games)`, "Win Rate"]}
          />
          <Bar dataKey="winRate" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {(data?.hourly ?? []).map((hr) => (
              <Cell
                key={hr.hour}
                fill={hr.games < 3 ? "#525252" : hr.winRate >= 52 ? "#22c55e" : hr.winRate >= 42 ? "#f59e0b" : "#ef4444"}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <div>
      <PageHeader title="Reports" subtitle="Compare time controls, tilt, color splits, and hourly form." />

      <FilterBar />

      {loading && !data ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">Loading time-control report...</Card>
      ) : null}

      {data && (
        <div className="space-y-3">
          <ExpandablePanel
            title="Side-by-Side Comparison"
            subtitle="Click Peak / Low ratings to inspect the game"
            noPadding
            previewMaxHeight="max-h-[210px]"
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Speed</TableHead>
                  <TableHead className="text-center">Games</TableHead>
                  <TableHead className="text-center">W / D / L</TableHead>
                  <TableHead className="text-center">Accuracy</TableHead>
                  <TableHead className="text-center">ACPL</TableHead>
                  <TableHead className="text-center">O / M / E Acc</TableHead>
                  <TableHead className="text-center">Blunders/g</TableHead>
                  <TableHead className="text-center">Flag % of Losses</TableHead>
                  <TableHead className="text-center">Peak / Low</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.comparison.map((row) => (
                  <TableRow key={row.speed}>
                    <TableCell className="font-semibold whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <TimeControlIcon speed={row.speed} size={16} />
                        {speedLabel(row.speed)}
                      </span>
                      {row.percentile !== null && (
                        <span className="block text-[10px] text-muted-foreground font-normal">
                          Better than {row.percentile}%
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-center tabular-nums font-semibold">{row.games}</TableCell>
                    <TableCell className="text-center tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400">{row.wins}</span> /{" "}
                      <span className="text-muted-foreground">{row.draws}</span> /{" "}
                      <span className="text-red-600 dark:text-red-400">{row.losses}</span>
                      <div className="text-[10px] text-muted-foreground">{row.winRate}% win</div>
                    </TableCell>
                    <TableCell className="text-center tabular-nums font-semibold">
                      {row.avgAccuracy !== null ? `${row.avgAccuracy}%` : "—"}
                    </TableCell>
                    <TableCell className="text-center tabular-nums">{row.avgAcpl ?? "—"}</TableCell>
                    <TableCell className="text-center tabular-nums text-muted-foreground">
                      {row.openingAcc ?? "—"} / {row.middlegameAcc ?? "—"} / {row.endgameAcc ?? "—"}
                    </TableCell>
                    <TableCell className="text-center tabular-nums text-red-600 dark:text-red-400">
                      {row.blundersPerGame ?? "—"}
                    </TableCell>
                    <TableCell className="text-center tabular-nums">
                      <span
                        className={`font-semibold ${
                          row.flagLossRate >= 35
                            ? "text-red-600 dark:text-red-400"
                            : row.flagLossRate >= 20
                              ? "text-brand"
                              : "text-muted-foreground"
                        }`}
                      >
                        {row.flagLossRate}%
                      </span>
                      <div className="text-[10px] text-muted-foreground">
                        {row.flaggedLosses}L / {row.flaggedWins}W
                      </div>
                    </TableCell>
                    <TableCell className="text-center tabular-nums whitespace-nowrap">
                      {row.peakGame ? (
                        <Link
                          href={`/games/${row.peakGame.id}`}
                          className="text-emerald-600 dark:text-emerald-400 hover:underline font-semibold"
                        >
                          {row.peakGame.user_rating}
                        </Link>
                      ) : (
                        "—"
                      )}
                      {" / "}
                      {row.lowGame ? (
                        <Link href={`/games/${row.lowGame.id}`} className="text-red-600 dark:text-red-400 hover:underline">
                          {row.lowGame.user_rating}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ExpandablePanel>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <ExpandablePanel
              title={`Rating History (${speedLabel(effectiveSpeed)})`}
              icon={<TrendingUp className="w-3.5 h-3.5 text-brand" />}
              className="lg:col-span-2"
              expandedContent={<RatingChart data={data.ratingHistory} height={460} />}
            >
              <RatingChart data={data.ratingHistory} height={185} />
            </ExpandablePanel>

            <ExpandablePanel title="White vs Black Split">
              <div className="space-y-2.5">
                {(["white", "black"] as const).map((side) => {
                  const c = data.colorSplit[side];
                  return (
                    <div key={side} className="rounded-lg bg-secondary/60 border border-border p-2.5">
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-3.5 h-3.5 rounded-sm border ${
                              side === "white"
                                ? "bg-white border-neutral-400 dark:bg-neutral-100 dark:border-border"
                                : "bg-neutral-900 border-border"
                            }`}
                          />
                          <span className="font-semibold text-xs capitalize">{side}</span>
                          <span className="text-[11px] text-muted-foreground">({c.games} games)</span>
                        </div>
                        <span className="text-xs font-bold tabular-nums">{c.winRate}% W</span>
                      </div>
                      <BarBreakdown wins={c.wins} draws={c.draws} losses={c.losses} height={6} showLegend />
                      {c.avgAccuracy !== null && (
                        <div className="text-[10px] text-muted-foreground mt-1">
                          Avg Accuracy: <strong className="text-foreground">{c.avgAccuracy}%</strong>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </ExpandablePanel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <ExpandablePanel
              title="Clock Presets"
              icon={<Clock className="w-3.5 h-3.5 text-blue-500" />}
              noPadding
              previewMaxHeight="max-h-[210px]"
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Clock</TableHead>
                    <TableHead className="text-center">Games</TableHead>
                    <TableHead className="text-center">Win %</TableHead>
                    <TableHead className="text-center">Flag Losses</TableHead>
                    <TableHead className="text-center">TT Blunders</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.timePresets.map((p) => (
                    <TableRow key={p.label}>
                      <TableCell className="font-mono font-semibold">{p.label}</TableCell>
                      <TableCell className="text-center tabular-nums">{p.games}</TableCell>
                      <TableCell className="text-center tabular-nums">{p.winRate}%</TableCell>
                      <TableCell className="text-center tabular-nums">
                        <span className={p.flagLossRate >= 35 ? "text-red-600 dark:text-red-400 font-semibold" : ""}>
                          {p.flags} ({p.flagLossRate}%)
                        </span>
                      </TableCell>
                      <TableCell className="text-center tabular-nums text-brand">{p.ttBlunders}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ExpandablePanel>

            <ExpandablePanel title="How Games End" previewMaxHeight="max-h-[210px]">
              <div className="space-y-2.5">
                {data.terminations.map((t) => (
                  <div key={t.status}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium">{statusLabel(t.status)}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {t.total} games ({t.wins}W / {t.draws}D / {t.losses}L)
                      </span>
                    </div>
                    <BarBreakdown wins={t.wins} draws={t.draws} losses={t.losses} height={7} />
                  </div>
                ))}
              </div>
            </ExpandablePanel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <ExpandablePanel
              title="Streaks & Tilt"
              subtitle="Within 30m sessions"
              icon={<Flame className="w-3.5 h-3.5 text-red-500" />}
            >
              <div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3 text-center">
                  <div className="rounded-lg bg-secondary/60 border border-border p-2">
                    <div className="text-[10px] text-muted-foreground">Best Win Streak</div>
                    <div className="font-heading text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {data.tilt.maxWinStreak}
                    </div>
                  </div>
                  <div className="rounded-lg bg-secondary/60 border border-border p-2">
                    <div className="text-[10px] text-muted-foreground">Worst Loss Streak</div>
                    <div className="font-heading text-lg font-bold text-red-600 dark:text-red-400 tabular-nums">
                      {data.tilt.maxLossStreak}
                    </div>
                  </div>
                  <div className="rounded-lg bg-secondary/60 border border-border p-2">
                    <div className="text-[10px] text-muted-foreground">After Win</div>
                    <div className="font-heading text-lg font-bold tabular-nums">{data.tilt.afterWinWinRate}%</div>
                  </div>
                  <div className="rounded-lg bg-secondary/60 border border-border p-2">
                    <div className="text-[10px] text-muted-foreground">After Loss</div>
                    <div
                      className={`font-heading text-lg font-bold tabular-nums ${
                        data.tilt.afterLossWinRate + 5 < data.tilt.afterWinWinRate
                          ? "text-red-600 dark:text-red-400"
                          : ""
                      }`}
                    >
                      {data.tilt.afterLossWinRate}%
                    </div>
                  </div>
                </div>
                <div style={{ width: "100%", height: 150 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.tilt.buckets} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                      <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} unit="%" />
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
                        formatter={(v: unknown, _n, p) => [`${v}% (${p?.payload?.games ?? 0} games)`, "Next-game Win Rate"]}
                      />
                      <Bar dataKey="winRate" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                        {data.tilt.buckets.map((b) => (
                          <Cell
                            key={b.label}
                            fill={b.label === "After Win" ? "#22c55e" : b.label === "2nd Loss+" ? "#ef4444" : "#f59e0b"}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {data.tilt.afterLossWinRate + 5 < data.tilt.afterWinWinRate ? (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-2 flex items-center gap-1.5">
                    <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                    Tilt detected: winrate drops {(data.tilt.afterWinWinRate - data.tilt.afterLossWinRate).toFixed(1)}% after a loss.
                  </p>
                ) : null}
              </div>
            </ExpandablePanel>

            <ExpandablePanel
              title="Hour-of-Day Win Rate (UTC)"
              expandedContent={
                <>
                  {renderHourlyChart(400)}
                  <p className="text-xs text-muted-foreground mt-2">
                    Gray bars indicate fewer than 3 games played in that hour.
                  </p>
                </>
              }
            >
              {renderHourlyChart(155)}
              <p className="text-[11px] text-muted-foreground mt-1.5">
                Gray bars indicate fewer than 3 games played in that hour.
              </p>
            </ExpandablePanel>
          </div>
        </div>
      )}
    </div>
  );
}
