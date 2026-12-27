"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Loader2,
  Menu,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  User,
  X,
} from "lucide-react";
import { ChessFeatureIcon, TimeControlIcon, type ChessFeatureIconKind } from "@/components/chess/ChessComIcon";
import { useApp } from "@/lib/context";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV_ITEMS: Array<{
  href: string;
  label: string;
  icon: ChessFeatureIconKind | "rapid";
}> = [
  { href: "/", label: "Overview", icon: "news" },
  { href: "/games", label: "Games", icon: "play" },
  { href: "/analysis", label: "Analysis", icon: "watch" },
  { href: "/reports", label: "Reports", icon: "rapid" },
  { href: "/losses", label: "Losses", icon: "rush" },
  { href: "/patterns", label: "Patterns", icon: "puzzles" },
  { href: "/openings", label: "Openings", icon: "learn" },
  { href: "/trades", label: "Trades", icon: "battle" },
];

function NavIcon({ icon, size = 17 }: { icon: ChessFeatureIconKind | "rapid"; size?: number }) {
  if (icon === "rapid") return <TimeControlIcon speed="rapid" size={size} />;
  return <ChessFeatureIcon kind={icon} size={size} />;
}

export function RightSidebar() {
  const pathname = usePathname();
  const {
    username,
    syncState,
    triggerSync,
    cancelSync,
    colorTheme,
    toggleColorTheme,
    settings,
    toggleSidebar,
    setSettingsOpen,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const collapsed = settings.sidebarCollapsed;
  const isSyncing = syncState?.status === "running";
  const dbCount = syncState?.totalInDb ?? syncState?.analyzedCount ?? 0;

  return (
    <>
      {/* Mobile Top Bar (< md) */}
      <header className="md:hidden order-first sticky top-0 z-40 h-12 bg-white/90 dark:bg-[#212121]/92 border-b border-border px-3 flex items-center justify-between gap-2 backdrop-blur-md">
        <Link href="/" className="flex items-center gap-2 shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="lichess.coach" className="w-6 h-6 rounded-[5px] shrink-0" />
          <span className="font-heading text-sm font-bold tracking-tight text-foreground">
            lichess<span className="text-muted-foreground">.coach</span>
          </span>
        </Link>
        <div className="flex items-center gap-1">
          <Button
            variant={isSyncing ? "outline" : "default"}
            size="icon"
            onClick={() => void (isSyncing ? cancelSync() : triggerSync(false))}
            aria-label={isSyncing ? "Cancel sync" : "Sync games"}
            title={isSyncing ? "Cancel sync" : "Sync games"}
            className={cn(
              "size-9",
              isSyncing &&
                "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300 hover:bg-red-500/25"
            )}
          >
            {isSyncing ? <X className="w-4 h-4" /> : <RefreshCw className="w-4 h-4" />}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
            title="Settings"
            className="size-9"
          >
            <Settings className="w-4 h-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="size-9"
          >
            <Menu className="w-4 h-4" />
          </Button>
        </div>
      </header>

      {/* Mobile Drawer (< md) */}
      <div
        data-open={mobileOpen ? "true" : "false"}
        aria-hidden={!mobileOpen}
        inert={!mobileOpen || undefined}
        className="md:hidden ui-drawer-backdrop fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex justify-end"
        onClick={() => setMobileOpen(false)}
      >
        <aside
          data-open={mobileOpen ? "true" : "false"}
          aria-label="Mobile navigation drawer"
          className="ui-drawer-panel w-64 h-full bg-card border-l border-border shadow-sm flex flex-col justify-between p-3"
          onClick={(e) => e.stopPropagation()}
        >
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <div className="flex items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo.svg" alt="lichess.coach" className="w-7 h-7 rounded-[6px] shrink-0" />
                  <div className="leading-none">
                    <div className="font-heading text-sm font-bold tracking-tight">
                      lichess<span className="text-muted-foreground">.coach</span>
                    </div>
                    <div className="text-[10px] text-muted-foreground tabular-nums mt-0.5">
                      {dbCount > 0 ? `${dbCount} games` : "Analytics"}
                    </div>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="size-8"
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>

              <nav className="flex flex-col gap-0.5" aria-label="Mobile navigation">
                {NAV_ITEMS.map(({ href, label, icon }) => {
                  const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        active
                          ? "bg-sidebar-accent text-foreground font-semibold"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/70"
                      )}
                    >
                      <NavIcon icon={icon} size={18} />
                      <span className="flex-1">{label}</span>
                      {active && <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />}
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="space-y-2 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setSettingsOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md bg-muted/60 border border-border text-xs font-medium text-foreground cursor-pointer hover:bg-accent transition-colors"
              >
                <User className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                <span className="truncate">{username}</span>
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <Button variant="outline" size="sm" onClick={toggleColorTheme}>
                  {colorTheme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  {colorTheme === "dark" ? "Light" : "Dark"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMobileOpen(false);
                    setSettingsOpen(true);
                  }}
                >
                  <Settings className="w-3.5 h-3.5" />
                  Settings
                </Button>
              </div>
            </div>
        </aside>
      </div>

      {/* Desktop Right Collapsible Sidebar (md+) */}
      <aside
        aria-label="Primary sidebar"
        className={cn(
          "hidden md:flex order-last shrink-0 sticky top-0 h-screen border-l border-border bg-card/95 dark:bg-sidebar backdrop-blur-md flex-col justify-between transition-[width] duration-200 ease-[var(--ease-out)] z-40",
          collapsed ? "w-14" : "w-52"
        )}
      >
        {/* Top Brand + Collapse Toggle + Nav */}
        <div className="flex flex-col min-h-0 flex-1">
          <div
            className={cn(
              "h-12 px-2 border-b border-border flex items-center shrink-0",
              collapsed ? "justify-center" : "justify-between px-3"
            )}
          >
            {!collapsed && (
              <Link href="/" className="flex items-center gap-2 min-w-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/logo.svg" alt="lichess.coach" className="w-6 h-6 rounded-[5px] shrink-0" />
                <div className="flex flex-col leading-none min-w-0">
                  <span className="font-heading text-[13px] font-bold tracking-tight text-foreground truncate">
                    lichess<span className="text-muted-foreground">.coach</span>
                  </span>
                  <span className="text-[11px] text-muted-foreground tabular-nums mt-0.5 truncate">
                    {dbCount > 0 ? `${dbCount} games` : "Analytics"}
                  </span>
                </div>
              </Link>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSidebar}
              title={collapsed ? "Expand sidebar (show names)" : "Collapse sidebar (icons only)"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="size-7 shrink-0"
            >
              {collapsed ? (
                <PanelRightOpen className="w-4 h-4" />
              ) : (
                <PanelRightClose className="w-4 h-4" />
              )}
            </Button>
          </div>

          <nav
            className="flex-1 overflow-y-auto py-2 px-2 flex flex-col gap-0.5"
            aria-label="Primary navigation"
          >
            {NAV_ITEMS.map(({ href, label, icon }) => {
              const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  title={collapsed ? label : undefined}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center rounded-xl text-[13px] font-medium transition-colors whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    collapsed ? "justify-center h-10 w-full" : "gap-2.5 px-3 py-2.5",
                    active
                      ? "bg-sidebar-accent text-foreground font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
                      : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/60"
                  )}
                >
                  <NavIcon icon={icon} size={18} />
                  {!collapsed && <span className="flex-1">{label}</span>}
                  {!collapsed && active && (
                    <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom Actions: Account, Sync, Theme, Settings */}
        <div className="border-t border-border p-2 space-y-1.5 shrink-0">
          {collapsed ? (
            <>
              <Button
                variant={isSyncing ? "outline" : "default"}
                size="icon"
                onClick={() => void (isSyncing ? cancelSync() : triggerSync(false))}
                title={isSyncing ? "Cancel sync" : "Sync new games"}
                aria-label={isSyncing ? "Cancel sync" : "Sync new games"}
                className={cn(
                  "w-full h-8",
                  isSyncing &&
                    "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300 hover:bg-red-500/25"
                )}
              >
                {isSyncing ? <X className="w-3.5 h-3.5" /> : <RefreshCw className="w-3.5 h-3.5" />}
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={toggleColorTheme}
                title={`Switch to ${colorTheme === "dark" ? "Light" : "Dark"} mode`}
                aria-label="Toggle color theme"
                className="w-full h-8"
              >
                {colorTheme === "dark" ? (
                  <Sun className="w-3.5 h-3.5" />
                ) : (
                  <Moon className="w-3.5 h-3.5" />
                )}
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setSettingsOpen(true)}
                title={`Settings (${username})`}
                aria-label="Open settings"
                className="w-full h-8"
              >
                <Settings className="w-3.5 h-3.5" />
              </Button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title="Manage Lichess account & preferences"
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg bg-muted/60 hover:bg-accent border border-border text-[13px] cursor-pointer transition-colors"
              >
                <User className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="font-medium text-foreground truncate flex-1 text-left">
                  {username}
                </span>
              </button>

              <div className="flex items-center gap-1">
                <Button
                  variant={isSyncing ? "outline" : "default"}
                  size="sm"
                  onClick={() => void (isSyncing ? cancelSync() : triggerSync(false))}
                  title={isSyncing ? "Click to cancel sync" : "Sync new games from Lichess"}
                  className={cn(
                    "flex-1 h-8",
                    isSyncing &&
                      "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-500/20"
                  )}
                >
                  {isSyncing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="truncate">Syncing</span>
                      <X className="w-3.5 h-3.5 ml-auto shrink-0" />
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      Sync
                    </>
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => void triggerSync(true)}
                  disabled={isSyncing}
                  title="Full re-sync all games"
                  aria-label="Full re-sync"
                  className="size-8 shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={toggleColorTheme}
                  className="h-8 px-2"
                >
                  {colorTheme === "dark" ? (
                    <Sun className="w-3.5 h-3.5" />
                  ) : (
                    <Moon className="w-3.5 h-3.5" />
                  )}
                  {colorTheme === "dark" ? "Light" : "Dark"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSettingsOpen(true)}
                  className="h-8 px-2"
                >
                  <Settings className="w-3.5 h-3.5" />
                  Settings
                </Button>
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
