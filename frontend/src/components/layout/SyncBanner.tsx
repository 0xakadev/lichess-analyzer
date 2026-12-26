"use client";

import React from "react";
import { AlertCircle, CheckCircle2, Loader2, X } from "lucide-react";
import { useApp } from "@/lib/context";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

export function SyncBanner() {
  const { syncState, syncNotice, dismissSyncNotice, triggerSync, cancelSync } = useApp();

  if (syncState?.status === "running") {
    const total = syncState.totalExpected;
    const pct =
      syncState.mode === "full" && total && total > 0
        ? Math.min(99, Math.max(4, Math.round((syncState.fetchedCount / total) * 100)))
        : 45;
    const dbCount = syncState.totalInDb ?? syncState.analyzedCount ?? 0;

    return (
      <div
        role="status"
        aria-live="polite"
        className="ui-banner-enter bg-panel/85 dark:bg-[#131313]/90 backdrop-blur-md border-b border-[#1a5cff]/30"
      >
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex items-center gap-3 text-xs">
          <Loader2 className="w-4 h-4 animate-spin text-brand shrink-0" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-foreground font-medium">
                {syncState.message ||
                  `${syncState.mode === "full" ? "Full sync" : "Checking for new games"} for ${syncState.username}...`}
              </span>
              <span className="text-muted-foreground tabular-nums font-mono text-[11px]">
                {syncState.fetchedCount > 0 ? `${syncState.fetchedCount} checked · ` : ""}
                {dbCount} in DB
                {syncState.totalExpected ? ` · ~${syncState.totalExpected} on Lichess` : ""}
              </span>
            </div>
            <Progress value={pct} />
          </div>
          <Button
            variant="outline"
            size="xs"
            onClick={() => void cancelSync()}
            title="Cancel running sync"
            className="shrink-0 border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-500/15"
          >
            <X className="w-3 h-3" />
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (syncNotice) {
    const isErr = syncNotice.type === "error";
    return (
      <div
        role={isErr ? "alert" : "status"}
        aria-live={isErr ? "assertive" : "polite"}
        className={`ui-banner-enter border-b backdrop-blur-md ${
          isErr
            ? "bg-[#f4525f]/10 border-[#f4525f]/30 text-[#b4232f] dark:text-[#f79ca3]"
            : "bg-[#22a447]/10 border-[#22a447]/30 text-[#1d7a37] dark:text-[#6fdc8c]"
        }`}
      >
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            {isErr ? (
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span className="font-medium">{syncNotice.text}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isErr && (
              <Button variant="outline" size="xs" onClick={() => void triggerSync(false)}>
                Retry
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={dismissSyncNotice}
              aria-label="Dismiss notification"
              className="size-6"
            >
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
