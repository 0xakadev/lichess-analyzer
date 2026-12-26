"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  Clock,
  ExternalLink,
  Flame,
  Play,
  ShieldAlert,
  TrendingUp,
  Zap,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useApp } from "@/lib/context";
import { BADGE_CONFIG, formatRelativeDate, playTimeHours, speedLabel, statusLabel } from "@/lib/format";
import type { GlobalFilters, MoveClassification, OverviewResponse } from "@/lib/types";
import { MoveBadge, SpecialChessBadge } from "@/components/chess/MoveBadge";
import { FilterBar } from "@/components/layout/FilterBar";
import { RatingChart } from "@/components/charts/RatingChart";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const SPEED_ICONS: Record<string, React.ReactNode> = {
  bullet: <Zap className="w-4 h-4 text-amber-500" />,
  blitz: <Flame className="w-4 h-4 text-blue-500" />,
  rapid: <Clock className="w-4 h-4 text-emerald-500" />,
  classical: <Award className="w-4 h-4 text-purple-500" />,
  ultraBullet: <Zap className="w-4 h-4 text-red-500" />,
};

export function OverviewClient({
  initialData,
  initialUsername,
  initialFilters,
}: {
  initialData: OverviewResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
}) {
  const { username, filters, refreshTick, triggerSync } = useApp();
  const [data, setData] = useState<OverviewResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);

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
    setError(null);
    apiGet<OverviewResponse>(`/api/users/${encodeURIComponent(username)}/overview${filterQuery(filters)}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, filters, refreshTick, initialData, currentKey, initialKey]);

  const s = data?.summary;
  const totalBad = (s?.blunders ?? 0) + (s?.mistakes ?? 0) + (s?.misses ?? 0) + (s?.inaccuracies ?? 0);

  const renderRecentGamesTable = (rows: OverviewResponse["recentGames"]) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Speed</TableHead>
          <TableHead>Opponent</TableHead>
          <TableHead>Opening</TableHead>
          <TableHead className="text-center">Result</TableHead>
          <TableHead className="text-center">Accuracy</TableHead>
          <TableHead className="text-center">Blunders</TableHead>
          <TableHead className="text-right">Date</TableHead>
          <TableHead className="text-right">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((g) => (
          <TableRow key={g.id}>
            <TableCell className="whitespace-nowrap">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {SPEED_ICONS[g.speed]}
                {speedLabel(g.speed)}
              </span>
            </TableCell>
            <TableCell className="whitespace-nowrap">
              <span
                className={`inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle border ${
                  g.user_color === "white"
                    ? "bg-white border-neutral-400 dark:bg-neutral-100 dark:border-border"
                    : "bg-neutral-900 border-border"
                }`}
                title={`Played as ${g.user_color}`}
              />
              <span className="font-medium text-foreground">{g.opponent_name}</span>
              {g.opponent_rating ? (
                <span className="text-muted-foreground ml-1 tabular-nums">({g.opponent_rating})</span>
              ) : null}
            </TableCell>
            <TableCell className="max-w-[240px] truncate text-muted-foreground" title={g.opening_name ?? ""}>
              {g.opening_eco ? <span className="text-brand font-mono mr-1">{g.opening_eco}</span> : null}
              {g.opening_name ?? "—"}
            </TableCell>
            <TableCell className="text-center whitespace-nowrap">
              <div className="inline-flex items-center gap-1">
                {g.result === "win" && <SpecialChessBadge type="winner" size="xs" showLabel={false} />}
                <Badge
                  variant={
                    g.result === "win" ? "success" : g.result === "loss" ? "destructive" : "secondary"
                  }
                  className="uppercase"
                >
                  {g.result}
                </Badge>
                {g.status === "mate" && (
                  <SpecialChessBadge type="checkmate_dark" size="xs" showLabel={false} />
                )}
              </div>
              <span className="text-[10px] text-muted-foreground block mt-0.5">{statusLabel(g.status)}</span>
            </TableCell>
            <TableCell className="text-center tabular-nums">
              {g.has_analysis >= 1 && g.user_accuracy !== null ? (
                <span
                  className={`font-semibold ${
                    g.user_accuracy >= 80
                      ? "text-emerald-600 dark:text-emerald-400"
                      : g.user_accuracy >= 65
                        ? "text-brand"
                        : "text-red-600 dark:text-red-400"
                  }`}
                >
                  {g.user_accuracy}%
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell className="text-center tabular-nums">
              {g.has_analysis >= 1 ? (
                <span
                  className={
                    g.blunders > 0
                      ? "text-red-600 dark:text-red-400 font-bold"
                      : "text-muted-foreground"
                  }
                >
                  {g.blunders}
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell className="text-right text-muted-foreground whitespace-nowrap">
              {formatRelativeDate(g.created_at)}
            </TableCell>
            <TableCell className="text-right whitespace-nowrap">
              <Button variant="outline" size="xs" asChild>
                <Link href={`/games/${g.id}`}>Review</Link>
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <div>
      <PageHeader title="Overview" subtitle="Ratings, accuracy, and top fixes." />

      {/* Profile Header */}
      <Card className="mb-3">
        <CardContent className="p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-lg bg-secondary border border-border flex items-center justify-center text-2xl text-brand">
              ♚
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-heading text-xl font-bold tracking-tight">{data?.username ?? username}</h2>
                {data?.profile?.profile?.flag && (
                  <Badge variant="secondary">{data.profile.profile.flag}</Badge>
                )}
                <a
                  href={`https://lichess.org/@/${encodeURIComponent(data?.username ?? username)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                >
                  Lichess <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                <span>{data?.totalSyncedGames ?? 0} games analyzed</span>
                {data?.profile?.playTime?.total ? (
                  <span>Playtime: {playTimeHours(data.profile.playTime.total)}</span>
                ) : null}
                {data?.profile?.perfs?.puzzle ? (
                  <span>
                    Puzzle: <strong className="text-foreground">{data.profile.perfs.puzzle.rating}</strong>
                  </span>
                ) : null}
                {data?.lastSyncedAt ? <span>Synced {formatRelativeDate(data.lastSyncedAt)}</span> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="brand" asChild>
              <Link href="/patterns?tab=drills">
                <Play className="w-3.5 h-3.5" />
                Drill My Mistakes
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/losses">
                <ShieldAlert className="w-3.5 h-3.5 text-red-500" />
                Loss Autopsy
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <FilterBar />

      {error && (
        <Card className="mb-4 border-red-500/40">
          <CardContent className="p-4 text-sm text-red-600 dark:text-red-400 flex items-center justify-between gap-3">
            <span>Failed to load overview: {error}</span>
            <Button variant="outline" size="sm" onClick={() => void triggerSync(false)}>
              Retry Sync
            </Button>
          </CardContent>
        </Card>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : null}

      {data && data.totalSyncedGames === 0 && (
        <Card className="mb-4">
          <CardContent className="p-8 text-center">
            <p className="text-sm font-medium mb-1">No synced games yet for {username}.</p>
            <p className="text-xs text-muted-foreground mb-4">
              Sync your Lichess games to get started.
            </p>
            <Button variant="brand" onClick={() => void triggerSync(true)}>
              Sync All Games Now
            </Button>
          </CardContent>
        </Card>
      )}

      {data && s && data.totalSyncedGames > 0 && (
        <>
          {/* Per-Speed Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
            {["bullet", "blitz", "rapid", "classical"].map((sp) => {
              const row = data.bySpeed.find((x) => x.speed === sp);
              const prof = data.profile?.perfs?.[sp];
              const rating = row?.currentRating ?? prof?.rating ?? "—";
              const prog = prof?.prog ?? 0;
              return (
                <Link key={sp} href={`/reports?speed=${sp}`} className="block group">
                  <Card className="h-full transition-colors group-hover:border-brand/60 group-hover:bg-accent/40 group-hover:text-card-foreground">
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {SPEED_ICONS[sp]}
                          {speedLabel(sp)}
                        </div>
                        {prog !== 0 && (
                          <span
                            className={`text-[11px] font-semibold tabular-nums ${
                              prog > 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {prog > 0 ? "+" : ""}
                            {prog}
                          </span>
                        )}
                      </div>
                      <div className="font-heading text-2xl font-bold tabular-nums mb-1">{rating}</div>
                      {row ? (
                        <>
                          <div className="text-[11px] text-muted-foreground mb-2 tabular-nums">
                            {row.games} games · {row.winRate}% W
                            {row.avgAccuracy !== null ? ` · ${row.avgAccuracy}% acc` : ""}
                          </div>
                          <BarBreakdown wins={row.wins} draws={row.draws} losses={row.losses} height={5} />
                        </>
                      ) : (
                        <div className="text-[11px] text-muted-foreground">No games in current filter</div>
                      )}
                    </CardContent>
                  </Card>
                </Link>
              );
            })}
          </div>

          {/* Priority Improvement Insights */}
          {data.insights.length > 0 && (
            <div className="mb-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                <AlertTriangle className="w-3.5 h-3.5 text-brand" />
                Top Priority Fixes
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {data.insights.map((ins) => {
                  const borderTone =
                    ins.tone === "danger"
                      ? "border-l-red-500"
                      : ins.tone === "warning"
                        ? "border-l-brand"
                        : "border-l-blue-500";
                  return (
                    <Link key={ins.id} href={ins.href} className="block group">
                      <Card className={`h-full border-l-[3px] ${borderTone} transition-colors group-hover:bg-accent/60 group-hover:text-card-foreground`}>
                        <CardContent className="p-4 h-full flex flex-col justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wide text-brand mb-1">
                              {ins.stat}
                            </div>
                            <h3 className="font-heading text-sm font-semibold leading-snug mb-1">{ins.title}</h3>
                            <p className="text-xs text-muted-foreground leading-relaxed">{ins.description}</p>
                          </div>
                          <div className="text-[11px] text-blue-600 dark:text-blue-400 font-medium inline-flex items-center gap-1">
                            Investigate <ArrowRight className="w-3 h-3" />
                          </div>
                        </CardContent>
                      </Card>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-3">
            <ExpandablePanel
              title="Rating Progression"
              subtitle="Click a point to review"
              icon={<TrendingUp className="w-3.5 h-3.5 text-brand" />}
              className="lg:col-span-2"
              expandedContent={<RatingChart data={data.ratingHistory} height={460} />}
            >
              <RatingChart data={data.ratingHistory} height={190} />
            </ExpandablePanel>

            <ExpandablePanel
              title="Accuracy & Move Quality"
              icon={<BarChart3 className="w-3.5 h-3.5 text-blue-500" />}
            >
              <div className="flex-1 flex flex-col justify-between gap-3">
                <div>
                  <div className="grid grid-cols-2 gap-2 mb-2.5">
                    <div className="rounded-lg bg-secondary/70 border border-border p-2 text-center">
                      <div className="text-[10px] uppercase text-muted-foreground">Avg Accuracy</div>
                      <div className="font-heading text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {s.avgAccuracy !== null ? `${s.avgAccuracy}%` : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-secondary/70 border border-border p-2 text-center">
                      <div className="text-[10px] uppercase text-muted-foreground">Avg ACPL</div>
                      <div className="font-heading text-lg font-bold tabular-nums">{s.avgAcpl ?? "—"}</div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {[
                      { label: "Opening", val: s.avgOpeningAcc, cls: "bg-amber-500" },
                      { label: "Middlegame", val: s.avgMiddlegameAcc, cls: "bg-blue-500" },
                      { label: "Endgame", val: s.avgEndgameAcc, cls: "bg-emerald-500" },
                    ].map((ph) => (
                      <div key={ph.label}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-muted-foreground">{ph.label}</span>
                          <span className="tabular-nums font-medium">
                            {ph.val !== null ? `${ph.val}%` : "—"}
                          </span>
                        </div>
                        <Progress value={ph.val ?? 0} indicatorClassName={ph.cls} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border-t border-border pt-2.5">
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 text-center text-[11px]">
                    {(
                      [
                        { cls: "brilliant", short: "Bril", count: s.brilliants },
                        { cls: "great", short: "Great", count: s.greats },
                        { cls: "best", short: "Best", count: s.bests ?? 0 },
                        { cls: "excellent", short: "Excel", count: s.excellents ?? 0 },
                        { cls: "good", short: "Good", count: s.goods ?? 0 },
                        { cls: "book", short: "Book", count: s.books ?? 0 },
                      ] as { cls: MoveClassification; short: string; count: number }[]
                    ).map((item) => (
                      <div
                        key={item.cls}
                        className="bg-muted/60 rounded-md py-1 px-0.5 flex flex-col items-center gap-0.5"
                        title={BADGE_CONFIG[item.cls].label}
                      >
                        <MoveBadge classification={item.cls} size="xs" showLabel={false} />
                        <div
                          className="font-bold tabular-nums leading-tight"
                          style={{ color: BADGE_CONFIG[item.cls].color }}
                        >
                          {item.count}
                        </div>
                        <div className="text-[9px] text-muted-foreground leading-none">{item.short}</div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-1 text-center text-[11px] mt-1">
                    {(
                      [
                        { cls: "inaccuracy", short: "Inacc", count: s.inaccuracies },
                        { cls: "mistake", short: "Mist", count: s.mistakes },
                        { cls: "miss", short: "Miss", count: s.misses },
                        { cls: "blunder", short: "Blund", count: s.blunders },
                      ] as { cls: MoveClassification; short: string; count: number }[]
                    ).map((item) => (
                      <div
                        key={item.cls}
                        className="bg-muted/60 rounded-md py-1 px-0.5 flex flex-col items-center gap-0.5"
                        title={BADGE_CONFIG[item.cls].label}
                      >
                        <MoveBadge classification={item.cls} size="xs" showLabel={false} />
                        <div
                          className="font-bold tabular-nums leading-tight"
                          style={{ color: BADGE_CONFIG[item.cls].color }}
                        >
                          {item.count}
                        </div>
                        <div className="text-[9px] text-muted-foreground leading-none">{item.short}</div>
                      </div>
                    ))}
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1.5 text-center tabular-nums">
                    {s.analyzedCount} of {s.total} games analyzed · {totalBad} total errors
                  </div>
                </div>
              </div>
            </ExpandablePanel>
          </div>

          {/* Recent Games Table */}
          <ExpandablePanel
            title="Recent Games"
            noPadding
            headerRight={
              <Link
                href="/games"
                className="text-[11px] text-muted-foreground hover:text-foreground hover:underline inline-flex items-center gap-1 mr-1"
              >
                All {s.total} <ArrowRight className="w-3 h-3" />
              </Link>
            }
            footerHint={
              data.recentGames.length > 5
                ? `Showing 5 of ${data.recentGames.length} recent games · Open full view`
                : undefined
            }
            expandedContent={renderRecentGamesTable(data.recentGames)}
          >
            {renderRecentGamesTable(data.recentGames.slice(0, 5))}
          </ExpandablePanel>
        </>
      )}
    </div>
  );
}
