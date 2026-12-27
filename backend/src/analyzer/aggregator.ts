import type { GameStore, UserCacheData } from "../services/gameStore";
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

  // Tilt & streaks (chronological)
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
    afterWin: { games: 0, wins: 0 },
    after1Loss: { games: 0, wins: 0 },
    after2PlusLoss: { games: 0, wins: 0 },
  };

  let prevResult: string | null = null;
  let prevLossRun = 0;
  for (const g of chrono) {
    if (prevResult === "win") {
      afterWinGames++;
      tiltBuckets.afterWin.games++;
      if (g.result === "win") {
        afterWinWins++;
        tiltBuckets.afterWin.wins++;
      }
    } else if (prevResult === "loss") {
      afterLossGames++;
      if (g.result === "win") afterLossWins++;
      if (prevLossRun >= 2) {
        tiltBuckets.after2PlusLoss.games++;
        if (g.result === "win") tiltBuckets.after2PlusLoss.wins++;
      } else {
        tiltBuckets.after1Loss.games++;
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
      afterWinWinRate: pct(afterWinWins, afterWinGames),
      afterLossWinRate: pct(afterLossWins, afterLossGames),
      afterWinGames,
      afterLossGames,
      buckets: [
        { label: "After a Win", games: tiltBuckets.afterWin.games, winRate: pct(tiltBuckets.afterWin.wins, tiltBuckets.afterWin.games) },
        { label: "After 1 Loss", games: tiltBuckets.after1Loss.games, winRate: pct(tiltBuckets.after1Loss.wins, tiltBuckets.after1Loss.games) },
        { label: "After 2+ Losses", games: tiltBuckets.after2PlusLoss.games, winRate: pct(tiltBuckets.after2PlusLoss.wins, tiltBuckets.after2PlusLoss.games) },
      ],
    },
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

  const drillCandidates: EnrichedPattern[] = [];

  for (const r of analyzedGames) {
    const g = r.game;
    const isRecent = recentIds.has(g.id);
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
        drillCandidates.push(enriched);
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

  drillCandidates.sort((a, b) => b.win_pct_loss - a.win_pct_loss || b.created_at - a.created_at);

  return {
    analyzedGames: analyzedCount,
    mistakes: buildGroups("mistake"),
    missedPatterns: buildGroups("missed_pattern"),
    drills: drillCandidates.slice(0, 30),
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
  const side: "white" | "black" = opts.side === "black" ? "black" : "white";
  const sideFilters: FilterParams = { ...filters, color: side };
  const filtered = getFilteredResults(user, sideFilters);

  const treeFenFull = opts.fen?.trim() || `${START_FEN4} 0 1`;
  const treeFen4 = treeFenFull.split(" ").slice(0, 4).join(" ");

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
      const fen4 = op.fen_before.split(" ").slice(0, 4).join(" ");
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
