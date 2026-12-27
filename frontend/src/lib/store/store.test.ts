import { describe, expect, test } from "bun:test";
import {
  bumpRefreshAction,
  mergeSyncStateAction,
  patchSettings,
  setColorThemeAction,
  setFiltersAction,
  setUsernameAction,
} from "./slices";
import { makeStore } from "./store";

describe("Redux Toolkit store", () => {
  test("manages settings, filters (including custom from/to period), and sync slices independently", () => {
    const store = makeStore({
      initialUsername: "DrNykterstein",
      initialTheme: "dark",
      initialSidebarCollapsed: false,
    });

    expect(store.getState().filters.username).toBe("DrNykterstein");
    expect(store.getState().settings.colorTheme).toBe("dark");

    store.dispatch(setUsernameAction("MagnusCarlsen"));
    store.dispatch(
      setFiltersAction({
        speed: "blitz",
        color: "white",
        days: "all",
        from: "2026-10-01",
        to: "2026-12-29",
      })
    );
    store.dispatch(bumpRefreshAction());

    const fState = store.getState().filters;
    expect(fState.username).toBe("MagnusCarlsen");
    expect(fState.filters.from).toBe("2026-10-01");
    expect(fState.filters.to).toBe("2026-12-29");
    expect(fState.refreshTick).toBe(1);

    store.dispatch(patchSettings({ boardTheme: "walnut", defaultDepth: 20 }));
    store.dispatch(setColorThemeAction("light"));
    expect(store.getState().settings.settings.boardTheme).toBe("walnut");
    expect(store.getState().settings.settings.defaultDepth).toBe(20);
    expect(store.getState().settings.colorTheme).toBe("light");

    store.dispatch(
      mergeSyncStateAction({
        username: "MagnusCarlsen",
        usernameLower: "magnuscarlsen",
        status: "done",
        mode: "quick",
        fetchedCount: 30,
        analyzedCount: 30,
        skippedCount: 0,
        totalInDb: 30,
        totalExpected: 1000,
        startedAt: 1,
        finishedAt: 2,
        error: null,
      })
    );
    expect(store.getState().sync.syncState?.totalInDb).toBe(30);
  });
});
