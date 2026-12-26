import type { GameAnalysisResult, LichessGameRaw } from "../analyzer/types";
import type { PgPool, PgQueryable } from "../db/postgres";
import {
  getExistingGameAnalysisMap,
  getGameCountForUser,
  getNewestGameAt,
  getUser,
  upsertAnalyzedGamesBatch,
  upsertUser,
} from "../db/queries";
import { fetchUserPerfs, fetchUserProfile, streamUserGamesChunked } from "../lichess/client";
import { analyzeBatchParallel } from "./analysisPool";
import { invalidateGameCache, invalidateUserCache } from "./cache";

export interface SyncState {
  username: string;
  usernameLower: string;
  status: "idle" | "running" | "done" | "error";
  mode: "incremental" | "full";
  fetchedCount: number;
  analyzedCount: number;
  newGamesCount: number;
  updatedGamesCount: number;
  skippedCount: number;
  totalInDb: number;
  totalExpected: number | null;
  message: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
}

type Subscriber = (state: SyncState) => void;

const syncStates = new Map<string, SyncState>();
const subscribers = new Map<string, Set<Subscriber>>();
const activeAbortControllers = new Map<string, AbortController>();

const OVERLAP_MS = 3 * 86400 * 1000;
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

export async function getSyncState(db: PgQueryable, username: string): Promise<SyncState> {
  const lower = username.toLowerCase();
  const totalInDb = await getGameCountForUser(db, lower);
  const active = syncStates.get(lower);
  if (active) {
    return { ...active, totalInDb: Math.max(totalInDb, active.totalInDb) };
  }

  const user = await getUser(db, lower);
  const profile = user?.profile_json as { count?: { all?: number } } | null;
  return {
    username: user?.username ?? username,
    usernameLower: lower,
    status: totalInDb > 0 ? "done" : "idle",
    mode: "incremental",
    fetchedCount: 0,
    analyzedCount: totalInDb,
    newGamesCount: 0,
    updatedGamesCount: 0,
    skippedCount: 0,
    totalInDb,
    totalExpected: profile?.count?.all ?? null,
    message: totalInDb > 0 ? `${totalInDb} games indexed` : null,
    startedAt: null,
    finishedAt: user?.last_synced_at ?? null,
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
    state.message = "Sync cancelled";
    state.finishedAt = Date.now();
    state.error = null;
    emit(lower, state);
  }
  return { ...state };
}

export async function startSync(
  pool: PgPool,
  username: string,
  opts: { full?: boolean } = {}
): Promise<SyncState | { busy: true; error: string }> {
  const lower = username.toLowerCase();
  const existing = syncStates.get(lower);
  if (existing && existing.status === "running") {
    return { ...existing, totalInDb: await getGameCountForUser(pool, lower) };
  }

  if (getActiveSyncCount() >= MAX_CONCURRENT_SYNCS) {
    return {
      busy: true,
      error: `Maximum concurrent sync jobs (${MAX_CONCURRENT_SYNCS}) reached. Please retry in a moment.`,
    };
  }

  const [currentCount, newestAt] = await Promise.all([
    getGameCountForUser(pool, lower),
    getNewestGameAt(pool, lower),
  ]);
  const isFull = Boolean(opts.full) || currentCount === 0;
  const since = isFull || !newestAt ? undefined : Math.max(0, newestAt - OVERLAP_MS);

  const controller = new AbortController();
  activeAbortControllers.set(lower, controller);

  const state: SyncState = {
    username,
    usernameLower: lower,
    status: "running",
    mode: isFull ? "full" : "incremental",
    fetchedCount: 0,
    analyzedCount: currentCount,
    newGamesCount: 0,
    updatedGamesCount: 0,
    skippedCount: 0,
    totalInDb: currentCount,
    totalExpected: null,
    message: isFull
      ? "Fetching profile & all games from Lichess..."
      : "Checking Lichess for new or newly analyzed games...",
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  };
  emit(lower, state);

  void (async () => {
    try {
      const profile = await fetchUserProfile(username, controller.signal);
      if (controller.signal.aborted) return;
      if (!profile) {
        state.status = "error";
        state.error = `Lichess user "${username}" was not found.`;
        state.message = state.error;
        state.finishedAt = Date.now();
        state.totalInDb = await getGameCountForUser(pool, lower);
        emit(lower, state);
        return;
      }

      const canonicalName = String(profile.username ?? username);
      state.username = canonicalName;
      const totalExpected = Number((profile.count as Record<string, unknown> | undefined)?.all ?? 0) || null;
      state.totalExpected = totalExpected;
      const createdAtMs = typeof profile.createdAt === "number" ? profile.createdAt : null;

      const perfs = await fetchUserPerfs(canonicalName, controller.signal);
      if (controller.signal.aborted) return;

      await upsertUser(pool, {
        username: canonicalName,
        profile_json: profile,
        perfs_json: perfs,
      });
      invalidateUserCache(lower);

      const existingMap = await getExistingGameAnalysisMap(pool, lower);
      state.message =
        isFull && (totalExpected ?? 0) >= 250
          ? `Streaming ${totalExpected} games in parallel chunks for ${canonicalName}...`
          : isFull
            ? `Streaming games for ${canonicalName}...`
            : `Checking recent games for ${canonicalName}...`;
      emit(lower, state);

      const pendingRaw: Array<{ raw: LichessGameRaw; hadExisting: boolean }> = [];
      const inflightFlushes: Array<Promise<void>> = [];
      let newestSeen = newestAt ?? 0;
      const BATCH_SIZE = 60;
      const MAX_INFLIGHT_FLUSHES = 2;

      const enqueueFlush = async (): Promise<void> => {
        if (pendingRaw.length === 0) return;
        const slice = pendingRaw.splice(0, pendingRaw.length);

        const task = (async () => {
          if (controller.signal.aborted) return;
          const analyzedPairs = await analyzeBatchParallel(
            slice.map((item) => ({ raw: item.raw, username: canonicalName })),
            controller.signal
          );
          if (controller.signal.aborted) return;

          const toWrite: GameAnalysisResult[] = [];
          for (let i = 0; i < slice.length; i++) {
            const pair = analyzedPairs[i];
            if (!pair || !pair.result) {
              state.skippedCount++;
              continue;
            }
            toWrite.push(pair.result);
            if (slice[i].hadExisting) {
              state.updatedGamesCount++;
            } else {
              state.newGamesCount++;
            }
            existingMap.set(slice[i].raw.id, pair.result.game.has_analysis);
          }

          if (toWrite.length > 0 && !controller.signal.aborted) {
            await upsertAnalyzedGamesBatch(pool, toWrite);
            invalidateUserCache(lower);
            for (const r of toWrite) {
              invalidateGameCache(r.game.id);
            }
            state.totalInDb = currentCount + state.newGamesCount;
            state.analyzedCount = state.totalInDb;
            state.message = isFull
              ? `Analyzed ${state.totalInDb} games (${state.fetchedCount} fetched)...`
              : `Saved ${state.newGamesCount} new / ${state.updatedGamesCount} updated games...`;
            emit(lower, state);
          }
        })();

        inflightFlushes.push(task);
        void task.finally(() => {
          const idx = inflightFlushes.indexOf(task);
          if (idx !== -1) inflightFlushes.splice(idx, 1);
        });

        // Bounded backpressure: wait if too many flushes are queued
        if (inflightFlushes.length >= MAX_INFLIGHT_FLUSHES) {
          await inflightFlushes[0];
        }
      };

      await streamUserGamesChunked(canonicalName, {
        since,
        createdAt: createdAtMs,
        totalExpected,
        concurrency: 3,
        signal: controller.signal,
        onGame: async (raw) => {
          if (controller.signal.aborted) return;
          state.fetchedCount++;
          if (raw.createdAt && raw.createdAt > newestSeen) {
            newestSeen = raw.createdAt;
          }

          const hadExisting = existingMap.has(raw.id);
          const existingHasAnalysis = (existingMap.get(raw.id) ?? 0) >= 1;
          const incomingHasAnalysis = Array.isArray(raw.analysis) && raw.analysis.length > 0;

          // Preserve local Stockfish or existing analysis if incoming Lichess game still lacks evals
          if (hadExisting && existingHasAnalysis && !incomingHasAnalysis) {
            return;
          }
          // During incremental sync, skip already-indexed games whose analysis availability didn't change
          if (!isFull && hadExisting && existingHasAnalysis === incomingHasAnalysis) {
            return;
          }

          pendingRaw.push({ raw, hadExisting });
          if (pendingRaw.length >= BATCH_SIZE) {
            await enqueueFlush();
          } else if (state.fetchedCount % 25 === 0) {
            emit(lower, state);
          }
        },
      });

      if (controller.signal.aborted) {
        await Promise.allSettled(inflightFlushes);
        return;
      }

      await enqueueFlush();
      await Promise.all(inflightFlushes);
      if (controller.signal.aborted) return;

      const finalTotal = await getGameCountForUser(pool, lower);
      state.totalInDb = finalTotal;
      state.analyzedCount = finalTotal;

      await upsertUser(pool, {
        username: canonicalName,
        last_synced_at: Date.now(),
        newest_game_at: newestSeen || null,
      });
      invalidateUserCache(lower);

      if (isFull) {
        state.message = `Full sync complete: ${finalTotal} games indexed`;
      } else if (state.newGamesCount === 0 && state.updatedGamesCount === 0) {
        state.message = `Already up to date (${finalTotal} games indexed)`;
      } else {
        const parts: string[] = [];
        if (state.newGamesCount > 0) parts.push(`${state.newGamesCount} new`);
        if (state.updatedGamesCount > 0) parts.push(`${state.updatedGamesCount} updated`);
        state.message = `Synced ${parts.join(", ")} (${finalTotal} total)`;
      }

      state.status = "done";
      state.finishedAt = Date.now();
      emit(lower, state);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      state.status = "error";
      state.error = err instanceof Error ? err.message : String(err);
      state.message = state.error;
      state.totalInDb = await getGameCountForUser(pool, lower).catch(() => state.totalInDb);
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
