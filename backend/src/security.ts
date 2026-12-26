import type { Context, MiddlewareHandler } from "hono";
import type { LichessEvalEntry } from "./analyzer/types";

const USERNAME_RE = /^[a-zA-Z0-9_-]{2,30}$/;
const GAME_ID_RE = /^[a-zA-Z0-9]{8,12}$/;
const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const PIECE_PLACEMENT_RE = /^[rnbqkpRNBQKP1-8/]+$/;

export function validateUsername(username: string): string | null {
  const clean = username.trim();
  return USERNAME_RE.test(clean) ? clean : null;
}

export function validateGameId(id: string): string | null {
  const clean = id.trim();
  return GAME_ID_RE.test(clean) ? clean : null;
}

export function validateFenInput(fen: string): string | null {
  const clean = fen.trim();
  if (clean.length < 10 || clean.length > 120) return null;
  const parts = clean.split(/\s+/);
  if (parts.length < 4 || parts.length > 6) return null;
  const [placement, turn, castling, ep] = parts;
  if (!PIECE_PLACEMENT_RE.test(placement) || placement.split("/").length !== 8) return null;
  if (turn !== "w" && turn !== "b") return null;
  if (!/^(-|[KQkq]{1,4})$/.test(castling)) return null;
  if (!/^(-|[a-h][36])$/.test(ep)) return null;
  return parts.join(" ");
}

export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&");
}

function stripControlAndTags(input: string, maxLen: number): string {
  return input
    .replace(/[<>\x00-\x1f\x7f]/g, "")
    .trim()
    .slice(0, maxLen);
}

export function sanitizeSubmittedAnalysis(
  raw: unknown
): { ok: true; data: LichessEvalEntry[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: "analysis must be a non-empty array" };
  }
  if (raw.length > 600) {
    return { ok: false, error: "analysis exceeds maximum length of 600 plies" };
  }

  const out: LichessEvalEntry[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") {
      return { ok: false, error: `Invalid analysis entry at ply ${i}` };
    }
    const rec = item as Record<string, unknown>;
    const clean: LichessEvalEntry = {};

    if (typeof rec.eval === "number" && Number.isFinite(rec.eval)) {
      clean.eval = Math.max(-10000, Math.min(10000, Math.round(rec.eval)));
    }
    if (typeof rec.mate === "number" && Number.isFinite(rec.mate)) {
      clean.mate = Math.max(-100, Math.min(100, Math.trunc(rec.mate)));
    }
    if (typeof rec.secondEval === "number" && Number.isFinite(rec.secondEval)) {
      clean.secondEval = Math.max(-10000, Math.min(10000, Math.round(rec.secondEval)));
    }
    if (typeof rec.secondMate === "number" && Number.isFinite(rec.secondMate)) {
      clean.secondMate = Math.max(-100, Math.min(100, Math.trunc(rec.secondMate)));
    }
    if (clean.eval === undefined && clean.mate === undefined) {
      return { ok: false, error: `Entry at ply ${i} must provide numeric eval or mate` };
    }
    if (typeof rec.best === "string" && UCI_RE.test(rec.best.trim())) {
      clean.best = rec.best.trim();
    }
    if (typeof rec.variation === "string") {
      const v = stripControlAndTags(rec.variation, 160);
      if (v) clean.variation = v;
    }
    if (rec.judgment && typeof rec.judgment === "object") {
      const j = rec.judgment as Record<string, unknown>;
      if (j.name === "Inaccuracy" || j.name === "Mistake" || j.name === "Blunder") {
        clean.judgment = {
          name: j.name,
          comment: typeof j.comment === "string" ? stripControlAndTags(j.comment, 160) : j.name,
        };
      }
    }
    out.push(clean);
  }
  return { ok: true, data: out };
}

export function getAllowedOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export const securityHeadersMiddleware: MiddlewareHandler = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
};

export function createBodyLimitMiddleware(maxBytes = 512 * 1024): MiddlewareHandler {
  return async (c, next) => {
    const lenHeader = c.req.header("content-length");
    if (lenHeader) {
      const len = parseInt(lenHeader, 10);
      if (!Number.isNaN(len) && len > maxBytes) {
        return c.json({ error: `Payload exceeds maximum allowed size (${maxBytes} bytes)` }, 413);
      }
    }
    await next();
  };
}

function isLoopbackIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1" || clean === "localhost";
}

function getTrustedProxies(): Set<string> {
  const raw = process.env.TRUSTED_PROXIES;
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function isTrustedProxy(remoteAddress: string | undefined): boolean {
  if (remoteAddress === undefined) return true;
  if (isLoopbackIp(remoteAddress)) return true;
  return getTrustedProxies().has(remoteAddress);
}

export function resolveRateLimitIdentity(c: Context): { ipKey: string; exemptRead: boolean } {
  const remoteAddress = (c.env as { remoteAddress?: string } | undefined)?.remoteAddress;
  if (!isTrustedProxy(remoteAddress)) {
    return { ipKey: remoteAddress!, exemptRead: false };
  }

  const forwarded = c.req.header("x-forwarded-for");
  const firstForwarded = forwarded
    ?.split(",")
    .map((s) => s.trim())
    .find(Boolean);
  const realIp = c.req.header("x-real-ip")?.trim() || undefined;
  const forwardedIp = firstForwarded || realIp;

  const expectedToken = process.env.INTERNAL_API_TOKEN;
  const tokenOk = !expectedToken || c.req.header("x-internal-token") === expectedToken;
  const isInternalSsr =
    c.req.header("x-internal-ssr") === "1" &&
    (remoteAddress === undefined || isLoopbackIp(remoteAddress)) &&
    tokenOk;

  if (isInternalSsr) {
    if (forwardedIp) {
      return { ipKey: forwardedIp, exemptRead: false };
    }
    return { ipKey: "ssr-loopback", exemptRead: true };
  }

  return { ipKey: forwardedIp || remoteAddress || "local", exemptRead: false };
}

export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  bucket: string;
}): MiddlewareHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return async (c, next) => {
    const { ipKey, exemptRead } = resolveRateLimitIdentity(c);
    if (exemptRead && opts.bucket === "read") {
      await next();
      return;
    }

    const now = Date.now();
    const key = `${opts.bucket}:${ipKey}`;
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + opts.windowMs };
      hits.set(key, entry);
    }
    entry.count++;

    if (hits.size > 2000) {
      for (const [k, v] of hits.entries()) {
        if (v.resetAt <= now) hits.delete(k);
      }
    }

    if (entry.count > opts.max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      c.header("Retry-After", String(retryAfterSec));
      return c.json(
        { error: "Too many requests. Please wait and try again.", retryAfterSec },
        429
      );
    }
    await next();
  };
}
