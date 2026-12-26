"use client";

import React from "react";
import { formatEvalScore } from "@/lib/format";

export function EvalBar({
  cpWhite,
  mateWhite,
  orientation = "white",
  flush = false,
  className = "",
}: {
  cpWhite: number | null | undefined;
  mateWhite?: number | null | undefined;
  orientation?: "white" | "black";
  flush?: boolean;
  className?: string;
}) {
  let whitePct = 50;
  if (typeof mateWhite === "number" && mateWhite !== 0) {
    whitePct = mateWhite > 0 ? 100 : 0;
  } else if (typeof cpWhite === "number") {
    whitePct = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cpWhite)) - 1);
    whitePct = Math.max(4, Math.min(96, whitePct));
  }

  const label = formatEvalScore(cpWhite, mateWhite);
  const whiteAdv =
    (typeof mateWhite === "number" && mateWhite > 0) ||
    (typeof cpWhite === "number" && cpWhite >= 0);

  return (
    <div
      role="meter"
      aria-label={`Evaluation: ${label}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(whitePct)}
      className={`relative w-7 bg-[#262626] dark:bg-[#1a1a1a] overflow-hidden select-none shrink-0 ${
        flush
          ? "rounded-none border-0 border-r border-neutral-400/50 dark:border-white/15 shadow-none"
          : "rounded-[4px] border border-neutral-400/80 dark:border-white/15 shadow-xs dark:shadow-none"
      } ${className}`}
      title={`Evaluation: ${label}`}
    >
      <div
        className={`absolute inset-0 bg-white dark:bg-[#f4f4f5] transition-transform duration-[280ms] ease-[var(--ease-out)] ${
          orientation === "white" ? "origin-bottom" : "origin-top"
        }`}
        style={{ transform: `scaleY(${whitePct / 100})` }}
      />
      <div className="pointer-events-none absolute left-0 right-0 top-1/2 h-px bg-neutral-400/70 dark:bg-neutral-500/60 z-10" />
      <div
        className={`absolute left-0 right-0 z-20 text-center text-[9px] font-bold font-mono tabular-nums px-0.5 leading-tight ${
          whiteAdv ? "text-neutral-900" : "text-neutral-100"
        }`}
        style={
          orientation === "white"
            ? whiteAdv
              ? { bottom: "5px" }
              : { top: "5px" }
            : whiteAdv
              ? { top: "5px" }
              : { bottom: "5px" }
        }
      >
        {label.replace("+", "")}
      </div>
    </div>
  );
}
