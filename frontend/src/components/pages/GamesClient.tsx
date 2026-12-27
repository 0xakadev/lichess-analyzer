"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useFilters } from "@/lib/context";
import { BADGE_CONFIG, formatRelativeDate, formatTimeControl, speedLabel, statusLabel } from "@/lib/format";
import type { GameSummaryItem, GlobalFilters } from "@/lib/types";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { MoveBadge, SpecialChessBadge } from "@/components/chess/MoveBadge";
import { FilterBar } from "@/components/layout/FilterBar";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ExpandablePanel, PageHeader } from "@/components/ui/expandable-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface GamesResponse {
  games: GameSummaryItem[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number; hasMoreOnLichess?: boolean };
}

export function GamesClient({
  initialData,
  initialUsername,
  initialFilters,
}: {
  initialData: GamesResponse | null;
  initialUsername: string;
  initialFilters: GlobalFilters;
}) {
  const { username, filters, refreshTick } = useFilters();
  const [result, setResult] = useState("all");
  const [status, setStatus] = useState("all");
  const [analyzed, setAnalyzed] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search), search ? 200 : 0);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [username, filters, result, status, analyzed, debouncedSearch, sort]);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialFilters.from ?? ""}:${initialFilters.to ?? ""}:all:all:all::newest:1:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${filters.from ?? ""}:${filters.to ?? ""}:${result}:${status}:${analyzed}:${debouncedSearch}:${sort}:${page}:${refreshTick}`;
  const isInitialMatch = Boolean(initialData) && currentKey === initialKey;

  const query = useQuery({
    queryKey: [
      "user",
      username.toLowerCase(),
      "games",
      filters,
      result,
      status,
      analyzed,
      debouncedSearch,
      sort,
      page,
      refreshTick,
    ],
    queryFn: ({ signal }) =>
      apiGet<GamesResponse>(
        `/api/users/${encodeURIComponent(username)}/games${filterQuery(filters, {
          result,
          status,
          analyzed,
          search: debouncedSearch,
          sort,
          page,
          pageSize: 30,
        })}`,
        signal
      ),
    initialData: isInitialMatch ? initialData! : undefined,
    placeholderData: keepPreviousData,
  });

  const data = query.data ?? null;
  const loading = query.isPending || query.isFetching;

  return (
    <div>
      <PageHeader title="Games" subtitle="Filter and review any game with Stockfish." />

      <FilterBar />

      <Card className="mb-3">
        <CardContent className="p-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search opponent, opening, ECO, or game ID..."
              className="pl-8"
            />
          </div>

          <Select value={result} onChange={(e) => setResult(e.target.value)} aria-label="Filter by result">
            <option value="all">All Results</option>
            <option value="win">Wins</option>
            <option value="loss">Losses</option>
            <option value="draw">Draws</option>
          </Select>

          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by ending">
            <option value="all">All Endings</option>
            <option value="mate">Checkmate</option>
            <option value="resign">Resignation</option>
            <option value="outoftime">Flagged (Time)</option>
            <option value="timeout">Timeout</option>
            <option value="stalemate">Stalemate</option>
            <option value="draw">Draw</option>
          </Select>

          <Select value={analyzed} onChange={(e) => setAnalyzed(e.target.value)} aria-label="Filter by analysis status">
            <option value="all">Analyzed &amp; Unanalyzed</option>
            <option value="yes">Has Engine Analysis</option>
            <option value="no">Needs Analysis</option>
          </Select>

          <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort games">
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="blunders_desc">Most Blunders</option>
            <option value="accuracy_desc">Highest Accuracy</option>
            <option value="accuracy_asc">Lowest Accuracy</option>
            <option value="rating_desc">Strongest Opponents</option>
          </Select>
        </CardContent>
      </Card>

      <ExpandablePanel
        title="Games Archive"
        subtitle={data ? `${data.pagination.total} games` : undefined}
        noPadding
        previewMaxHeight="max-h-[420px]"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>TC / Speed</TableHead>
              <TableHead>Opponent</TableHead>
              <TableHead>Opening</TableHead>
              <TableHead className="text-center">Result</TableHead>
              <TableHead className="text-center">Acc / Est Elo</TableHead>
              <TableHead className="text-center">Badges</TableHead>
              <TableHead className="text-center">Moves</TableHead>
              <TableHead className="text-right">Date</TableHead>
              <TableHead className="text-right">Review</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && !data ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                  Loading games...
                </TableCell>
              </TableRow>
            ) : data && data.games.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                  No games match your filters.
                </TableCell>
              </TableRow>
            ) : (
              data?.games.map((g) => (
                <TableRow key={g.id}>
                  <TableCell className="whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <TimeControlIcon speed={g.speed} size={16} />
                      <div>
                        <div className="font-medium leading-tight">{speedLabel(g.speed)}</div>
                        <div className="text-[10px] text-muted-foreground tabular-nums">
                          {formatTimeControl(g.clock_initial, g.clock_increment)}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2.5 h-2.5 rounded-sm border shrink-0 ${
                          g.user_color === "white"
                            ? "bg-white border-neutral-400 dark:bg-neutral-100 dark:border-border"
                            : "bg-neutral-900 border-border"
                        }`}
                      />
                      <span className="font-medium">{g.opponent_name}</span>
                      <span className="text-muted-foreground tabular-nums">{g.opponent_rating ?? ""}</span>
                    </div>
                    <div className="text-[10px] text-muted-foreground tabular-nums pl-4">
                      You: {g.user_rating ?? "—"}
                      {g.user_rating_diff !== null ? (
                        <span
                          className={`ml-1 ${
                            g.user_rating_diff > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : g.user_rating_diff < 0
                                ? "text-red-600 dark:text-red-400"
                                : ""
                          }`}
                        >
                          ({g.user_rating_diff > 0 ? "+" : ""}
                          {g.user_rating_diff})
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[260px]">
                    <div className="truncate text-muted-foreground" title={g.opening_name ?? ""}>
                      {g.opening_eco && <span className="text-brand mr-1 font-mono">{g.opening_eco}</span>}
                      {g.opening_name ?? "—"}
                    </div>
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
                    <div className="text-[10px] text-muted-foreground mt-0.5">{statusLabel(g.status)}</div>
                  </TableCell>
                  <TableCell className="text-center tabular-nums whitespace-nowrap">
                    {g.has_analysis >= 1 && g.user_accuracy !== null ? (
                      <div>
                        <span
                          className={`font-bold ${
                            g.user_accuracy >= 80
                              ? "text-emerald-600 dark:text-emerald-400"
                              : g.user_accuracy >= 65
                                ? "text-brand"
                                : "text-red-600 dark:text-red-400"
                          }`}
                        >
                          {g.user_accuracy}%
                        </span>
                        {g.estimated_rating ? (
                          <span className="text-[10px] text-muted-foreground block">~{g.estimated_rating}</span>
                        ) : null}
                      </div>
                    ) : (
                      <Badge variant="outline" className="text-muted-foreground font-normal">
                        No eval
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-center tabular-nums whitespace-nowrap">
                    {g.has_analysis >= 1 ? (
                      <div className="flex items-center justify-center gap-1.5">
                        {g.brilliants > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold"
                            style={{ color: BADGE_CONFIG.brilliant.color }}
                            title={`${g.brilliants} Brilliant`}
                          >
                            <MoveBadge classification="brilliant" size="xs" showLabel={false} />
                            {g.brilliants}
                          </span>
                        )}
                        {g.greats > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold"
                            style={{ color: BADGE_CONFIG.great.color }}
                            title={`${g.greats} Great`}
                          >
                            <MoveBadge classification="great" size="xs" showLabel={false} />
                            {g.greats}
                          </span>
                        )}
                        {(g.books ?? 0) > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold"
                            style={{ color: BADGE_CONFIG.book.color }}
                            title={`${g.books} Book`}
                          >
                            <MoveBadge classification="book" size="xs" showLabel={false} />
                            {g.books}
                          </span>
                        )}
                        {g.inaccuracies > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold"
                            style={{ color: BADGE_CONFIG.inaccuracy.color }}
                            title={`${g.inaccuracies} Inaccurac${g.inaccuracies === 1 ? "y" : "ies"}`}
                          >
                            <MoveBadge classification="inaccuracy" size="xs" showLabel={false} />
                            {g.inaccuracies}
                          </span>
                        )}
                        {g.mistakes > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold"
                            style={{ color: BADGE_CONFIG.mistake.color }}
                            title={`${g.mistakes} Mistake${g.mistakes === 1 ? "" : "s"}`}
                          >
                            <MoveBadge classification="mistake" size="xs" showLabel={false} />
                            {g.mistakes}
                          </span>
                        )}
                        {g.misses > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold"
                            style={{ color: BADGE_CONFIG.miss.color }}
                            title={`${g.misses} Miss${g.misses === 1 ? "" : "es"}`}
                          >
                            <MoveBadge classification="miss" size="xs" showLabel={false} />
                            {g.misses}
                          </span>
                        )}
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] font-bold"
                          style={{ color: g.blunders > 0 ? BADGE_CONFIG.blunder.color : undefined }}
                          title={`${g.blunders} Blunder${g.blunders === 1 ? "" : "s"}`}
                        >
                          <MoveBadge classification="blunder" size="xs" showLabel={false} />
                          <span className={g.blunders > 0 ? "" : "text-muted-foreground font-normal"}>
                            {g.blunders}
                          </span>
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-center tabular-nums text-muted-foreground">
                    {Math.ceil(g.ply_count / 2)}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground whitespace-nowrap">
                    {formatRelativeDate(g.created_at)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button variant="outline" size="xs" asChild>
                      <Link
                        href={
                          g.turning_point_ply !== null && g.result === "loss"
                            ? `/games/${g.id}?ply=${g.turning_point_ply}`
                            : `/games/${g.id}`
                        }
                      >
                        Review
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        {data && (data.pagination.totalPages > 1 || data.pagination.hasMoreOnLichess) && (
          <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-muted-foreground">
            <span className="tabular-nums">
              Showing page <strong className="text-foreground">{data.pagination.page}</strong> of{" "}
              {data.pagination.totalPages}
              {data.pagination.hasMoreOnLichess ? "+" : ""} ({data.pagination.total} loaded)
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || loading}>
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => p + 1)}
                disabled={loading || (page >= data.pagination.totalPages && !data.pagination.hasMoreOnLichess)}
              >
                {page >= data.pagination.totalPages && data.pagination.hasMoreOnLichess ? "Load Next 30" : "Next"}{" "}
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        )}
      </ExpandablePanel>
    </div>
  );
}
