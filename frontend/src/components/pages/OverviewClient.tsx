"use client";

import React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  ExternalLink,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useFilters, useSync } from "@/lib/context";
import { BADGE_CONFIG, formatRelativeDate, playTimeHours, speedLabel, statusLabel } from "@/lib/format";
import type { GlobalFilters, MoveClassification, OverviewResponse } from "@/lib/types";
import { ChessFeatureIcon, TimeControlIcon } from "@/components/chess/ChessComIcon";
import { MoveBadge, SpecialChessBadge } from "@/components/chess/MoveBadge";
import { FilterBar } from "@/components/layout/FilterBar";
import { BarBreakdown } from "@/components/charts/BarBreakdown";

const RatingChart = dynamic(
  () => import("@/components/charts/RatingChart").then((m) => m.RatingChart),
  { ssr: false, loading: () => <div className="h-[220px] w-full rounded-md bg-muted/40 animate-pulse" /> }
);
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function OverviewClient({
  initialData,
  initialUsername,
  initialFilters,
}: {
  initialData: OverviewResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
}) {
  const { username, filters, refreshTick } = useFilters();
  const { triggerSync } = useSync();

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialFilters.from ?? ""}:${initialFilters.to ?? ""}:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${filters.from ?? ""}:${filters.to ?? ""}:${refreshTick}`;
  const isInitialMatch = Boolean(initialData) && currentKey === initialKey;

  const query = useQuery({
    queryKey: ["user", username.toLowerCase(), "overview", filters, refreshTick],
    queryFn: ({ signal }) =>
      apiGet<OverviewResponse>(
        `/api/users/${encodeURIComponent(username)}/overview${filterQuery(filters)}`,
        signal
      ),
    initialData: isInitialMatch ? initialData! : undefined,
    placeholderData: keepPreviousData,
  });

  const data = query.data ?? null;
  const loading = query.isPending || (query.isFetching && !data);
  const error = query.error instanceof Error ? query.error.message : query.error ? String(query.error) : null;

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
                <TimeControlIcon speed={g.speed} size={16} />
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
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      g.result === "win"
                        ? "bg-[#22a447]"
                        : g.result === "loss"
                          ? "bg-[#f4525f]"
                          : "bg-muted-foreground/60"
                    }`}
                  />
                  {g.result === "win" ? "Win" : g.result === "loss" ? "Loss" : "Draw"}
                </Badge>
                {g.status === "mate" && (
                  <SpecialChessBadge type="checkmate_dark" size="xs" showLabel={false} />
                )}
              </div>
              <span className="text-[11px] text-muted-foreground block mt-0.5">{statusLabel(g.status)}</span>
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

      {/* Profile Header — Cited Concentric Bento Strip */}
      <div className="rounded-[18px] bg-panel ring-1 ring-border dark:bg-[#282828] dark:ring-white/[0.09] px-4 sm:px-5 py-3.5 mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <div className="rounded-[14px] bg-card ring-1 ring-border dark:bg-[#313131] dark:ring-white/[0.08] w-11 h-11 flex items-center justify-center shrink-0 p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/pieces/staunty/bK.svg"
              alt=""
              className="w-full h-full object-contain dark:hidden"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/pieces/staunty/wK.svg"
              alt=""
              className="w-full h-full object-contain hidden dark:block"
            />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-heading text-xl sm:text-2xl font-semibold tracking-[-0.04em] leading-none">
                {data?.username ?? username}
              </h2>
              {data?.profile?.profile?.flag && (
                <Badge variant="secondary">{data.profile.profile.flag}</Badge>
              )}
              <a
                href={`https://lichess.org/@/${encodeURIComponent(data?.username ?? username)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[13px] text-amber-700 dark:text-amber-300 hover:underline inline-flex items-center gap-1 font-medium"
              >
                Lichess <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <div className="text-[13px] text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#22a447] shrink-0" />
                {data?.totalSyncedGames ?? 0} games analyzed
              </span>
              {data?.profile?.playTime?.total ? (
                <span>Playtime: {playTimeHours(data.profile.playTime.total)}</span>
              ) : null}
              {data?.profile?.perfs?.puzzle ? (
                <span>
                  Puzzle: <strong className="text-foreground font-semibold">{data.profile.perfs.puzzle.rating}</strong>
                </span>
              ) : null}
              {data?.lastSyncedAt ? <span>Synced {formatRelativeDate(data.lastSyncedAt)}</span> : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="brand" asChild>
            <Link href="/patterns?tab=drills">
              <ChessFeatureIcon
                kind="puzzles"
                size={16}
                className="drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)] brightness-[0.84] contrast-[1.15]"
              />
              Practice mistakes
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/losses">
              <ShieldAlert className="w-4 h-4 text-[#f4525f]" />
              Loss autopsy
            </Link>
          </Button>
        </div>
      </div>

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
          {/* Per-Speed Metric Cards — Cited Concentric Bento Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3.5">
            {["bullet", "blitz", "rapid", "classical"].map((sp) => {
              const row = data.bySpeed.find((x) => x.speed === sp);
              const prof = data.profile?.perfs?.[sp];
              const rating = row?.currentRating ?? prof?.rating ?? "—";
              const prog = prof?.prog ?? 0;
              return (
                <Link
                  key={sp}
                  href={`/reports?speed=${sp}`}
                  className="block rounded-[18px] focus-visible:outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40"
                >
                  <div className="rounded-[18px] bg-panel ring-1 ring-border dark:bg-[#282828] dark:ring-white/[0.09] ui-card-interactive h-full p-3.5 flex flex-col justify-between gap-3">
                    <div className="rounded-xl bg-card ring-1 ring-border dark:bg-[#313131] dark:ring-white/[0.08] px-3 py-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                          <TimeControlIcon speed={sp} size={19} />
                          {speedLabel(sp)}
                        </div>
                        {prog !== 0 && (
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                              prog > 0
                                ? "bg-[#22a447]/12 text-[#1d7a37] dark:text-[#6fdc8c]"
                                : "bg-[#f4525f]/14 text-[#b4232f] dark:text-[#f79ca3]"
                            }`}
                          >
                            {prog > 0 ? "+" : ""}
                            {prog}
                          </span>
                        )}
                      </div>
                      {row ? (
                        <BarBreakdown wins={row.wins} draws={row.draws} losses={row.losses} height={5} />
                      ) : (
                        <div className="h-[5px] rounded-full bg-muted" />
                      )}
                    </div>
                    <div className="px-0.5">
                      <div className="font-heading text-[2rem] leading-none font-semibold tracking-[-0.045em] tabular-nums text-foreground mb-1.5">
                        {rating}
                      </div>
                      {row ? (
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {row.games} games · {row.winRate}% W
                          {row.avgAccuracy !== null ? ` · ${row.avgAccuracy}% acc` : ""}
                        </div>
                      ) : (
                        <div className="text-xs text-muted-foreground">No games in current filter</div>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>

          {/* Priority Improvement Insights — Cited Bento Tiles */}
          {data.insights.length > 0 && (
            <div className="mb-3.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-foreground mb-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-primary" />
                Priority fixes
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {data.insights.map((ins) => {
                  const dotTone =
                    ins.tone === "danger"
                      ? "bg-[#f4525f]"
                      : ins.tone === "warning"
                        ? "bg-amber-500"
                        : "bg-primary";
                  const pillTone =
                    ins.tone === "danger"
                      ? "bg-[#f4525f]/12 text-[#b4232f] dark:text-[#f79ca3]"
                      : ins.tone === "warning"
                        ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                        : "bg-primary/15 text-amber-800 dark:text-amber-200";
                  return (
                    <Link
                      key={ins.id}
                      href={ins.href}
                      className="block rounded-[18px] focus-visible:outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40"
                    >
                      <div className="rounded-[18px] bg-panel ring-1 ring-border dark:bg-[#282828] dark:ring-white/[0.09] ui-card-interactive h-full p-4 flex flex-col justify-between gap-3">
                        <div>
                          <div
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold mb-2.5 tabular-nums ${pillTone}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotTone}`} />
                            {ins.stat}
                          </div>
                          <h3 className="font-heading text-[15px] font-semibold tracking-[-0.025em] leading-snug mb-1 text-foreground">
                            {ins.title}
                          </h3>
                          <p className="text-[13px] text-muted-foreground leading-relaxed">{ins.description}</p>
                        </div>
                        <div className="text-xs text-amber-700 dark:text-amber-300 font-medium">
                          Review pattern
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main Charts Row — Featuring Signature Cited High-Contrast Obsidian Card */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-3.5">
            <ExpandablePanel
              title="Rating Progression"
              subtitle="Click a point to review"
              icon={<TrendingUp className="w-3.5 h-3.5 text-muted-foreground" />}
              className="lg:col-span-2"
              expandedContent={<RatingChart data={data.ratingHistory} height={460} />}
            >
              <RatingChart data={data.ratingHistory} height={210} />
            </ExpandablePanel>

            <div className="rounded-[18px] bg-[#212121] text-[#f2f2f2] shadow-[0_1px_2px_rgb(0_0_0/0.10)] dark:bg-[#282828] dark:shadow-none dark:ring-1 dark:ring-white/[0.09] p-4 sm:p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-[#a3a3a3]">
                    <BarChart3 className="w-4 h-4 text-[#a3a3a3]" />
                    <span>Accuracy &amp; Move Quality</span>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-mono text-[#d4d4d4] tabular-nums">
                    ACPL {s.avgAcpl ?? "—"}
                  </span>
                </div>

                <div className="flex items-baseline gap-2.5 mb-3.5">
                  <div className="font-heading text-[2.5rem] leading-none font-semibold tracking-[-0.045em] tabular-nums text-white">
                    {s.avgAccuracy !== null ? `${s.avgAccuracy}%` : "—"}
                  </div>
                  <span className="text-xs font-medium text-[#6fdc8c]">average accuracy</span>
                </div>

                <div className="space-y-2">
                  {[
                    { label: "Opening", val: s.avgOpeningAcc, cls: "bg-[#f59e0b]" },
                    { label: "Middlegame", val: s.avgMiddlegameAcc, cls: "bg-[#1a5cff]" },
                    { label: "Endgame", val: s.avgEndgameAcc, cls: "bg-[#22a447]" },
                  ].map((ph) => (
                    <div key={ph.label}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[#a3a3a3]">{ph.label}</span>
                        <span className="tabular-nums font-medium text-[#f2f2f2]">
                          {ph.val !== null ? `${ph.val}%` : "—"}
                        </span>
                      </div>
                      <Progress
                        value={ph.val ?? 0}
                        className="bg-white/12"
                        indicatorClassName={ph.cls}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t border-white/[0.09] pt-3">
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
                      className="bg-white/[0.05] ring-1 ring-white/[0.07] rounded-[11px] py-1.5 px-0.5 flex flex-col items-center gap-0.5"
                      title={BADGE_CONFIG[item.cls].label}
                    >
                      <MoveBadge classification={item.cls} size="xs" showLabel={false} />
                      <div
                        className="font-bold tabular-nums leading-tight"
                        style={{ color: BADGE_CONFIG[item.cls].color }}
                      >
                        {item.count}
                      </div>
                      <div className="text-[10px] text-[#9a9a9a] leading-none">{item.short}</div>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1 text-center text-[11px] mt-1.5">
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
                      className="bg-white/[0.05] ring-1 ring-white/[0.07] rounded-[11px] py-1.5 px-0.5 flex flex-col items-center gap-0.5"
                      title={BADGE_CONFIG[item.cls].label}
                    >
                      <MoveBadge classification={item.cls} size="xs" showLabel={false} />
                      <div
                        className="font-bold tabular-nums leading-tight"
                        style={{ color: BADGE_CONFIG[item.cls].color }}
                      >
                        {item.count}
                      </div>
                      <div className="text-[10px] text-[#9a9a9a] leading-none">{item.short}</div>
                    </div>
                  ))}
                </div>
                <div className="text-[11px] text-[#9a9a9a] mt-2 text-center tabular-nums">
                  {s.analyzedCount} of {s.total} games analyzed · {totalBad} total errors
                </div>
              </div>
            </div>
          </div>

          {/* Recent Games Table */}
          <ExpandablePanel
            title="Recent Games"
            noPadding
            headerRight={
              <Link
                href="/games"
                className="text-xs text-muted-foreground hover:text-foreground hover:underline inline-flex items-center gap-1 mr-1"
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
