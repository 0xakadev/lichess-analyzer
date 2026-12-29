"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Provider as ReduxProvider } from "react-redux";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, clearApiMemoryCachePrefix, parseDateRangeTimestamps } from "./api";
import { parseUsernameInput } from "./format";
import { idbClearPrefix } from "./indexedDbCache";
import { createQueryClient } from "./queryClient";
import {
  bumpRefreshAction,
  clearSyncNoticeAction,
  DEFAULT_USER_SETTINGS,
  DEFAULT_USERNAME,
  hydrateSettings,
  mergeSyncStateAction,
  patchSettings,
  resetAllSettings,
  sanitizeSettings,
  setColorThemeAction,
  setFiltersAction,
  setSettingsOpenAction,
  setSyncNoticeAction,
  setSyncStateAction,
  setUsernameAction,
  toggleSidebarCollapsed,
  type ColorTheme,
} from "./store/slices";
import { makeStore, useAppDispatch, useAppSelector, type AppStore } from "./store/store";
import type { BoardTheme, GlobalFilters, SyncState, UserSettings } from "./types";

export { DEFAULT_USER_SETTINGS };

const SETTINGS_STORAGE_KEY = "lichess_coach_settings";

export interface TriggerSyncOptions {
  full?: boolean;
  maxGames?: number;
}

interface SyncActionsValue {
  triggerSync: (opts?: boolean | TriggerSyncOptions) => Promise<void>;
  cancelSync: () => Promise<void>;
}

const SyncActionsContext = createContext<SyncActionsValue | null>(null);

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

function applyThemeInstant(next: ColorTheme): void {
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
}

function AppRuntimeBridge({
  children,
  initialSidebarCollapsed,
}: {
  children: React.ReactNode;
  initialSidebarCollapsed: boolean;
}) {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const username = useAppSelector((s) => s.filters.username);
  const filters = useAppSelector((s) => s.filters.filters);
  const syncStatus = useAppSelector((s) => s.sync.syncState?.status);
  const syncStateRef = useRef<SyncState | null>(null);
  syncStateRef.current = useAppSelector((s) => s.sync.syncState);

  const esRef = useRef<EventSource | null>(null);
  const lastSseEventAtRef = useRef<number>(0);
  const lastCompletedAtRef = useRef<number | null>(null);
  const lastMidSyncRefreshRef = useRef<{ count: number; at: number }>({ count: 0, at: 0 });
  const userInitiatedSyncRef = useRef<boolean>(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filtersRef = useRef<GlobalFilters>(filters);
  filtersRef.current = filters;

  const showNotice = useCallback(
    (type: "success" | "error", text: string) => {
      dispatch(setSyncNoticeAction({ type, text }));
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (type === "success") {
        noticeTimerRef.current = setTimeout(() => dispatch(clearSyncNoticeAction()), 5500);
      }
    },
    [dispatch]
  );

  // Hydrate persisted settings from localStorage once on mount
  useEffect(() => {
    try {
      const savedJson = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (savedJson) {
        const parsed = JSON.parse(savedJson) as Partial<UserSettings>;
        const hydrated = sanitizeSettings(parsed, {
          ...DEFAULT_USER_SETTINGS,
          sidebarCollapsed: initialSidebarCollapsed,
        });
        dispatch(hydrateSettings(hydrated));
        const searchParams = new URLSearchParams(window.location.search);
        const hasUrlFilter = ["speed", "color", "days", "from", "to"].some((k) => {
          const val = searchParams.get(k);
          return val !== null && val !== "";
        });
        if (!hasUrlFilter) {
          const current = filtersRef.current;
          const next = hydrated.defaultFilters;
          const differs =
            current.speed !== next.speed ||
            current.color !== next.color ||
            current.days !== next.days ||
            current.from !== next.from ||
            current.to !== next.to;
          if (differs) {
            dispatch(setFiltersAction(next));
          }
        }
      } else {
        const savedTheme = window.localStorage.getItem("lichess_coach_board_theme") as BoardTheme | null;
        if (savedTheme) {
          dispatch(patchSettings({ boardTheme: savedTheme }));
        }
      }
    } catch {
      // ignore storage errors
    }
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [dispatch, initialSidebarCollapsed]);

  const applyIncomingSync = useCallback(
    (incoming: SyncState) => {
      dispatch(mergeSyncStateAction(incoming));

      if (incoming.status === "running" && incoming.fetchedCount > 0) {
        const now = Date.now();
        const prev = lastMidSyncRefreshRef.current;
        const baseCount = incoming.fetchedCount < prev.count ? 0 : prev.count;
        if (incoming.fetchedCount - baseCount >= 150 && now - prev.at >= 2500) {
          lastMidSyncRefreshRef.current = { count: incoming.fetchedCount, at: now };
          const prefix = `/api/users/${encodeURIComponent(incoming.username)}`;
          clearApiMemoryCachePrefix(prefix);
          void idbClearPrefix(prefix);
          void queryClient.invalidateQueries({ queryKey: ["user", incoming.username.toLowerCase()] });
          dispatch(bumpRefreshAction());
        }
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
        lastMidSyncRefreshRef.current = { count: 0, at: 0 };
        if (wasInitiatedOrNew) {
          userInitiatedSyncRef.current = false;
          const prefix = `/api/users/${encodeURIComponent(incoming.username)}`;
          clearApiMemoryCachePrefix(prefix);
          void idbClearPrefix(prefix);
          void queryClient.invalidateQueries({ queryKey: ["user", incoming.username.toLowerCase()] });
          dispatch(bumpRefreshAction());
          showNotice(
            "success",
            incoming.message || `Analysis ready (${incoming.totalInDb ?? incoming.analyzedCount} games cached)`
          );
        }
      }

      if (incoming.status === "error" && incoming.error) {
        userInitiatedSyncRef.current = false;
        lastMidSyncRefreshRef.current = { count: 0, at: 0 };
        showNotice("error", incoming.error);
      }
    },
    [dispatch, queryClient, showNotice]
  );

  const triggerSync = useCallback(
    async (opts?: boolean | TriggerSyncOptions) => {
      const full = typeof opts === "boolean" ? opts : Boolean(opts?.full);
      const maxGames = typeof opts === "object" && opts?.maxGames ? opts.maxGames : full ? 1000 : 30;
      const { since, until } = parseDateRangeTimestamps(filtersRef.current);
      const prev = syncStateRef.current;

      userInitiatedSyncRef.current = true;
      lastMidSyncRefreshRef.current = { count: 0, at: 0 };
      dispatch(clearSyncNoticeAction());
      dispatch(
        setSyncStateAction({
          username,
          usernameLower: username.toLowerCase(),
          status: "running",
          mode: full ? "full" : "quick",
          fetchedCount: 0,
          analyzedCount: prev?.totalInDb ?? prev?.analyzedCount ?? 0,
          newGamesCount: 0,
          updatedGamesCount: 0,
          skippedCount: 0,
          totalInDb: prev?.totalInDb ?? prev?.analyzedCount ?? 0,
          totalExpected: maxGames,
          hasMoreOnLichess: prev?.hasMoreOnLichess ?? true,
          fullAnalyzed: prev?.fullAnalyzed ?? false,
          message: full
            ? `Analyzing up to ${maxGames} games in parallel chunks...`
            : "Refreshing latest 30 games from Lichess...",
          startedAt: Date.now(),
          finishedAt: null,
          error: null,
        })
      );

      try {
        const res = await apiPost<SyncState>(`/api/users/${encodeURIComponent(username)}/sync`, {
          full,
          maxGames,
          since,
          until,
        });
        applyIncomingSync(res);
      } catch (err) {
        userInitiatedSyncRef.current = false;
        const msg = err instanceof Error ? err.message : String(err);
        dispatch(
          setSyncStateAction({
            username,
            usernameLower: username.toLowerCase(),
            status: "error",
            mode: full ? "full" : "quick",
            fetchedCount: prev?.fetchedCount ?? 0,
            analyzedCount: prev?.totalInDb ?? 0,
            skippedCount: 0,
            totalInDb: prev?.totalInDb ?? 0,
            totalExpected: prev?.totalExpected ?? null,
            hasMoreOnLichess: prev?.hasMoreOnLichess ?? true,
            fullAnalyzed: prev?.fullAnalyzed ?? false,
            message: msg,
            startedAt: Date.now(),
            finishedAt: Date.now(),
            error: msg,
          })
        );
        showNotice("error", msg);
      }
    },
    [username, dispatch, applyIncomingSync, showNotice]
  );

  const cancelSync = useCallback(async () => {
    userInitiatedSyncRef.current = false;
    try {
      const res = await apiPost<SyncState>(`/api/users/${encodeURIComponent(username)}/sync/cancel`);
      applyIncomingSync({
        ...res,
        message: res.message || "Analysis cancelled",
      });
      showNotice("success", "Analysis cancelled");
    } catch {
      const prev = syncStateRef.current;
      if (prev) {
        dispatch(
          setSyncStateAction({
            ...prev,
            status: prev.totalInDb && prev.totalInDb > 0 ? "done" : "idle",
            message: "Analysis cancelled",
            finishedAt: Date.now(),
            error: null,
          })
        );
      }
      showNotice("success", "Analysis cancelled");
    }
  }, [username, dispatch, applyIncomingSync, showNotice]);

  // Connect SSE stream for live analysis progress (no automatic full-sync)
  useEffect(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
      lastSseEventAtRef.current = 0;
    }

    let cancelled = false;
    userInitiatedSyncRef.current = false;
    lastCompletedAtRef.current = null;
    lastMidSyncRefreshRef.current = { count: 0, at: 0 };

    const fetchFallbackStatus = () => {
      void fetch(`/api/users/${encodeURIComponent(username)}/sync/status`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<SyncState>) : null))
        .then((st) => {
          if (cancelled || !st || lastSseEventAtRef.current > 0) return;
          lastCompletedAtRef.current = st.finishedAt;
          dispatch(setSyncStateAction(st));
        })
        .catch(() => {
          // ignore
        });
    };

    if (typeof EventSource === "undefined") {
      fetchFallbackStatus();
      return () => {
        cancelled = true;
      };
    }

    const es = new EventSource(`/api/users/${encodeURIComponent(username)}/sync/events`);
    esRef.current = es;
    es.addEventListener("sync", (ev) => {
      try {
        lastSseEventAtRef.current = Date.now();
        const data = JSON.parse((ev as MessageEvent).data) as SyncState;
        if (!cancelled) applyIncomingSync(data);
      } catch {
        // ignore
      }
    });
    es.onerror = () => {
      if (!cancelled && lastSseEventAtRef.current === 0) {
        fetchFallbackStatus();
      }
    };

    return () => {
      cancelled = true;
      lastSseEventAtRef.current = 0;
      es.close();
      esRef.current = null;
    };
  }, [username, dispatch, applyIncomingSync]);

  // Real-time status polling while a sync is running (fires whenever SSE hasn't delivered an actual event in 600ms,
  // guaranteeing the UI never gets stuck if a proxy buffers SSE chunks)
  useEffect(() => {
    if (syncStatus !== "running") return;
    let active = true;
    const poll = () => {
      if (Date.now() - lastSseEventAtRef.current < 600) return;
      void fetch(`/api/users/${encodeURIComponent(username)}/sync/status`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<SyncState>) : null))
        .then((st) => {
          if (active && st) applyIncomingSync(st);
        })
        .catch(() => {});
    };
    const firstId = setTimeout(poll, 450);
    const id = setInterval(poll, 750);
    return () => {
      active = false;
      clearTimeout(firstId);
      clearInterval(id);
    };
  }, [syncStatus, username, applyIncomingSync]);

  const actions = useMemo(() => ({ triggerSync, cancelSync }), [triggerSync, cancelSync]);

  return <SyncActionsContext.Provider value={actions}>{children}</SyncActionsContext.Provider>;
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
  const storeRef = useRef<AppStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = makeStore({
      initialUsername,
      initialTheme,
      initialSidebarCollapsed,
    });
  }
  const [queryClient] = useState(() => createQueryClient());

  return (
    <ReduxProvider store={storeRef.current}>
      <QueryClientProvider client={queryClient}>
        <AppRuntimeBridge initialSidebarCollapsed={initialSidebarCollapsed}>{children}</AppRuntimeBridge>
      </QueryClientProvider>
    </ReduxProvider>
  );
}

export function useSettings() {
  const dispatch = useAppDispatch();
  const settings = useAppSelector((s) => s.settings.settings);
  const colorTheme = useAppSelector((s) => s.settings.colorTheme);
  const settingsOpen = useAppSelector((s) => s.settings.settingsOpen);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const colorThemeRef = useRef(colorTheme);
  colorThemeRef.current = colorTheme;

  const updateSettings = useCallback(
    (patch: Partial<UserSettings>) => {
      const next = sanitizeSettings({ ...settingsRef.current, ...patch }, settingsRef.current);
      persistSettings(next);
      dispatch(patchSettings(patch));
      if (patch.defaultFilters) {
        dispatch(setFiltersAction(patch.defaultFilters));
      }
    },
    [dispatch]
  );

  const resetSettings = useCallback(() => {
    persistSettings(DEFAULT_USER_SETTINGS);
    dispatch(resetAllSettings());
    dispatch(setFiltersAction(DEFAULT_USER_SETTINGS.defaultFilters));
  }, [dispatch]);

  const toggleSidebar = useCallback(() => {
    const next = { ...settingsRef.current, sidebarCollapsed: !settingsRef.current.sidebarCollapsed };
    persistSettings(next);
    dispatch(toggleSidebarCollapsed());
  }, [dispatch]);

  const setBoardTheme = useCallback(
    (theme: BoardTheme) => {
      updateSettings({ boardTheme: theme });
    },
    [updateSettings]
  );

  const setColorTheme = useCallback(
    (next: ColorTheme) => {
      dispatch(setColorThemeAction(next));
      applyThemeInstant(next);
    },
    [dispatch]
  );

  const toggleColorTheme = useCallback(() => {
    const next: ColorTheme = colorThemeRef.current === "dark" ? "light" : "dark";
    dispatch(setColorThemeAction(next));
    applyThemeInstant(next);
  }, [dispatch]);

  const setSettingsOpen = useCallback(
    (open: boolean) => {
      dispatch(setSettingsOpenAction(open));
    },
    [dispatch]
  );

  return useMemo(
    () => ({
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
    }),
    [
      settings,
      updateSettings,
      resetSettings,
      setBoardTheme,
      colorTheme,
      setColorTheme,
      toggleColorTheme,
      settingsOpen,
      setSettingsOpen,
      toggleSidebar,
    ]
  );
}

export function useFilters() {
  const dispatch = useAppDispatch();
  const username = useAppSelector((s) => s.filters.username);
  const filters = useAppSelector((s) => s.filters.filters);
  const refreshTick = useAppSelector((s) => s.filters.refreshTick);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const setUsername = useCallback(
    (raw: string) => {
      const clean = parseUsernameInput(raw);
      if (!clean) return;
      dispatch(setUsernameAction(clean));
      dispatch(clearSyncNoticeAction());
      writeCookie("lichess_coach_username", clean);
      try {
        window.localStorage.setItem("lichess_coach_username", clean);
      } catch {
        // ignore
      }
    },
    [dispatch]
  );

  const setFilters = useCallback(
    (updater: React.SetStateAction<GlobalFilters>) => {
      const next = typeof updater === "function" ? updater(filtersRef.current) : updater;
      dispatch(setFiltersAction(next));
    },
    [dispatch]
  );

  const bumpRefresh = useCallback(() => {
    dispatch(bumpRefreshAction());
  }, [dispatch]);

  return useMemo(
    () => ({
      username,
      setUsername,
      filters,
      setFilters,
      refreshTick,
      bumpRefresh,
    }),
    [username, setUsername, filters, setFilters, refreshTick, bumpRefresh]
  );
}

export function useSync() {
  const dispatch = useAppDispatch();
  const syncState = useAppSelector((s) => s.sync.syncState);
  const syncNotice = useAppSelector((s) => s.sync.syncNotice);
  const actions = useContext(SyncActionsContext);
  if (!actions) throw new Error("useSync must be used within AppProvider");

  const dismissSyncNotice = useCallback(() => {
    dispatch(clearSyncNoticeAction());
  }, [dispatch]);

  return useMemo(
    () => ({
      syncState,
      syncNotice,
      dismissSyncNotice,
      triggerSync: actions.triggerSync,
      cancelSync: actions.cancelSync,
    }),
    [syncState, syncNotice, dismissSyncNotice, actions.triggerSync, actions.cancelSync]
  );
}

export function useApp() {
  const s = useSettings();
  const f = useFilters();
  const sy = useSync();
  return useMemo(() => ({ ...s, ...f, ...sy }), [s, f, sy]);
}
