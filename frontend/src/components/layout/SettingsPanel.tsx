"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  Loader2,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { playChessSound } from "@/lib/chessAudio";
import { useApp } from "@/lib/context";
import type {
  AnimationSpeed,
  BoardBorderStyle,
  BoardTheme,
  ColorFilter,
  DaysFilter,
  PieceStyle,
  SpeedFilter,
} from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const BOARD_THEME_OPTIONS: Array<{
  value: BoardTheme;
  label: string;
  light: string;
  dark: string;
}> = [
  { value: "chesscom", label: "Green", light: "#ebecd0", dark: "#739552" },
  { value: "walnut", label: "Wood", light: "#f0d9b5", dark: "#b58863" },
  { value: "slate", label: "Slate", light: "#d4d8de", dark: "#4b5563" },
  { value: "ocean", label: "Ocean", light: "#dee3e6", dark: "#8ca2ad" },
  { value: "midnight", label: "Obsidian", light: "#d4d4d4", dark: "#525252" },
];

const PIECE_STYLE_OPTIONS: Array<{
  value: PieceStyle;
  label: string;
  desc: string;
  imgClass: string;
}> = [
  {
    value: "staunty",
    label: "Classic",
    desc: "Balanced shadow",
    imgClass: "scale-95 drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.28)]",
  },
  {
    value: "flat",
    label: "Flat",
    desc: "Clean vector",
    imgClass: "scale-90",
  },
  {
    value: "bold",
    label: "Bold",
    desc: "Larger, deeper",
    imgClass: "scale-105 drop-shadow-[0_2px_2.5px_rgba(0,0,0,0.44)]",
  },
  {
    value: "vintage",
    label: "Vintage",
    desc: "Warm sepia",
    imgClass: "scale-95 sepia-[0.32] saturate-[1.15] contrast-[1.06]",
  },
];

const BORDER_OPTIONS: Array<{ value: BoardBorderStyle; label: string; desc: string }> = [
  { value: "clean", label: "Clean", desc: "Soft shadow" },
  { value: "framed", label: "Framed", desc: "Thick mat border" },
  { value: "minimal", label: "Minimal", desc: "Thin hairline" },
];

const ANIM_OPTIONS: Array<{ value: AnimationSpeed; label: string }> = [
  { value: "fast", label: "Fast" },
  { value: "normal", label: "Normal" },
  { value: "off", label: "Off" },
];

export function SettingsPanel() {
  const {
    username,
    setUsername,
    syncState,
    triggerSync,
    cancelSync,
    colorTheme,
    setColorTheme,
    settings,
    updateSettings,
    resetSettings,
    settingsOpen,
    setSettingsOpen,
  } = useApp();

  const [usernameDraft, setUsernameDraft] = useState(username);
  const [savedNotice, setSavedNotice] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    setUsernameDraft(username);
  }, [username, settingsOpen]);

  useEffect(() => {
    if (settingsOpen && !wasOpenRef.current) {
      lastFocusedRef.current = document.activeElement as HTMLElement | null;
      requestAnimationFrame(() => closeBtnRef.current?.focus());
    } else if (!settingsOpen && wasOpenRef.current) {
      lastFocusedRef.current?.focus();
      lastFocusedRef.current = null;
    }
    wasOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen, setSettingsOpen]);

  const isSyncing = syncState?.status === "running";
  const dbCount = syncState?.totalInDb ?? syncState?.analyzedCount ?? 0;

  const handleSaveUsername = (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameDraft.trim()) return;
    setUsername(usernameDraft.trim());
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div
      data-open={settingsOpen ? "true" : "false"}
      aria-hidden={!settingsOpen}
      inert={!settingsOpen || undefined}
      className="ui-drawer-backdrop fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex justify-end"
      onClick={() => setSettingsOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="User settings"
    >
      <aside
        data-open={settingsOpen ? "true" : "false"}
        className="ui-drawer-panel w-full max-w-[390px] h-full bg-background dark:bg-[#111111] text-card-foreground border-l border-border shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-heading text-sm font-bold tracking-tight">Settings</h2>
            <p className="text-[11px] text-muted-foreground">
              Account, theme, board &amp; defaults
            </p>
          </div>
          <Button
            ref={closeBtnRef}
            variant="ghost"
            size="icon"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close settings"
            className="size-7"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-5 text-xs">
          {/* 1. Lichess Account */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-foreground">
              Lichess account
            </h3>
            <form onSubmit={handleSaveUsername} className="flex gap-1.5">
              <Input
                value={usernameDraft}
                onChange={(e) => setUsernameDraft(e.target.value)}
                placeholder="Username or lichess URL"
                aria-label="Lichess username"
                className="flex-1"
              />
              <Button type="submit" size="sm" variant="default" className="h-8 px-3">
                {savedNotice ? <Check className="w-3.5 h-3.5" /> : "Save"}
              </Button>
            </form>
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="tabular-nums">
                Active: <strong className="text-foreground">{username}</strong> · {dbCount} games
              </span>
              <a
                href={`https://lichess.org/@/${encodeURIComponent(username)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
              >
                Profile <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void (isSyncing ? cancelSync() : triggerSync(false))}
                className={
                  isSyncing
                    ? "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-500/20"
                    : undefined
                }
              >
                {isSyncing ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Cancel Sync
                    <X className="w-3 h-3 ml-auto" />
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3 h-3" />
                    Sync New
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={isSyncing}
                onClick={() => void triggerSync(true)}
              >
                <RotateCcw className="w-3 h-3" />
                Full Re-Sync
              </Button>
            </div>
          </section>

          {/* 2. Theme & Navigation */}
          <section className="space-y-2.5 pt-3 border-t border-border">
            <h3 className="text-xs font-semibold text-foreground">
              Appearance
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setColorTheme("dark")}
                className={cn(
                  "flex items-center gap-2 p-2.5 rounded-lg border text-left cursor-pointer transition-colors",
                  colorTheme === "dark"
                    ? "border-foreground bg-accent/60 ring-1 ring-foreground/20"
                    : "border-border bg-background/60 hover:bg-muted/70"
                )}
              >
                <span className="w-7 h-7 rounded-md bg-[#0a0a0a] border border-neutral-700 flex items-center justify-center text-neutral-100 shrink-0">
                  <Moon className="w-3.5 h-3.5" />
                </span>
                <div>
                  <div className="font-semibold text-xs">Dark</div>
                  <div className="text-[10px] text-muted-foreground">Neutral dark</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setColorTheme("light")}
                className={cn(
                  "flex items-center gap-2 p-2.5 rounded-lg border text-left cursor-pointer transition-colors",
                  colorTheme === "light"
                    ? "border-foreground bg-accent/60 ring-1 ring-foreground/20"
                    : "border-border bg-background/60 hover:bg-muted/70"
                )}
              >
                <span className="w-7 h-7 rounded-md bg-[#f7f7f7] border border-neutral-300 flex items-center justify-center text-neutral-900 shrink-0">
                  <Sun className="w-3.5 h-3.5" />
                </span>
                <div>
                  <div className="font-semibold text-xs">Light</div>
                  <div className="text-[10px] text-muted-foreground">Crisp daylight</div>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateSettings({ sidebarCollapsed: false })}
                className={cn(
                  "flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-md border text-xs font-medium cursor-pointer transition-colors",
                  !settings.sidebarCollapsed
                    ? "bg-accent border-foreground/40 text-accent-foreground"
                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                )}
              >
                <PanelRightOpen className="w-3.5 h-3.5" />
                Icons + Labels
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ sidebarCollapsed: true })}
                className={cn(
                  "flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-md border text-xs font-medium cursor-pointer transition-colors",
                  settings.sidebarCollapsed
                    ? "bg-accent border-foreground/40 text-accent-foreground"
                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                )}
              >
                <PanelRightClose className="w-3.5 h-3.5" />
                Icons Only
              </button>
            </div>
          </section>

          {/* 3. Board Colors, Piece Style & Border */}
          <section className="space-y-3 pt-3 border-t border-border">
            <h3 className="text-xs font-semibold text-foreground">
              Chess board
            </h3>

            <div>
              <div className="text-[11px] font-medium mb-1.5">Board color</div>
              <div className="grid grid-cols-5 gap-1.5">
                {BOARD_THEME_OPTIONS.map((t) => {
                  const active = settings.boardTheme === t.value;
                  return (
                    <button
                      key={t.value}
                      type="button"
                      onClick={() => updateSettings({ boardTheme: t.value })}
                      className={cn(
                        "flex flex-col items-center gap-1 p-1.5 rounded-[14px] border cursor-pointer transition-[border-color,background-color,transform] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        active
                          ? "border-[#1a5cff] bg-[#1a5cff]/[0.07] ring-1 ring-[#1a5cff]/35"
                          : "border-border bg-panel/60 dark:bg-[#181818] hover:bg-muted/70"
                      )}
                    >
                      <span className="w-8 h-8 rounded-sm overflow-hidden grid grid-cols-2 grid-rows-2 border border-black/15">
                        <span style={{ backgroundColor: t.light }} />
                        <span style={{ backgroundColor: t.dark }} />
                        <span style={{ backgroundColor: t.dark }} />
                        <span style={{ backgroundColor: t.light }} />
                      </span>
                      <span className="text-[10px] font-medium leading-none">{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium mb-1.5">Piece style</div>
              <div className="grid grid-cols-2 gap-1.5">
                {PIECE_STYLE_OPTIONS.map((p) => {
                  const active = settings.pieceStyle === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => updateSettings({ pieceStyle: p.value })}
                      className={cn(
                        "flex items-center gap-2 p-2 rounded-[14px] border text-left cursor-pointer transition-[border-color,background-color,transform] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        active
                          ? "border-[#1a5cff] bg-[#1a5cff]/[0.07] ring-1 ring-[#1a5cff]/35"
                          : "border-border bg-panel/60 dark:bg-[#181818] hover:bg-muted/70"
                      )}
                    >
                      <span className="flex items-center -space-x-2 shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/pieces/staunty/wN.svg"
                          alt="White Knight"
                          className={cn("w-6 h-6 object-contain", p.imgClass)}
                        />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/pieces/staunty/bQ.svg"
                          alt="Black Queen"
                          className={cn("w-6 h-6 object-contain", p.imgClass)}
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[11px] leading-tight">{p.label}</div>
                        <div className="text-[10px] text-muted-foreground truncate">{p.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium mb-1.5">Board border</div>
              <div className="grid grid-cols-3 gap-1.5">
                {BORDER_OPTIONS.map((b) => (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => updateSettings({ boardBorder: b.value })}
                    className={cn(
                      "py-2 px-2 rounded-[14px] border text-center cursor-pointer transition-[border-color,background-color,transform] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      settings.boardBorder === b.value
                        ? "border-[#1a5cff] bg-[#1a5cff]/[0.07] ring-1 ring-[#1a5cff]/35"
                        : "border-border bg-panel/60 dark:bg-[#181818] hover:bg-muted/70"
                    )}
                  >
                    <div className="font-semibold text-[11px] leading-tight">{b.label}</div>
                    <div className="text-[9px] text-muted-foreground mt-0.5">{b.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-medium">Show Coordinates (a–h / 1–8)</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.showCoordinates}
                onClick={() => updateSettings({ showCoordinates: !settings.showCoordinates })}
                className={cn(
                  "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
                  settings.showCoordinates
                    ? "bg-[#22a447] border-[#22a447]/40"
                    : "bg-neutral-300 dark:bg-muted border-neutral-400/70 dark:border-border"
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform",
                    settings.showCoordinates ? "translate-x-4" : "translate-x-0.5"
                  )}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium">Move Animation</span>
              <div className="flex items-center gap-0.5 bg-muted border border-border rounded-md p-0.5">
                {ANIM_OPTIONS.map((a) => (
                  <button
                    key={a.value}
                    type="button"
                    onClick={() => updateSettings({ animationSpeed: a.value })}
                    className={cn(
                      "px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors",
                      settings.animationSpeed === a.value
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-medium inline-flex items-center gap-1.5">
                {settings.soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                Sound Effects
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.soundEnabled}
                onClick={() => updateSettings({ soundEnabled: !settings.soundEnabled })}
                className={cn(
                  "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
                  settings.soundEnabled
                    ? "bg-[#22a447] border-[#22a447]/40"
                    : "bg-neutral-300 dark:bg-muted border-neutral-400/70 dark:border-border"
                )}
              >
                <span
                  className={cn(
                    "pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform",
                    settings.soundEnabled ? "translate-x-4" : "translate-x-0.5"
                  )}
                />
              </button>
            </div>

            <div className={cn("flex items-center gap-2 transition-opacity", !settings.soundEnabled && "opacity-50")}>
              <span className="text-[10px] text-muted-foreground shrink-0 w-12">Volume</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(settings.soundVolume * 100)}
                onChange={(e) => updateSettings({ soundVolume: Number(e.target.value) / 100 })}
                aria-label="Sound volume"
                className="flex-1 h-1.5 accent-[#1a5cff] cursor-pointer"
              />
              <span className="text-[10px] font-mono tabular-nums text-muted-foreground w-8 text-right">
                {Math.round(settings.soundVolume * 100)}%
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="h-6 px-2 text-[10px]"
                onClick={() => playChessSound("capture", { enabled: true, volume: settings.soundVolume || 0.7 })}
                title="Preview chess sound"
              >
                Test
              </Button>
            </div>
          </section>

          {/* 4. Defaults (Filters & Engine) */}
          <section className="space-y-2.5 pt-3 border-t border-border">
            <h3 className="text-xs font-semibold text-foreground">
              Defaults
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-muted-foreground">Speed</span>
                <select
                  value={settings.defaultFilters.speed}
                  onChange={(e) =>
                    updateSettings({
                      defaultFilters: {
                        ...settings.defaultFilters,
                        speed: e.target.value as SpeedFilter,
                      },
                    })
                  }
                  className="w-full h-7 rounded-md bg-background border border-input px-1.5 text-[11px] text-foreground [&_option]:bg-card"
                >
                  <option value="all">All</option>
                  <option value="bullet">Bullet</option>
                  <option value="blitz">Blitz</option>
                  <option value="rapid">Rapid</option>
                  <option value="classical">Classical</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-muted-foreground">Color</span>
                <select
                  value={settings.defaultFilters.color}
                  onChange={(e) =>
                    updateSettings({
                      defaultFilters: {
                        ...settings.defaultFilters,
                        color: e.target.value as ColorFilter,
                      },
                    })
                  }
                  className="w-full h-7 rounded-md bg-background border border-input px-1.5 text-[11px] text-foreground [&_option]:bg-card"
                >
                  <option value="all">Both</option>
                  <option value="white">White</option>
                  <option value="black">Black</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-muted-foreground">Range</span>
                <select
                  value={settings.defaultFilters.days}
                  onChange={(e) =>
                    updateSettings({
                      defaultFilters: {
                        ...settings.defaultFilters,
                        days: e.target.value as DaysFilter,
                      },
                    })
                  }
                  className="w-full h-7 rounded-md bg-background border border-input px-1.5 text-[11px] text-foreground [&_option]:bg-card"
                >
                  <option value="all">All Time</option>
                  <option value="30">30d</option>
                  <option value="90">90d</option>
                  <option value="365">1y</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-muted-foreground">Default Engine Depth</span>
                <select
                  value={settings.defaultDepth}
                  onChange={(e) => updateSettings({ defaultDepth: Number(e.target.value) })}
                  className="w-full h-7 rounded-md bg-background border border-input px-1.5 text-[11px] font-mono text-foreground [&_option]:bg-card"
                >
                  {[14, 18, 20, 22].map((d) => (
                    <option key={d} value={d}>
                      Depth {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-muted-foreground">Default MultiPV Lines</span>
                <select
                  value={settings.defaultMultiPv}
                  onChange={(e) => updateSettings({ defaultMultiPv: Number(e.target.value) })}
                  className="w-full h-7 rounded-md bg-background border border-input px-1.5 text-[11px] font-mono text-foreground [&_option]:bg-card"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "line" : "lines"}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-border flex items-center justify-between gap-2 shrink-0 bg-muted/30">
          <Button variant="ghost" size="sm" onClick={resetSettings}>
            Reset Defaults
          </Button>
          <Button variant="default" size="sm" onClick={() => setSettingsOpen(false)}>
            Done
          </Button>
        </div>
      </aside>
    </div>
  );
}
