"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiGet, apiPost } from "./api";
import { parseUsernameInput } from "./format";
import type {
  AnimationSpeed,
  BoardBorderStyle,
  BoardTheme,
  GlobalFilters,
  PieceStyle,
  SyncState,
  UserSettings,
} from "./types";

const DEFAULT_USERNAME = "DrNykterstein";
const SETTINGS_STORAGE_KEY = "lichess_coach_settings";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  boardTheme: "chesscom",
  pieceStyle: "staunty",
  boardBorder: "clean",
  showCoordinates: true,
  animationSpeed: "normal",
  soundEnabled: true,
  soundVolume: 0.7,
  defaultFilters: { speed: "all", color: "all", days: "all" },
  defaultDepth: 18,
  defaultMultiPv: 3,
  sidebarCollapsed: false,
};

type ColorTheme = "dark" | "light";

interface AppContextValue {
  username: string;
  setUsername: (name: string) => void;
  filters: GlobalFilters;
  setFilters: React.Dispatch<React.SetStateAction<GlobalFilters>>;
  settings: UserSettings;
  updateSettings: (patch: Partial<UserSettings>) => void;
  resetSettings: () => void;
  boardTheme: BoardTheme;
  setBoardTheme: (theme: BoardTheme) => void;
  colorTheme: ColorTheme;
  setColorTheme: (theme: ColorTheme) => void;
  toggleColorTheme: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  syncState: SyncState | null;
  syncNotice: { type: "success" | "error"; text: string } | null;
  dismissSyncNotice: () => void;
  triggerSync: (full?: boolean) => Promise<void>;
  cancelSync: () => Promise<void>;
  refreshTick: number;
  bumpRefresh: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const VALID_BOARD_THEMES = new Set<BoardTheme>(["chesscom", "walnut", "slate", "ocean", "midnight"]);
const VALID_PIECE_STYLES = new Set<PieceStyle>(["staunty", "flat", "bold", "vintage"]);
const VALID_BORDERS = new Set<BoardBorderStyle>(["clean", "framed", "minimal"]);
const VALID_ANIMS = new Set<AnimationSpeed>(["fast", "normal", "off"]);

function sanitizeSettings(raw: Partial<UserSettings>, fallback: UserSettings): UserSettings {
  const df = raw.defaultFilters;
  return {
    boardTheme:
      raw.boardTheme && VALID_BOARD_THEMES.has(raw.boardTheme) ? raw.boardTheme : fallback.boardTheme,
    pieceStyle:
      raw.pieceStyle && VALID_PIECE_STYLES.has(raw.pieceStyle) ? raw.pieceStyle : fallback.pieceStyle,
    boardBorder:
      raw.boardBorder && VALID_BORDERS.has(raw.boardBorder) ? raw.boardBorder : fallback.boardBorder,
    showCoordinates:
      typeof raw.showCoordinates === "boolean" ? raw.showCoordinates : fallback.showCoordinates,
    animationSpeed:
      raw.animationSpeed && VALID_ANIMS.has(raw.animationSpeed)
        ? raw.animationSpeed
        : fallback.animationSpeed,
    soundEnabled:
      typeof raw.soundEnabled === "boolean" ? raw.soundEnabled : fallback.soundEnabled,
    soundVolume:
      typeof raw.soundVolume === "number" && Number.isFinite(raw.soundVolume)
        ? Math.min(1, Math.max(0, raw.soundVolume))
        : fallback.soundVolume,
    defaultFilters: {
      speed:
        df?.speed === "bullet" ||
        df?.speed === "blitz" ||
        df?.speed === "rapid" ||
        df?.speed === "classical"
          ? df.speed
          : "all",
      color: df?.color === "white" || df?.color === "black" ? df.color : "all",
      days: df?.days === "30" || df?.days === "90" || df?.days === "365" ? df.days : "all",
    },
    defaultDepth:
      typeof raw.defaultDepth === "number" && [14, 18, 20, 22].includes(raw.defaultDepth)
        ? raw.defaultDepth
        : fallback.defaultDepth,
    defaultMultiPv:
      typeof raw.defaultMultiPv === "number" && raw.defaultMultiPv >= 1 && raw.defaultMultiPv <= 5
        ? Math.floor(raw.defaultMultiPv)
        : fallback.defaultMultiPv,
    sidebarCollapsed:
      typeof raw.sidebarCollapsed === "boolean" ? raw.sidebarCollapsed : fallback.sidebarCollapsed,
  };
}

function writeCookie(name: string, value: string): void {
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // ignore cookie errors
  }
}

function persistSettings(next: UserSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    window.localStorage.setItem("lichess_coach_board_theme", next.boardTheme);
  } catch {
    // ignore storage errors
  }
  writeCookie("lichess_coach_sidebar", next.sidebarCollapsed ? "1" : "0");
}

export function AppProvider({
  children,
  initialUsername = DEFAULT_USERNAME,
  initialTheme = "dark",
  initialSidebarCollapsed = false,
}: {
  children: React.ReactNode;
  initialUsername?: string;
  initialTheme?: ColorTheme;
  initialSidebarCollapsed?: boolean;
}) {
  const [username, setUsernameState] = useState<string>(initialUsername || DEFAULT_USERNAME);
  const [colorTheme, setColorThemeState] = useState<ColorTheme>(initialTheme);
  const [settings, setSettingsState] = useState<UserSettings>({
    ...DEFAULT_USER_SETTINGS,
    sidebarCollapsed: initialSidebarCollapsed,
  });
  const [filters, setFilters] = useState<GlobalFilters>(DEFAULT_USER_SETTINGS.defaultFilters);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [syncNotice, setSyncNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const esRef = useRef<EventSource | null>(null);
  const lastCompletedAtRef = useRef<number | null>(null);
  const userInitiatedSyncRef = useRef<boolean>(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bumpRefresh = useCallback(() => setRefreshTick((t) => t + 1), []);
  const dismissSyncNotice = useCallback(() => setSyncNotice(null), []);

  const showNotice = useCallback((type: "success" | "error", text: string) => {
    setSyncNotice({ type, text });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    if (type === "success") {
      noticeTimerRef.current = setTimeout(() => setSyncNotice(null), 5500);
    }
  }, []);

  useEffect(() => {
    try {
      const savedJson = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (savedJson) {
        const parsed = JSON.parse(savedJson) as Partial<UserSettings>;
        const hydrated = sanitizeSettings(parsed, {
          ...DEFAULT_USER_SETTINGS,
          sidebarCollapsed: initialSidebarCollapsed,
        });
        setSettingsState(hydrated);
        setFilters(hydrated.defaultFilters);
      } else {
        const savedTheme = window.localStorage.getItem("lichess_coach_board_theme") as BoardTheme | null;
        if (savedTheme && VALID_BOARD_THEMES.has(savedTheme)) {
          setSettingsState((prev) => ({ ...prev, boardTheme: savedTheme }));
        }
      }
    } catch {
      // ignore storage errors
    }
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [initialSidebarCollapsed]);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettingsState((prev) => {
      const next = sanitizeSettings({ ...prev, ...patch }, prev);
      persistSettings(next);
      return next;
    });
    if (patch.defaultFilters) {
      setFilters(patch.defaultFilters);
    }
  }, []);

  const resetSettings = useCallback(() => {
    setSettingsState(DEFAULT_USER_SETTINGS);
    setFilters(DEFAULT_USER_SETTINGS.defaultFilters);
    persistSettings(DEFAULT_USER_SETTINGS);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSettingsState((prev) => {
      const next = { ...prev, sidebarCollapsed: !prev.sidebarCollapsed };
      persistSettings(next);
      return next;
    });
  }, []);

  const applyThemeInstant = useCallback((next: ColorTheme) => {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    root.classList.toggle("dark", next === "dark");
    void window.getComputedStyle(root).color;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.classList.remove("theme-switching");
      });
    });
    writeCookie("lichess_coach_theme", next);
  }, []);

  const setColorTheme = useCallback(
    (next: ColorTheme) => {
      setColorThemeState(next);
      applyThemeInstant(next);
    },
    [applyThemeInstant]
  );

  const toggleColorTheme = useCallback(() => {
    setColorThemeState((prev) => {
      const next: ColorTheme = prev === "dark" ? "light" : "dark";
      applyThemeInstant(next);
      return next;
    });
  }, [applyThemeInstant]);

  const setUsername = useCallback((raw: string) => {
    const clean = parseUsernameInput(raw);
    if (!clean) return;
    setUsernameState(clean);
    userInitiatedSyncRef.current = false;
    lastCompletedAtRef.current = null;
    setSyncNotice(null);
    writeCookie("lichess_coach_username", clean);
    try {
      window.localStorage.setItem("lichess_coach_username", clean);
    } catch {
      // ignore
    }
  }, []);

  const setBoardTheme = useCallback(
    (theme: BoardTheme) => {
      updateSettings({ boardTheme: theme });
    },
    [updateSettings]
  );

  const applySyncState = useCallback(
    (incoming: SyncState) => {
      setSyncState((prev) => {
        const preservedDbCount = Math.max(
          incoming.totalInDb ?? 0,
          prev?.usernameLower === incoming.usernameLower ? (prev?.totalInDb ?? 0) : 0
        );
        return {
          ...incoming,
          totalInDb: incoming.totalInDb !== undefined ? incoming.totalInDb : preservedDbCount,
          analyzedCount: incoming.totalInDb ?? incoming.analyzedCount ?? preservedDbCount,
        };
      });

      if (incoming.status === "running" && incoming.fetchedCount > 0 && incoming.fetchedCount % 50 === 0) {
        bumpRefresh();
      }

      if (
        incoming.status === "done" &&
        incoming.finishedAt &&
        incoming.finishedAt !== lastCompletedAtRef.current
      ) {
        const wasInitiatedOrNew =
          userInitiatedSyncRef.current ||
          (lastCompletedAtRef.current !== null && incoming.finishedAt > lastCompletedAtRef.current);
        lastCompletedAtRef.current = incoming.finishedAt;
        if (wasInitiatedOrNew) {
          userInitiatedSyncRef.current = false;
          bumpRefresh();
          showNotice(
            "success",
            incoming.message || `Sync complete (${incoming.totalInDb ?? incoming.analyzedCount} games indexed)`
          );
        }
      }

      if (incoming.status === "error" && incoming.error) {
        userInitiatedSyncRef.current = false;
        showNotice("error", incoming.error);
      }
    },
    [bumpRefresh, showNotice]
  );

  const triggerSync = useCallback(
    async (full = false) => {
      userInitiatedSyncRef.current = true;
      setSyncNotice(null);
      setSyncState((prev) => ({
        username,
        usernameLower: username.toLowerCase(),
        status: "running",
        mode: full ? "full" : "incremental",
        fetchedCount: 0,
        analyzedCount: prev?.totalInDb ?? prev?.analyzedCount ?? 0,
        newGamesCount: 0,
        updatedGamesCount: 0,
        skippedCount: 0,
        totalInDb: prev?.totalInDb ?? prev?.analyzedCount ?? 0,
        totalExpected: prev?.totalExpected ?? null,
        message: full ? "Starting full re-sync from Lichess..." : "Checking Lichess for new games...",
        startedAt: Date.now(),
        finishedAt: null,
        error: null,
      }));
      try {
        const res = await apiPost<SyncState>(`/api/users/${encodeURIComponent(username)}/sync`, { full });
        applySyncState(res);
      } catch (err) {
        userInitiatedSyncRef.current = false;
        const msg = err instanceof Error ? err.message : String(err);
        setSyncState((prev) => ({
          username,
          usernameLower: username.toLowerCase(),
          status: "error",
          mode: full ? "full" : "incremental",
          fetchedCount: prev?.fetchedCount ?? 0,
          analyzedCount: prev?.totalInDb ?? 0,
          skippedCount: 0,
          totalInDb: prev?.totalInDb ?? 0,
          totalExpected: prev?.totalExpected ?? null,
          message: msg,
          startedAt: Date.now(),
          finishedAt: Date.now(),
          error: msg,
        }));
        showNotice("error", msg);
      }
    },
    [username, applySyncState, showNotice]
  );

  const cancelSync = useCallback(async () => {
    userInitiatedSyncRef.current = false;
    try {
      const res = await apiPost<SyncState>(`/api/users/${encodeURIComponent(username)}/sync/cancel`);
      applySyncState({
        ...res,
        message: res.message || "Sync cancelled",
      });
      showNotice("success", "Sync cancelled");
    } catch {
      setSyncState((prev) =>
        prev
          ? {
              ...prev,
              status: prev.totalInDb && prev.totalInDb > 0 ? "done" : "idle",
              message: "Sync cancelled",
              finishedAt: Date.now(),
              error: null,
            }
          : prev
      );
      showNotice("success", "Sync cancelled");
    }
  }, [username, applySyncState, showNotice]);

  useEffect(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    let cancelled = false;

    void apiGet<SyncState>(`/api/users/${encodeURIComponent(username)}/sync/status`)
      .then((st) => {
        if (cancelled) return;
        lastCompletedAtRef.current = st.finishedAt;
        setSyncState(st);
        if (st.status === "idle" && (st.totalInDb ?? st.analyzedCount) === 0) {
          userInitiatedSyncRef.current = true;
          void apiPost<SyncState>(`/api/users/${encodeURIComponent(username)}/sync`, { full: true }).then((next) => {
            if (!cancelled) applySyncState(next);
          });
        }
      })
      .catch(() => {
        // ignore
      });

    const es = new EventSource(`/api/users/${encodeURIComponent(username)}/sync/events`);
    esRef.current = es;
    es.addEventListener("sync", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as SyncState;
        if (!cancelled) applySyncState(data);
      } catch {
        // ignore
      }
    });

    return () => {
      cancelled = true;
      es.close();
      esRef.current = null;
    };
  }, [username, applySyncState]);

  useEffect(() => {
    if (syncState?.status !== "running") return;
    let active = true;
    const poll = () => {
      void apiGet<SyncState>(`/api/users/${encodeURIComponent(username)}/sync/status`)
        .then((st) => {
          if (active) applySyncState(st);
        })
        .catch(() => {});
    };
    const id = setInterval(poll, 1200);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [syncState?.status, username, applySyncState]);

  const contextValue = useMemo<AppContextValue>(
    () => ({
      username,
      setUsername,
      filters,
      setFilters,
      settings,
      updateSettings,
      resetSettings,
      boardTheme: settings.boardTheme,
      setBoardTheme,
      colorTheme,
      setColorTheme,
      toggleColorTheme,
      settingsOpen,
      setSettingsOpen,
      toggleSidebar,
      syncState,
      syncNotice,
      dismissSyncNotice,
      triggerSync,
      cancelSync,
      refreshTick,
      bumpRefresh,
    }),
    [
      username,
      setUsername,
      filters,
      settings,
      updateSettings,
      resetSettings,
      setBoardTheme,
      colorTheme,
      setColorTheme,
      toggleColorTheme,
      settingsOpen,
      toggleSidebar,
      syncState,
      syncNotice,
      dismissSyncNotice,
      triggerSync,
      cancelSync,
      refreshTick,
      bumpRefresh,
    ]
  );

  return <AppContext.Provider value={contextValue}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
