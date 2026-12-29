import type { GameStore, UserCacheData } from "../services/gameStore";
import {
  MOTIF_LABELS,
  computePuzzleMetrics,
  detectMotifsForPuzzle,
  isAlreadyHopeless,
  parseVariationLine,
} from "./patternDetector";
import type {
  AnalyzedGamePayload,
  FilterParams,
  GameAnalysisResult,
  GameRow,
  PatternEvent,
  PatternType,
  TradeEvent,
  TradeType,
} from "./types";

const START_FEN4 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

function fastFen4(fen: string): string {
  let spaces = 0;
  let idx = -1;
  while ((idx = fen.indexOf(" ", idx + 1)) !== -1) {
    spaces++;
    if (spaces === 4) return fen.slice(0, idx);
  }
  return fen;
}

function round1(n: number | null | undefined): number | null {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return null;
  return Math.round(Number(n) * 10) / 10;
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  let sum = 0;
  for (const n of nums) sum += n;
  return sum / nums.length;
}

export function formatClockPreset(initialSec: number | null | undefined, incSec: number | null | undefined): string {
  if (initialSec === null || initialSec === undefined) return "Unknown";
  const inc = incSec ?? 0;
  if (initialSec < 60) {
    if (initialSec === 15) return `¼+${inc}`;
    if (initialSec === 30) return `½+${inc}`;
    if (initialSec === 45) return `¾+${inc}`;
    return `${initialSec}s+${inc}`;
  }
  return `${Math.round(initialSec / 60)}+${inc}`;
}

export const PATTERN_META: Record<
  PatternType,
  { label: string; shortTip: string; category: "mistake" | "missed_pattern" }
> = {
  hanging_piece: {
    label: "Hanging Pieces",
    shortTip: "Before every move, run a 2-second blunder check: is anything left undefended or attacked by a cheaper piece?",
    category: "mistake",
  },
  missed_threat: {
    label: "Missed Opponent Threats",
    shortTip: "After your opponent moves, ask 'What did that change and what are they threatening?' before calculating your plan.",
    category: "mistake",
  },
  king_safety: {
    label: "King Safety Lapses",
    shortTip: "Avoid pushing pawns in front of your castled king without a concrete reason; castle early when lines open.",
    category: "mistake",
  },
  back_rank_vuln: {
    label: "Back-Rank Vulnerability",
    shortTip: "When heavy pieces remain on the board, create 'luft' (h3/h6 or g3/g6) before launching an attack.",
    category: "mistake",
  },
  time_trouble_blunder: {
    label: "Time-Trouble Blunders",
    shortTip: "Play simpler, forcing moves when below 10s (blitz) or 5s (bullet). Spend less time on move 1–8.",
    category: "mistake",
  },
  bad_trade_blunder: {
    label: "Damaging Piece Trades",
    shortTip: "Before taking, verify the recapture order and whether the trade helps your opponent's development or king attack.",
    category: "mistake",
  },
  greedy_pawn_grab: {
    label: "Greedy Pawn Grabs",
    shortTip: "Do not grab flank/poisoned pawns while your king is uncastled or your pieces are still on the back rank.",
    category: "mistake",
  },
  endgame_error: {
    label: "Endgame Errors",
    shortTip: "Activate your king immediately in the endgame, push passed pawns, and keep rooks active behind pawns.",
    category: "mistake",
  },
  missed_mate: {
    label: "Missed Checkmates",
    shortTip: "Always scan all checks first — even sacrificial ones — before settling for a quiet move.",
    category: "missed_pattern",
  },
  missed_fork: {
    label: "Missed Forks & Double Attacks",
    shortTip: "Look for loose pieces on the same color or knight-fork geometry with the enemy king/queen.",
    category: "missed_pattern",
  },
  missed_hanging_capture: {
    label: "Missed Free Captures",
    shortTip: "Scan all captures every turn; undefended pieces often appear right after an opponent's tactical oversight.",
    category: "missed_pattern",
  },
  missed_pin_skewer: {
    label: "Missed Pins & Skewers",
    shortTip: "Notice when the opponent's king, queen, or rook align on a file, rank, or diagonal.",
    category: "missed_pattern",
  },
  missed_discovered_attack: {
    label: "Missed Discovered Attacks",
    shortTip: "When your slider sits behind another piece facing a high-value target, check every tempo move of the blocking piece.",
    category: "missed_pattern",
  },
  missed_simplification: {
    label: "Missed Winning Simplifications",
    shortTip: "When up material, trade queens and active pieces to extinguish counterplay cleanly.",
    category: "missed_pattern",
  },
  missed_back_rank: {
    label: "Missed Back-Rank Tactics",
    shortTip: "Keep an eye on an unguarded 1st/8th rank whenever the opponent's king is boxed in by its own pawns.",
    category: "missed_pattern",
  },
  missed_promotion: {
    label: "Missed Pawn Promotions",
    shortTip: "In late middlegames and endgames, calculate pawn races and promotion tactics before passive defense.",
    category: "missed_pattern",
  },
};

export const LOSS_REASON_LABELS: Record<string, string> = {
  blunder_throw: "Single Blunder / Throw",
  tactical_collapse: "Tactical Collapse",
  time_flag: "Time Flag (Timeout)",
  time_trouble_blunder: "Time-Trouble Blunder",
  opening_disaster: "Opening Disaster",
  endgame_throw: "Endgame Throw",
  positional_squeeze: "Gradual Positional Outplay",
  bad_trade: "Damaging Piece Trade",
  other: "Other / Unanalyzed",
};

export const TRADE_LABELS: Record<TradeType, string> = {
  queen_trade: "Queen Trades",
  bishop_for_knight: "Bishop → Knight",
  knight_for_bishop: "Knight → Bishop",
  bishop_for_bishop: "Bishop Trades",
  knight_for_knight: "Knight Trades",
  rook_trade: "Rook Trades",
  exchange_sacrifice: "Exchange Sac / Loss",
  unequal_trade: "Unequal Trades",
  missed_simplification: "Missed Simplifications",
};

function matchesFilters(g: GameRow, filters: FilterParams): boolean {
  if (filters.speed && filters.speed !== "all" && g.speed !== filters.speed) return false;
  if (filters.color && filters.color !== "all" && g.user_color !== filters.color) return false;
  if (typeof filters.since === "number" && filters.since > 0 && g.created_at < filters.since) return false;
  if (typeof filters.until === "number" && filters.until > 0 && g.created_at > filters.until) return false;
  if (
    (!filters.since || filters.since <= 0) &&
    (!filters.until || filters.until <= 0) &&
    filters.days &&
    filters.days > 0
  ) {
    const cutoff = Date.now() - filters.days * 86400 * 1000;
    if (g.created_at < cutoff) return false;
  }
  return true;
}

function getFilteredResults(user: UserCacheData | null, filters: FilterParams): GameAnalysisResult[] {
  if (!user) return [];
  const out: GameAnalysisResult[] = [];
  for (const res of user.games.values()) {
    if (matchesFilters(res.game, filters)) {
      out.push(res);
    }
  }
  out.sort((a, b) => b.game.created_at - a.game.created_at);
  return out;
}

function downsampleRatingHistory(results: GameAnalysisResult[], maxPoints = 180) {
  const rated = results
    .filter((r) => r.game.user_rating !== null && r.game.rated === 1)
    .sort((a, b) => a.game.created_at - b.game.created_at);

  if (rated.length === 0) return [];

  // Bucket to latest game per (speed, UTC day)
  const byDaySpeed = new Map<string, GameRow>();
  for (const r of rated) {
    const dayKey = `${r.game.speed}|${Math.floor(r.game.created_at / 86_400_000)}`;
    byDaySpeed.set(dayKey, r.game);
  }
  const daily = Array.from(byDaySpeed.values()).sort((a, b) => a.created_at - b.created_at);

  let selected = daily;
  if (daily.length > maxPoints) {
    const bySpeed = new Map<string, GameRow[]>();
    for (const g of daily) {
      let arr = bySpeed.get(g.speed);
      if (!arr) {
        arr = [];
        bySpeed.set(g.speed, arr);
      }
      arr.push(g);
    }
    const perSpeedCap = Math.max(20, Math.floor(maxPoints / Math.max(1, bySpeed.size)));
    const keep: GameRow[] = [];
    for (const arr of bySpeed.values()) {
      if (arr.length <= perSpeedCap) {
        keep.push(...arr);
      } else {
        const step = (arr.length - 1) / (perSpeedCap - 1);
        const pickedIdx = new Set<number>();
        for (let i = 0; i < perSpeedCap; i++) {
          pickedIdx.add(Math.min(arr.length - 1, Math.round(i * step)));
        }
        pickedIdx.add(0);
        pickedIdx.add(arr.length - 1);
        for (const idx of Array.from(pickedIdx).sort((a, b) => a - b)) {
          keep.push(arr[idx]);
        }
      }
    }
    selected = keep.sort((a, b) => a.created_at - b.created_at);
  }

  return selected.map((g) => ({
    id: g.id,
    speed: g.speed,
    created_at: g.created_at,
    user_rating: g.user_rating!,
    user_rating_diff: g.user_rating_diff,
    result: g.result,
    opponent_name: g.opponent_name,
  }));
}

function toGameSummary(g: GameRow) {
  return {
    id: g.id,
    rated: g.rated,
    speed: g.speed,
    perf: g.perf,
    created_at: g.created_at,
    status: g.status,
    user_color: g.user_color,
    result: g.result,
    user_rating: g.user_rating,
    user_rating_diff: g.user_rating_diff,
    opponent_name: g.opponent_name,
    opponent_rating: g.opponent_rating,
    opening_eco: g.opening_eco,
    opening_name: g.opening_name,
    clock_initial: g.clock_initial,
    clock_increment: g.clock_increment,
    ply_count: g.ply_count,
    has_analysis: g.has_analysis,
    user_accuracy: g.user_accuracy,
    opponent_accuracy: g.opponent_accuracy,
    user_acpl: g.user_acpl,
    opening_accuracy: g.opening_accuracy,
    middlegame_accuracy: g.middlegame_accuracy,
    endgame_accuracy: g.endgame_accuracy,
    estimated_rating: g.estimated_rating,
    inaccuracies: g.inaccuracies,
    mistakes: g.mistakes,
    blunders: g.blunders,
    misses: g.misses,
    brilliants: g.brilliants,
    greats: g.greats,
    books: g.books,
    bests: g.bests,
    excellents: g.excellents,
    goods: g.goods,
    loss_reason: g.loss_reason,
    loss_phase: g.loss_phase,
    turning_point_ply: g.turning_point_ply,
    max_advantage_cp: g.max_advantage_cp,
    time_trouble_blunders: g.time_trouble_blunders,
  };
}

export async function getOverview(store: GameStore, username: string, filters: FilterParams) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  const filtered = getFilteredResults(user, filters);
  const games = filtered.map((r) => r.game);

  let wins = 0;
  let losses = 0;
  let draws = 0;
  let analyzedCount = 0;
  const accs: number[] = [];
  const acpls: number[] = [];
  const openAccs: number[] = [];
  const midAccs: number[] = [];
  const endAccs: number[] = [];
  let blunders = 0;
  let mistakes = 0;
  let inaccuracies = 0;
  let misses = 0;
  let brilliants = 0;
  let greats = 0;
  let books = 0;
  let bests = 0;
  let excellents = 0;
  let goods = 0;
  let timeTroubleBlunders = 0;
  let flagLosses = 0;

  const speedMap = new Map<
    string,
    {
      games: number;
      wins: number;
      losses: number;
      draws: number;
      accs: number[];
      acpls: number[];
      blunders: number;
      flags: number;
      latestRating: number | null;
      latestAt: number;
    }
  >();

  for (const g of games) {
    if (g.result === "win") wins++;
    else if (g.result === "loss") {
      losses++;
      if (g.status === "outoftime") flagLosses++;
    } else draws++;

    if (g.has_analysis >= 1) {
      analyzedCount++;
      if (g.user_accuracy !== null) accs.push(g.user_accuracy);
      if (g.user_acpl !== null) acpls.push(g.user_acpl);
      if (g.opening_accuracy !== null) openAccs.push(g.opening_accuracy);
      if (g.middlegame_accuracy !== null) midAccs.push(g.middlegame_accuracy);
      if (g.endgame_accuracy !== null) endAccs.push(g.endgame_accuracy);
      blunders += g.blunders;
      mistakes += g.mistakes;
      inaccuracies += g.inaccuracies;
      misses += g.misses;
      brilliants += g.brilliants;
      greats += g.greats;
      books += g.books;
      bests += g.bests;
      excellents += g.excellents;
      goods += g.goods;
      timeTroubleBlunders += g.time_trouble_blunders;
    }

    let sp = speedMap.get(g.speed);
    if (!sp) {
      sp = {
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        accs: [],
        acpls: [],
        blunders: 0,
        flags: 0,
        latestRating: null,
        latestAt: -1,
      };
      speedMap.set(g.speed, sp);
    }
    sp.games++;
    if (g.result === "win") sp.wins++;
    else if (g.result === "loss") {
      sp.losses++;
      if (g.status === "outoftime") sp.flags++;
    } else sp.draws++;
    if (g.has_analysis >= 1) {
      if (g.user_accuracy !== null) sp.accs.push(g.user_accuracy);
      if (g.user_acpl !== null) sp.acpls.push(g.user_acpl);
      sp.blunders += g.blunders;
    }
    if (g.user_rating !== null && g.created_at > sp.latestAt) {
      sp.latestAt = g.created_at;
      sp.latestRating = g.user_rating;
    }
  }

  const bySpeed = Array.from(speedMap.entries())
    .sort((a, b) => b[1].games - a[1].games)
    .map(([speed, sp]) => ({
      speed,
      games: sp.games,
      wins: sp.wins,
      losses: sp.losses,
      draws: sp.draws,
      winRate: pct(sp.wins, sp.games),
      currentRating: sp.latestRating,
      avgAccuracy: round1(avg(sp.accs)),
      avgAcpl: round1(avg(sp.acpls)),
      blunders: sp.blunders,
      flags: sp.flags,
    }));

  // Insights
  const insights: Array<{
    id: string;
    title: string;
    stat: string;
    description: string;
    href: string;
    tone: "danger" | "warning" | "info" | "success";
  }> = [];

  // Top mistake pattern
  const mistakeCounts = new Map<PatternType, number>();
  for (const r of filtered) {
    for (const p of r.patternEvents) {
      if (p.category === "mistake") {
        mistakeCounts.set(p.pattern_type, (mistakeCounts.get(p.pattern_type) ?? 0) + 1);
      }
    }
  }
  const topMistake = Array.from(mistakeCounts.entries()).sort((a, b) => b[1] - a[1])[0];
  if (topMistake && topMistake[1] >= 2) {
    const meta = PATTERN_META[topMistake[0]];
    insights.push({
      id: "top_mistake",
      title: `Top Recurring Leak: ${meta?.label ?? topMistake[0]}`,
      stat: `${topMistake[1]} times`,
      description: meta?.shortTip ?? "Review these positions in the Patterns tab.",
      href: `/patterns?type=${topMistake[0]}`,
      tone: "danger",
    });
  }

  // Flag rate
  if (losses >= 5 && flagLosses > 0) {
    const flagRate = pct(flagLosses, losses);
    if (flagRate >= 15) {
      insights.push({
        id: "flag_rate",
        title: "Time-Management Pressure",
        stat: `${flagRate}% of losses`,
        description: `${flagLosses} of your ${losses} losses ended on time. Play faster in moves 1–10 and simplify when ahead.`,
        href: "/losses?reason=time_flag",
        tone: "warning",
      });
    }
  }

  // Weakest phase
  const phases = [
    { name: "Opening", val: round1(avg(openAccs)) },
    { name: "Middlegame", val: round1(avg(midAccs)) },
    { name: "Endgame", val: round1(avg(endAccs)) },
  ].filter((p): p is { name: string; val: number } => p.val !== null);
  if (phases.length >= 2) {
    phases.sort((a, b) => a.val - b.val);
    const weakest = phases[0];
    const strongest = phases[phases.length - 1];
    if (strongest.val - weakest.val >= 4) {
      insights.push({
        id: "weakest_phase",
        title: `Focus Area: ${weakest.name} Accuracy`,
        stat: `${weakest.val}% avg`,
        description: `Your ${weakest.name.toLowerCase()} (${weakest.val}%) trails your ${strongest.name.toLowerCase()} (${strongest.val}%).`,
        href: weakest.name === "Opening" ? "/openings" : "/losses",
        tone: "info",
      });
    }
  }

  // Strongest speed
  const eligibleSpeeds = bySpeed.filter((s) => s.games >= 3).sort((a, b) => b.winRate - a.winRate);
  if (eligibleSpeeds.length > 0 && insights.length < 4) {
    const bestSp = eligibleSpeeds[0];
    insights.push({
      id: "best_speed",
      title: `Strongest Time Control: ${bestSp.speed}`,
      stat: `${bestSp.winRate}% win rate`,
      description: `${bestSp.wins}W–${bestSp.losses}L–${bestSp.draws}D across ${bestSp.games} games.`,
      href: `/reports?speed=${bestSp.speed}`,
      tone: "success",
    });
  }

  const profile = user?.profile ?? null;
  const slimProfile = profile
    ? {
        id: String(profile.id ?? lower),
        username: String(profile.username ?? user?.username ?? username),
        flair: profile.flair as string | undefined,
        createdAt: profile.createdAt as number | undefined,
        seenAt: profile.seenAt as number | undefined,
        url: profile.url as string | undefined,
        profile: profile.profile as { flag?: string; location?: string; bio?: string } | undefined,
        playTime: profile.playTime as { total?: number; tv?: number } | undefined,
        perfs: profile.perfs as Record<string, { games: number; rating: number; rd: number; prog: number; prov?: boolean }> | undefined,
        count: profile.count as { all: number; rated: number; win: number; loss: number; draw: number } | undefined,
      }
    : null;

  return {
    username: user?.username ?? username,
    totalSyncedGames: user?.games.size ?? 0,
    lastSyncedAt: user?.lastSyncedAt ?? null,
    fullAnalyzed: user?.fullAnalyzed ?? false,
    hasMoreOnLichess: user?.hasMoreOnLichess ?? true,
    profile: slimProfile,
    perfs: user?.perfs ?? {},
    summary: {
      total: games.length,
      wins,
      losses,
      draws,
      winRate: pct(wins, games.length),
      analyzedCount,
      avgAccuracy: round1(avg(accs)),
      avgAcpl: round1(avg(acpls)),
      avgOpeningAcc: round1(avg(openAccs)),
      avgMiddlegameAcc: round1(avg(midAccs)),
      avgEndgameAcc: round1(avg(endAccs)),
      blunders,
      mistakes,
      inaccuracies,
      misses,
      brilliants,
      greats,
      books,
      bests,
      excellents,
      goods,
      timeTroubleBlunders,
    },
    bySpeed,
    ratingHistory: downsampleRatingHistory(filtered, 180),
    insights: insights.slice(0, 4),
    recentGames: games.slice(0, 12).map(toGameSummary),
  };
}

export async function getTimeControlReports(store: GameStore, username: string, filters: FilterParams) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  const filtered = getFilteredResults(user, filters);
  const games = filtered.map((r) => r.game);
  const perfs = (user?.perfs ?? {}) as Record<string, { percentile?: number; rank?: number }>;

  const speedBuckets = new Map<string, GameRow[]>();
  const presetMap = new Map<
    string,
    { games: number; wins: number; losses: number; draws: number; flags: number; ttBlunders: number }
  >();
  const termMap = new Map<string, { wins: number; losses: number; draws: number; total: number }>();
  const hourMap = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    winRate: 0,
  }));

  const colorStats = {
    white: { games: 0, wins: 0, losses: 0, draws: 0, accs: [] as number[] },
    black: { games: 0, wins: 0, losses: 0, draws: 0, accs: [] as number[] },
  };

  for (const g of games) {
    let spArr = speedBuckets.get(g.speed);
    if (!spArr) {
      spArr = [];
      speedBuckets.set(g.speed, spArr);
    }
    spArr.push(g);

    const cs = g.user_color === "white" ? colorStats.white : colorStats.black;
    cs.games++;
    if (g.result === "win") cs.wins++;
    else if (g.result === "loss") cs.losses++;
    else cs.draws++;
    if (g.has_analysis >= 1 && g.user_accuracy !== null) cs.accs.push(g.user_accuracy);

    const t = termMap.get(g.status) ?? { wins: 0, losses: 0, draws: 0, total: 0 };
    t.total++;
    if (g.result === "win") t.wins++;
    else if (g.result === "loss") t.losses++;
    else t.draws++;
    termMap.set(g.status, t);

    const preset = formatClockPreset(g.clock_initial, g.clock_increment);
    const pr = presetMap.get(preset) ?? { games: 0, wins: 0, losses: 0, draws: 0, flags: 0, ttBlunders: 0 };
    pr.games++;
    if (g.result === "win") pr.wins++;
    else if (g.result === "loss") {
      pr.losses++;
      if (g.status === "outoftime") pr.flags++;
    } else pr.draws++;
    pr.ttBlunders += g.time_trouble_blunders;
    presetMap.set(preset, pr);

    const hr = new Date(g.created_at).getUTCHours();
    const hb = hourMap[hr];
    if (hb) {
      hb.games++;
      if (g.result === "win") hb.wins++;
      else if (g.result === "loss") hb.losses++;
      else hb.draws++;
    }
  }

  for (const hb of hourMap) {
    hb.winRate = pct(hb.wins, hb.games);
  }

  const comparison = Array.from(speedBuckets.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([speed, arr]) => {
      let wins = 0;
      let losses = 0;
      let draws = 0;
      let analyzedCount = 0;
      let blunders = 0;
      let mistakes = 0;
      let ttBlunders = 0;
      let flaggedLosses = 0;
      let flaggedWins = 0;
      let matedLosses = 0;
      let resignedLosses = 0;
      const accs: number[] = [];
      const acpls: number[] = [];
      const openAccs: number[] = [];
      const midAccs: number[] = [];
      const endAccs: number[] = [];
      let peakGame: { id: string; user_rating: number; created_at: number } | null = null;
      let lowGame: { id: string; user_rating: number; created_at: number } | null = null;

      for (const g of arr) {
        if (g.result === "win") {
          wins++;
          if (g.status === "outoftime") flaggedWins++;
        } else if (g.result === "loss") {
          losses++;
          if (g.status === "outoftime") flaggedLosses++;
          else if (g.status === "mate") matedLosses++;
          else if (g.status === "resign") resignedLosses++;
        } else {
          draws++;
        }
        if (g.has_analysis >= 1) {
          analyzedCount++;
          if (g.user_accuracy !== null) accs.push(g.user_accuracy);
          if (g.user_acpl !== null) acpls.push(g.user_acpl);
          if (g.opening_accuracy !== null) openAccs.push(g.opening_accuracy);
          if (g.middlegame_accuracy !== null) midAccs.push(g.middlegame_accuracy);
          if (g.endgame_accuracy !== null) endAccs.push(g.endgame_accuracy);
          blunders += g.blunders;
          mistakes += g.mistakes;
          ttBlunders += g.time_trouble_blunders;
        }
        if (g.user_rating !== null && g.rated === 1) {
          if (!peakGame || g.user_rating > peakGame.user_rating) {
            peakGame = { id: g.id, user_rating: g.user_rating, created_at: g.created_at };
          }
          if (!lowGame || g.user_rating < lowGame.user_rating) {
            lowGame = { id: g.id, user_rating: g.user_rating, created_at: g.created_at };
          }
        }
      }

      const perfMeta = perfs[speed];
      return {
        speed,
        games: arr.length,
        wins,
        losses,
        draws,
        winRate: pct(wins, arr.length),
        analyzedCount,
        avgAccuracy: round1(avg(accs)),
        avgAcpl: round1(avg(acpls)),
        openingAcc: round1(avg(openAccs)),
        middlegameAcc: round1(avg(midAccs)),
        endgameAcc: round1(avg(endAccs)),
        blundersPerGame: analyzedCount > 0 ? round1(blunders / analyzedCount) : null,
        mistakesPerGame: analyzedCount > 0 ? round1(mistakes / analyzedCount) : null,
        timeTroubleBlunders: ttBlunders,
        flaggedLosses,
        flagLossRate: pct(flaggedLosses, losses),
        flaggedWins,
        matedLosses,
        resignedLosses,
        peakGame,
        lowGame,
        percentile: typeof perfMeta?.percentile === "number" ? round1(perfMeta.percentile) : null,
        rank: typeof perfMeta?.rank === "number" ? perfMeta.rank : null,
      };
    });

  // Tilt & streaks (chronological, 30m session boundary)
  const SESSION_GAP_MS = 30 * 60 * 1000;
  const chrono = [...games].sort((a, b) => a.created_at - b.created_at);
  let curWin = 0;
  let curLoss = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let afterWinGames = 0;
  let afterWinWins = 0;
  let afterLossGames = 0;
  let afterLossWins = 0;
  const tiltBuckets = {
    afterWin: { games: 0, wins: 0, accs: [] as number[] },
    after1Loss: { games: 0, wins: 0, accs: [] as number[] },
    after2PlusLoss: { games: 0, wins: 0, accs: [] as number[] },
  };
  const afterLossAccs: number[] = [];

  const fatigueDefs = [
    { key: "g1", label: "Game 1", match: (n: number) => n === 1 },
    { key: "g2", label: "Game 2", match: (n: number) => n === 2 },
    { key: "g3", label: "Game 3", match: (n: number) => n === 3 },
    { key: "g4", label: "Game 4", match: (n: number) => n === 4 },
    { key: "g5_6", label: "Game 5–6", match: (n: number) => n >= 5 && n <= 6 },
    { key: "g7p", label: "Game 7+", match: (n: number) => n >= 7 },
  ];
  const fatigueBuckets = fatigueDefs.map((d) => ({
    ...d,
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    accs: [] as number[],
    blunders: 0,
    analyzed: 0,
  }));

  let prevResult: string | null = null;
  let prevLossRun = 0;
  let prevGameAt: number | null = null;
  let sessionGameNum = 0;
  let totalSessions = 0;
  const sessionLengths: number[] = [];

  for (const g of chrono) {
    const isNewSession = prevGameAt === null || g.created_at - prevGameAt > SESSION_GAP_MS;
    if (isNewSession) {
      if (sessionGameNum > 0) sessionLengths.push(sessionGameNum);
      totalSessions++;
      sessionGameNum = 1;
      // Only carry tilt transitions within the same session
      prevResult = null;
      prevLossRun = 0;
    } else {
      sessionGameNum++;
    }
    prevGameAt = g.created_at;

    const fBucket = fatigueBuckets.find((b) => b.match(sessionGameNum))!;
    fBucket.games++;
    if (g.result === "win") fBucket.wins++;
    else if (g.result === "loss") fBucket.losses++;
    else fBucket.draws++;
    if (g.has_analysis >= 1) {
      fBucket.analyzed++;
      fBucket.blunders += g.blunders;
      if (g.user_accuracy !== null) fBucket.accs.push(g.user_accuracy);
    }

    if (prevResult === "win") {
      afterWinGames++;
      tiltBuckets.afterWin.games++;
      if (g.has_analysis >= 1 && g.user_accuracy !== null) {
        tiltBuckets.afterWin.accs.push(g.user_accuracy);
      }
      if (g.result === "win") {
        afterWinWins++;
        tiltBuckets.afterWin.wins++;
      }
    } else if (prevResult === "loss") {
      afterLossGames++;
      if (g.has_analysis >= 1 && g.user_accuracy !== null) {
        afterLossAccs.push(g.user_accuracy);
      }
      if (g.result === "win") afterLossWins++;
      if (prevLossRun >= 2) {
        tiltBuckets.after2PlusLoss.games++;
        if (g.has_analysis >= 1 && g.user_accuracy !== null) {
          tiltBuckets.after2PlusLoss.accs.push(g.user_accuracy);
        }
        if (g.result === "win") tiltBuckets.after2PlusLoss.wins++;
      } else {
        tiltBuckets.after1Loss.games++;
        if (g.has_analysis >= 1 && g.user_accuracy !== null) {
          tiltBuckets.after1Loss.accs.push(g.user_accuracy);
        }
        if (g.result === "win") tiltBuckets.after1Loss.wins++;
      }
    }

    if (g.result === "win") {
      curWin++;
      curLoss = 0;
      if (curWin > maxWinStreak) maxWinStreak = curWin;
      prevLossRun = 0;
    } else if (g.result === "loss") {
      curLoss++;
      curWin = 0;
      if (curLoss > maxLossStreak) maxLossStreak = curLoss;
      prevLossRun = curLoss;
    } else {
      curWin = 0;
      curLoss = 0;
      prevLossRun = 0;
    }
    prevResult = g.result;
  }
  if (sessionGameNum > 0) sessionLengths.push(sessionGameNum);

  const afterWinWinRate = pct(afterWinWins, afterWinGames);
  const afterLossWinRate = pct(afterLossWins, afterLossGames);
  const tiltDropDelta =
    afterWinGames >= 3 && afterLossGames >= 3 ? round1(afterWinWinRate - afterLossWinRate) ?? 0 : 0;
  const afterWinAvgAcc = round1(avg(tiltBuckets.afterWin.accs));
  const afterLossAvgAcc = round1(avg(afterLossAccs));
  const after2PlusLossAvgAcc = round1(avg(tiltBuckets.after2PlusLoss.accs));
  const accuracyTiltDelta =
    afterWinAvgAcc !== null && afterLossAvgAcc !== null
      ? round1(afterWinAvgAcc - afterLossAvgAcc)
      : null;

  let tiltSeverity: "none" | "mild" | "moderate" | "severe" = "none";
  if (afterLossGames >= 5) {
    if (tiltDropDelta >= 15 || (accuracyTiltDelta !== null && accuracyTiltDelta >= 5)) {
      tiltSeverity = "severe";
    } else if (tiltDropDelta >= 9 || (accuracyTiltDelta !== null && accuracyTiltDelta >= 3)) {
      tiltSeverity = "moderate";
    } else if (tiltDropDelta >= 5 || (accuracyTiltDelta !== null && accuracyTiltDelta >= 1.8)) {
      tiltSeverity = "mild";
    }
  }

  const sessionFatigue = fatigueBuckets.map((b) => ({
    key: b.key,
    label: b.label,
    games: b.games,
    wins: b.wins,
    draws: b.draws,
    losses: b.losses,
    winRate: pct(b.wins, b.games),
    avgAccuracy: round1(avg(b.accs)),
    blunderRate: b.analyzed > 0 ? round1(b.blunders / b.analyzed) : null,
  }));

  const earlyGames = fatigueBuckets[0].games + fatigueBuckets[1].games;
  const earlyWinRate = earlyGames >= 5 ? pct(fatigueBuckets[0].wins + fatigueBuckets[1].wins, earlyGames) : null;
  const earlyAcc = earlyGames >= 5 ? avg([...fatigueBuckets[0].accs, ...fatigueBuckets[1].accs]) : null;
  let fatigueCliffGame: string | null = null;
  if (earlyWinRate !== null) {
    for (let i = 2; i < sessionFatigue.length; i++) {
      const b = sessionFatigue[i];
      if (b.games < 5) continue;
      const wrDrop = earlyWinRate - b.winRate;
      const accDrop = earlyAcc !== null && b.avgAccuracy !== null ? earlyAcc - b.avgAccuracy : 0;
      if (wrDrop >= 7 || accDrop >= 3) {
        fatigueCliffGame = b.label;
        break;
      }
    }
  }

  // Rolling Form / EWMA Accuracy & Win Score Trend
  const ewmaAlpha = 0.2;
  const analyzedChrono = chrono.filter((g) => g.has_analysis >= 1 && g.user_accuracy !== null);
  let ewmaAcc: number | null = null;
  let ewmaScore: number | null = null;
  const formSeriesAll: Array<{
    index: number;
    gameId: string;
    created_at: number;
    speed: string;
    accuracy: number;
    ewmaAccuracy: number;
    ewmaWinRate: number;
    result: string;
  }> = [];

  for (let i = 0; i < analyzedChrono.length; i++) {
    const g = analyzedChrono[i];
    const acc = g.user_accuracy!;
    const score = g.result === "win" ? 100 : g.result === "draw" ? 50 : 0;
    ewmaAcc = ewmaAcc === null ? acc : ewmaAlpha * acc + (1 - ewmaAlpha) * ewmaAcc;
    ewmaScore = ewmaScore === null ? score : ewmaAlpha * score + (1 - ewmaAlpha) * ewmaScore;
    formSeriesAll.push({
      index: i + 1,
      gameId: g.id,
      created_at: g.created_at,
      speed: g.speed,
      accuracy: round1(acc) ?? acc,
      ewmaAccuracy: round1(ewmaAcc) ?? ewmaAcc,
      ewmaWinRate: round1(ewmaScore) ?? ewmaScore,
      result: g.result,
    });
  }

  const baselineAcc = round1(avg(analyzedChrono.map((g) => g.user_accuracy!)));
  const currentEwmaAcc = ewmaAcc !== null ? round1(ewmaAcc) : null;
  const currentEwmaWinRate = ewmaScore !== null ? round1(ewmaScore) : null;
  const formDeltaAcc =
    currentEwmaAcc !== null && baselineAcc !== null ? round1(currentEwmaAcc - baselineAcc) : null;
  let trendLabel: "hot" | "steady" | "cooling" | "slumping" = "steady";
  if (formDeltaAcc !== null) {
    if (formDeltaAcc >= 2.5) trendLabel = "hot";
    else if (formDeltaAcc <= -5.5) trendLabel = "slumping";
    else if (formDeltaAcc <= -2.5) trendLabel = "cooling";
  }

  // Rating-Adjusted Opponent Difficulty Buckets (Elo expected score)
  const oppDefs = [
    { key: "much_lower", label: "Much Lower (<-100)", match: (d: number) => d < -100 },
    { key: "lower", label: "Lower (-100 to -25)", match: (d: number) => d >= -100 && d < -25 },
    { key: "equal", label: "Equal (±25)", match: (d: number) => d >= -25 && d <= 25 },
    { key: "higher", label: "Higher (+25 to +100)", match: (d: number) => d > 25 && d <= 100 },
    { key: "much_higher", label: "Much Higher (>+100)", match: (d: number) => d > 100 },
  ];
  const oppBucketsRaw = oppDefs.map((d) => ({
    ...d,
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    expectedSum: 0,
    diffSum: 0,
    accs: [] as number[],
  }));

  for (const g of games) {
    if (g.user_rating === null || g.opponent_rating === null) continue;
    const diff = g.opponent_rating - g.user_rating;
    const expected = 1 / (1 + Math.pow(10, diff / 400));
    const ob = oppBucketsRaw.find((b) => b.match(diff))!;
    ob.games++;
    ob.expectedSum += expected;
    ob.diffSum += diff;
    if (g.result === "win") ob.wins++;
    else if (g.result === "loss") ob.losses++;
    else ob.draws++;
    if (g.has_analysis >= 1 && g.user_accuracy !== null) ob.accs.push(g.user_accuracy);
  }

  const opponentBuckets = oppBucketsRaw.map((b) => {
    const scorePct = b.games > 0 ? round1(((b.wins + b.draws * 0.5) / b.games) * 100) ?? 0 : 0;
    const expectedScorePct = b.games > 0 ? round1((b.expectedSum / b.games) * 100) ?? 0 : 0;
    return {
      key: b.key,
      label: b.label,
      games: b.games,
      wins: b.wins,
      draws: b.draws,
      losses: b.losses,
      winRate: pct(b.wins, b.games),
      scorePct,
      expectedScorePct,
      performanceDeltaPct: b.games > 0 ? round1(scorePct - expectedScorePct) ?? 0 : 0,
      avgAccuracy: round1(avg(b.accs)),
      avgRatingDiff: b.games > 0 ? Math.round(b.diffSum / b.games) : 0,
    };
  });

  // Phase Consistency & Advantage Conversion
  const phaseStats = (["opening", "middlegame", "endgame"] as const).map((phase) => {
    const vals: number[] = [];
    for (const g of games) {
      if (g.has_analysis < 1) continue;
      const v =
        phase === "opening"
          ? g.opening_accuracy
          : phase === "middlegame"
            ? g.middlegame_accuracy
            : g.endgame_accuracy;
      if (v !== null) vals.push(v);
    }
    const mean = avg(vals);
    let stdDev: number | null = null;
    if (mean !== null && vals.length >= 2) {
      let variance = 0;
      for (const v of vals) variance += (v - mean) * (v - mean);
      stdDev = Math.sqrt(variance / vals.length);
    }
    const lowCount = vals.filter((v) => v < 70).length;
    const strongCount = vals.filter((v) => v >= 85).length;
    return {
      phase,
      games: vals.length,
      avgAccuracy: round1(mean),
      stdDev: round1(stdDev),
      consistencyScore:
        stdDev !== null ? Math.max(0, Math.min(100, Math.round(100 - stdDev * 2.5))) : null,
      lowAccRate: pct(lowCount, vals.length),
      strongAccRate: pct(strongCount, vals.length),
    };
  });

  let advTotal = 0;
  let advConverted = 0;
  let advDrawn = 0;
  let advThrown = 0;
  let blunderFreeGames = 0;
  let blunderFreeWins = 0;
  let withBlunderGames = 0;
  let withBlunderWins = 0;

  for (const g of games) {
    if (g.max_advantage_cp !== null && g.max_advantage_cp >= 200) {
      advTotal++;
      if (g.result === "win") advConverted++;
      else if (g.result === "draw") advDrawn++;
      else advThrown++;
    }
    if (g.has_analysis >= 1) {
      if (g.blunders === 0) {
        blunderFreeGames++;
        if (g.result === "win") blunderFreeWins++;
      } else {
        withBlunderGames++;
        if (g.result === "win") withBlunderWins++;
      }
    }
  }

  const conversion = {
    winningPositions: advTotal,
    converted: advConverted,
    drawn: advDrawn,
    thrown: advThrown,
    conversionRate: pct(advConverted, advTotal),
    blunderFreeGames,
    blunderFreeRate: pct(blunderFreeGames, blunderFreeGames + withBlunderGames),
    blunderFreeWinRate: pct(blunderFreeWins, blunderFreeGames),
    withBlunderWinRate: pct(withBlunderWins, withBlunderGames),
  };

  // Actionable Coaching Takeaways
  const takeaways: Array<{
    id: string;
    category: string;
    tone: "danger" | "warning" | "info" | "success";
    title: string;
    stat: string;
    action: string;
  }> = [];

  if (tiltSeverity === "severe" || tiltSeverity === "moderate") {
    takeaways.push({
      id: "tilt_drop",
      category: "Tilt",
      tone: tiltSeverity === "severe" ? "danger" : "warning",
      title: "Post-Loss Tilt Detected",
      stat: `-${tiltDropDelta.toFixed(1)}% WR`,
      action: `Win rate falls from ${afterWinWinRate}% after a win to ${afterLossWinRate}% after a loss${accuracyTiltDelta !== null && accuracyTiltDelta > 0 ? ` (${accuracyTiltDelta.toFixed(1)}% lower accuracy)` : ""}. Take a 5-minute reset after 2 consecutive losses.`,
    });
  }

  if (fatigueCliffGame) {
    const cliff = sessionFatigue.find((b) => b.label === fatigueCliffGame);
    if (cliff) {
      takeaways.push({
        id: "session_fatigue",
        category: "Stamina",
        tone: "warning",
        title: `Session Fatigue Starts at ${cliff.label}`,
        stat: `${cliff.winRate}% WR`,
        action: `Your sharpest play is in Games 1–2 (${earlyWinRate ?? 0}% WR). Consider capping rated sessions before ${cliff.label} or switching to unrated puzzles.`,
      });
    }
  }

  if (formDeltaAcc !== null && currentEwmaAcc !== null && analyzedChrono.length >= 6) {
    if (trendLabel === "hot") {
      takeaways.push({
        id: "ewma_form",
        category: "Form",
        tone: "success",
        title: "Strong Recent Accuracy Form",
        stat: `+${formDeltaAcc.toFixed(1)}%`,
        action: `EWMA accuracy (${currentEwmaAcc}%) is running ahead of your ${baselineAcc}% baseline. Keep playing your current time controls and openings.`,
      });
    } else if (trendLabel === "slumping" || trendLabel === "cooling") {
      takeaways.push({
        id: "ewma_form",
        category: "Form",
        tone: trendLabel === "slumping" ? "danger" : "warning",
        title: trendLabel === "slumping" ? "Accuracy Slump" : "Cooling Form",
        stat: `${formDeltaAcc.toFixed(1)}%`,
        action: `EWMA accuracy (${currentEwmaAcc}%) trails your ${baselineAcc}% baseline. Warm up with 5–10 tactics puzzles before starting rated games.`,
      });
    }
  }

  if (advTotal >= 5 && conversion.conversionRate < 65) {
    takeaways.push({
      id: "conversion",
      category: "Conversion",
      tone: conversion.conversionRate < 50 ? "danger" : "warning",
      title: "Winning Positions Slipping Away",
      stat: `${conversion.conversionRate}% converted`,
      action: `You converted ${advConverted} of ${advTotal} +2.0 positions (${advThrown} losses). Slow down when ahead and prioritize trades into winning endgames.`,
    });
  }

  const validPhases = phaseStats.filter((p) => p.games >= 3 && p.avgAccuracy !== null);
  if (validPhases.length >= 2) {
    const weakestPhase = [...validPhases].sort((a, b) => (a.avgAccuracy ?? 100) - (b.avgAccuracy ?? 100))[0];
    const strongestPhase = [...validPhases].sort((a, b) => (b.avgAccuracy ?? 0) - (a.avgAccuracy ?? 0))[0];
    if ((strongestPhase.avgAccuracy ?? 0) - (weakestPhase.avgAccuracy ?? 0) >= 3.5) {
      takeaways.push({
        id: "phase_gap",
        category: "Phase",
        tone: "info",
        title: `${weakestPhase.phase[0].toUpperCase()}${weakestPhase.phase.slice(1)} Is Your Biggest Lever`,
        stat: `${weakestPhase.avgAccuracy}% avg`,
        action: `Trails your ${strongestPhase.phase} (${strongestPhase.avgAccuracy}%). Consistency score: ${weakestPhase.consistencyScore ?? "—"}/100 with ${weakestPhase.lowAccRate}% games below 70%.`,
      });
    }
  }

  const lowerBucket = opponentBuckets.find((b) => b.key === "lower" || b.key === "much_lower");
  const eligibleLower = opponentBuckets.filter((b) => (b.key === "lower" || b.key === "much_lower") && b.games >= 5);
  if (eligibleLower.some((b) => b.performanceDeltaPct <= -6)) {
    const worst = [...eligibleLower].sort((a, b) => a.performanceDeltaPct - b.performanceDeltaPct)[0];
    takeaways.push({
      id: "opp_underperf",
      category: "Matchup",
      tone: "warning",
      title: `Underperforming vs ${worst.label}`,
      stat: `${worst.performanceDeltaPct}% vs Elo`,
      action: `Scoring ${worst.scorePct}% vs ${worst.expectedScorePct}% expected against lower-rated opponents. Avoid forcing speculative traps when playing down.`,
    });
  } else if (lowerBucket) {
    const bestHigher = opponentBuckets
      .filter((b) => (b.key === "higher" || b.key === "much_higher") && b.games >= 5 && b.performanceDeltaPct >= 6)
      .sort((a, b) => b.performanceDeltaPct - a.performanceDeltaPct)[0];
    if (bestHigher) {
      takeaways.push({
        id: "opp_overperf",
        category: "Matchup",
        tone: "success",
        title: `Giant-Killer vs ${bestHigher.label}`,
        stat: `+${bestHigher.performanceDeltaPct}% vs Elo`,
        action: `Scoring ${bestHigher.scorePct}% against ${bestHigher.expectedScorePct}% expected when playing up. Trust that calculation against peers too.`,
      });
    }
  }

  const colorGap = pct(colorStats.white.wins, colorStats.white.games) - pct(colorStats.black.wins, colorStats.black.games);
  if (colorStats.white.games >= 8 && colorStats.black.games >= 8 && Math.abs(colorGap) >= 10) {
    const weaker = colorGap > 0 ? "Black" : "White";
    takeaways.push({
      id: "color_gap",
      category: "Repertoire",
      tone: "info",
      title: `${weaker} Repertoire Trails by ${Math.abs(colorGap).toFixed(1)}%`,
      stat: `${weaker} focus`,
      action: `Review your most common ${weaker.toLowerCase()} opening leaks on the Openings page to narrow the gap.`,
    });
  }

  return {
    comparison,
    ratingHistory: downsampleRatingHistory(filtered, 180),
    colorSplit: {
      white: {
        games: colorStats.white.games,
        wins: colorStats.white.wins,
        losses: colorStats.white.losses,
        draws: colorStats.white.draws,
        winRate: pct(colorStats.white.wins, colorStats.white.games),
        avgAccuracy: round1(avg(colorStats.white.accs)),
      },
      black: {
        games: colorStats.black.games,
        wins: colorStats.black.wins,
        losses: colorStats.black.losses,
        draws: colorStats.black.draws,
        winRate: pct(colorStats.black.wins, colorStats.black.games),
        avgAccuracy: round1(avg(colorStats.black.accs)),
      },
    },
    terminations: Array.from(termMap.entries())
      .map(([status, v]) => ({ status, ...v }))
      .sort((a, b) => b.total - a.total),
    timePresets: Array.from(presetMap.entries())
      .map(([label, v]) => ({
        label,
        games: v.games,
        wins: v.wins,
        losses: v.losses,
        draws: v.draws,
        winRate: pct(v.wins, v.games),
        flags: v.flags,
        flagLossRate: pct(v.flags, v.losses),
        ttBlunders: v.ttBlunders,
      }))
      .sort((a, b) => b.games - a.games)
      .slice(0, 12),
    tilt: {
      maxWinStreak,
      maxLossStreak,
      afterWinWinRate,
      afterLossWinRate,
      afterWinGames,
      afterLossGames,
      tiltDropDelta,
      afterWinAvgAcc,
      afterLossAvgAcc,
      after2PlusLossAvgAcc,
      accuracyTiltDelta,
      tiltSeverity,
      sessionGapMin: 30,
      totalSessions,
      avgSessionLength: round1(avg(sessionLengths)),
      fatigueCliffGame,
      sessionFatigue,
      buckets: [
        { label: "After a Win", games: tiltBuckets.afterWin.games, winRate: pct(tiltBuckets.afterWin.wins, tiltBuckets.afterWin.games) },
        { label: "After 1 Loss", games: tiltBuckets.after1Loss.games, winRate: pct(tiltBuckets.after1Loss.wins, tiltBuckets.after1Loss.games) },
        { label: "After 2+ Losses", games: tiltBuckets.after2PlusLoss.games, winRate: pct(tiltBuckets.after2PlusLoss.wins, tiltBuckets.after2PlusLoss.games) },
      ],
    },
    form: {
      currentEwmaAcc,
      baselineAcc,
      formDeltaAcc,
      currentEwmaWinRate,
      trendLabel,
      analyzedCount: analyzedChrono.length,
      series: formSeriesAll.slice(-40),
    },
    opponentBuckets,
    phaseAnalysis: phaseStats,
    conversion,
    takeaways: takeaways.slice(0, 6),
    hourly: hourMap,
  };
}

export async function getLossesReport(
  store: GameStore,
  username: string,
  filters: FilterParams,
  opts: { reason?: string; phase?: string; page?: number; pageSize?: number } = {}
) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  const allLosses = getFilteredResults(user, filters).filter((r) => r.game.result === "loss");

  const reasonMap = new Map<string, { count: number; accs: number[]; blunders: number[] }>();
  const phaseMap = new Map<string, number>();
  const hist = [
    { label: "1–10", min: 1, max: 10, count: 0 },
    { label: "11–20", min: 11, max: 20, count: 0 },
    { label: "21–30", min: 21, max: 30, count: 0 },
    { label: "31–45", min: 31, max: 45, count: 0 },
    { label: "46+", min: 46, max: 999, count: 0 },
  ];

  let thrownGamesCount = 0;
  const biggestThrowsCandidates: GameRow[] = [];

  for (const r of allLosses) {
    const g = r.game;
    const reason = g.loss_reason || "other";
    const rm = reasonMap.get(reason) ?? { count: 0, accs: [], blunders: [] };
    rm.count++;
    if (g.has_analysis >= 1 && g.user_accuracy !== null) rm.accs.push(g.user_accuracy);
    if (g.has_analysis >= 1) rm.blunders.push(g.blunders);
    reasonMap.set(reason, rm);

    const ph = g.loss_phase || "middlegame";
    phaseMap.set(ph, (phaseMap.get(ph) ?? 0) + 1);

    if (g.turning_point_ply !== null && g.turning_point_ply >= 0) {
      const moveNum = Math.floor(g.turning_point_ply / 2) + 1;
      for (const b of hist) {
        if (moveNum >= b.min && moveNum <= b.max) {
          b.count++;
          break;
        }
      }
    }

    if (g.max_advantage_cp !== null && g.max_advantage_cp >= 200) {
      thrownGamesCount++;
      biggestThrowsCandidates.push(g);
    }
  }

  biggestThrowsCandidates.sort((a, b) => (b.max_advantage_cp ?? 0) - (a.max_advantage_cp ?? 0));

  const filteredLosses = allLosses.filter((r) => {
    const g = r.game;
    if (opts.reason && opts.reason !== "all" && (g.loss_reason || "other") !== opts.reason) return false;
    if (opts.phase && opts.phase !== "all" && (g.loss_phase || "middlegame") !== opts.phase) return false;
    return true;
  });

  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
  const total = filteredLosses.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, opts.page ?? 1));
  const slice = filteredLosses.slice((page - 1) * pageSize, page * pageSize);

  return {
    totalLosses: allLosses.length,
    thrownGamesCount,
    thrownRate: pct(thrownGamesCount, allLosses.length),
    byReason: Array.from(reasonMap.entries())
      .map(([reason, v]) => ({
        reason,
        label: LOSS_REASON_LABELS[reason] ?? reason,
        count: v.count,
        share: pct(v.count, allLosses.length),
        avgAccuracy: round1(avg(v.accs)),
        avgBlunders: round1(avg(v.blunders)),
      }))
      .sort((a, b) => b.count - a.count),
    byPhase: ["opening", "middlegame", "endgame"].map((phase) => {
      const count = phaseMap.get(phase) ?? 0;
      return { phase, count, share: pct(count, allLosses.length) };
    }),
    moveHistogram: hist.map((b) => ({ label: b.label, count: b.count })),
    biggestThrows: biggestThrowsCandidates.slice(0, 8).map((g) => ({
      id: g.id,
      speed: g.speed,
      created_at: g.created_at,
      opponent_name: g.opponent_name,
      opponent_rating: g.opponent_rating,
      user_color: g.user_color,
      max_advantage_cp: g.max_advantage_cp ?? 0,
      turning_point_ply: g.turning_point_ply,
      loss_phase: g.loss_phase,
      opening_name: g.opening_name,
    })),
    losses: slice.map((r) => {
      const g = r.game;
      const reason = g.loss_reason || "other";
      const tp =
        g.turning_point_ply !== null
          ? r.analyzed.moves.find((m) => m.ply === g.turning_point_ply) ?? null
          : null;
      return {
        id: g.id,
        speed: g.speed,
        created_at: g.created_at,
        status: g.status,
        user_color: g.user_color,
        opponent_name: g.opponent_name,
        opponent_rating: g.opponent_rating,
        opening_name: g.opening_name,
        has_analysis: g.has_analysis,
        user_accuracy: g.user_accuracy,
        blunders: g.blunders,
        loss_reason: reason,
        loss_reason_label: LOSS_REASON_LABELS[reason] ?? reason,
        loss_phase: g.loss_phase || "middlegame",
        turning_point_ply: g.turning_point_ply,
        max_advantage_cp: g.max_advantage_cp,
        summary: r.analyzed.lossDiagnosis.summary,
        turningMove: tp
          ? {
              ply: tp.ply,
              moveNumber: tp.moveNumber,
              san: tp.san,
              bestSan: tp.bestSan,
              evalBeforeCp: tp.evalBeforeCp,
              evalAfterCp: tp.evalAfterCp,
              winPctLoss: tp.winPctLoss,
              clockRemainingSec: tp.clockRemainingSec,
              coachNote: tp.coachNote,
            }
          : null,
      };
    }),
    pagination: { page, pageSize, total, totalPages },
  };
}

export async function getPatternsReport(store: GameStore, username: string, filters: FilterParams) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  const filtered = getFilteredResults(user, filters);
  const analyzedGames = filtered.filter((r) => r.game.has_analysis >= 1);
  const analyzedCount = analyzedGames.length;
  const recentIds = new Set(analyzedGames.slice(0, Math.min(20, Math.ceil(analyzedCount / 2))).map((r) => r.game.id));
  const olderCount = Math.max(0, analyzedCount - recentIds.size);

  type EnrichedPattern = PatternEvent & {
    label: string;
    opponent_name: string;
    opponent_rating: number | null;
    opening_name: string | null;
    game_result: string;
  };

  type PuzzleDrillItem = EnrichedPattern & {
    quality_score: number;
    puzzle_rating: number;
    difficulty: "easy" | "medium" | "hard" | "master";
    difficulty_label: "Easy" | "Medium" | "Hard" | "Master";
    expected_points_loss: number;
    motifs: string[];
    variation_uci: string[];
    variation_san: string[];
    is_multi_move: boolean;
    time_pressure: boolean;
    mate_before: number | null;
    prev_move: { from: string; to: string; san: string; uci: string } | null;
  };

  const groupMap = new Map<
    string,
    {
      category: "mistake" | "missed_pattern";
      pattern_type: PatternType;
      count: number;
      totalCpLoss: number;
      winPctLosses: number[];
      recentCount: number;
      olderCount: number;
      examples: EnrichedPattern[];
    }
  >();

  const drillByPos = new Map<string, PuzzleDrillItem>();
  let filteredOutHopelessCount = 0;

  for (const r of analyzedGames) {
    const g = r.game;
    const isRecent = recentIds.has(g.id);
    const movesByPly = new Map<number, (typeof r.analyzed.moves)[number]>();
    for (const mv of r.analyzed.moves) {
      movesByPly.set(mv.ply, mv);
    }

    for (const p of r.patternEvents) {
      const meta = PATTERN_META[p.pattern_type];
      const enriched: EnrichedPattern = {
        ...p,
        label: meta?.label ?? p.pattern_type,
        opponent_name: g.opponent_name,
        opponent_rating: g.opponent_rating,
        opening_name: g.opening_name,
        game_result: g.result,
      };

      const key = `${p.category}:${p.pattern_type}`;
      let grp = groupMap.get(key);
      if (!grp) {
        grp = {
          category: p.category,
          pattern_type: p.pattern_type,
          count: 0,
          totalCpLoss: 0,
          winPctLosses: [],
          recentCount: 0,
          olderCount: 0,
          examples: [],
        };
        groupMap.set(key, grp);
      }
      grp.count++;
      grp.totalCpLoss += p.cp_loss;
      grp.winPctLosses.push(p.win_pct_loss);
      if (isRecent) grp.recentCount++;
      else grp.olderCount++;
      if (grp.examples.length < 8) {
        grp.examples.push(enriched);
      }

      if (p.best_uci && p.best_uci.length >= 4 && p.fen_before) {
        const evalBeforeUser = p.user_color === "white" ? p.eval_before_cp : -p.eval_before_cp;
        const moveObj = movesByPly.get(p.ply);
        const mateBeforeRaw = moveObj?.mateBefore ?? null;
        const mateBeforeForUser =
          mateBeforeRaw === null ? null : p.user_color === "white" ? mateBeforeRaw : -mateBeforeRaw;

        // Strictly exclude already-hopeless positions from generated puzzles
        if (isAlreadyHopeless(evalBeforeUser, mateBeforeForUser)) {
          filteredOutHopelessCount++;
          continue;
        }

        const parsed = parseVariationLine(
          p.fen_before,
          p.best_uci,
          p.best_san,
          moveObj?.variation ?? p.variation
        );
        if (!parsed.bestUci || !parsed.bestSan) continue;

        const motifs = detectMotifsForPuzzle({
          fenBefore: p.fen_before,
          bestUci: parsed.bestUci,
          bestSan: parsed.bestSan,
          userColor: p.user_color,
          patternType: p.pattern_type,
          mateBeforeForUser,
        });

        const metrics = computePuzzleMetrics({
          winPctLoss: p.win_pct_loss,
          cpLoss: p.cp_loss,
          evalBeforeUserCp: evalBeforeUser,
          mateBeforeForUser,
          phase: p.phase,
          clockRemainingSec: p.clock_remaining_sec,
          clockInitialSec: g.clock_initial,
          motifs,
          variationLen: parsed.variationUci.length,
          bestSan: parsed.bestSan,
        });

        const prevMv = movesByPly.get(p.ply - 1);
        const prevMove = prevMv
          ? { from: prevMv.from, to: prevMv.to, san: prevMv.san, uci: prevMv.uci }
          : null;

        const posKey = `${p.game_id}:${p.ply}`;
        const existing = drillByPos.get(posKey);
        if (!existing) {
          drillByPos.set(posKey, {
            ...enriched,
            best_uci: parsed.bestUci,
            best_san: parsed.bestSan,
            quality_score: metrics.qualityScore,
            puzzle_rating: metrics.puzzleRating,
            difficulty: metrics.difficulty,
            difficulty_label: metrics.difficultyLabel,
            expected_points_loss: metrics.expectedPointsLoss,
            motifs,
            variation_uci: parsed.variationUci,
            variation_san: parsed.variationSan,
            is_multi_move: metrics.isMultiMove,
            time_pressure: metrics.timePressure,
            mate_before: mateBeforeForUser,
            prev_move: prevMove,
          });
        } else {
          // Merge motif tags and keep higher-value primary entry
          const mergedMotifs = Array.from(new Set([...existing.motifs, ...motifs]));
          const preferNew =
            (p.category === "missed_pattern" && existing.category !== "missed_pattern") ||
            metrics.qualityScore > existing.quality_score;
          if (preferNew) {
            drillByPos.set(posKey, {
              ...enriched,
              best_uci: parsed.bestUci,
              best_san: parsed.bestSan,
              quality_score: Math.max(existing.quality_score, metrics.qualityScore),
              puzzle_rating: metrics.puzzleRating,
              difficulty: metrics.difficulty,
              difficulty_label: metrics.difficultyLabel,
              expected_points_loss: metrics.expectedPointsLoss,
              motifs: mergedMotifs,
              variation_uci: parsed.variationUci,
              variation_san: parsed.variationSan,
              is_multi_move: metrics.isMultiMove,
              time_pressure: metrics.timePressure,
              mate_before: mateBeforeForUser,
              prev_move: prevMove,
            });
          } else {
            existing.motifs = mergedMotifs;
          }
        }
      }
    }
  }

  const buildGroups = (cat: "mistake" | "missed_pattern") =>
    Array.from(groupMap.values())
      .filter((g) => g.category === cat)
      .sort((a, b) => b.count - a.count)
      .map((g) => {
        const meta = PATTERN_META[g.pattern_type];
        const recentRate = recentIds.size > 0 ? round1((g.recentCount / recentIds.size) * 10) : null;
        const olderRate = olderCount > 0 ? round1((g.olderCount / olderCount) * 10) : null;
        let trend: "improving" | "worsening" | "steady" = "steady";
        if (recentRate !== null && olderRate !== null) {
          if (recentRate < olderRate * 0.82) trend = "improving";
          else if (recentRate > olderRate * 1.18) trend = "worsening";
        }
        return {
          category: g.category,
          pattern_type: g.pattern_type,
          label: meta?.label ?? g.pattern_type,
          tip: meta?.shortTip ?? "",
          count: g.count,
          per10Games: analyzedCount > 0 ? round1((g.count / analyzedCount) * 10) ?? 0 : 0,
          avgCpLoss: Math.round(g.totalCpLoss / Math.max(1, g.count)),
          totalCpLoss: Math.round(g.totalCpLoss),
          avgWinPctLoss: round1(avg(g.winPctLosses)),
          trend,
          recentRate,
          olderRate,
          examples: g.examples,
        };
      });

  const sortedDrills = Array.from(drillByPos.values()).sort(
    (a, b) =>
      b.quality_score - a.quality_score ||
      b.win_pct_loss - a.win_pct_loss ||
      b.created_at - a.created_at
  );
  const topDrills = sortedDrills.slice(0, 60);

  const motifCountMap = new Map<string, number>();
  for (const d of topDrills) {
    for (const m of d.motifs) {
      motifCountMap.set(m, (motifCountMap.get(m) ?? 0) + 1);
    }
  }
  const motifCounts = Array.from(motifCountMap.entries())
    .filter(([m]) => m !== "missed_pin_skewer" || (!motifCountMap.has("missed_pin") && !motifCountMap.has("missed_skewer")))
    .map(([motif, count]) => ({
      motif,
      label: MOTIF_LABELS[motif] ?? PATTERN_META[motif as PatternType]?.label ?? motif,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    analyzedGames: analyzedCount,
    mistakes: buildGroups("mistake"),
    missedPatterns: buildGroups("missed_pattern"),
    drills: topDrills,
    motifCounts,
    filteredOutHopelessCount,
  };
}

export async function getOpeningsReport(
  store: GameStore,
  username: string,
  filters: FilterParams,
  opts: { side?: "white" | "black"; fen?: string } = {}
) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  if (user) await store.ensureUserOpenings(user);
  const side: "white" | "black" = opts.side === "black" ? "black" : "white";
  const sideFilters: FilterParams = { ...filters, color: side };
  const filtered = getFilteredResults(user, sideFilters);

  const treeFenFull = opts.fen?.trim() || `${START_FEN4} 0 1`;
  const treeFen4 = fastFen4(treeFenFull);

  let castledCount = 0;
  let castledWins = 0;
  let uncastledLong = 0;
  let uncastledLongWins = 0;
  const castleMoves: number[] = [];
  const devMinors: number[] = [];
  let earlyQueenGames = 0;
  let earlyQueenWins = 0;
  const eval10s: number[] = [];
  const openAccs: number[] = [];

  const familyMap = new Map<
    string,
    {
      eco: string;
      games: number;
      wins: number;
      losses: number;
      draws: number;
      eval10s: number[];
      openAccs: number[];
      variations: Map<
        string,
        { eco: string; name: string; games: number; wins: number; losses: number; draws: number; eval10s: number[]; openAccs: number[] }
      >;
    }
  >();

  const treeMap = new Map<
    string,
    {
      san: string;
      uci: string;
      fenAfter: string;
      isUserMove: boolean;
      games: number;
      wins: number;
      losses: number;
      draws: number;
      evals: number[];
      cpLosses: number[];
      sampleBestSan: string | null;
    }
  >();

  const leakMap = new Map<
    string,
    {
      fenBefore: string;
      moveSan: string;
      moveUci: string;
      bestSan: string | null;
      bestUci: string | null;
      ply: number;
      count: number;
      cpLosses: number[];
      wins: number;
      sampleGameId: string;
      openingName: string;
    }
  >();

  for (const r of filtered) {
    const g = r.game;
    if (g.castled_move !== null) {
      castledCount++;
      castleMoves.push(g.castled_move);
      if (g.result === "win") castledWins++;
    } else if (g.ply_count >= 24) {
      uncastledLong++;
      if (g.result === "win") uncastledLongWins++;
    }
    if (g.developed_minors_m10 !== null) devMinors.push(g.developed_minors_m10);
    if (g.early_queen_move !== null) {
      earlyQueenGames++;
      if (g.result === "win") earlyQueenWins++;
    }
    if (g.eval_at_move10_cp !== null) eval10s.push(g.eval_at_move10_cp);
    if (g.opening_accuracy !== null) openAccs.push(g.opening_accuracy);

    const fullName = g.opening_name || "Unknown Opening";
    const familyName = fullName.split(":")[0].trim() || fullName;
    const eco = g.opening_eco || "—";

    let fam = familyMap.get(familyName);
    if (!fam) {
      fam = { eco, games: 0, wins: 0, losses: 0, draws: 0, eval10s: [], openAccs: [], variations: new Map() };
      familyMap.set(familyName, fam);
    }
    fam.games++;
    if (g.result === "win") fam.wins++;
    else if (g.result === "loss") fam.losses++;
    else fam.draws++;
    if (g.eval_at_move10_cp !== null) fam.eval10s.push(g.eval_at_move10_cp);
    if (g.opening_accuracy !== null) fam.openAccs.push(g.opening_accuracy);

    let vr = fam.variations.get(fullName);
    if (!vr) {
      vr = { eco, name: fullName, games: 0, wins: 0, losses: 0, draws: 0, eval10s: [], openAccs: [] };
      fam.variations.set(fullName, vr);
    }
    vr.games++;
    if (g.result === "win") vr.wins++;
    else if (g.result === "loss") vr.losses++;
    else vr.draws++;
    if (g.eval_at_move10_cp !== null) vr.eval10s.push(g.eval_at_move10_cp);
    if (g.opening_accuracy !== null) vr.openAccs.push(g.opening_accuracy);

    for (const op of r.openingPositions) {
      const fen4 = fastFen4(op.fen_before);
      if (fen4 === treeFen4) {
        const key = `${op.move_san}|${op.move_uci}`;
        let tm = treeMap.get(key);
        if (!tm) {
          tm = {
            san: op.move_san,
            uci: op.move_uci,
            fenAfter: op.fen_after,
            isUserMove: op.is_user_move === 1,
            games: 0,
            wins: 0,
            losses: 0,
            draws: 0,
            evals: [],
            cpLosses: [],
            sampleBestSan: op.best_san,
          };
          treeMap.set(key, tm);
        }
        tm.games++;
        if (op.game_result === "win") tm.wins++;
        else if (op.game_result === "loss") tm.losses++;
        else tm.draws++;
        if (op.eval_after_cp !== null) tm.evals.push(op.eval_after_cp);
        if (op.cp_loss !== null) tm.cpLosses.push(op.cp_loss);
        if (!tm.sampleBestSan && op.best_san) tm.sampleBestSan = op.best_san;
      }

      if (op.is_user_move === 1 && op.cp_loss !== null && op.cp_loss >= 80) {
        const lkey = `${fen4}|${op.move_san}`;
        let lk = leakMap.get(lkey);
        if (!lk) {
          lk = {
            fenBefore: op.fen_before,
            moveSan: op.move_san,
            moveUci: op.move_uci,
            bestSan: op.best_san,
            bestUci: op.best_uci,
            ply: op.ply,
            count: 0,
            cpLosses: [],
            wins: 0,
            sampleGameId: op.game_id,
            openingName: fullName,
          };
          leakMap.set(lkey, lk);
        }
        lk.count++;
        lk.cpLosses.push(op.cp_loss);
        if (op.game_result === "win") lk.wins++;
      }
    }
  }

  const totalTreeGames = Array.from(treeMap.values()).reduce((s, m) => s + m.games, 0);
  const treeMoves = Array.from(treeMap.values())
    .sort((a, b) => b.games - a.games)
    .slice(0, 14)
    .map((m) => ({
      san: m.san,
      uci: m.uci,
      fenAfter: m.fenAfter,
      isUserMove: m.isUserMove,
      games: m.games,
      share: pct(m.games, totalTreeGames),
      wins: m.wins,
      losses: m.losses,
      draws: m.draws,
      winRate: pct(m.wins, m.games),
      avgEvalAfterCp: round1(avg(m.evals)),
      avgCpLoss: round1(avg(m.cpLosses)),
      sampleBestSan: m.sampleBestSan,
    }));

  const families = Array.from(familyMap.entries())
    .map(([family, f]) => ({
      family,
      eco: f.eco,
      games: f.games,
      wins: f.wins,
      losses: f.losses,
      draws: f.draws,
      winRate: pct(f.wins, f.games),
      avgEval10: round1(avg(f.eval10s)),
      avgOpeningAcc: round1(avg(f.openAccs)),
      variations: Array.from(f.variations.values())
        .map((v) => ({
          eco: v.eco,
          name: v.name,
          games: v.games,
          wins: v.wins,
          losses: v.losses,
          draws: v.draws,
          winRate: pct(v.wins, v.games),
          avgEval10: round1(avg(v.eval10s)),
          avgOpeningAcc: round1(avg(v.openAccs)),
        }))
        .sort((a, b) => b.games - a.games)
        .slice(0, 12),
    }))
    .sort((a, b) => b.games - a.games)
    .slice(0, 20);

  const leaks = Array.from(leakMap.values())
    .sort((a, b) => b.count - a.count || (avg(b.cpLosses) ?? 0) - (avg(a.cpLosses) ?? 0))
    .slice(0, 12)
    .map((l) => ({
      fenBefore: l.fenBefore,
      moveSan: l.moveSan,
      moveUci: l.moveUci,
      bestSan: l.bestSan,
      bestUci: l.bestUci,
      ply: l.ply,
      moveNumber: Math.floor(l.ply / 2) + 1,
      count: l.count,
      avgCpLoss: Math.round(avg(l.cpLosses) ?? 0),
      sampleGameId: l.sampleGameId,
      openingName: l.openingName,
      winRate: pct(l.wins, l.count),
    }));

  const studyPlan: Array<{ priority: number; title: string; detail: string; targetFen?: string; gameId?: string }> = [];
  if (leaks.length > 0) {
    const top = leaks[0];
    studyPlan.push({
      priority: 1,
      title: `Fix recurring move ${top.moveNumber}. ${top.moveSan} in ${top.openingName}`,
      detail: `Cost ~${top.avgCpLoss} cp across ${top.count} game(s).${top.bestSan ? ` Prefer ${top.bestSan}.` : ""}`,
      targetFen: top.fenBefore,
      gameId: top.sampleGameId,
    });
  }
  const weakFamily = families.find((f) => f.games >= 3 && f.winRate < 42);
  if (weakFamily) {
    studyPlan.push({
      priority: studyPlan.length + 1,
      title: `Shore up ${weakFamily.family} (${weakFamily.winRate}% win rate)`,
      detail: `Across ${weakFamily.games} games as ${side}, avg move-10 eval is ${weakFamily.avgEval10 ?? "N/A"} cp.`,
    });
  }

  return {
    color: side,
    development: {
      totalGames: filtered.length,
      castledCount,
      castledRate: pct(castledCount, filtered.length),
      castledWinRate: pct(castledWins, castledCount),
      uncastledLongWinRate: pct(uncastledLongWins, uncastledLong),
      avgCastleMove: round1(avg(castleMoves)),
      avgDevelopedMinors: round1(avg(devMinors)),
      earlyQueenGames,
      earlyQueenRate: pct(earlyQueenGames, filtered.length),
      earlyQueenWinRate: pct(earlyQueenWins, earlyQueenGames),
      avgEval10: round1(avg(eval10s)),
      avgOpeningAcc: round1(avg(openAccs)),
    },
    families,
    treeFen: treeFenFull,
    treeMoves,
    leaks,
    studyPlan,
  };
}

export async function getTradesReport(
  store: GameStore,
  username: string,
  filters: FilterParams,
  opts: { type?: string; quality?: string; initiator?: string; page?: number; pageSize?: number } = {}
) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  const filtered = getFilteredResults(user, filters);

  type EnrichedTrade = TradeEvent & {
    trade_label: string;
    opponent_name: string;
    opponent_rating: number | null;
    opening_name: string | null;
  };

  const allTrades: EnrichedTrade[] = [];
  for (const r of filtered) {
    const g = r.game;
    for (const t of r.tradeEvents) {
      allTrades.push({
        ...t,
        trade_label: TRADE_LABELS[t.trade_type] ?? t.trade_type,
        opponent_name: g.opponent_name,
        opponent_rating: g.opponent_rating,
        opening_name: g.opening_name,
      });
    }
  }

  let userInitiated = 0;
  let good = 0;
  let neutral = 0;
  let bad = 0;
  let blunder = 0;
  let missedSimplifications = 0;
  const deltas: number[] = [];
  const userDeltas: number[] = [];

  const typeMap = new Map<
    TradeType,
    { count: number; userInitiated: number; good: number; neutral: number; bad: number; wins: number; deltas: number[] }
  >();
  const matrixMap = new Map<
    string,
    { material_context: string; initiator: string; count: number; deltas: number[]; bad: number; good: number; wins: number }
  >();

  for (const t of allTrades) {
    if (t.initiator === "user") {
      userInitiated++;
      userDeltas.push(t.eval_delta_cp);
    }
    deltas.push(t.eval_delta_cp);
    if (t.quality === "good") good++;
    else if (t.quality === "neutral") neutral++;
    else if (t.quality === "bad") bad++;
    else if (t.quality === "blunder") blunder++;
    if (t.trade_type === "missed_simplification") missedSimplifications++;

    let tm = typeMap.get(t.trade_type);
    if (!tm) {
      tm = { count: 0, userInitiated: 0, good: 0, neutral: 0, bad: 0, wins: 0, deltas: [] };
      typeMap.set(t.trade_type, tm);
    }
    tm.count++;
    if (t.initiator === "user") tm.userInitiated++;
    if (t.quality === "good") tm.good++;
    else if (t.quality === "neutral") tm.neutral++;
    else tm.bad++;
    if (t.game_result === "win") tm.wins++;
    tm.deltas.push(t.eval_delta_cp);

    const mKey = `${t.material_context}|${t.initiator}`;
    let mm = matrixMap.get(mKey);
    if (!mm) {
      mm = { material_context: t.material_context, initiator: t.initiator, count: 0, deltas: [], bad: 0, good: 0, wins: 0 };
      matrixMap.set(mKey, mm);
    }
    mm.count++;
    mm.deltas.push(t.eval_delta_cp);
    if (t.quality === "bad" || t.quality === "blunder") mm.bad++;
    if (t.quality === "good") mm.good++;
    if (t.game_result === "win") mm.wins++;
  }

  const byType = Array.from(typeMap.entries())
    .map(([trade_type, v]) => ({
      trade_type,
      label: TRADE_LABELS[trade_type] ?? trade_type,
      count: v.count,
      userInitiated: v.userInitiated,
      good: v.good,
      neutral: v.neutral,
      bad: v.bad,
      winRate: pct(v.wins, v.count),
      avgDeltaCp: Math.round(avg(v.deltas) ?? 0),
    }))
    .sort((a, b) => b.count - a.count);

  const matrix = Array.from(matrixMap.values()).map((m) => ({
    material_context: m.material_context,
    initiator: m.initiator,
    count: m.count,
    avgDeltaCp: Math.round(avg(m.deltas) ?? 0),
    badRate: pct(m.bad, m.count),
    goodRate: pct(m.good, m.count),
    winRate: pct(m.wins, m.count),
  }));

  const insights: string[] = [];
  const worstType = byType.find((b) => b.count >= 3 && b.avgDeltaCp < -30);
  if (worstType) {
    insights.push(`${worstType.label} average ${worstType.avgDeltaCp} cp across ${worstType.count} exchanges.`);
  }
  if (missedSimplifications >= 2) {
    insights.push(`You missed ${missedSimplifications} winning simplifications while ahead in material.`);
  }

  const matchingEvents = allTrades
    .filter((t) => {
      if (opts.type && opts.type !== "all" && t.trade_type !== opts.type) return false;
      if (opts.initiator && opts.initiator !== "all" && t.initiator !== opts.initiator) return false;
      if (opts.quality && opts.quality !== "all") {
        if (opts.quality === "bad_or_blunder") {
          if (t.quality !== "bad" && t.quality !== "blunder") return false;
        } else if (t.quality !== opts.quality) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => a.eval_delta_cp - b.eval_delta_cp || b.created_at - a.created_at);

  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 20));
  const total = matchingEvents.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, opts.page ?? 1));

  return {
    scorecard: {
      total: allTrades.length,
      userInitiated,
      good,
      neutral,
      bad,
      blunder,
      missedSimplifications,
      avgDeltaCp: Math.round(avg(deltas) ?? 0),
      avgUserDeltaCp: Math.round(avg(userDeltas) ?? 0),
    },
    byType,
    matrix,
    insights,
    events: matchingEvents.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, total, totalPages },
  };
}

export async function getGamesList(
  store: GameStore,
  username: string,
  filters: FilterParams,
  opts: {
    result?: string;
    status?: string;
    analyzed?: string;
    search?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
  } = {}
) {
  const lower = username.toLowerCase();
  const user = await store.getUser(lower);
  let games = getFilteredResults(user, filters).map((r) => r.game);

  if (opts.result && opts.result !== "all") {
    games = games.filter((g) => g.result === opts.result);
  }
  if (opts.status && opts.status !== "all") {
    games = games.filter((g) => g.status === opts.status);
  }
  if (opts.analyzed === "yes") {
    games = games.filter((g) => g.has_analysis >= 1);
  } else if (opts.analyzed === "no") {
    games = games.filter((g) => g.has_analysis === 0);
  }
  if (opts.search && opts.search.trim()) {
    const q = opts.search.trim().toLowerCase();
    games = games.filter(
      (g) =>
        g.opponent_name.toLowerCase().includes(q) ||
        (g.opening_name ?? "").toLowerCase().includes(q) ||
        (g.opening_eco ?? "").toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q)
    );
  }

  switch (opts.sort) {
    case "oldest":
      games.sort((a, b) => a.created_at - b.created_at);
      break;
    case "accuracy_desc":
      games.sort((a, b) => (b.user_accuracy ?? -1) - (a.user_accuracy ?? -1));
      break;
    case "accuracy_asc":
      games.sort((a, b) => (a.user_accuracy ?? 999) - (b.user_accuracy ?? 999));
      break;
    case "blunders_desc":
      games.sort((a, b) => b.blunders - a.blunders || b.created_at - a.created_at);
      break;
    case "rating_desc":
      games.sort((a, b) => (b.user_rating ?? -1) - (a.user_rating ?? -1));
      break;
    default:
      games.sort((a, b) => b.created_at - a.created_at);
      break;
  }

  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 30));
  const total = games.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, opts.page ?? 1));
  const slice = games.slice((page - 1) * pageSize, page * pageSize);

  return {
    games: slice.map(toGameSummary),
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMoreOnLichess: user?.hasMoreOnLichess ?? false,
    },
  };
}

export async function getGameDetail(store: GameStore, gameId: string) {
  const entry = await store.getGame(gameId);
  if (!entry) return null;

  const { result, raw } = entry;
  const g = result.game;
  const analyzed: AnalyzedGamePayload = result.analyzed;

  const whitePlayer = raw?.players?.white
    ? {
        user: raw.players.white.user ? { name: raw.players.white.user.name } : undefined,
        rating: raw.players.white.rating,
        ratingDiff: raw.players.white.ratingDiff,
      }
    : g.user_color === "white"
      ? { user: { name: g.username_lower }, rating: g.user_rating ?? undefined, ratingDiff: g.user_rating_diff ?? undefined }
      : { user: { name: g.opponent_name }, rating: g.opponent_rating ?? undefined };

  const blackPlayer = raw?.players?.black
    ? {
        user: raw.players.black.user ? { name: raw.players.black.user.name } : undefined,
        rating: raw.players.black.rating,
        ratingDiff: raw.players.black.ratingDiff,
      }
    : g.user_color === "black"
      ? { user: { name: g.username_lower }, rating: g.user_rating ?? undefined, ratingDiff: g.user_rating_diff ?? undefined }
      : { user: { name: g.opponent_name }, rating: g.opponent_rating ?? undefined };

  return {
    meta: {
      id: g.id,
      username_lower: g.username_lower,
      rated: g.rated === 1,
      variant: g.variant,
      speed: g.speed,
      perf: g.perf,
      created_at: g.created_at,
      last_move_at: g.last_move_at,
      status: g.status,
      user_color: g.user_color,
      result: g.result,
      user_rating: g.user_rating,
      user_rating_diff: g.user_rating_diff,
      opponent_name: g.opponent_name,
      opponent_rating: g.opponent_rating,
      opening_eco: g.opening_eco,
      opening_name: g.opening_name,
      opening_ply: g.opening_ply,
      clock_initial: g.clock_initial,
      clock_increment: g.clock_increment,
      ply_count: g.ply_count,
      has_analysis: g.has_analysis >= 1,
      user_accuracy: g.user_accuracy,
      opponent_accuracy: g.opponent_accuracy,
      user_acpl: g.user_acpl,
      opening_accuracy: g.opening_accuracy,
      middlegame_accuracy: g.middlegame_accuracy,
      endgame_accuracy: g.endgame_accuracy,
      estimated_rating: g.estimated_rating,
      inaccuracies: g.inaccuracies,
      mistakes: g.mistakes,
      blunders: g.blunders,
      misses: g.misses,
      brilliants: g.brilliants,
      greats: g.greats,
      loss_reason: g.loss_reason,
      loss_reason_label: g.loss_reason ? LOSS_REASON_LABELS[g.loss_reason] ?? g.loss_reason : null,
      loss_phase: g.loss_phase,
      turning_point_ply: g.turning_point_ply,
      max_advantage_cp: g.max_advantage_cp,
      eval_at_move10_cp: g.eval_at_move10_cp,
      castled_move: g.castled_move,
      developed_minors_m10: g.developed_minors_m10,
      early_queen_move: g.early_queen_move,
      time_trouble_blunders: g.time_trouble_blunders,
      whitePlayer,
      blackPlayer,
    },
    analyzed,
    patterns: result.patternEvents.map((p) => ({
      ...p,
      label: PATTERN_META[p.pattern_type]?.label ?? p.pattern_type,
    })),
    trades: result.tradeEvents.map((t) => ({
      ...t,
      trade_label: TRADE_LABELS[t.trade_type] ?? t.trade_type,
    })),
  };
}
