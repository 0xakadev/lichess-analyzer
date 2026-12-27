import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type {
  AnimationSpeed,
  BoardBorderStyle,
  BoardTheme,
  GlobalFilters,
  PieceStyle,
  SyncState,
  UserSettings,
} from "../types";

export type ColorTheme = "dark" | "light";

export const DEFAULT_USERNAME = "DrNykterstein";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  boardTheme: "chesscom",
  pieceStyle: "staunty",
  boardBorder: "clean",
  showCoordinates: true,
  animationSpeed: "normal",
  soundEnabled: true,
  soundVolume: 0.7,
  defaultFilters: { speed: "all", color: "all", days: "all", from: null, to: null },
  defaultDepth: 18,
  defaultMultiPv: 3,
  sidebarCollapsed: false,
};

const VALID_BOARD_THEMES = new Set<BoardTheme>(["chesscom", "walnut", "slate", "ocean", "midnight"]);
const VALID_PIECE_STYLES = new Set<PieceStyle>(["staunty", "flat", "bold", "vintage"]);
const VALID_BORDERS = new Set<BoardBorderStyle>(["clean", "framed", "minimal"]);
const VALID_ANIMS = new Set<AnimationSpeed>(["fast", "normal", "off"]);

export function sanitizeSettings(raw: Partial<UserSettings>, fallback: UserSettings): UserSettings {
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
      from: typeof df?.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(df.from) ? df.from : null,
      to: typeof df?.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(df.to) ? df.to : null,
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

export interface SettingsSliceState {
  settings: UserSettings;
  colorTheme: ColorTheme;
  settingsOpen: boolean;
}

const initialSettingsState: SettingsSliceState = {
  settings: DEFAULT_USER_SETTINGS,
  colorTheme: "dark",
  settingsOpen: false,
};

export const settingsSlice = createSlice({
  name: "settings",
  initialState: initialSettingsState,
  reducers: {
    hydrateSettings(state, action: PayloadAction<UserSettings>) {
      state.settings = action.payload;
    },
    patchSettings(state, action: PayloadAction<Partial<UserSettings>>) {
      state.settings = sanitizeSettings({ ...state.settings, ...action.payload }, state.settings);
    },
    resetAllSettings(state) {
      state.settings = DEFAULT_USER_SETTINGS;
    },
    toggleSidebarCollapsed(state) {
      state.settings = { ...state.settings, sidebarCollapsed: !state.settings.sidebarCollapsed };
    },
    setColorThemeAction(state, action: PayloadAction<ColorTheme>) {
      state.colorTheme = action.payload;
    },
    setSettingsOpenAction(state, action: PayloadAction<boolean>) {
      state.settingsOpen = action.payload;
    },
  },
});

export interface FiltersSliceState {
  username: string;
  filters: GlobalFilters;
  refreshTick: number;
}

const initialFiltersState: FiltersSliceState = {
  username: DEFAULT_USERNAME,
  filters: DEFAULT_USER_SETTINGS.defaultFilters,
  refreshTick: 0,
};

export const filtersSlice = createSlice({
  name: "filters",
  initialState: initialFiltersState,
  reducers: {
    setUsernameAction(state, action: PayloadAction<string>) {
      state.username = action.payload;
    },
    setFiltersAction(state, action: PayloadAction<GlobalFilters>) {
      state.filters = action.payload;
    },
    patchFiltersAction(state, action: PayloadAction<Partial<GlobalFilters>>) {
      state.filters = { ...state.filters, ...action.payload };
    },
    resetFiltersAction(state) {
      state.filters = DEFAULT_USER_SETTINGS.defaultFilters;
    },
    bumpRefreshAction(state) {
      state.refreshTick += 1;
    },
  },
});

export interface SyncSliceState {
  syncState: SyncState | null;
  syncNotice: { type: "success" | "error"; text: string } | null;
}

const initialSyncState: SyncSliceState = {
  syncState: null,
  syncNotice: null,
};

export const syncSlice = createSlice({
  name: "sync",
  initialState: initialSyncState,
  reducers: {
    setSyncStateAction(state, action: PayloadAction<SyncState | null>) {
      state.syncState = action.payload;
    },
    mergeSyncStateAction(state, action: PayloadAction<SyncState>) {
      const incoming = action.payload;
      const prev = state.syncState;
      const preservedDbCount = Math.max(
        incoming.totalInDb ?? 0,
        prev?.usernameLower === incoming.usernameLower ? (prev?.totalInDb ?? 0) : 0
      );
      state.syncState = {
        ...incoming,
        totalInDb: incoming.totalInDb !== undefined ? incoming.totalInDb : preservedDbCount,
        analyzedCount: incoming.totalInDb ?? incoming.analyzedCount ?? preservedDbCount,
      };
    },
    setSyncNoticeAction(
      state,
      action: PayloadAction<{ type: "success" | "error"; text: string } | null>
    ) {
      state.syncNotice = action.payload;
    },
    clearSyncNoticeAction(state) {
      state.syncNotice = null;
    },
  },
});

export const {
  hydrateSettings,
  patchSettings,
  resetAllSettings,
  toggleSidebarCollapsed,
  setColorThemeAction,
  setSettingsOpenAction,
} = settingsSlice.actions;

export const {
  setUsernameAction,
  setFiltersAction,
  patchFiltersAction,
  resetFiltersAction,
  bumpRefreshAction,
} = filtersSlice.actions;

export const {
  setSyncStateAction,
  mergeSyncStateAction,
  setSyncNoticeAction,
  clearSyncNoticeAction,
} = syncSlice.actions;
