"use client";

import React from "react";

export function BarBreakdown({
  wins,
  draws,
  losses,
  height = 8,
  showLegend = false,
}: {
  wins: number;
  draws: number;
  losses: number;
  height?: number;
  showLegend?: boolean;
}) {
  const total = Math.max(1, wins + draws + losses);
  const wPct = (wins / total) * 100;
  const dPct = (draws / total) * 100;
  const lPct = (losses / total) * 100;

  return (
    <div className="w-full">
      <div
        className="w-full flex overflow-hidden rounded-sm bg-muted border border-border/60"
        style={{ height }}
        title={`${wins}W / ${draws}D / ${losses}L`}
      >
        {wins > 0 && (
          <div className="bg-emerald-500 h-full transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${wPct}%` }} />
        )}
        {draws > 0 && (
          <div className="bg-muted-foreground/45 h-full transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${dPct}%` }} />
        )}
        {losses > 0 && (
          <div className="bg-red-500 h-full transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${lPct}%` }} />
        )}
      </div>
      {showLegend && (
        <div className="flex items-center justify-between text-[10px] mt-1 tabular-nums text-muted-foreground">
          <span className="text-emerald-600 dark:text-emerald-400 font-medium">{wins}W ({Math.round(wPct)}%)</span>
          <span>{draws}D ({Math.round(dPct)}%)</span>
          <span className="text-red-600 dark:text-red-400 font-medium">{losses}L ({Math.round(lPct)}%)</span>
        </div>
      )}
    </div>
  );
}
