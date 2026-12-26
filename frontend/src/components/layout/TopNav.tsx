"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Clock,
  ExternalLink,
  List,
  Microscope,
  Moon,
  RefreshCw,
  RotateCcw,
  Sun,
  Target,
  User,
} from "lucide-react";
import { useApp } from "@/lib/context";
import type { BoardTheme } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: Activity },
  { href: "/games", label: "Games", icon: List },
  { href: "/analysis", label: "Analysis", icon: Microscope },
  { href: "/reports", label: "Reports", icon: Clock },
  { href: "/losses", label: "Losses", icon: AlertTriangle },
  { href: "/patterns", label: "Patterns", icon: Target },
  { href: "/openings", label: "Openings", icon: BookOpen },
  { href: "/trades", label: "Trades", icon: ArrowLeftRight },
];

const THEME_DOTS: { value: BoardTheme; label: string; color: string }[] = [
  { value: "chesscom", label: "Chess.com Green", color: "#739552" },
  { value: "slate", label: "Dark Slate", color: "#52525b" },
  { value: "walnut", label: "Walnut Wood", color: "#b58863" },
];

export function TopNav() {
  const pathname = usePathname();
  const { username, setUsername, syncState, triggerSync, boardTheme, setBoardTheme, colorTheme, toggleColorTheme } =
    useApp();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(username);

  const isSyncing = syncState?.status === "running";
  const dbCount = syncState?.totalInDb ?? syncState?.analyzedCount ?? 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draft.trim()) {
      setUsername(draft.trim());
    }
    setEditing(false);
  };

  return (
    <header className="sticky top-0 z-40 bg-card/95 dark:bg-background/95 text-foreground backdrop-blur-md border-b border-border shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between gap-3 h-16">
          <Link href="/" className="flex items-center gap-2.5 shrink-0 group">
            <div className="w-7 h-7 rounded-md bg-card border border-border flex items-center justify-center text-foreground text-sm font-bold leading-none">
              ♞
            </div>
            <div className="hidden sm:flex flex-col leading-none">
              <span className="font-heading text-sm font-bold tracking-tight text-foreground">
                lichess<span className="text-muted-foreground">.coach</span>
              </span>
              <span className="text-[10px] text-muted-foreground mt-0.5 tabular-nums">
                {dbCount > 0 ? `${dbCount} games` : "Analytics"}
              </span>
            </div>
          </Link>

          <nav className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1" aria-label="Primary navigation">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "relative flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs whitespace-nowrap transition-colors",
                    active
                      ? "bg-accent text-accent-foreground font-medium"
                      : "text-muted-foreground font-medium hover:text-foreground hover:bg-muted/60"
                  )}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="hidden xl:flex items-center gap-1.5 bg-card border border-border rounded-md px-2 py-1.5"
              title="Board theme"
            >
              {THEME_DOTS.map((t) => (
                <button
                  key={t.value}
                  onClick={() => setBoardTheme(t.value)}
                  title={`Board: ${t.label}`}
                  aria-label={`Board theme ${t.label}`}
                  className={cn(
                    "w-3.5 h-3.5 rounded-full cursor-pointer transition-[transform,box-shadow,opacity] duration-[160ms] ease-[var(--ease-out)]",
                    boardTheme === t.value
                      ? "ring-2 ring-brand ring-offset-1 ring-offset-card scale-105"
                      : "opacity-60 hover:opacity-100"
                  )}
                  style={{ backgroundColor: t.color }}
                />
              ))}
            </div>

            <Button
              variant="outline"
              size="icon"
              onClick={toggleColorTheme}
              title={`Switch to ${colorTheme === "dark" ? "Light" : "Dark"} Neutral theme`}
              aria-label="Toggle color theme"
            >
              {colorTheme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </Button>

            {editing ? (
              <form onSubmit={handleSubmit} className="flex items-center">
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => setEditing(false)}
                  autoFocus
                  placeholder="username or lichess URL"
                  className="w-44 h-8"
                />
              </form>
            ) : (
              <div className="flex items-center gap-1.5 bg-card border border-border rounded-lg h-8 px-3 text-xs">
                <User className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <button
                  onClick={() => {
                    setDraft(username);
                    setEditing(true);
                  }}
                  title="Click to switch Lichess username or paste URL"
                  className="font-medium text-foreground hover:text-foreground/80 transition-colors max-w-[120px] truncate cursor-pointer"
                >
                  {username}
                </button>
                <a
                  href={`https://lichess.org/@/${encodeURIComponent(username)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open profile on Lichess"
                  className="text-muted-foreground hover:text-foreground transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            <Button
              variant="default"
              size="default"
              onClick={() => void triggerSync(false)}
              disabled={isSyncing}
              title="Sync new & newly analyzed games from Lichess"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", isSyncing && "animate-spin")} />
              <span className="hidden md:inline">{isSyncing ? "Syncing..." : "Sync"}</span>
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => void triggerSync(true)}
              disabled={isSyncing}
              title="Full re-sync & re-analyze all games"
              className="hidden lg:inline-flex"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
