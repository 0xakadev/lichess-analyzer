"use client";

import React from "react";
import { X } from "lucide-react";
import { useApp } from "@/lib/context";
import type { ColorFilter, DaysFilter, SpeedFilter } from "@/lib/types";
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
  const { filters, setFilters, syncState } = useApp();
  const dbCount = syncState?.totalInDb ?? syncState?.analyzedCount ?? 0;
  const hasActiveFilter =
    filters.speed !== "all" || filters.color !== "all" || filters.days !== "all";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5 pb-2.5 border-b border-border">
      <div className="flex flex-wrap items-center gap-2">
        {!hideSpeed && (
          <div className="flex items-center gap-0.5 bg-card border border-border rounded-lg p-1 shadow-xs">
            {SPEEDS.map((s) => (
              <button
                key={s.value}
                onClick={() => setFilters((f) => ({ ...f, speed: s.value }))}
                className={cn(
                  "px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
                  filters.speed === s.value
                    ? "bg-accent text-accent-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        {!hideColor && (
          <div className="flex items-center gap-0.5 bg-card border border-border rounded-lg p-1 shadow-xs">
            {COLORS.map((c) => (
              <button
                key={c.value}
                onClick={() => setFilters((f) => ({ ...f, color: c.value }))}
                className={cn(
                  "px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
                  filters.color === c.value
                    ? "bg-accent text-accent-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-0.5 bg-card border border-border rounded-lg p-1 shadow-xs">
          {DAYS.map((d) => (
            <button
              key={d.value}
              onClick={() => setFilters((f) => ({ ...f, days: d.value }))}
              className={cn(
                "px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
                filters.days === d.value
                  ? "bg-accent text-accent-foreground font-medium shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {d.label}
            </button>
          ))}
        </div>

        {hasActiveFilter && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setFilters({ speed: "all", color: "all", days: "all" })}
            title="Clear active filters"
            className="h-7 px-2 text-muted-foreground hover:text-foreground"
          >
            <X className="w-3 h-3" />
            Clear
          </Button>
        )}
      </div>

      <div className="flex items-center gap-3">
        {rightSlot}
        {dbCount > 0 && (
          <Badge variant="outline" className="py-1 px-2.5 text-[11px] font-normal text-muted-foreground tabular-nums bg-card">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-0.5" />
            <strong className="text-foreground font-semibold">{dbCount}</strong> games indexed
          </Badge>
        )}
      </div>
    </div>
  );
}
