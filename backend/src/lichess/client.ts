import type { LichessGameRaw } from "../analyzer/types";

const USER_AGENT = "LichessCoachAnalytics/1.0 (+http://localhost:3000)";
const BASE_URL = "https://lichess.org";

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function combineSignals(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(timeoutMs);
  if (!signal) return t;
  return AbortSignal.any([t, signal]);
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  retries = 4,
  onRateLimit?: (waitSec: number) => void
): Promise<Response> {
  let attempt = 0;
  while (true) {
    if (init.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const res = await fetch(url, {
      ...init,
      headers: {
        "User-Agent": USER_AGENT,
        ...(init.headers || {}),
      },
    });
    if (res.status === 429 && attempt < retries) {
      attempt++;
      const retryAfterSec = Number(res.headers.get("retry-after"));
      const waitMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(20_000, retryAfterSec * 1000)
          : Math.min(20_000, 1500 * Math.pow(2, attempt));
      onRateLimit?.(Math.ceil(waitMs / 1000));
      await delay(waitMs, init.signal ?? undefined);
      if (init.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      continue;
    }
    return res;
  }
}

export async function fetchUserProfile(
  username: string,
  signal?: AbortSignal
): Promise<Record<string, unknown> | null> {
  const t0 = Date.now();
  const url = `${BASE_URL}/api/user/${encodeURIComponent(username)}`;
  const res = await fetchWithRetry(url, {
    headers: { Accept: "application/json" },
    signal: combineSignals(15_000, signal),
  });
  console.log(`[lichess] GET /api/user/${username} -> ${res.status} (${Date.now() - t0}ms)`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Lichess profile API error ${res.status} for ${username}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

export async function fetchUserPerfs(
  username: string,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const perfNames = ["bullet", "blitz", "rapid", "classical"];
  const results: Record<string, unknown> = {};
  await Promise.all(
    perfNames.map(async (perf) => {
      try {
        const res = await fetchWithRetry(
          `${BASE_URL}/api/user/${encodeURIComponent(username)}/perf/${perf}`,
          { headers: { Accept: "application/json" }, signal: combineSignals(15_000, signal) }
        );
        if (res.ok) {
          results[perf] = await res.json();
        }
      } catch {
        // Ignore individual perf fetch errors gracefully
      }
    })
  );
  return results;
}

export function buildTimeChunks(
  startMs: number,
  endMs: number,
  totalExpected: number
): Array<{ since: number; until: number }> {
  const safeStart = Math.max(0, Math.floor(startMs));
  const safeEnd = Math.max(safeStart + 1, Math.floor(endMs));
  const span = safeEnd - safeStart;

  if (totalExpected < 250 || span < 14 * 86400 * 1000) {
    return [{ since: safeStart, until: safeEnd }];
  }

  const chunkCount = Math.min(8, Math.max(3, Math.ceil(totalExpected / 400)));
  const boundaries: number[] = [safeStart];
  for (let i = 1; i < chunkCount; i++) {
    // Mild recency weighting so denser recent play splits evenly across chunks
    const frac = 1 - Math.pow(1 - i / chunkCount, 1.35);
    boundaries.push(Math.floor(safeStart + span * frac));
  }
  boundaries.push(safeEnd);

  const chunks: Array<{ since: number; until: number }> = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const since = boundaries[i];
    const until = i === boundaries.length - 2 ? boundaries[i + 1] : Math.max(since + 1, boundaries[i + 1]);
    chunks.push({ since, until });
  }
  // Fetch most recent chunks first so the user sees fresh games immediately
  return chunks.reverse();
}

export async function streamUserGames(
  username: string,
  opts: {
    since?: number;
    until?: number;
    max?: number;
    onGame: (game: LichessGameRaw) => Promise<void> | void;
    onRateLimit?: (waitSec: number) => void;
    signal?: AbortSignal;
  }
): Promise<number> {
  const params = new URLSearchParams({
    evals: "true",
    opening: "true",
    clocks: "true",
    accuracy: "true",
    division: "true",
  });
  if (typeof opts.since === "number" && opts.since > 0) {
    params.set("since", String(opts.since));
  }
  if (typeof opts.until === "number" && opts.until > 0) {
    params.set("until", String(opts.until));
  }
  if (typeof opts.max === "number" && opts.max > 0) {
    params.set("max", String(opts.max));
  }

  const url = `${BASE_URL}/api/games/user/${encodeURIComponent(username)}?${params.toString()}`;
  const t0 = Date.now();
  console.log(`[lichess] Stream start: /api/games/user/${username}?${params.toString()}`);

  // Use a connect timeout only; once streaming begins, the 25s per-chunk idle watchdog protects against stalls
  // (never kill a healthy 1,000-game stream mid-download!)
  const connectAbort = new AbortController();
  const connectTimer = setTimeout(() => connectAbort.abort(), 20_000);
  const fetchSignal = opts.signal
    ? AbortSignal.any([opts.signal, connectAbort.signal])
    : connectAbort.signal;

  let res: Response;
  try {
    res = await fetchWithRetry(
      url,
      {
        headers: { Accept: "application/x-ndjson" },
        signal: fetchSignal,
      },
      3,
      (waitSec) => {
        console.warn(`[lichess] 429 rate-limited on ${username}; waiting ${waitSec}s...`);
        opts.onRateLimit?.(waitSec);
      }
    );
  } finally {
    clearTimeout(connectTimer);
  }

  console.log(`[lichess] Stream response: ${res.status} for ${username} (${Date.now() - t0}ms)`);

  if (res.status === 404) {
    throw new Error(`Lichess user "${username}" not found or games unavailable (404).`);
  }
  if (!res.ok) {
    throw new Error(`Lichess games export error ${res.status} for ${username}`);
  }
  if (!res.body) {
    return 0;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let count = 0;

  const readChunkWithWatchdog = async () => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Lichess stream read timed out (25s idle)")), 25_000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  try {
    while (true) {
      if (opts.signal?.aborted) {
        await reader.cancel().catch(() => {});
        break;
      }
      const { done, value } = await readChunkWithWatchdog();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        if (opts.signal?.aborted) {
          await reader.cancel().catch(() => {});
          console.log(`[lichess] Stream done: ${count} games for ${username} in ${Date.now() - t0}ms`);
  return count;
        }
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (line.length > 0) {
          try {
            const parsed = JSON.parse(line) as LichessGameRaw;
            if (parsed && parsed.id) {
              await opts.onGame(parsed);
              count++;
            }
          } catch {
            // Skip malformed lines
          }
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    if (opts.signal?.aborted) return count;
    // If we already streamed games before an idle stall, return partial cleanly instead of failing
    if (count > 0) return count;
    throw err;
  }

  if (!opts.signal?.aborted) {
    const trailing = buffer.trim();
    if (trailing.length > 0) {
      try {
        const parsed = JSON.parse(trailing) as LichessGameRaw;
        if (parsed && parsed.id) {
          await opts.onGame(parsed);
          count++;
        }
      } catch {
        // Skip malformed trailing line
      }
    }
  }

  console.log(`[lichess] Stream done: ${count} games for ${username} in ${Date.now() - t0}ms`);
  return count;
}

export async function streamUserGamesChunked(
  username: string,
  opts: {
    since?: number;
    until?: number;
    createdAt?: number | null;
    totalExpected?: number | null;
    maxGames?: number;
    concurrency?: number;
    onGame: (game: LichessGameRaw) => Promise<void> | void;
    onRateLimit?: (waitSec: number) => void;
    signal?: AbortSignal;
  }
): Promise<number> {
  const maxGames = typeof opts.maxGames === "number" && opts.maxGames > 0 ? Math.floor(opts.maxGames) : 1000;
  const startMs = opts.since && opts.since > 0 ? opts.since : opts.createdAt ?? 0;
  const endMs = opts.until && opts.until > 0 ? opts.until : Date.now();
  const spanMs = endMs - startMs;

  const canChunk =
    startMs > 0 &&
    spanMs >= 14 * 86400 * 1000 &&
    maxGames >= 250 &&
    ((opts.totalExpected ?? 0) >= 250 || opts.since !== undefined);

  if (!canChunk) {
    return streamUserGames(username, {
      since: opts.since,
      until: opts.until,
      max: maxGames,
      onGame: opts.onGame,
      onRateLimit: opts.onRateLimit,
      signal: opts.signal,
    });
  }

  const effectiveExpected = Math.min(opts.totalExpected ?? maxGames, maxGames);
  const chunks = buildTimeChunks(startMs, endMs, effectiveExpected);
  if (chunks.length <= 1) {
    return streamUserGames(username, {
      since: opts.since,
      until: opts.until,
      max: maxGames,
      onGame: opts.onGame,
      onRateLimit: opts.onRateLimit,
      signal: opts.signal,
    });
  }

  const internalAbort = new AbortController();
  const combinedSignal = opts.signal ? AbortSignal.any([opts.signal, internalAbort.signal]) : internalAbort.signal;

  const seenIds = new Set<string>();
  let nextIdx = 0;
  let totalCount = 0;
  // Cap concurrency at 2 to stay within Lichess export rate limits and avoid 429 stalls
  const workerCount = Math.min(opts.concurrency ?? 2, 2, chunks.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (!combinedSignal.aborted) {
      const idx = nextIdx++;
      if (idx >= chunks.length) break;
      const chunk = chunks[idx];
      const remaining = maxGames - totalCount;
      if (remaining <= 0) {
        internalAbort.abort();
        break;
      }
      await streamUserGames(username, {
        since: chunk.since,
        until: chunk.until,
        max: remaining,
        onRateLimit: opts.onRateLimit,
        signal: combinedSignal,
        onGame: async (game) => {
          if (combinedSignal.aborted) return;
          if (seenIds.has(game.id)) return;
          if (totalCount >= maxGames) {
            internalAbort.abort();
            return;
          }
          seenIds.add(game.id);
          totalCount++;
          await opts.onGame(game);
          if (totalCount >= maxGames) {
            internalAbort.abort();
          }
        },
      }).catch((err) => {
        if (!combinedSignal.aborted) {
          // Non-fatal chunk error: continue remaining chunks instead of stalling entire sync
          console.warn(`[lichess] Chunk ${idx + 1}/${chunks.length} failed:`, err instanceof Error ? err.message : err);
        }
      });
    }
  });

  await Promise.all(runners);
  return totalCount;
}

export async function fetchSingleGame(
  gameId: string,
  signal?: AbortSignal
): Promise<LichessGameRaw | null> {
  const params = new URLSearchParams({
    evals: "true",
    opening: "true",
    clocks: "true",
    accuracy: "true",
    division: "true",
  });
  const url = `${BASE_URL}/game/export/${encodeURIComponent(gameId)}?${params.toString()}`;
  const res = await fetchWithRetry(url, {
    headers: { Accept: "application/json" },
    signal: combineSignals(15_000, signal),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Lichess game export error ${res.status} for ${gameId}`);
  }
  return (await res.json()) as LichessGameRaw;
}

export async function fetchCloudEval(fen: string, multiPv = 3): Promise<Record<string, unknown> | null> {
  const url = `${BASE_URL}/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=${multiPv}`;
  const res = await fetchWithRetry(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Lichess cloud-eval error ${res.status}`);
  }
  return (await res.json()) as Record<string, unknown>;
}
