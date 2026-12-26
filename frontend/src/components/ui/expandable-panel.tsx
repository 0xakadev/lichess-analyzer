"use client";

import React, { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  subtitle,
  rightSlot,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  rightSlot?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-baseline justify-between gap-2 mb-2.5", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
        <h1 className="font-heading text-2xl sm:text-[26px] font-semibold tracking-[-0.04em] leading-[1.1] text-foreground">{title}</h1>
        {subtitle && (
          <p className="text-xs text-muted-foreground truncate max-w-[680px]">{subtitle}</p>
        )}
      </div>
      {rightSlot && <div className="flex items-center gap-1.5 shrink-0">{rightSlot}</div>}
    </div>
  );
}

export function ExpandablePanel({
  title,
  subtitle,
  icon,
  headerRight,
  previewMaxHeight,
  noPadding = false,
  expandedContent,
  footerHint,
  className,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  headerRight?: React.ReactNode;
  previewMaxHeight?: string;
  noPadding?: boolean;
  expandedContent?: React.ReactNode;
  footerHint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const wasExpandedRef = useRef(false);

  useEffect(() => {
    if (!expanded && wasExpandedRef.current) {
      triggerRef.current?.focus();
    }
    wasExpandedRef.current = expanded;
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [expanded]);

  return (
    <>
      <Card className={cn("rounded-[24px] overflow-hidden flex flex-col", className)}>
        <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 shrink-0 bg-panel/50 dark:bg-[#131313]/70">
          <div className="flex items-center gap-2 min-w-0">
            {icon && <span className="shrink-0 flex items-center">{icon}</span>}
            <h3 className="font-heading text-xs font-semibold tracking-tight text-foreground truncate">
              {title}
            </h3>
            {subtitle && (
              <span className="text-[11px] text-muted-foreground truncate hidden sm:inline">
                {subtitle}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerRight}
            <Button
              ref={triggerRef}
              type="button"
              variant="ghost"
              size="icon"
              data-slot="expand-trigger"
              onClick={() => setExpanded(true)}
              title="Open full window"
              aria-label="Open full window"
              className="size-6 text-muted-foreground hover:text-foreground"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        <div
          className={cn(
            "flex-1 min-h-0",
            previewMaxHeight && "overflow-y-auto",
            previewMaxHeight,
            !noPadding && "p-3.5"
          )}
        >
          {children}
        </div>

        {footerHint && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="px-3.5 py-1.5 border-t border-border/60 bg-muted/25 text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/50 flex items-center justify-between gap-2 cursor-pointer transition-colors shrink-0"
          >
            <span className="truncate">{footerHint}</span>
            <Maximize2 className="w-3 h-3 shrink-0" />
          </button>
        )}
      </Card>

      {expanded && (
        <div
          className="ui-modal-backdrop fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] p-2.5 sm:p-5 flex items-center justify-center"
          onClick={() => setExpanded(false)}
          role="dialog"
          aria-modal="true"
          aria-label={typeof title === "string" ? title : "Expanded panel"}
        >
          <div
            className="ui-modal-panel w-full h-full max-w-[1440px] bg-card text-card-foreground border border-border rounded-[28px] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 shrink-0 bg-muted/30">
              <div className="flex items-center gap-2 min-w-0">
                {icon && <span className="shrink-0 flex items-center">{icon}</span>}
                <h2 className="font-heading text-sm font-bold tracking-tight text-foreground truncate">
                  {title}
                </h2>
                {subtitle && (
                  <span className="text-xs text-muted-foreground truncate hidden sm:inline">
                    {subtitle}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {headerRight}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setExpanded(false)}
                  title="Close full window (Esc)"
                  className="h-7 px-2 gap-1"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Exit Full</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setExpanded(false)}
                  aria-label="Close full window"
                  className="size-7"
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {expandedContent ?? children}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
