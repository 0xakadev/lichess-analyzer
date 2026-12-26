"use client";

import React, { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatShortDate, speedLabel } from "@/lib/format";
import type { RatingPoint } from "@/lib/types";

const SPEED_COLORS: Record<string, string> = {
  bullet: "#f59e0b",
  blitz: "#1a5cff",
  rapid: "#22a447",
  classical: "#8b5cf6",
  ultraBullet: "#f4525f",
};

function RatingChartInner({
  data,
  height = 240,
}: {
  data: RatingPoint[];
  height?: number;
}) {
  const router = useRouter();

  const { speeds, chartData, minR, maxR } = useMemo(() => {
    if (!data || data.length === 0) {
      return { speeds: [] as string[], chartData: [], minR: 400, maxR: 2000 };
    }
    const speedSet = Array.from(new Set(data.map((d) => d.speed)));
    const points = data.map((d, idx) => ({
      idx,
      date: formatShortDate(d.created_at),
      createdAt: d.created_at,
      id: d.id,
      speed: d.speed,
      rating: d.user_rating,
      diff: d.user_rating_diff,
      opponent: d.opponent_name,
      result: d.result,
      [d.speed]: d.user_rating,
    }));
    const ratings = data.map((d) => d.user_rating);
    const min = Math.max(400, Math.floor((Math.min(...ratings) - 40) / 50) * 50);
    const max = Math.ceil((Math.max(...ratings) + 40) / 50) * 50;
    return { speeds: speedSet, chartData: points, minR: min, maxR: max };
  }, [data]);

  if (!data || data.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-md"
        style={{ height }}
      >
        No rated game history available for this filter.
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height }} className="cursor-pointer">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={chartData}
          margin={{ top: 8, right: 12, bottom: 4, left: -12 }}
          onClick={(state) => {
            const s = state as {
              activeTooltipIndex?: number | string | null;
              activeIndex?: number | string | null;
            };
            const rawIdx = s?.activeTooltipIndex ?? s?.activeIndex;
            if (rawIdx === null || rawIdx === undefined || rawIdx === "") return;
            const idx = typeof rawIdx === "number" ? rawIdx : Number(rawIdx);
            if (Number.isInteger(idx) && idx >= 0 && idx < chartData.length && chartData[idx]?.id) {
              router.push(`/games/${chartData[idx].id}`);
            }
          }}
        >
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
            axisLine={{ stroke: "var(--border)" }}
            tickLine={false}
            minTickGap={36}
          />
          <YAxis
            domain={[minR, maxR]}
            tick={{ fill: "var(--muted-foreground)", fontSize: 10 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
            contentStyle={{
              backgroundColor: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 14,
              boxShadow: "0 12px 32px -12px rgba(0,0,0,0.28)",
              fontSize: 12,
              color: "var(--popover-foreground)",
            }}
            itemStyle={{ color: "var(--popover-foreground)" }}
            labelStyle={{ color: "var(--popover-foreground)", fontWeight: 600, marginBottom: 2 }}
            formatter={(value: unknown, name: unknown) => [String(value), speedLabel(String(name))]}
            labelFormatter={(_label, payload) => {
              const p = payload?.[0]?.payload as
                | { date: string; opponent: string; result: string; diff: number | null }
                | undefined;
              if (!p) return "";
              const diffStr = p.diff !== null ? ` (${p.diff >= 0 ? "+" : ""}${p.diff})` : "";
              return `${p.date} · vs ${p.opponent} · ${p.result.toUpperCase()}${diffStr} (click to review)`;
            }}
          />
          {speeds.map((sp) => (
            <Line
              key={sp}
              type="monotone"
              dataKey={sp}
              name={sp}
              stroke={SPEED_COLORS[sp] ?? "#3b82f6"}
              strokeWidth={2}
              dot={data.length <= 40 ? { r: 3, cursor: "pointer" } : false}
              activeDot={{ r: 5, cursor: "pointer" }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export const RatingChart = React.memo(RatingChartInner);
