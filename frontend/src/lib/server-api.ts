import { cookies, headers } from "next/headers";
import type { ColorFilter, DaysFilter, GlobalFilters, SpeedFilter } from "./types";

const BACKEND_URL = process.env.BACKEND_URL || "http://127.0.0.1:4000";
const DEFAULT_USERNAME = "DrNykterstein";

export type RawSearchParams = Record<string, string | string[] | undefined>;

export function firstParam(sp: RawSearchParams, key: string): string | undefined {
  const v = sp[key];
  if (Array.isArray(v)) return v[0];
  return v;
}

export async function resolveServerContext(sp: RawSearchParams = {}): Promise<{
  username: string;
  filters: GlobalFilters;
}> {
  const cookieStore = await cookies();
  const fromQuery = firstParam(sp, "user")?.trim();
  const fromCookie = cookieStore.get("lichess_coach_username")?.value?.trim();
  const username = fromQuery || fromCookie || DEFAULT_USERNAME;

  const spSpeed = firstParam(sp, "speed");
  const speed: SpeedFilter =
    spSpeed === "bullet" || spSpeed === "blitz" || spSpeed === "rapid" || spSpeed === "classical"
      ? spSpeed
      : "all";

  const spColor = firstParam(sp, "color");
  const color: ColorFilter = spColor === "white" || spColor === "black" ? spColor : "all";

  const spDays = firstParam(sp, "days");
  const days: DaysFilter = spDays === "30" || spDays === "90" || spDays === "365" ? spDays : "all";

  const fromRaw = firstParam(sp, "from")?.trim();
  const toRaw = firstParam(sp, "to")?.trim();
  const from = fromRaw && /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : null;
  const to = toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? toRaw : null;

  return { username, filters: { speed, color, days, from, to } };
}

export function buildServerFilterParams(
  filters: GlobalFilters,
  extra: Record<string, string | number | undefined | null> = {}
): Record<string, string | number | undefined | null> {
  let since: number | null = null;
  let until: number | null = null;
  if (filters.from) {
    const ms = Date.parse(`${filters.from}T00:00:00.000Z`);
    if (Number.isFinite(ms) && ms > 0) since = ms;
  }
  if (filters.to) {
    const ms = Date.parse(`${filters.to}T23:59:59.999Z`);
    if (Number.isFinite(ms) && ms > 0) until = ms;
  }

  const params: Record<string, string | number | undefined | null> = {
    speed: filters.speed && filters.speed !== "all" ? filters.speed : undefined,
    color: filters.color && filters.color !== "all" ? filters.color : undefined,
    since: since !== null ? since : undefined,
    until: until !== null ? until : undefined,
    days:
      since === null && until === null && filters.days && filters.days !== "all"
        ? filters.days
        : undefined,
  };

  for (const [k, v] of Object.entries(extra)) {
    params[k] = v;
  }
  return params;
}

export async function fetchBackendServer<T>(
  path: string,
  params: Record<string, string | number | undefined | null> = {}
): Promise<T | null> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "" && v !== "all") {
      qs.set(k, String(v));
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const reqHeaders: Record<string, string> = {
    "x-internal-ssr": "1",
  };
  if (process.env.INTERNAL_API_TOKEN) {
    reqHeaders["x-internal-token"] = process.env.INTERNAL_API_TOKEN;
  }
  try {
    const incoming = await headers();
    const xff = incoming.get("x-forwarded-for");
    const realIp = incoming.get("x-real-ip");
    if (xff) reqHeaders["x-forwarded-for"] = xff;
    if (realIp) reqHeaders["x-real-ip"] = realIp;
  } catch {
    // headers() unavailable outside request scope
  }

  try {
    const res = await fetch(`${BACKEND_URL}${path}${suffix}`, {
      cache: "no-store",
      headers: reqHeaders,
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      console.warn(`[SSR] Backend ${res.status} on ${path}${suffix}`);
      return null;
    }
    return (await res.json()) as T;
  } catch (err) {
    console.error(`[SSR] Backend fetch failed on ${path}${suffix}:`, err);
    return null;
  }
}
