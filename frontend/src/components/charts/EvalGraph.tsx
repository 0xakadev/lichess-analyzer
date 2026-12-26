"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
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
import { Clock, TrendingUp } from "lucide-react";
import { BADGE_CONFIG, formatClock, formatEvalScore } from "@/lib/format";
import type { AnalyzedMove } from "@/lib/types";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function resolvePlyFromChartState(
  state: unknown,
  data: ReadonlyArray<{ ply: number }>
): number | null {
  if (!state || typeof state !== "object" || data.length === 0) return null;
  const s = state as {
    activeTooltipIndex?: number | string | null;
    activeIndex?: number | string | null;
    activeLabel?: number | string | null;
  };

  const rawIdx = s.activeTooltipIndex ?? s.activeIndex;
  if (rawIdx !== null && rawIdx !== undefined && rawIdx !== "") {
    const idx = typeof rawIdx === "number" ? rawIdx : Number(rawIdx);
    if (Number.isInteger(idx) && idx >= 0 && idx < data.length) {
      return data[idx].ply;
    }
  }

  if (s.activeLabel !== null && s.activeLabel !== undefined && s.activeLabel !== "") {
    const lbl = Number(s.activeLabel);
    if (Number.isFinite(lbl)) {
      const match = data.find((d) => d.ply === lbl);
      if (match) return match.ply;
    }
  }

  return null;
}

function EvalGraphInner({
  moves,
  activePly,
  onSelectPly,
  middleBoundary,
  endBoundary,
  height = 135,
}: {
  moves: AnalyzedMove[];
  activePly: number;
  onSelectPly: (ply: number) => void;
  middleBoundary?: number | null;
  endBoundary?: number | null;
  height?: number;
}) {
  const [mode, setMode] = useState<"eval" | "clock">("eval");
  const isScrubbingRef = useRef(false);
  const rawGradId = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const fillGradId = `evalFill_${rawGradId}`;
  const strokeGradId = `evalStroke_${rawGradId}`;

  useEffect(() => {
    const stopScrub = () => {
      isScrubbingRef.current = false;
    };
    window.addEventListener("mouseup", stopScrub);
    return () => window.removeEventListener("mouseup", stopScrub);
  }, []);

  const { hasEval, hasClock, data } = useMemo(() => {
    const hEval = moves.some((m) => m.evalAfterCp !== null);
    const hClock = moves.some((m) => m.timeSpentSec !== null);
    const rows = moves.map((m) => {
      let scaled = 0;
      if (m.mateAfter !== null && m.mateAfter !== 0) {
        scaled = m.mateAfter > 0 ? 8 : -8;
      } else {
        const rawCp = m.evalAfterCp ?? 0;
        const wp = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * rawCp)) - 1);
        scaled = Math.round(((wp - 50) / 50) * 8 * 100) / 100;
      }
      return {
        ply: m.ply,
        moveLabel: `${m.moveNumber}${m.color === "white" ? "." : "..."} ${m.san}`,
        eval: scaled,
        evalLabel: formatEvalScore(m.evalAfterCp, m.mateAfter),
        timeSpent: m.timeSpentSec ?? 0,
        clockLeft: m.clockRemainingSec,
        color: m.color,
        classification: m.classification,
        isError: m.classification === "blunder" || m.classification === "miss",
        isMistake: m.classification === "mistake",
      };
    });
    return { hasEval: hEval, hasClock: hClock, data: rows };
  }, [moves]);

  const handleChartClick = useCallback(
    (state: unknown) => {
      const ply = resolvePlyFromChartState(state, data);
      if (ply !== null) onSelectPly(ply);
    },
    [data, onSelectPly]
  );

  const handleChartMouseDown = useCallback(
    (state: unknown) => {
      isScrubbingRef.current = true;
      const ply = resolvePlyFromChartState(state, data);
      if (ply !== null) onSelectPly(ply);
    },
    [data, onSelectPly]
  );

  const handleChartMouseMove = useCallback(
    (state: unknown) => {
      if (!isScrubbingRef.current) return;
      const ply = resolvePlyFromChartState(state, data);
      if (ply !== null) onSelectPly(ply);
    },
    [data, onSelectPly]
  );

  const handleChartMouseUp = useCallback(() => {
    isScrubbingRef.current = false;
  }, []);

  if (moves.length === 0) return null;

  const activeMode = mode === "eval" && !hasEval && hasClock ? "clock" : mode;
  const activePoint = activePly >= 0 ? data.find((d) => d.ply === activePly) : null;

  return (
    <Card className="p-2.5">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant={activeMode === "eval" ? "secondary" : "ghost"}
            onClick={() => setMode("eval")}
            disabled={!hasEval}
          >
            <TrendingUp className="w-3 h-3" />
            Eval
          </Button>
          <Button
            size="xs"
            variant={activeMode === "clock" ? "secondary" : "ghost"}
            onClick={() => setMode("clock")}
            disabled={!hasClock}
          >
            <Clock className="w-3 h-3" />
            Move Times
          </Button>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-muted-foreground font-mono truncate">
          {activePoint ? (
            <span className="text-blue-600 dark:text-blue-400 font-semibold truncate">
              {activePoint.moveLabel}{" "}
              {activeMode === "eval" ? `(${activePoint.evalLabel})` : `(${activePoint.timeSpent.toFixed(1)}s)`}
            </span>
          ) : (
            <span className="hidden sm:inline font-sans">Click or drag to jump</span>
          )}
          {middleBoundary ? <span>Mid: m{Math.floor(middleBoundary / 2) + 1}</span> : null}
          {endBoundary ? <span>End: m{Math.floor(endBoundary / 2) + 1}</span> : null}
        </div>
      </div>

      {activeMode === "eval" && hasEval ? (
        <div style={{ width: "100%", height }} className="cursor-pointer select-none">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data}
              margin={{ top: 4, right: 4, bottom: 0, left: -26 }}
              onClick={handleChartClick}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
            >
              <defs>
                <linearGradient id={fillGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.32} />
                  <stop offset="50%" stopColor="#10b981" stopOpacity={0.07} />
                  <stop offset="50%" stopColor="#ef4444" stopOpacity={0.07} />
                  <stop offset="100%" stopColor="#ef4444" stopOpacity={0.30} />
                </linearGradient>
                <linearGradient id={strokeGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#16a34a" />
                  <stop offset="50%" stopColor="#16a34a" />
                  <stop offset="50%" stopColor="#dc2626" />
                  <stop offset="100%" stopColor="#dc2626" />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 2" vertical={false} />
              <XAxis dataKey="ply" hide />
              <YAxis
                domain={[-8, 8]}
                ticks={[-4, 0, 4]}
                tick={{ fill: "var(--muted-foreground)", fontSize: 9 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.55} strokeWidth={1} />
              {middleBoundary ? (
                <ReferenceLine x={middleBoundary} stroke="#f59e0b" strokeDasharray="3 3" strokeOpacity={0.5} />
              ) : null}
              {endBoundary ? (
                <ReferenceLine x={endBoundary} stroke="#3b82f6" strokeDasharray="3 3" strokeOpacity={0.5} />
              ) : null}
              {activePly >= 0 ? <ReferenceLine x={activePly} stroke="#3b82f6" strokeWidth={2} /> : null}
              <Tooltip
                cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
                contentStyle={{
                  backgroundColor: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  fontSize: 11,
                  color: "var(--popover-foreground)",
                }}
                itemStyle={{ color: "var(--popover-foreground)" }}
                labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
                formatter={(_v, _n, item) => [item?.payload?.evalLabel ?? "", "Eval"]}
                labelFormatter={(_l, p) => {
                  const row = p?.[0]?.payload;
                  if (!row) return "";
                  return `${row.moveLabel}${row.classification ? ` (${row.classification})` : ""}`;
                }}
              />
              <Area
                type="monotone"
                dataKey="eval"
                stroke={`url(#${strokeGradId})`}
                strokeWidth={1.8}
                fill={`url(#${fillGradId})`}
                fillOpacity={1}
                baseValue={0}
                isAnimationActive={false}
                activeDot={{
                  r: 4.5,
                  cursor: "pointer",
                  stroke: "#3b82f6",
                  strokeWidth: 2,
                  fill: "var(--background)",
                }}
                dot={(props: { cx?: number; cy?: number; payload?: (typeof data)[number]; index?: number }) => {
                  if (!props.payload || props.cx === undefined || props.cy === undefined) return <g key={props.index} />;
                  if (props.payload.ply === activePly) {
                    return (
                      <circle
                        key={props.index}
                        cx={props.cx}
                        cy={props.cy}
                        r={4.2}
                        fill="#3b82f6"
                        stroke="var(--background)"
                        strokeWidth={1.5}
                      />
                    );
                  }
                  const cls = props.payload.classification;
                  if (cls === "brilliant") {
                    return <circle key={props.index} cx={props.cx} cy={props.cy} r={3.4} fill={BADGE_CONFIG.brilliant.color} stroke="var(--background)" strokeWidth={1} />;
                  }
                  if (cls === "great") {
                    return <circle key={props.index} cx={props.cx} cy={props.cy} r={2.9} fill={BADGE_CONFIG.great.color} stroke="var(--background)" strokeWidth={1} />;
                  }
                  if (cls === "interesting") {
                    return <circle key={props.index} cx={props.cx} cy={props.cy} r={2.8} fill={BADGE_CONFIG.interesting.color} stroke="var(--background)" strokeWidth={1} />;
                  }
                  if (cls === "blunder") {
                    return <circle key={props.index} cx={props.cx} cy={props.cy} r={3.2} fill={BADGE_CONFIG.blunder.color} stroke="var(--background)" strokeWidth={1} />;
                  }
                  if (cls === "miss") {
                    return <circle key={props.index} cx={props.cx} cy={props.cy} r={3} fill={BADGE_CONFIG.miss.color} stroke="var(--background)" strokeWidth={1} />;
                  }
                  if (cls === "mistake") {
                    return <circle key={props.index} cx={props.cx} cy={props.cy} r={2.6} fill={BADGE_CONFIG.mistake.color} />;
                  }
                  return <g key={props.index} />;
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : hasClock ? (
        <div style={{ width: "100%", height }} className="cursor-pointer select-none">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 4, right: 4, bottom: 0, left: -24 }}
              onClick={handleChartClick}
              onMouseDown={handleChartMouseDown}
              onMouseMove={handleChartMouseMove}
              onMouseUp={handleChartMouseUp}
            >
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="2 2" vertical={false} />
              <XAxis dataKey="ply" hide />
              <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 9 }} axisLine={false} tickLine={false} />
              {activePly >= 0 ? <ReferenceLine x={activePly} stroke="#3b82f6" strokeWidth={2} /> : null}
              <Tooltip
                cursor={{ fill: "var(--muted)", opacity: 0.35 }}
                contentStyle={{
                  backgroundColor: "var(--popover)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  fontSize: 11,
                  color: "var(--popover-foreground)",
                }}
                itemStyle={{ color: "var(--popover-foreground)" }}
                labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
                formatter={(val: unknown, _n, item) => [
                  `${Number(val).toFixed(1)}s (left: ${formatClock(item?.payload?.clockLeft)})`,
                  "Time spent",
                ]}
                labelFormatter={(_l, p) => p?.[0]?.payload?.moveLabel ?? ""}
              />
              <Bar
                dataKey="timeSpent"
                isAnimationActive={false}
                onClick={(barData) => {
                  const p =
                    (barData as { ply?: number; payload?: { ply?: number } })?.payload?.ply ??
                    (barData as { ply?: number })?.ply;
                  if (typeof p === "number") onSelectPly(p);
                }}
              >
                {data.map((d) => (
                  <Cell
                    key={d.ply}
                    cursor="pointer"
                    fill={d.ply === activePly ? "#3b82f6" : d.color === "white" ? "var(--bar-white)" : "var(--bar-black)"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground text-center py-6">
          No engine evaluations yet. Click &quot;Run Stockfish Review&quot; below to generate eval graph.
        </div>
      )}
    </Card>
  );
}

export const EvalGraph = React.memo(EvalGraphInner);
