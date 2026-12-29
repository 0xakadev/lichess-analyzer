import { analyzeGame } from "../analyzer/gameAnalyzer";
import type { GameAnalysisResult, LichessGameRaw } from "../analyzer/types";
import {
  fetchSingleGame,
  fetchUserPerfs,
  fetchUserProfile,
  streamUserGames,
  streamUserGamesChunked,
} from "../lichess/client";
import { analyzeBatchParallel } from "./analysisPool";
import { invalidateGameCache, invalidateUserCache } from "./cache";
import type { GameStore } from "./gameStore";

export interface SyncState {
  username: string;
  usernameLower: string;
  status: "idle" | "running" | "done" | "error";
  mode: "quick" | "incremental" | "full";
  fetchedCount: number;
  analyzedCount: number;
  newGamesCount: number;
  updatedGamesCount: number;
  skippedCount: number;
  totalInDb: number;
  totalExpected: number | null;
  hasMoreOnLichess: boolean;
  fullAnalyzed: boolean;
  message: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
}

type Subscriber = (state: SyncState) => void;

export const INITIAL_GAMES_LIMIT = 30;
export const DEFAULT_FULL_MAX_GAMES = 1000;
export const HARD_MAX_GAMES = 2000;

const syncStates = new Map<string, SyncState>();
const subscribers = new Map<string, Set<Subscriber>>();
const activeAbortControllers = new Map<string, AbortController>();
const inflightQuickLoads = new Map<string, Promise<void>>();
const inflightPageLoads = new Map<string, Promise<void>>();

const MAX_CONCURRENT_SYNCS = 2;

function emit(lower: string, state: SyncState): void {
  syncStates.set(lower, { ...state });
  const subs = subscribers.get(lower);
  if (subs) {
    for (const fn of subs) {
      try {
        fn({ ...state });
      } catch {
        // ignore closed streams
      }
    }
  }
}

export function getActiveSyncCount(): number {
  let count = 0;
  for (const s of syncStates.values()) {
    if (s.status === "running") count++;
  }
  return count;
}

export async function getSyncState(store: GameStore, username: string): Promise<SyncState> {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  const totalCached = user?.games.size ?? 0;
  const active = syncStates.get(lower);
  if (active) {
    return {
      ...active,
      totalInDb: Math.max(totalCached, active.totalInDb),
      hasMoreOnLichess: user?.hasMoreOnLichess ?? active.hasMoreOnLichess,
      fullAnalyzed: user?.fullAnalyzed ?? active.fullAnalyzed,
    };
  }

  const profile = user?.profile as { count?: { all?: number } } | null;
  return {
    username: user?.username ?? username,
    usernameLower: lower,
    status: totalCached > 0 ? "done" : "idle",
    mode: user?.fullAnalyzed ? "full" : "quick",
    fetchedCount: totalCached,
    analyzedCount: totalCached,
    newGamesCount: 0,
    updatedGamesCount: 0,
    skippedCount: 0,
    totalInDb: totalCached,
    totalExpected: profile?.count?.all ?? null,
    hasMoreOnLichess: user?.hasMoreOnLichess ?? true,
    fullAnalyzed: user?.fullAnalyzed ?? false,
    message: totalCached > 0 ? `${totalCached} games cached` : null,
    startedAt: null,
    finishedAt: user?.lastSyncedAt ?? null,
    error: null,
  };
}

export function subscribeSync(username: string, fn: Subscriber): () => void {
  const lower = username.toLowerCase();
  if (!subscribers.has(lower)) subscribers.set(lower, new Set());
  subscribers.get(lower)!.add(fn);
  return () => {
    subscribers.get(lower)?.delete(fn);
  };
}

export function cancelSync(username: string): SyncState | null {
  const lower = username.toLowerCase();
  const ctrl = activeAbortControllers.get(lower);
  if (ctrl) {
    activeAbortControllers.delete(lower);
    ctrl.abort();
  }
  const state = syncStates.get(lower);
  if (!state) return null;
  if (state.status === "running") {
    state.status = state.totalInDb > 0 ? "done" : "idle";
    state.message = "Analysis cancelled";
    state.finishedAt = Date.now();
    state.error = null;
    emit(lower, state);
  }
  return { ...state };
}

/**
 * On-demand quick load: fetches & analyzes at most 30 recent games (or up to 30 within
 * the requested since/until period) if the user is not yet in Redis/RAM cache.
 * Never triggers an automatic full-history download.
 */
export async function ensureInitialGames(
  store: GameStore,
  username: string,
  opts: { since?: number | null; until?: number | null } = {}
): Promise<void> {
  const lower = username.toLowerCase();
  const existing = await store.getUser(lower);
  if (existing && existing.games.size > 0) {
    // If user requested a custom date range that isn't covered yet, fetch up to 30 games in that window
    const wantsCustomRange = Boolean((opts.since && opts.since > 0) || (opts.until && opts.until > 0));
    if (!wantsCustomRange) return;
    const hasAnyInRange = Array.from(existing.games.values()).some((r) => {
      if (opts.since && r.game.created_at < opts.since) return false;
      if (opts.until && r.game.created_at > opts.until) return false;
      return true;
    });
    if (hasAnyInRange || existing.fullAnalyzed) return;
  }

  const inflightKey = `${lower}|${opts.since ?? ""}|${opts.until ?? ""}`;
  const pending = inflightQuickLoads.get(inflightKey);
  if (pending) return pending;

  const task = (async () => {
    const t0 = Date.now();
    console.log(`[sync:quick] Loading initial ${INITIAL_GAMES_LIMIT} games for ${username}...`);
    const profile = existing?.profile ?? (await fetchUserProfile(username).catch(() => null));
    if (!profile) {
      console.warn(`[sync:quick] Lichess profile not found for ${username}`);
      return;
    }
    const canonicalName = String(profile.username ?? username);
    const perfs = existing?.perfs ?? ((profile.perfs as Record<string, unknown> | undefined) ?? {});

    const rawGames: LichessGameRaw[] = [];
    const rawById = new Map<string, LichessGameRaw>();
    await streamUserGames(canonicalName, {
      since: opts.since ?? undefined,
      until: opts.until ?? undefined,
      max: INITIAL_GAMES_LIMIT,
      onGame: (g) => {
        rawGames.push(g);
        rawById.set(g.id, g);
      },
    });

    const tAnalyze = Date.now();
    const analyzedPairs = await analyzeBatchParallel(
      rawGames.map((raw) => ({ raw, username: canonicalName }))
    );
    const results: GameAnalysisResult[] = [];
    for (const pair of analyzedPairs) {
      if (pair?.result) results.push(pair.result);
    }

    const updated = await store.upsertUserGames(canonicalName, results, {
      profile,
      perfs,
      hasMoreOnLichess: rawGames.length >= INITIAL_GAMES_LIMIT,
      rawById,
    });
    console.log(
      `[sync:quick] ${canonicalName}: fetched=${rawGames.length}, analyzed=${results.length} (${Date.now() - tAnalyze}ms), total=${Date.now() - t0}ms`
    );

    invalidateUserCache(lower);
    for (const r of results) invalidateGameCache(r.game.id);

    const totalExpected = Number((profile.count as Record<string, unknown> | undefined)?.all ?? 0) || null;
    emit(lower, {
      username: canonicalName,
      usernameLower: lower,
      status: "done",
      mode: "quick",
      fetchedCount: results.length,
      analyzedCount: updated.games.size,
      newGamesCount: results.length,
      updatedGamesCount: 0,
      skippedCount: rawGames.length - results.length,
      totalInDb: updated.games.size,
      totalExpected,
      hasMoreOnLichess: updated.hasMoreOnLichess,
      fullAnalyzed: updated.fullAnalyzed,
      message: `Loaded ${updated.games.size} recent games`,
      startedAt: Date.now(),
      finishedAt: Date.now(),
      error: null,
    });
  })().finally(() => {
    inflightQuickLoads.delete(inflightKey);
  });

  inflightQuickLoads.set(inflightKey, task);
  return task;
}

/**
 * On-demand 30-game pagination: when the user navigates to page 2, 3, etc. on /games,
 * fetches the next 30 older games from Lichess using `until = oldestFetchedAt - 1`.
 */
export async function ensureGamesForPage(
  store: GameStore,
  username: string,
  page: number,
  pageSize: number,
  opts: { since?: number | null; until?: number | null } = {}
): Promise<void> {
  await ensureInitialGames(store, username, opts);
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  if (!user || !user.hasMoreOnLichess) return;

  const needed = page * pageSize;
  if (user.games.size >= needed) return;

  const key = `${lower}:p${page}:${pageSize}`;
  const pending = inflightPageLoads.get(key);
  if (pending) return pending;

  const task = (async () => {
    const curUser = await store.getUser(lower);
    if (!curUser || !curUser.hasMoreOnLichess || curUser.games.size >= needed) return;

    const cursorUntil =
      curUser.oldestFetchedAt && curUser.oldestFetchedAt > 1
        ? Math.min(curUser.oldestFetchedAt - 1, opts.until ?? Number.MAX_SAFE_INTEGER)
        : opts.until ?? undefined;

    if (opts.since && cursorUntil && cursorUntil <= opts.since) {
      curUser.hasMoreOnLichess = false;
      await store.saveUser(curUser);
      return;
    }

    const batchLimit = Math.min(60, Math.max(INITIAL_GAMES_LIMIT, needed - curUser.games.size));
    const rawGames: LichessGameRaw[] = [];
    const rawById = new Map<string, LichessGameRaw>();

    await streamUserGames(curUser.username, {
      since: opts.since ?? undefined,
      until: cursorUntil,
      max: batchLimit,
      onGame: (g) => {
        if (!curUser.games.has(g.id)) {
          rawGames.push(g);
          rawById.set(g.id, g);
        }
      },
    });

    if (rawGames.length === 0) {
      curUser.hasMoreOnLichess = false;
      await store.saveUser(curUser);
      return;
    }

    const analyzedPairs = await analyzeBatchParallel(
      rawGames.map((raw) => ({ raw, username: curUser.username }))
    );
    const results: GameAnalysisResult[] = [];
    for (const pair of analyzedPairs) {
      if (pair?.result) results.push(pair.result);
    }

    await store.upsertUserGames(curUser.username, results, {
      hasMoreOnLichess: rawGames.length >= batchLimit,
      rawById,
    });
    invalidateUserCache(lower);
  })().finally(() => {
    inflightPageLoads.delete(key);
  });

  inflightPageLoads.set(key, task);
  return task;
}

/**
 * On-demand single game loader for /api/games/:id when a game is not in Redis/RAM cache.
 */
export async function fetchAndAnalyzeSingleGame(
  store: GameStore,
  gameId: string,
  preferredUsername?: string | null
): Promise<GameAnalysisResult | null> {
  const cached = await store.getGame(gameId);
  if (cached) return cached.result;

  const raw = await fetchSingleGame(gameId);
  if (!raw) return null;

  const whiteName = raw.players?.white?.user?.name;
  const blackName = raw.players?.black?.user?.name;
  let targetUser = preferredUsername?.trim() || "";
  if (
    !targetUser ||
    (whiteName?.toLowerCase() !== targetUser.toLowerCase() &&
      blackName?.toLowerCase() !== targetUser.toLowerCase())
  ) {
    targetUser = whiteName || blackName || "Anonymous";
  }

  const result = analyzeGame(raw, targetUser);
  if (!result) return null;
  await store.saveGame(result, raw);
  return result;
}

/**
 * Explicit user-triggered analysis:
 * - full: false -> quick refresh of latest 30 games (respecting since/until)
 * - full: true  -> chunked parallel streaming & worker-pool analysis up to maxGames (default 1000, max 2000)
 */
export async function startSync(
  store: GameStore,
  username: string,
  opts: { full?: boolean; since?: number | null; until?: number | null; maxGames?: number } = {}
): Promise<SyncState | { busy: true; error: string }> {
  const lower = username.toLowerCase();
  const existingState = syncStates.get(lower);
  if (existingState && existingState.status === "running") {
    const cachedCount = (await store.getUser(lower))?.games.size ?? existingState.totalInDb;
    return { ...existingState, totalInDb: cachedCount };
  }

  if (getActiveSyncCount() >= MAX_CONCURRENT_SYNCS) {
    return {
      busy: true,
      error: `Maximum concurrent analysis jobs (${MAX_CONCURRENT_SYNCS}) reached. Please retry in a moment.`,
    };
  }

  const isFull = Boolean(opts.full);
  const requestedMax = isFull
    ? Math.min(HARD_MAX_GAMES, Math.max(INITIAL_GAMES_LIMIT, Math.floor(opts.maxGames ?? DEFAULT_FULL_MAX_GAMES)))
    : INITIAL_GAMES_LIMIT;

  const existingUser = await store.getUser(lower);
  const currentCount = existingUser?.games.size ?? 0;

  const controller = new AbortController();
  activeAbortControllers.set(lower, controller);

  const state: SyncState = {
    username: existingUser?.username ?? username,
    usernameLower: lower,
    status: "running",
    mode: isFull ? "full" : "quick",
    fetchedCount: 0,
    analyzedCount: currentCount,
    newGamesCount: 0,
    updatedGamesCount: 0,
    skippedCount: 0,
    totalInDb: currentCount,
    totalExpected: null,
    hasMoreOnLichess: existingUser?.hasMoreOnLichess ?? true,
    fullAnalyzed: existingUser?.fullAnalyzed ?? false,
    message: isFull
      ? `Analyzing up to ${requestedMax} games in parallel chunks...`
      : `Refreshing latest ${INITIAL_GAMES_LIMIT} games from Lichess...`,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  };
  emit(lower, state);

  void (async () => {
    const syncStartMs = Date.now();
    console.log(
      `[sync] Starting ${isFull ? "FULL" : "QUICK"} sync for "${username}" (maxGames=${requestedMax}, since=${opts.since ?? "none"}, until=${opts.until ?? "none"})`
    );
    try {
      const profile = await fetchUserProfile(username, controller.signal);
      if (controller.signal.aborted) return;
      if (!profile) {
        state.status = "error";
        state.error = `Lichess user "${username}" was not found.`;
        state.message = state.error;
        state.finishedAt = Date.now();
        console.warn(`[sync] User "${username}" not found on Lichess.`);
        emit(lower, state);
        return;
      }

      const canonicalName = String(profile.username ?? username);
      state.username = canonicalName;
      const totalAccountGames = Number((profile.count as Record<string, unknown> | undefined)?.all ?? 0) || null;
      const createdAtMs = typeof profile.createdAt === "number" ? profile.createdAt : null;

      // Compute cached time bounds so we NEVER re-download games we already have locally
      let newestCachedAt = 0;
      let oldestCachedAt = Number.MAX_SAFE_INTEGER;
      if (existingUser && existingUser.games.size > 0) {
        for (const r of existingUser.games.values()) {
          if (r.game.created_at > newestCachedAt) newestCachedAt = r.game.created_at;
          if (r.game.created_at < oldestCachedAt) oldestCachedAt = r.game.created_at;
        }
      } else {
        oldestCachedAt = 0;
      }

      const hasCustomRange = Boolean((opts.since && opts.since > 0) || (opts.until && opts.until > 0));
      const cachedRangeCoversCustom =
        hasCustomRange &&
        Boolean(existingUser?.fullAnalyzed) &&
        newestCachedAt > 0 &&
        oldestCachedAt > 0 &&
        (!opts.since || oldestCachedAt <= opts.since || !existingUser?.hasMoreOnLichess) &&
        (!opts.until || newestCachedAt >= opts.until);

      // Fast-path: custom period is already fully covered in local cache -> 0 Lichess game downloads!
      if (cachedRangeCoversCustom && existingUser) {
        state.status = "done";
        state.fetchedCount = 0;
        state.totalInDb = existingUser.games.size;
        state.analyzedCount = existingUser.games.size;
        state.hasMoreOnLichess = existingUser.hasMoreOnLichess;
        state.fullAnalyzed = existingUser.fullAnalyzed;
        state.finishedAt = Date.now();
        state.message = `Using local cache (${existingUser.games.size} games already cached — 0 re-fetched)`;
        console.log(
          `[sync] Cache hit for ${canonicalName} custom range; skipped Lichess download (${Date.now() - syncStartMs}ms)`
        );
        emit(lower, state);
        return;
      }

      // Reuse profile.perfs directly instead of burning 4 extra Lichess HTTP requests before streaming
      const perfs =
        existingUser?.perfs ??
        ((profile.perfs as Record<string, unknown> | undefined) ?? {});

      // Decide exact uncached fetch window(s) to avoid re-downloading already-cached games
      let fetchSince = opts.since ?? undefined;
      let fetchUntil = opts.until ?? undefined;
      let effectiveMax = requestedMax;
      let alsoFetchNewerSince: number | null = null;

      if (!hasCustomRange && newestCachedAt > 0 && existingUser) {
        if (!isFull) {
          // Quick refresh: ONLY fetch games strictly newer than our newest cached game!
          fetchSince = newestCachedAt + 1;
          effectiveMax = INITIAL_GAMES_LIMIT;
          console.log(`[sync] Quick incremental refresh for ${canonicalName}: since=${fetchSince} (skipping ${existingUser.games.size} cached)`);
        } else if (existingUser.fullAnalyzed || existingUser.games.size >= requestedMax) {
          // Already have full history up to requestedMax: ONLY fetch brand-new games since newestCachedAt!
          fetchSince = newestCachedAt + 1;
          effectiveMax = Math.max(INITIAL_GAMES_LIMIT, 200);
          console.log(`[sync] Incremental full check for ${canonicalName}: since=${fetchSince} (skipping ${existingUser.games.size} cached)`);
        } else {
          // Have partial cache (e.g. 30 recent games) and user wants Full Report (1,000):
          // 1) Grab any newer games since newestCachedAt + 1
          // 2) Grab older games strictly before oldestCachedAt (never re-downloading the 30 already cached!)
          alsoFetchNewerSince = newestCachedAt + 1;
          fetchUntil = Math.max(1, oldestCachedAt - 1);
          effectiveMax = Math.max(1, requestedMax - existingUser.games.size);
          console.log(
            `[sync] Gap-fill full sync for ${canonicalName}: newerSince=${alsoFetchNewerSince}, olderUntil=${fetchUntil}, remainingMax=${effectiveMax} (keeping ${existingUser.games.size} cached)`
          );
        }
      }

      state.totalExpected = totalAccountGames ? Math.min(totalAccountGames, effectiveMax) : effectiveMax;

      // PHASE 1: Fetch ONLY uncached games cleanly at full Lichess network speed WITHOUT blocking on worker analysis
      const fetchedRaw: LichessGameRaw[] = [];
      const fetchedIds = new Set<string>();
      const onRateLimit = (waitSec: number) => {
        if (controller.signal.aborted) return;
        state.message = `Lichess rate limit — resuming in ${waitSec}s (${state.fetchedCount} fetched)...`;
        emit(lower, state);
      };

      const onGameFetched = (raw: LichessGameRaw) => {
        if (controller.signal.aborted) return;
        if (fetchedIds.has(raw.id)) return;
        fetchedIds.add(raw.id);
        fetchedRaw.push(raw);
        state.fetchedCount = fetchedRaw.length;
        if (state.fetchedCount === 1 || state.fetchedCount % 20 === 0) {
          const elapsedSec = Math.max(0.1, (Date.now() - syncStartMs) / 1000);
          const rate = Math.round(state.fetchedCount / elapsedSec);
          state.message = `Fetching new games: ${state.fetchedCount} / ${state.totalExpected ?? effectiveMax} (${rate}/s)...`;
          emit(lower, state);
        }
      };

      const tFetchStart = Date.now();
      if (alsoFetchNewerSince !== null && !controller.signal.aborted) {
        await streamUserGames(canonicalName, {
          since: alsoFetchNewerSince,
          max: 100,
          onRateLimit,
          signal: controller.signal,
          onGame: onGameFetched,
        });
      }

      const streamCount =
        !controller.signal.aborted && effectiveMax > 0
          ? isFull && effectiveMax >= 250
            ? await streamUserGamesChunked(canonicalName, {
                since: fetchSince,
                until: fetchUntil,
                createdAt: createdAtMs,
                totalExpected: totalAccountGames,
                maxGames: effectiveMax,
                concurrency: 2,
                onRateLimit,
                signal: controller.signal,
                onGame: onGameFetched,
              })
            : await streamUserGames(canonicalName, {
                since: fetchSince,
                until: fetchUntil,
                max: effectiveMax,
                onRateLimit,
                signal: controller.signal,
                onGame: onGameFetched,
              })
          : 0;

      if (controller.signal.aborted) {
        console.log(`[sync] Cancelled during fetch (${fetchedRaw.length} fetched).`);
        return;
      }

      const fetchElapsedMs = Date.now() - tFetchStart;

      // PHASE 2: Skip games already cached with equal or better analysis!
      const curUser = await store.getUser(lower);
      const toAnalyze: LichessGameRaw[] = [];
      let alreadyCachedCount = 0;
      for (const raw of fetchedRaw) {
        const cached = curUser?.games.get(raw.id);
        const incomingHasEvals = Array.isArray(raw.analysis) && raw.analysis.length > 0;
        if (cached && (cached.game.has_analysis >= 1 || !incomingHasEvals)) {
          alreadyCachedCount++;
          continue;
        }
        toAnalyze.push(raw);
      }

      console.log(
        `[sync] Phase 1 fetch done for ${canonicalName}: ${fetchedRaw.length} fetched in ${fetchElapsedMs}ms (${alreadyCachedCount} already cached, ${toAnalyze.length} to analyze)`
      );

      // PHASE 3: Analyze ONLY new/upgraded games in fast 25-game parallel batches
      const tAnalyzeStart = Date.now();
      const ANALYZE_CHUNK = 25;
      let analyzedDone = 0;

      if (toAnalyze.length > 0) {
        state.message = `Analyzing ${toAnalyze.length} new games (${alreadyCachedCount} cached)...`;
        emit(lower, state);
      }

      for (let i = 0; i < toAnalyze.length; i += ANALYZE_CHUNK) {
        if (controller.signal.aborted) break;
        const slice = toAnalyze.slice(i, i + ANALYZE_CHUNK);
        const analyzedPairs = await analyzeBatchParallel(
          slice.map((raw) => ({ raw, username: canonicalName })),
          controller.signal
        );
        if (controller.signal.aborted) break;

        const toStore: GameAnalysisResult[] = [];
        const rawById = new Map<string, LichessGameRaw>();
        for (let k = 0; k < slice.length; k++) {
          const pair = analyzedPairs[k];
          if (!pair || !pair.result) {
            state.skippedCount++;
            continue;
          }
          toStore.push(pair.result);
          rawById.set(slice[k].id, slice[k]);
          if (curUser?.games.has(slice[k].id)) {
            state.updatedGamesCount++;
          } else {
            state.newGamesCount++;
          }
        }

        analyzedDone += slice.length;
        if (toStore.length > 0) {
          const updatedUser = await store.upsertUserGames(canonicalName, toStore, {
            profile,
            perfs,
            rawById,
            persist: false,
            persistGames: true,
          });
          invalidateUserCache(lower);
          for (const r of toStore) invalidateGameCache(r.game.id);
          state.totalInDb = updatedUser.games.size;
          state.analyzedCount = updatedUser.games.size;
        }
        state.message = `Analyzing ${analyzedDone} / ${toAnalyze.length} games (${state.totalInDb} cached)...`;
        emit(lower, state);
      }

      const analyzeElapsedMs = Date.now() - tAnalyzeStart;

      // PHASE 4: Persist to local gzipped disk cache ONLY if new/updated games were added (avoid redundant disk write)
      const tSaveStart = Date.now();
      const needsDiskSave = state.newGamesCount > 0 || state.updatedGamesCount > 0 || !existingUser;
      const finalUser = await store.upsertUserGames(canonicalName, [], {
        profile,
        perfs,
        persist: needsDiskSave,
        persistGames: false,
        fullAnalyzed: !controller.signal.aborted && isFull ? true : (existingUser?.fullAnalyzed ?? false),
        hasMoreOnLichess: isFull ? streamCount >= effectiveMax : (existingUser?.hasMoreOnLichess ?? streamCount >= INITIAL_GAMES_LIMIT),
        analyzedRange: isFull
          ? { since: opts.since ?? null, until: opts.until ?? null, maxGames: requestedMax }
          : (existingUser?.analyzedRange ?? null),
      });

      if (controller.signal.aborted) return;

      if (state.newGamesCount > 0 || state.updatedGamesCount > 0) {
        invalidateUserCache(lower);
      }
      state.status = "done";
      state.totalInDb = finalUser.games.size;
      state.analyzedCount = finalUser.games.size;
      state.hasMoreOnLichess = finalUser.hasMoreOnLichess;
      state.fullAnalyzed = finalUser.fullAnalyzed;
      state.finishedAt = Date.now();
      state.message =
        state.newGamesCount > 0
          ? `Added ${state.newGamesCount} new game${state.newGamesCount === 1 ? "" : "s"} (${finalUser.games.size} cached)`
          : `Up to date — ${finalUser.games.size} games cached (0 re-fetched)`;
      console.log(
        `[sync] Complete for ${canonicalName}: total=${finalUser.games.size} (new=${state.newGamesCount}, cached=${alreadyCachedCount}) | fetch=${fetchElapsedMs}ms, analyze=${analyzeElapsedMs}ms, save=${Date.now() - tSaveStart}ms, overall=${Date.now() - syncStartMs}ms`
      );
      emit(lower, state);
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[sync] Error for ${username}:`, msg);
      state.status = "error";
      state.error = msg;
      state.message = msg;
      state.finishedAt = Date.now();
      emit(lower, state);
    } finally {
      if (activeAbortControllers.get(lower) === controller) {
        activeAbortControllers.delete(lower);
      }
    }
  })();

  return { ...state };
}
