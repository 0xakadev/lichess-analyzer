"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowLeftRight, ChevronLeft, ChevronRight, ExternalLink, Lightbulb } from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { useApp } from "@/lib/context";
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
  const { username, filters, refreshTick } = useApp();
  const [type, setType] = useState(initialType);
  const [quality, setQuality] = useState(initialQuality);
  const [initiator, setInitiator] = useState("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TradesResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [selected, setSelected] = useState<TradeEventItem | null>(initialData?.events?.[0] ?? null);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.color}:${initialFilters.days}:${initialType}:${initialQuality}:all:1:0`;
  const currentKey = `${username}:${filters.speed}:${filters.color}:${filters.days}:${type}:${quality}:${initiator}:${page}:${refreshTick}`;
  const skippedHydrationFetch = useRef(false);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setPage(1);
  }, [username, filters, type, quality, initiator]);

  useEffect(() => {
    if (initialData && !skippedHydrationFetch.current && currentKey === initialKey) {
      skippedHydrationFetch.current = true;
      return;
    }
    let active = true;
    setLoading(true);
    apiGet<TradesResponse>(
      `/api/users/${encodeURIComponent(username)}/trades${filterQuery(filters, {
        type,
        quality,
        initiator,
        page,
        pageSize: 15,
      })}`
    )
      .then((res) => {
        if (active) {
          setData(res);
          setSelected(res.events[0] ?? null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, filters, type, quality, initiator, page, refreshTick, initialData, currentKey, initialKey]);

  const inspectorArrows: BoardArrow[] = [];
  if (selected) {
    if (selected.played_uci && selected.played_uci.length >= 4) {
      inspectorArrows.push({
        orig: selected.played_uci.slice(0, 2),
        dest: selected.played_uci.slice(2, 4),
        brush: selected.quality === "good" ? "green" : "red",
      });
    }
    if (selected.best_uci && selected.best_uci.length >= 4 && selected.best_uci !== selected.played_uci) {
      inspectorArrows.push({
        orig: selected.best_uci.slice(0, 2),
        dest: selected.best_uci.slice(2, 4),
        brush: "blue",
      });
    }
  }

  const sc = data?.scorecard;

  const renderDeltaChart = (h: number) => (
    <div style={{ width: "100%", height: h }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={(data?.byType ?? []).map((t) => ({
            ...t,
            deltaPawns: Number((t.avgDeltaCp / 100).toFixed(2)),
          }))}
          layout="vertical"
          margin={{ top: 4, right: 16, bottom: 0, left: 20 }}
        >
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
          <YAxis
            type="category"
            dataKey="label"
            width={128}
            tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
          />
          <ReferenceLine x={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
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
            formatter={(v: unknown, _n, p) => [
              `${Number(v) >= 0 ? "+" : ""}${v} pawns (${p?.payload?.count ?? 0} trades, ${p?.payload?.winRate ?? 0}% W)`,
              "Avg Eval Delta",
            ]}
          />
          <Bar dataKey="deltaPawns" radius={[0, 4, 4, 0]} isAnimationActive={false}>
            {(data?.byType ?? []).map((t) => (
              <Cell
                key={t.trade_type}
                fill={t.avgDeltaCp >= 0 ? "#22c55e" : t.avgDeltaCp >= -60 ? "#f59e0b" : "#ef4444"}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <div>
      <PageHeader title="Trades" subtitle="Evaluate piece exchanges and missed simplifications." />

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
                Rule of thumb: trade when <strong className="text-foreground">ahead</strong>, keep pieces when <strong className="text-foreground">behind</strong>.
              </p>
            </ExpandablePanel>
          </div>

          <ExpandablePanel
            title="Trade Events Inspector"
            icon={<ArrowLeftRight className="w-3.5 h-3.5 text-brand" />}
            previewMaxHeight="max-h-[340px]"
            headerRight={
              <div className="hidden xl:flex items-center gap-1.5 mr-1">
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
            }
          >
            <div>
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,400px)_1fr] gap-4 items-start">
                <div className="space-y-2">
                  {selected ? (
                    <>
                      <ChessBoard
                        fen={selected.fen_before}
                        orientation={selected.user_color}
                        arrows={inspectorArrows}
                        viewOnly
                      />
                      <div className="rounded-lg bg-secondary/60 border border-border p-3 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{selected.trade_label ?? selected.trade_type}</span>
                          <Badge variant={selected.quality === "good" ? "success" : "destructive"} className="uppercase">
                            {selected.quality} ({selected.eval_delta_cp >= 0 ? "+" : ""}
                            {(selected.eval_delta_cp / 100).toFixed(2)})
                          </Badge>
                        </div>
                        <p className="text-foreground/90 leading-relaxed">{selected.explanation}</p>
                        <div className="flex items-center justify-between text-[11px] pt-1 text-muted-foreground">
                          <span>
                            Arrow:{" "}
                            <span
                              className={
                                selected.quality === "good"
                                  ? "text-emerald-600 dark:text-emerald-400 font-mono"
                                  : "text-red-600 dark:text-red-400 font-mono"
                              }
                            >
                              {selected.played_san}
                            </span>
                            {selected.best_san && selected.best_san !== selected.played_san ? (
                              <>
                                {" "}
                                · Blue:{" "}
                                <span className="text-foreground font-mono">{selected.best_san}</span>
                              </>
                            ) : null}
                          </span>
                          <Link
                            href={`/games/${selected.game_id}?ply=${selected.ply}`}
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

                <div className="divide-y divide-border border border-border rounded-lg overflow-hidden">
                  {data.events.map((ev, idx) => {
                    const isActive = selected?.id === ev.id;
                    return (
                      <button
                        key={ev.id ?? idx}
                        onClick={() => setSelected(ev)}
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
                            · m{Math.floor(ev.ply / 2) + 1} ·{" "}
                            {ev.initiator === "user" ? "You initiated" : "Opp initiated"} · {ev.material_context} ·{" "}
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
            </div>
          </ExpandablePanel>
        </div>
      )}
    </div>
  );
}
