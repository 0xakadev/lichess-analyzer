import { configureStore } from "@reduxjs/toolkit";
import { useDispatch, useSelector } from "react-redux";
import {
  DEFAULT_USER_SETTINGS,
  DEFAULT_USERNAME,
  filtersSlice,
  settingsSlice,
  syncSlice,
  type ColorTheme,
} from "./slices";

export function makeStore(preloaded?: {
  initialUsername?: string;
  initialTheme?: ColorTheme;
  initialSidebarCollapsed?: boolean;
}) {
  return configureStore({
    reducer: {
      settings: settingsSlice.reducer,
      filters: filtersSlice.reducer,
      sync: syncSlice.reducer,
    },
    preloadedState: preloaded
      ? {
          settings: {
            settings: {
              ...DEFAULT_USER_SETTINGS,
              sidebarCollapsed: Boolean(preloaded.initialSidebarCollapsed),
            },
            colorTheme: preloaded.initialTheme ?? "dark",
            settingsOpen: false,
          },
          filters: {
            username: preloaded.initialUsername || DEFAULT_USERNAME,
            filters: DEFAULT_USER_SETTINGS.defaultFilters,
            refreshTick: 0,
          },
          sync: {
            syncState: null,
            syncNotice: null,
          },
        }
      : undefined,
  });
}

export type AppStore = ReturnType<typeof makeStore>;
export type RootState = ReturnType<AppStore["getState"]>;
export type AppDispatch = AppStore["dispatch"];

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
