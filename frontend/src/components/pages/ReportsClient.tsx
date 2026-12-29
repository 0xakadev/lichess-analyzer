"use client";

import React, { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BatteryLow,
  CheckCircle2,
  Clock,
  Flame,
  Info,
  ShieldCheck,
  Swords,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiGet, filterQuery } from "@/lib/api";
import { useFilters } from "@/lib/context";
import { speedLabel, statusLabel } from "@/lib/format";
import type { GlobalFilters, RatingPoint, SpeedFilter } from "@/lib/types";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { FilterBar } from "@/components/layout/FilterBar";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const RatingChart = dynamic(
  () => import("@/components/charts/RatingChart").then((m) => m.RatingChart),
  { ssr: false, loading: () => <div className="h-[220px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);
const HourlyWinRateChart = dynamic(
  () => import("@/components/charts/AnalyticsBarCharts").then((m) => m.HourlyWinRateChart),
  { ssr: false, loading: () => <div className="h-[180px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);
const TiltBucketsChart = dynamic(
  () => import("@/components/charts/AnalyticsBarCharts").then((m) => m.TiltBucketsChart),
  { ssr: false, loading: () => <div className="h-[150px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--popover-foreground)",
};

export interface SessionFatigueBucket {
  key: string;
  label: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  avgAccuracy: number | null;
  blunderRate: number | null;
}

export interface OpponentBucket {
  key: string;
  label: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  scorePct: number;
  expectedScorePct: number;
  performanceDeltaPct: number;
  avgAccuracy: number | null;
  avgRatingDiff: number;
}

export interface PhaseConsistencyItem {
  phase: "opening" | "middlegame" | "endgame";
  games: number;
  avgAccuracy: number | null;
  stdDev: number | null;
  consistencyScore: number | null;
  lowAccRate: number;
  strongAccRate: number;
}

export interface CoachingTakeaway {
  id: string;
  category: string;
  tone: "danger" | "warning" | "info" | "success";
  title: string;
  stat: string;
  action: string;
}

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
    tiltDropDelta?: number;
    afterWinAvgAcc?: number | null;
    afterLossAvgAcc?: number | null;
    after2PlusLossAvgAcc?: number | null;
    accuracyTiltDelta?: number | null;
    tiltSeverity?: "none" | "mild" | "moderate" | "severe";
    sessionGapMin?: number;
    totalSessions?: number;
    avgSessionLength?: number | null;
    fatigueCliffGame?: string | null;
    sessionFatigue?: SessionFatigueBucket[];
    buckets: { label: string; games: number; winRate: number }[];
  };
  form?: {
    currentEwmaAcc: number | null;
    baselineAcc: number | null;
    formDeltaAcc: number | null;
    currentEwmaWinRate: number | null;
    trendLabel: "hot" | "steady" | "cooling" | "slumping";
    analyzedCount: number;
    series: {
      index: number;
      gameId: string;
      created_at: number;
      speed: string;
      accuracy: number;
      ewmaAccuracy: number;
      ewmaWinRate: number;
      result: string;
    }[];
  };
  opponentBuckets?: OpponentBucket[];
  phaseAnalysis?: PhaseConsistencyItem[];
  conversion?: {
    winningPositions: number;
    converted: number;
    drawn: number;
    thrown: number;
    conversionRate: number;
    blunderFreeGames: number;
    blunderFreeRate: number;
    blunderFreeWinRate: number;
    withBlunderWinRate: number;
  };
  takeaways?: CoachingTakeaway[];
  hourly: { hour: number; games: number; wins: number; losses: number; draws: number; winRate: number }[];
}

function takeawayToneClass(tone: CoachingTakeaway["tone"]): string {
  switch (tone) {
    case "danger":
      return "border-red-500/35 bg-red-500/5";
    case "warning":
      return "border-amber-500/35 bg-amber-500/5";
    case "success":
      return "border-emerald-500/35 bg-emerald-500/5";
    default:
      return "border-blue-500/35 bg-blue-500/5";
  }
}

function takeawayBadgeClass(tone: CoachingTakeaway["tone"]): string {
  switch (tone) {
    case "danger":
      return "text-red-700 dark:text-red-300 bg-red-500/15 border-red-500/30";
    case "warning":
      return "text-amber-700 dark:text-amber-300 bg-amber-500/15 border-amber-500/30";
    case "success":
      return "text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/30";
    default:
      return "text-blue-700 dark:text-blue-300 bg-blue-500/15 border-blue-500/30";
  }
}

function TakeawayIcon({ tone }: { tone: CoachingTakeaway["tone"] }) {
  if (tone === "danger" || tone === "warning") {
    return (
      <AlertTriangle
        className={cn("w-3.5 h-3.5 shrink-0 mt-0.5", tone === "danger" ? "text-red-500" : "text-amber-500")}
      />
    );
  }
  if (tone === "success") {
    return <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-500" />;
  }
  return <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-blue-500" />;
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
  const { username, filters, setFilters, refreshTick } = useFilters();

  // Sync URL ?speed= deep link (e.g. from Overview per-speed cards) into global filters once
  const appliedSpeedParam = useRef(false);
  useEffect(() => {
    if (initialSpeedParam && initialSpeedParam !== "all" && !appliedSpeedParam.current) {
      appliedSpeedParam.current = true;
      setFilters((f) => (f.speed === initialSpeedParam ? f : { ...f, speed: initialSpeedParam }));
    }
  }, [initialSpeedParam, setFilters]);

  const effectiveSpeed = initialSpeedParam && !appliedSpeedParam.current ? initialSpeedParam : filters.speed;
  const effectiveFilters = { ...filters, speed: effectiveSpeed };
  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialFilters.from ?? ""}:${initialFilters.to ?? ""}:0`;
  const currentKey = `${username}:${effectiveSpeed}:${filters.color}:${filters.days}:${filters.from ?? ""}:${filters.to ?? ""}:${refreshTick}`;
  const isInitialMatch = Boolean(initialData) && currentKey === initialKey;

  const query = useQuery({
    queryKey: ["user", username.toLowerCase(), "reports", effectiveFilters, refreshTick],
    queryFn: ({ signal }) =>
      apiGet<ReportsResponse>(
        `/api/users/${encodeURIComponent(username)}/reports${filterQuery(effectiveFilters)}`,
        signal
      ),
    initialData: isInitialMatch ? initialData! : undefined,
    placeholderData: keepPreviousData,
  });

  const data = query.data ?? null;
  const loading = query.isPending || (query.isFetching && !data);

  const renderHourlyChart = (h: number) => <HourlyWinRateChart data={data?.hourly ?? []} height={h} />;

  const renderEwmaChart = (h: number) => {
    const series = data?.form?.series ?? [];
    if (series.length < 2) {
      return <div className="h-[150px] flex items-center justify-center text-xs text-muted-foreground">Need at least 2 analyzed games for form trend.</div>;
    }
    const baseline = data?.form?.baselineAcc ?? null;
    return (
      <div style={{ width: "100%", height: h }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="index" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} tickFormatter={(v) => `#${v}`} />
            <YAxis domain={[40, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} unit="%" />
            {baseline !== null && (
              <ReferenceLine y={baseline} stroke="var(--muted-foreground)" strokeDasharray="4 4" strokeOpacity={0.65} />
            )}
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: "var(--popover-foreground)" }}
              labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
              labelFormatter={(idx) => `Analyzed game #${idx}`}
              formatter={(value: unknown, name: unknown) => [
                `${value}%`,
                name === "ewmaAccuracy" ? "EWMA Accuracy" : "Game Accuracy",
              ]}
            />
            <Line
              type="monotone"
              dataKey="accuracy"
              stroke="var(--muted-foreground)"
              strokeOpacity={0.35}
              strokeWidth={1.25}
              dot={{ r: 2, fill: "var(--muted-foreground)" }}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="ewmaAccuracy"
              stroke="#22c55e"
              strokeWidth={2.5}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  };

  const renderFatigueChart = (h: number) => {
    const fatigue = data?.tilt.sessionFatigue ?? [];
    if (fatigue.every((b) => b.games === 0)) {
      return <div className="h-[140px] flex items-center justify-center text-xs text-muted-foreground">Not enough session data yet.</div>;
    }
    return (
      <div style={{ width: "100%", height: h }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={fatigue} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
            <YAxis domain={[0, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} unit="%" />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.35 }}
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: "var(--popover-foreground)" }}
              labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
              formatter={(v: unknown, _n, p) => {
                const payload = p?.payload as SessionFatigueBucket | undefined;
                const accStr = payload?.avgAccuracy !== null && payload?.avgAccuracy !== undefined ? ` · ${payload.avgAccuracy}% acc` : "";
                return [`${v}% (${payload?.games ?? 0}g${accStr})`, "Win Rate"];
              }}
            />
            <Bar dataKey="winRate" radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {fatigue.map((b) => (
                <Cell
                  key={b.key}
                  fill={
                    b.games < 3
                      ? "#525252"
                      : b.label === data?.tilt.fatigueCliffGame
                        ? "#ef4444"
                        : b.winRate >= 52
                          ? "#22c55e"
                          : b.winRate >= 42
                            ? "#f59e0b"
                            : "#ef4444"
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle="Time controls, rolling form, session fatigue, Elo-adjusted opponents, and phase consistency."
      />

      <FilterBar />

      {loading && !data ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">Loading time-control report...</Card>
      ) : null}

      {data && (
        <div className="space-y-3">
          {/* Actionable Coaching Takeaways */}
          {data.takeaways && data.takeaways.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {data.takeaways.map((t) => (
                <div
                  key={t.id}
                  className={cn("rounded-lg border p-3 flex flex-col gap-1.5", takeawayToneClass(t.tone))}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <TakeawayIcon tone={t.tone} />
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                          {t.category}
                        </div>
                        <div className="text-xs font-bold leading-snug">{t.title}</div>
                      </div>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums",
                        takeawayBadgeClass(t.tone)
                      )}
                    >
                      {t.stat}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">{t.action}</p>
                </div>
              ))}
            </div>
          )}

          {/* Side-by-Side Comparison */}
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

          {/* Rating History + Color Split */}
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

          {/* Rolling Form (EWMA) + Phase Consistency & Conversion */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {data.form && (
              <ExpandablePanel
                title="Rolling Form (EWMA Accuracy)"
                subtitle={`Last ${data.form.series.length} analyzed games`}
                icon={<Activity className="w-3.5 h-3.5 text-emerald-500" />}
                expandedContent={renderEwmaChart(360)}
              >
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-secondary/60 border border-border p-2">
                      <div className="text-[10px] text-muted-foreground">Current EWMA</div>
                      <div className="font-heading text-base font-bold tabular-nums">
                        {data.form.currentEwmaAcc !== null ? `${data.form.currentEwmaAcc}%` : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-secondary/60 border border-border p-2">
                      <div className="text-[10px] text-muted-foreground">Baseline Avg</div>
                      <div className="font-heading text-base font-bold tabular-nums">
                        {data.form.baselineAcc !== null ? `${data.form.baselineAcc}%` : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-secondary/60 border border-border p-2">
                      <div className="text-[10px] text-muted-foreground">Form Status</div>
                      <div className="pt-0.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            "uppercase text-[10px] font-bold tracking-wider",
                            data.form.trendLabel === "hot"
                              ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                              : data.form.trendLabel === "slumping"
                                ? "border-red-500/40 text-red-600 dark:text-red-400"
                                : data.form.trendLabel === "cooling"
                                  ? "border-amber-500/40 text-amber-600 dark:text-amber-400"
                                  : "border-border text-muted-foreground"
                          )}
                        >
                          {data.form.trendLabel}
                          {data.form.formDeltaAcc !== null
                            ? ` ${data.form.formDeltaAcc >= 0 ? "+" : ""}${data.form.formDeltaAcc}%`
                            : ""}
                        </Badge>
                      </div>
                    </div>
                  </div>
                  {renderEwmaChart(145)}
                  <p className="text-[10px] text-muted-foreground">
                    Green line = exponentially weighted accuracy (α = 0.2). Dashed line = overall average.
                  </p>
                </div>
              </ExpandablePanel>
            )}

            {(data.phaseAnalysis || data.conversion) && (
              <ExpandablePanel
                title="Phase Consistency & Conversion"
                icon={<ShieldCheck className="w-3.5 h-3.5 text-brand" />}
              >
                <div className="space-y-3">
                  {data.phaseAnalysis && (
                    <div className="space-y-2">
                      {data.phaseAnalysis.map((p) => {
                        const score = p.consistencyScore ?? 0;
                        return (
                          <div key={p.phase} className="rounded-lg bg-secondary/50 border border-border p-2.5">
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="font-semibold capitalize">{p.phase}</span>
                              <span className="tabular-nums text-muted-foreground">
                                <strong className="text-foreground">{p.avgAccuracy ?? "—"}%</strong> avg
                                {p.stdDev !== null ? ` (±${p.stdDev}%)` : ""}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden mb-1">
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  score >= 70 ? "bg-emerald-500" : score >= 50 ? "bg-amber-500" : "bg-red-500"
                                )}
                                style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
                              <span>Consistency: <strong className="text-foreground">{p.consistencyScore ?? "—"}/100</strong></span>
                              <span>{p.lowAccRate}% games &lt;70% · {p.strongAccRate}% ≥85%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {data.conversion && (
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/70">
                      <div className="rounded-lg bg-secondary/60 border border-border p-2 text-center">
                        <div className="text-[10px] text-muted-foreground">+2.0 Conversion</div>
                        <div className="font-heading text-base font-bold tabular-nums">
                          {data.conversion.winningPositions > 0 ? `${data.conversion.conversionRate}%` : "—"}
                        </div>
                        <div className="text-[10px] text-muted-foreground tabular-nums">
                          {data.conversion.converted}W · {data.conversion.drawn}D · {data.conversion.thrown}L
                        </div>
                      </div>
                      <div className="rounded-lg bg-secondary/60 border border-border p-2 text-center">
                        <div className="text-[10px] text-muted-foreground">Blunder-Free Win %</div>
                        <div className="font-heading text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {data.conversion.blunderFreeWinRate}%
                        </div>
                        <div className="text-[10px] text-muted-foreground tabular-nums">
                          vs {data.conversion.withBlunderWinRate}% w/ blunder
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </ExpandablePanel>
            )}
          </div>

          {/* Upgraded Streaks & Tilt + Session Fatigue Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <ExpandablePanel
              title="Streaks & Post-Loss Tilt"
              subtitle={`Within ${data.tilt.sessionGapMin ?? 30}m sessions`}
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
                    {data.tilt.afterWinAvgAcc !== null && data.tilt.afterWinAvgAcc !== undefined && (
                      <div className="text-[10px] text-muted-foreground tabular-nums">{data.tilt.afterWinAvgAcc}% acc</div>
                    )}
                  </div>
                  <div className="rounded-lg bg-secondary/60 border border-border p-2">
                    <div className="text-[10px] text-muted-foreground">After Loss</div>
                    <div
                      className={`font-heading text-lg font-bold tabular-nums ${
                        (data.tilt.tiltDropDelta ?? data.tilt.afterWinWinRate - data.tilt.afterLossWinRate) >= 5
                          ? "text-red-600 dark:text-red-400"
                          : ""
                      }`}
                    >
                      {data.tilt.afterLossWinRate}%
                    </div>
                    {data.tilt.afterLossAvgAcc !== null && data.tilt.afterLossAvgAcc !== undefined && (
                      <div className="text-[10px] text-muted-foreground tabular-nums">{data.tilt.afterLossAvgAcc}% acc</div>
                    )}
                  </div>
                </div>
                <TiltBucketsChart data={data.tilt.buckets} height={145} />
                {(data.tilt.tiltSeverity && data.tilt.tiltSeverity !== "none") ||
                data.tilt.afterLossWinRate + 5 < data.tilt.afterWinWinRate ? (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-2 flex items-center gap-1.5">
                    <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                    Tilt ({data.tilt.tiltSeverity ?? "mild"}): win rate drops{" "}
                    {(data.tilt.tiltDropDelta ?? data.tilt.afterWinWinRate - data.tilt.afterLossWinRate).toFixed(1)}%
                    {data.tilt.accuracyTiltDelta !== null &&
                    data.tilt.accuracyTiltDelta !== undefined &&
                    data.tilt.accuracyTiltDelta > 0
                      ? ` and accuracy drops ${data.tilt.accuracyTiltDelta.toFixed(1)}%`
                      : ""}{" "}
                    after a loss.
                  </p>
                ) : (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-2 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    Steady composure — minimal performance drop after losses.
                  </p>
                )}
              </div>
            </ExpandablePanel>

            <ExpandablePanel
              title="Session Fatigue Curve"
              subtitle={
                data.tilt.totalSessions
                  ? `${data.tilt.totalSessions} sessions · avg ${data.tilt.avgSessionLength ?? "—"} games`
                  : "By game number in session"
              }
              icon={<BatteryLow className="w-3.5 h-3.5 text-amber-500" />}
              expandedContent={renderFatigueChart(340)}
            >
              {renderFatigueChart(185)}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                {data.tilt.fatigueCliffGame ? (
                  <span className="text-amber-600 dark:text-amber-400 font-medium inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Fatigue cliff detected at {data.tilt.fatigueCliffGame}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    Win rate by consecutive game number within a 30-minute session.
                  </span>
                )}
              </div>
            </ExpandablePanel>
          </div>

          {/* Opponent Difficulty (Elo-Adjusted) */}
          {data.opponentBuckets && data.opponentBuckets.some((b) => b.games > 0) && (
            <ExpandablePanel
              title="Opponent Strength (Elo-Adjusted)"
              subtitle="Actual score vs Elo expected score"
              icon={<Swords className="w-3.5 h-3.5 text-brand" />}
              noPadding
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Opponent Tier</TableHead>
                    <TableHead className="text-center">Games</TableHead>
                    <TableHead className="text-center">W / D / L</TableHead>
                    <TableHead className="text-center">Actual Score</TableHead>
                    <TableHead className="text-center">Elo Expected</TableHead>
                    <TableHead className="text-center">Delta vs Elo</TableHead>
                    <TableHead className="text-center">Accuracy</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.opponentBuckets.map((b) => (
                    <TableRow key={b.key}>
                      <TableCell className="font-semibold whitespace-nowrap">{b.label}</TableCell>
                      <TableCell className="text-center tabular-nums">{b.games}</TableCell>
                      <TableCell className="text-center tabular-nums">
                        <span className="text-emerald-600 dark:text-emerald-400">{b.wins}</span> /{" "}
                        <span className="text-muted-foreground">{b.draws}</span> /{" "}
                        <span className="text-red-600 dark:text-red-400">{b.losses}</span>
                      </TableCell>
                      <TableCell className="text-center tabular-nums font-semibold">
                        {b.games > 0 ? `${b.scorePct}%` : "—"}
                      </TableCell>
                      <TableCell className="text-center tabular-nums text-muted-foreground">
                        {b.games > 0 ? `${b.expectedScorePct}%` : "—"}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {b.games > 0 ? (
                          <span
                            className={cn(
                              "font-semibold",
                              b.performanceDeltaPct >= 3
                                ? "text-emerald-600 dark:text-emerald-400"
                                : b.performanceDeltaPct <= -3
                                  ? "text-red-600 dark:text-red-400"
                                  : "text-muted-foreground"
                            )}
                          >
                            {b.performanceDeltaPct >= 0 ? "+" : ""}
                            {b.performanceDeltaPct}%
                          </span>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {b.avgAccuracy !== null ? `${b.avgAccuracy}%` : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ExpandablePanel>
          )}

          {/* Clock Presets + Terminations */}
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

          {/* Hour-of-Day */}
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
      )}
    </div>
  );
}
