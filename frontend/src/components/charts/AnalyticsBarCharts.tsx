"use client";

import React from "react";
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

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
  color: "var(--popover-foreground)",
};

export function HourlyWinRateChart({
  data,
  height,
}: {
  data: Array<{ hour: number; games: number; winRate: number }>;
  height: number;
}) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="hour" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} tickFormatter={(hr) => `${hr}h`} />
          <YAxis domain={[0, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} unit="%" />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.35 }}
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "var(--popover-foreground)" }}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
            labelFormatter={(hr) => `${String(hr).padStart(2, "0")}:00 UTC`}
            formatter={(v: unknown, _n, p) => [`${v}% (${p?.payload?.games ?? 0} games)`, "Win Rate"]}
          />
          <Bar dataKey="winRate" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {data.map((hr) => (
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
}

export function LossMoveHistogramChart({
  data,
  height,
}: {
  data: Array<{ label: string; count: number }>;
  height: number;
}) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
          <YAxis tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.35 }}
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "var(--popover-foreground)" }}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
            formatter={(v: unknown) => [`${v} losses`, "Decisive turn"]}
          />
          <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((b, i) => (
              <Cell key={b.label} fill={i === 1 ? "#ef4444" : i === 2 ? "#f59e0b" : "#3b82f6"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TradeDeltaChart({
  data,
  height,
}: {
  data: Array<{ trade_type: string; label: string; count: number; winRate: number; avgDeltaCp: number }>;
  height: number;
}) {
  const rows = data.map((t) => ({
    ...t,
    deltaPawns: Number((t.avgDeltaCp / 100).toFixed(2)),
  }));
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 20 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
          <YAxis type="category" dataKey="label" width={128} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
          <ReferenceLine x={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.35 }}
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "var(--popover-foreground)" }}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
            formatter={(v: unknown, _n, p) => [
              `${Number(v) >= 0 ? "+" : ""}${v} pawns (${p?.payload?.count ?? 0} trades, ${p?.payload?.winRate ?? 0}% W)`,
              "Avg Eval Delta",
            ]}
          />
          <Bar dataKey="deltaPawns" radius={[0, 4, 4, 0]} isAnimationActive={false}>
            {data.map((t) => (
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
}

export function TiltBucketsChart({
  data,
  height = 150,
}: {
  data: Array<{ label: string; games: number; winRate: number }>;
  height?: number;
}) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
          <YAxis domain={[0, 100]} tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} unit="%" />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.35 }}
            contentStyle={TOOLTIP_STYLE}
            itemStyle={{ color: "var(--popover-foreground)" }}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
            formatter={(v: unknown, _n, p) => [`${v}% (${p?.payload?.games ?? 0} games)`, "Next-game Win Rate"]}
          />
          <Bar dataKey="winRate" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((b) => (
              <Cell
                key={b.label}
                fill={
                  b.label.includes("Win") ? "#22c55e" : b.label.includes("2+") || b.label.includes("2nd") ? "#ef4444" : "#f59e0b"
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
