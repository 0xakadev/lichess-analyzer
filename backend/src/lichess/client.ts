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

async function fetchWithRetry(url: string, init: RequestInit, retries = 4): Promise<Response> {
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
          ? Math.min(60_000, retryAfterSec * 1000)
          : Math.min(60_000, 1000 * Math.pow(2, attempt + 1));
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
  const res = await fetchWithRetry(`${BASE_URL}/api/user/${encodeURIComponent(username)}`, {
    headers: { Accept: "application/json" },
    signal: combineSignals(15_000, signal),
  });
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
  const res = await fetchWithRetry(url, {
    headers: { Accept: "application/x-ndjson" },
    signal: opts.signal,
  });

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

  while (true) {
    if (opts.signal?.aborted) {
      await reader.cancel().catch(() => {});
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      if (opts.signal?.aborted) {
        await reader.cancel().catch(() => {});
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

  return count;
}

export async function streamUserGamesChunked(
  username: string,
  opts: {
    since?: number;
    until?: number;
    createdAt?: number | null;
    totalExpected?: number | null;
    concurrency?: number;
    onGame: (game: LichessGameRaw) => Promise<void> | void;
    signal?: AbortSignal;
  }
): Promise<number> {
  const canChunk =
    opts.since === undefined &&
    typeof opts.createdAt === "number" &&
    opts.createdAt > 0 &&
    (opts.totalExpected ?? 0) >= 250;

  if (!canChunk) {
    return streamUserGames(username, {
      since: opts.since,
      until: opts.until,
      onGame: opts.onGame,
      signal: opts.signal,
    });
  }

  const endMs = opts.until ?? Date.now();
  const chunks = buildTimeChunks(opts.createdAt!, endMs, opts.totalExpected!);
  if (chunks.length <= 1) {
    return streamUserGames(username, {
      since: opts.since,
      until: opts.until,
      onGame: opts.onGame,
      signal: opts.signal,
    });
  }

  const seenIds = new Set<string>();
  let nextIdx = 0;
  let totalCount = 0;
  const workerCount = Math.min(opts.concurrency ?? 3, chunks.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (!opts.signal?.aborted) {
      const idx = nextIdx++;
      if (idx >= chunks.length) break;
      const chunk = chunks[idx];
      await streamUserGames(username, {
        since: chunk.since,
        until: chunk.until,
        signal: opts.signal,
        onGame: async (game) => {
          if (seenIds.has(game.id)) return;
          seenIds.add(game.id);
          totalCount++;
          await opts.onGame(game);
        },
      });
    }
  });

  await Promise.all(runners);
  return totalCount;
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
