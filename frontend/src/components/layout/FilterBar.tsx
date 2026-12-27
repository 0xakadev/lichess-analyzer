"use client";

import React from "react";
import { Loader2, Sparkles, X } from "lucide-react";
import { useFilters, useSync } from "@/lib/context";
import type { ColorFilter, DaysFilter, SpeedFilter } from "@/lib/types";
import { TimeControlIcon } from "@/components/chess/ChessComIcon";
import { DateRangePicker } from "@/components/layout/DateRangePicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const SPEEDS: { value: SpeedFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "bullet", label: "Bullet" },
  { value: "blitz", label: "Blitz" },
  { value: "rapid", label: "Rapid" },
  { value: "classical", label: "Classical" },
];

const COLORS: { value: ColorFilter; label: string }[] = [
  { value: "all", label: "Both" },
  { value: "white", label: "White" },
  { value: "black", label: "Black" },
];

const DAYS: { value: DaysFilter; label: string }[] = [
  { value: "all", label: "All Time" },
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
  { value: "365", label: "1y" },
];

export function FilterBar({
  hideSpeed = false,
  hideColor = false,
  rightSlot,
}: {
  hideSpeed?: boolean;
  hideColor?: boolean;
  rightSlot?: React.ReactNode;
}) {
  const { filters, setFilters } = useFilters();
  const { syncState, triggerSync, cancelSync } = useSync();

  const cachedCount = syncState?.totalInDb ?? syncState?.analyzedCount ?? 0;
  const isRunning = syncState?.status === "running";
  const hasCustomRange = Boolean(filters.from || filters.to);
  const hasActiveFilter =
    filters.speed !== "all" ||
    filters.color !== "all" ||
    filters.days !== "all" ||
    hasCustomRange;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5 pb-2.5 border-b border-border">
      <div className="flex flex-wrap items-center gap-2">
        {!hideSpeed && (
          <div
            role="group"
            aria-label="Time control"
            className="flex items-center gap-0.5 bg-panel dark:bg-[#282828] border border-border rounded-lg p-0.5"
          >
            {SPEEDS.map((s) => {
              const active = filters.speed === s.value;
              return (
                <button
                  key={s.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilters((f) => ({ ...f, speed: s.value }))}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] font-medium transition-[background-color,color,transform] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40 cursor-pointer",
                    active
                      ? "bg-card dark:bg-[#383838] text-foreground shadow-none ring-1 ring-border"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {s.value !== "all" && <TimeControlIcon speed={s.value} size={15} />}
                  {s.label}
                </button>
              );
            })}
          </div>
        )}

        {!hideColor && (
          <div
            role="group"
            aria-label="Piece color"
            className="flex items-center gap-0.5 bg-panel dark:bg-[#282828] border border-border rounded-lg p-0.5"
          >
            {COLORS.map((c) => {
              const active = filters.color === c.value;
              return (
                <button
                  key={c.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilters((f) => ({ ...f, color: c.value }))}
                  className={cn(
                    "px-3 py-1.5 rounded-md text-[13px] font-medium transition-[background-color,color,transform] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40 cursor-pointer",
                    active
                      ? "bg-card dark:bg-[#383838] text-foreground shadow-none ring-1 ring-border"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        )}

        <div
          role="group"
          aria-label="Quick date range"
          className="flex items-center gap-0.5 bg-panel dark:bg-[#282828] border border-border rounded-lg p-0.5"
        >
          {DAYS.map((d) => {
            const active = !hasCustomRange && filters.days === d.value;
            return (
              <button
                key={d.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilters((f) => ({ ...f, days: d.value, from: null, to: null }))}
                className={cn(
                  "px-3 py-1.5 rounded-md text-[13px] font-medium transition-[background-color,color,transform] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40 cursor-pointer",
                  active
                    ? "bg-card dark:bg-[#383838] text-foreground shadow-none ring-1 ring-border"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {d.label}
              </button>
            );
          })}
        </div>

        {/* Custom Period Date Picker (From -> To) */}
        <DateRangePicker
          from={filters.from}
          to={filters.to}
          onChange={({ from, to }) =>
            setFilters((f) => ({ ...f, days: "all", from, to }))
          }
        />

        {hasActiveFilter && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setFilters({ speed: "all", color: "all", days: "all", from: null, to: null })}
            title="Clear active filters"
            className="h-8 px-2.5 text-muted-foreground hover:text-foreground"
          >
            <X className="w-3 h-3" />
            Clear
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {rightSlot}
        {isRunning ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => void cancelSync()}
            title="Cancel running analysis"
            className="h-8 gap-1.5"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
            <span>Stop</span>
            <X className="w-3 h-3 opacity-70" />
          </Button>
        ) : (
          <Button
            variant="outline"
            size="xs"
            onClick={() => void triggerSync({ full: true, maxGames: 1000 })}
            title={
              hasCustomRange
                ? "Analyze up to 1,000 games in the selected date period from Lichess"
                : "Analyze up to 1,000 games from Lichess for full reports & patterns"
            }
            className="h-8 gap-1.5 border-primary/40 hover:border-primary/70"
          >
            <Sparkles className="w-3.5 h-3.5 text-primary" />
            <span>{hasCustomRange ? "Analyze Period" : "Full Report (1,000)"}</span>
          </Button>
        )}
        {cachedCount > 0 && (
          <Badge variant="outline" className="py-1 px-2.5 text-[12px] font-normal text-muted-foreground tabular-nums bg-card">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1" />
            <strong className="text-foreground font-semibold">{cachedCount}</strong>
            <span className="ml-1">{syncState?.fullAnalyzed ? "cached" : "loaded"}</span>
          </Badge>
        )}
      </div>
    </div>
  );
}
