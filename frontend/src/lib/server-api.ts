import { cookies } from "next/headers";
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

  return { username, filters: { speed, color, days } };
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
  try {
    const res = await fetch(`${BACKEND_URL}${path}${suffix}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
