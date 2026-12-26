"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Chess } from "chess.js";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  RotateCcw,
  Sparkles,
  Undo2,
} from "lucide-react";
import { apiGet, filterQuery } from "@/lib/api";
import { playMoveAudio } from "@/lib/chessAudio";
import { useApp } from "@/lib/context";
import { formatEvalScore } from "@/lib/format";
import type { GlobalFilters } from "@/lib/types";
import { FilterBar } from "@/components/layout/FilterBar";
import { ChessBoard, type BoardArrow } from "@/components/chess/ChessBoard";
import { BarBreakdown } from "@/components/charts/BarBreakdown";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  const { username, filters, refreshTick, settings } = useApp();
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
  const [data, setData] = useState<OpeningsResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);

  const [cloudPvs, setCloudPvs] = useState<CloudEvalPv[] | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);

  const initialKey = `${initialUsername}:${initialFilters.speed}:${initialFilters.days}:${initialSide}:${START_FEN}:0`;
  const currentKey = `${username}:${filters.speed}:${filters.days}:${side}:${currentFen}:${refreshTick}`;
  const skippedHydrationFetch = useRef(false);

  useEffect(() => {
    if (initialData && !skippedHydrationFetch.current && currentKey === initialKey) {
      skippedHydrationFetch.current = true;
      return;
    }
    let active = true;
    setLoading(true);
    apiGet<OpeningsResponse>(
      `/api/users/${encodeURIComponent(username)}/openings${filterQuery(filters, {
        side,
        fen: currentFen,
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
  }, [username, filters, side, currentFen, refreshTick, initialData, currentKey, initialKey]);

  const navigateFen = (fen4: string) => {
    const parts = fen4.split(" ");
    const full = parts.length === 4 ? `${fen4} 0 1` : fen4;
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

  const renderLeaks = (rows: OpeningsResponse["leaks"]) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
      {rows.map((l, idx) => (
        <div
          key={idx}
          onClick={() => navigateFen(l.fenBefore)}
          className="rounded-lg bg-secondary/60 border border-border p-3 hover:border-brand cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="font-mono font-bold">
              {l.moveNumber}. <span className="text-red-600 dark:text-red-400">{l.moveSan}</span> →{" "}
              <span className="text-emerald-600 dark:text-emerald-400">{l.bestSan}</span>
            </span>
            <Badge variant="destructive">{l.count}×</Badge>
          </div>
          <div className="text-[11px] text-muted-foreground truncate">{l.openingName}</div>
          <div className="flex items-center justify-between text-[10px] text-muted-foreground mt-1.5">
            <span>
              Avg -{(l.avgCpLoss / 100).toFixed(2)} · {l.winRate}% W
            </span>
            <Link
              href={`/games/${l.sampleGameId}?ply=${l.ply}`}
              onClick={(e) => e.stopPropagation()}
              className="text-foreground hover:underline inline-flex items-center gap-0.5"
            >
              Sample <ExternalLink className="w-2.5 h-2.5" />
            </Link>
          </div>
        </div>
      ))}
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
        subtitle="Explore your move tree, leaks, and opening habits."
        rightSlot={
          <div className="flex items-center gap-1 bg-card border border-border rounded-lg p-1 shadow-xs">
            <Button
              size="xs"
              variant={side === "white" ? "default" : "ghost"}
              onClick={() => {
                setSide("white");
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
          subtitle="Mistakes repeated ≥2 times"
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
          noPadding
          previewMaxHeight="max-h-[260px]"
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
