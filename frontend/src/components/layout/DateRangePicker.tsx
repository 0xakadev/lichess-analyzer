"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Calendar, ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function formatIsoDate(iso: string, includeYear: boolean): string {
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return iso;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function DateRangePicker({
  from,
  to,
  onChange,
}: {
  from?: string | null;
  to?: string | null;
  onChange: (range: { from: string | null; to: string | null }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from ?? "");
  const [draftTo, setDraftTo] = useState(to ?? "");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftFrom(from ?? "");
    setDraftTo(to ?? "");
  }, [from, to]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const hasRange = Boolean(from || to);
  const currentYear = new Date().getFullYear();
  const fromYear = from ? Number(from.slice(0, 4)) : currentYear;
  const toYear = to ? Number(to.slice(0, 4)) : currentYear;
  const showYear = fromYear !== toYear || fromYear !== currentYear || toYear !== currentYear;

  const fromLabel = from ? formatIsoDate(from, showYear) : hasRange ? "Start" : "From";
  const toLabel = to ? formatIsoDate(to, showYear) : hasRange ? "Today" : "To";

  const applyRange = (nextFrom: string, nextTo: string) => {
    let f = nextFrom.trim() || null;
    let t = nextTo.trim() || null;
    if (f && t && f > t) {
      [f, t] = [t, f];
    }
    onChange({ from: f, to: t });
    setOpen(false);
  };

  const applyPreset = (preset: "this_month" | "last_month" | "last_3m" | "this_year") => {
    const now = new Date();
    let start: Date;
    let end: Date = now;
    if (preset === "this_month") {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (preset === "last_month") {
      start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      end = new Date(now.getFullYear(), now.getMonth(), 0);
    } else if (preset === "last_3m") {
      start = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
    } else {
      start = new Date(now.getFullYear(), 0, 1);
    }
    const f = toIsoDate(start);
    const t = toIsoDate(end);
    setDraftFrom(f);
    setDraftTo(t);
    onChange({ from: f, to: t });
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <div
        className={cn(
          "inline-flex items-center rounded-lg border bg-panel dark:bg-[#282828] transition-[border-color,background-color] duration-[160ms]",
          hasRange
            ? "border-primary/60 bg-card dark:bg-[#333333] text-foreground"
            : "border-border text-muted-foreground hover:text-foreground"
        )}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium cursor-pointer outline-none focus-visible:ring-[2px] focus-visible:ring-ring/40 rounded-lg"
        >
          <Calendar className={cn("w-3.5 h-3.5 shrink-0", hasRange ? "text-primary" : "opacity-75")} />
          <span className={cn(hasRange ? "text-foreground" : "text-muted-foreground")}>{fromLabel}</span>
          <ArrowRight className="w-3 h-3 opacity-60 shrink-0" />
          <span className={cn(hasRange ? "text-foreground" : "text-muted-foreground")}>{toLabel}</span>
          <ChevronDown
            className={cn(
              "w-3.5 h-3.5 opacity-60 transition-transform duration-150",
              open && "rotate-180"
            )}
          />
        </button>

        {hasRange && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDraftFrom("");
              setDraftTo("");
              onChange({ from: null, to: null });
            }}
            aria-label="Clear custom date range"
            title="Clear custom period"
            className="pr-2 pl-0.5 py-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Choose custom date period"
          className="absolute left-0 top-full mt-1.5 z-50 w-[296px] rounded-xl border border-border bg-popover p-3.5 shadow-sm text-popover-foreground"
        >
          <div className="text-[12px] font-semibold text-foreground mb-2.5">Custom Period</div>

          <div className="grid grid-cols-2 gap-2.5 mb-3">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
              <span>From</span>
              <input
                type="date"
                value={draftFrom}
                max={draftTo || undefined}
                onChange={(e) => setDraftFrom(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-[12px] text-foreground outline-none focus:border-primary [color-scheme:light] dark:[color-scheme:dark]"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
              <span>To</span>
              <input
                type="date"
                value={draftTo}
                min={draftFrom || undefined}
                onChange={(e) => setDraftTo(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-[12px] text-foreground outline-none focus:border-primary [color-scheme:light] dark:[color-scheme:dark]"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-1.5 mb-3">
            {[
              { id: "this_month" as const, label: "This Month" },
              { id: "last_month" as const, label: "Last Month" },
              { id: "last_3m" as const, label: "3 Months" },
              { id: "this_year" as const, label: "This Year" },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="px-2 py-1 rounded-md text-[11px] font-medium bg-panel dark:bg-[#2a2a2a] hover:bg-accent text-muted-foreground hover:text-foreground border border-border cursor-pointer transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-border">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setDraftFrom("");
                setDraftTo("");
                onChange({ from: null, to: null });
                setOpen(false);
              }}
              className="text-muted-foreground"
            >
              Reset
            </Button>
            <Button
              type="button"
              variant="brand"
              size="xs"
              onClick={() => applyRange(draftFrom, draftTo)}
            >
              Apply Period
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
