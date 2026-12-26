import type { MoveClassification, SpecialBadgeType } from "./types";

export const BADGE_CONFIG: Record<
  MoveClassification,
  { label: string; symbol: string; color: string; bg: string; desc: string }
> = {
  brilliant: {
    label: "Brilliant",
    symbol: "!!",
    color: "#21b698",
    bg: "rgba(33, 182, 152, 0.18)",
    desc: "Game-impacting piece sacrifice",
  },
  great: {
    label: "Great",
    symbol: "!",
    color: "#7392b7",
    bg: "rgba(115, 146, 183, 0.18)",
    desc: "Critical only-move or tactical resource",
  },
  best: {
    label: "Best",
    symbol: "★",
    color: "#81b64c",
    bg: "rgba(129, 182, 76, 0.18)",
    desc: "Top engine move",
  },
  excellent: {
    label: "Excellent",
    symbol: "👍",
    color: "#96bc4b",
    bg: "rgba(150, 188, 75, 0.16)",
    desc: "Nearly as strong as best",
  },
  good: {
    label: "Good",
    symbol: "✓",
    color: "#95af8a",
    bg: "rgba(149, 175, 138, 0.16)",
    desc: "Solid playable move",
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
    color: "#c99c72",
    bg: "rgba(201, 156, 114, 0.18)",
    desc: "Established opening theory",
  },
  inaccuracy: {
    label: "Inaccuracy",
    symbol: "?!",
    color: "#f5be41",
    bg: "rgba(245, 190, 65, 0.18)",
    desc: "Slightly imprecise move",
  },
  mistake: {
    label: "Mistake",
    symbol: "?",
    color: "#f0913c",
    bg: "rgba(240, 145, 60, 0.18)",
    desc: "Costly move that loses ground",
  },
  miss: {
    label: "Miss",
    symbol: "×",
    color: "#ef5b4c",
    bg: "rgba(239, 91, 76, 0.18)",
    desc: "Missed forced mate or tactical punishment",
  },
  blunder: {
    label: "Blunder",
    symbol: "??",
    color: "#ec402c",
    bg: "rgba(236, 64, 44, 0.20)",
    desc: "Severe game-changing error",
  },
};

export const SPECIAL_BADGE_CONFIG: Record<
  SpecialBadgeType,
  { label: string; symbol: string; color: string; desc: string }
> = {
  critical: {
    label: "Critical",
    symbol: "⚡",
    color: "#7961f2",
    desc: "Critical Moment",
  },
  free_piece: {
    label: "Free Piece",
    symbol: "🎁",
    color: "#ef5b4c",
    desc: "Free Piece",
  },
  fork: {
    label: "Fork",
    symbol: "⑃",
    color: "#186b73",
    desc: "Tactical Fork / Branch",
  },
  winner: {
    label: "Winner",
    symbol: "👑",
    color: "#f5be41",
    desc: "Winner",
  },
  checkmate_dark: {
    label: "Checkmate",
    symbol: "#",
    color: "#262522",
    desc: "Checkmate",
  },
  checkmate_light: {
    label: "Checkmate",
    symbol: "#",
    color: "#eae9e6",
    desc: "Checkmate",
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
