import type { GlobalFilters } from "./types";

export function filterQuery(filters: GlobalFilters, extra: Record<string, string | number | undefined | null> = {}): string {
  const params = new URLSearchParams();
  if (filters.speed && filters.speed !== "all") params.set("speed", filters.speed);
  if (filters.color && filters.color !== "all") params.set("color", filters.color);
  if (filters.days && filters.days !== "all") params.set("days", filters.days);
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null && v !== "") {
      params.set(k, String(v));
    }
  }
  const str = params.toString();
  return str ? `?${str}` : "";
}

const inflightGets = new Map<string, Promise<unknown>>();

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    const existing = inflightGets.get(path);
    if (existing) return existing as Promise<T>;
  }

  const req = fetch(path, { cache: "no-store", signal }).then(async (res) => {
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`API ${res.status}: ${text || res.statusText}`);
    }
    return (await res.json()) as T;
  });

  if (!signal) {
    inflightGets.set(path, req);
    void req.finally(() => {
      if (inflightGets.get(path) === req) {
        inflightGets.delete(path);
      }
    });
  }

  return req;
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  return (await res.json()) as T;
}
