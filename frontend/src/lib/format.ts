import type { MoveClassification, SpecialBadgeType } from "./types";

export const BADGE_CONFIG: Record<
  MoveClassification,
  { label: string; symbol: string; color: string; bg: string; desc: string }
> = {
  brilliant: {
    label: "Brilliant",
    symbol: "!!",
    color: "#1bada6",
    bg: "rgba(27, 173, 166, 0.18)",
    desc: "Game-impacting piece sacrifice",
  },
  great: {
    label: "Great",
    symbol: "!",
    color: "#1bada6",
    bg: "rgba(27, 173, 166, 0.16)",
    desc: "Critical only-move or tactical resource",
  },
  best: {
    label: "Best",
    symbol: "★",
    color: "#96bc4b",
    bg: "rgba(150, 188, 75, 0.18)",
    desc: "Top engine move (0.00 expected points lost)",
  },
  excellent: {
    label: "Excellent",
    symbol: "👍",
    color: "#96bc4b",
    bg: "rgba(150, 188, 75, 0.14)",
    desc: "0.00–0.02 expected points lost",
  },
  good: {
    label: "Good",
    symbol: "✓",
    color: "#96af8b",
    bg: "rgba(150, 175, 139, 0.16)",
    desc: "0.02–0.05 expected points lost",
  },
  forced: {
    label: "Forced",
    symbol: "→",
    color: "#96af8b",
    bg: "rgba(150, 175, 139, 0.16)",
    desc: "Only legal move in the position",
  },
  interesting: {
    label: "Interesting",
    symbol: "!?",
    color: "#7961f2",
    bg: "rgba(121, 97, 242, 0.18)",
    desc: "Practical tricky or double-edged move",
  },
  book: {
    label: "Book",
    symbol: "📖",
    color: "#a88865",
    bg: "rgba(168, 136, 101, 0.18)",
    desc: "Established opening theory",
  },
  inaccuracy: {
    label: "Inaccuracy",
    symbol: "?!",
    color: "#f7c045",
    bg: "rgba(247, 192, 69, 0.18)",
    desc: "0.05–0.10 expected points lost",
  },
  mistake: {
    label: "Mistake",
    symbol: "?",
    color: "#e58f2a",
    bg: "rgba(229, 143, 42, 0.18)",
    desc: "0.10–0.20 expected points lost",
  },
  miss: {
    label: "Miss",
    symbol: "×",
    color: "#ca3431",
    bg: "rgba(202, 52, 49, 0.18)",
    desc: "Missed forced mate or tactical punishment",
  },
  blunder: {
    label: "Blunder",
    symbol: "??",
    color: "#ca3431",
    bg: "rgba(202, 52, 49, 0.20)",
    desc: "Over 0.20 expected points lost",
  },
};

export const SPECIAL_BADGE_CONFIG: Record<
  SpecialBadgeType,
  { label: string; symbol: string; color: string; desc: string }
> = {
  critical: {
    label: "Critical",
    symbol: "⚡",
    color: "#ad5b8c",
    desc: "Critical Moment",
  },
  free_piece: {
    label: "Free Piece",
    symbol: "🎁",
    color: "#ec6250",
    desc: "Free Piece",
  },
  fork: {
    label: "Fork",
    symbol: "⑃",
    color: "#96af8b",
    desc: "Tactical Fork / Branch",
  },
  winner: {
    label: "Winner",
    symbol: "👑",
    color: "#dbac16",
    desc: "Winner",
  },
  checkmate_dark: {
    label: "Checkmate",
    symbol: "#",
    color: "#312e2b",
    desc: "Checkmate",
  },
  checkmate_light: {
    label: "Checkmate",
    symbol: "#",
    color: "#f8f8f8",
    desc: "Checkmate",
  },
  draw_dark: {
    label: "Draw",
    symbol: "½",
    color: "#312e2b",
    desc: "Draw",
  },
  draw_light: {
    label: "Draw",
    symbol: "½",
    color: "#f8f8f8",
    desc: "Draw",
  },
  resign_dark: {
    label: "Resigned",
    symbol: "⚑",
    color: "#312e2b",
    desc: "Resigned",
  },
  resign_light: {
    label: "Resigned",
    symbol: "⚑",
    color: "#f8f8f8",
    desc: "Resigned",
  },
  timeout_dark: {
    label: "Timeout",
    symbol: "⏱",
    color: "#312e2b",
    desc: "Lost on time",
  },
  timeout_light: {
    label: "Timeout",
    symbol: "⏱",
    color: "#f8f8f8",
    desc: "Lost on time",
  },
};

export function formatEvalScore(cpWhite: number | null | undefined, mateWhite: number | null | undefined): string {
  if (typeof mateWhite === "number" && mateWhite !== 0) {
    return mateWhite > 0 ? `M${mateWhite}` : `-M${Math.abs(mateWhite)}`;
  }
  if (cpWhite === null || cpWhite === undefined) return "—";
  const p = cpWhite / 100;
  if (Math.abs(p) < 0.05) return "0.0";
  return `${p > 0 ? "+" : ""}${p.toFixed(1)}`;
}

export function formatClock(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "—";
  const total = Math.max(0, sec);
  const mins = Math.floor(total / 60);
  const rem = total - mins * 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const m = mins % 60;
    return `${hrs}:${String(m).padStart(2, "0")}:${String(Math.floor(rem)).padStart(2, "0")}`;
  }
  if (mins === 0 && rem < 10) {
    return `0:${rem.toFixed(1).padStart(4, "0")}`;
  }
  return `${mins}:${String(Math.floor(rem)).padStart(2, "0")}`;
}

export function parseUsernameInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const urlMatch = trimmed.match(/lichess\.org\/@\/([A-Za-z0-9_-]+)/i);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  return trimmed.replace(/^@/, "").split(/[/?#]/)[0].trim();
}

export function formatTimeControl(initial: number | null | undefined, inc: number | null | undefined): string {
  if (initial === null || initial === undefined) return "—";
  const i = inc ?? 0;
  if (initial < 60) {
    if (initial === 15) return `¼+${i}`;
    if (initial === 30) return `½+${i}`;
    if (initial === 45) return `¾+${i}`;
    return `${initial}s+${i}`;
  }
  return `${Math.round(initial / 60)}+${i}`;
}

export function formatRelativeDate(ts: number | null | undefined): string {
  if (!ts) return "—";
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 30) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function formatShortDate(ts: number): string {
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function speedLabel(speed: string): string {
  switch (speed) {
    case "ultraBullet":
      return "UltraBullet";
    case "bullet":
      return "Bullet";
    case "blitz":
      return "Blitz";
    case "rapid":
      return "Rapid";
    case "classical":
      return "Classical";
    default:
      return speed.charAt(0).toUpperCase() + speed.slice(1);
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case "mate":
      return "Checkmate";
    case "resign":
      return "Resigned";
    case "outoftime":
      return "Flagged (Time)";
    case "timeout":
      return "Timeout";
    case "stalemate":
      return "Stalemate";
    case "draw":
      return "Draw";
    default:
      return status;
  }
}

export function playTimeHours(seconds: number | undefined): string {
  if (!seconds) return "0h";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h`;
  }
  return `${hrs}h ${mins}m`;
}
