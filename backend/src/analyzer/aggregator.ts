import type { PgQueryable } from "../db/postgres";
import { getUser } from "../db/queries";
import { escapeLike } from "../security";
import type { AnalyzedGamePayload, FilterParams, GameRow, PatternType, TradeType } from "./types";

const START_FEN4 = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

function buildFilterSql(
  usernameLower: string,
  filters: FilterParams,
  tableAlias = "",
  startIdx = 1
): { where: string; params: (string | number)[]; nextIdx: number } {
  const p = tableAlias ? `${tableAlias}.` : "";
  let idx = startIdx;
  const clauses: string[] = [`${p}username_lower = $${idx++}`];
  const params: (string | number)[] = [usernameLower];

  if (filters.speed && filters.speed !== "all") {
    clauses.push(`${p}speed = $${idx++}`);
    params.push(filters.speed);
  }
  if (filters.color && filters.color !== "all") {
    clauses.push(`${p}user_color = $${idx++}`);
    params.push(filters.color);
  }
  if (filters.days && filters.days > 0) {
    const cutoff = Date.now() - filters.days * 86400 * 1000;
    clauses.push(`${p}created_at >= $${idx++}`);
    params.push(cutoff);
  }
  return { where: clauses.join(" AND "), params, nextIdx: idx };
}

function round1(n: number | null | undefined): number | null {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return null;
  return Math.round(Number(n) * 10) / 10;
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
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
    shortTip: "Scan checks first on every forcing position—especially when the opponent's king is exposed or on the back rank.",
    category: "missed_pattern",
  },
  missed_fork: {
    label: "Missed Forks",
    shortTip: "Always notice knights/queens eyeing two undefended pieces or the king + a loose piece.",
    category: "missed_pattern",
  },
  missed_hanging_capture: {
    label: "Missed Free Pieces",
    shortTip: "Keep a mental tally of your opponent's undefended pieces every move so tactical captures jump out immediately.",
    category: "missed_pattern",
  },
  missed_pin_skewer: {
    label: "Missed Pins & Skewers",
    shortTip: "Check diagonal, rank, and file alignments with the enemy king and queen before choosing quiet moves.",
    category: "missed_pattern",
  },
  missed_discovered_attack: {
    label: "Missed Discovered Attacks",
    shortTip: "When your bishop, rook, or queen sits behind another piece lined up with the enemy king/queen, test moving the front piece with a threat.",
    category: "missed_pattern",
  },
  missed_simplification: {
    label: "Missed Simplifications",
    shortTip: "When ahead by a piece or +2/+3 pawns, trade queens and active pieces to eliminate counterplay and convert cleanly.",
    category: "missed_pattern",
  },
  missed_back_rank: {
    label: "Missed Back-Rank Tactics",
    shortTip: "Whenever the enemy king is walled behind 2–3 pawns on the 1st/8th rank, inspect queen/rook checks along the back rank.",
    category: "missed_pattern",
  },
  missed_promotion: {
    label: "Missed Promotions",
    shortTip: "Track passed pawns carefully in endgames and calculate pawn races before retreating to defend.",
    category: "missed_pattern",
  },
};

export const LOSS_REASON_LABELS: Record<string, string> = {
  blunder_throw: "Threw Winning Position",
  tactical_collapse: "Tactical Blunder",
  time_flag: "Flagged on Time",
  time_trouble_blunder: "Time-Trouble Blunder",
  opening_disaster: "Opening Collapse",
  endgame_throw: "Endgame Mistake",
  positional_squeeze: "Positional Outplay",
  bad_trade: "Losing Trade",
  other: "Unanalyzed / Other",
};

export const TRADE_LABELS: Record<TradeType, string> = {
  queen_trade: "Queen Trade",
  bishop_for_knight: "Bishop → Knight",
  knight_for_bishop: "Knight → Bishop",
  bishop_for_bishop: "Bishop ↔ Bishop",
  knight_for_knight: "Knight ↔ Knight",
  rook_trade: "Rook ↔ Rook",
  exchange_sacrifice: "Exchange Trade",
  unequal_trade: "Unequal Trade",
  missed_simplification: "Missed Simplification",
};

export async function getOverview(db: PgQueryable, username: string, filters: FilterParams) {
  const lower = username.toLowerCase();
  const { where, params } = buildFilterSql(lower, filters);
  const speedFilter = buildFilterSql(lower, { ...filters, speed: "all" });
  const pFilter = buildFilterSql(lower, filters);

  const [
    userRow,
    summaryRes,
    totalAllRes,
    bySpeedRes,
    latestRatingsRes,
    ratingRowsRes,
    recentGamesRes,
    topMistakeRes,
    worstOpeningRes,
    worstTradeRes,
  ] = await Promise.all([
    getUser(db, lower),
    db.query<Record<string, number | null>>(
      `SELECT
        COUNT(*)::int AS total,
        COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
        COALESCE(SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END), 0)::int AS losses,
        COALESCE(SUM(CASE WHEN result = 'draw' THEN 1 ELSE 0 END), 0)::int AS draws,
        COALESCE(SUM(CASE WHEN has_analysis >= 1 THEN 1 ELSE 0 END), 0)::int AS "analyzedCount",
        AVG(CASE WHEN has_analysis >= 1 THEN user_accuracy END) AS "avgAccuracy",
        AVG(CASE WHEN has_analysis >= 1 THEN user_acpl END) AS "avgAcpl",
        AVG(CASE WHEN has_analysis >= 1 THEN opening_accuracy END) AS "avgOpeningAcc",
        AVG(CASE WHEN has_analysis >= 1 THEN middlegame_accuracy END) AS "avgMiddlegameAcc",
        AVG(CASE WHEN has_analysis >= 1 THEN endgame_accuracy END) AS "avgEndgameAcc",
        COALESCE(SUM(blunders), 0)::int AS blunders,
        COALESCE(SUM(mistakes), 0)::int AS mistakes,
        COALESCE(SUM(inaccuracies), 0)::int AS inaccuracies,
        COALESCE(SUM(misses), 0)::int AS misses,
        COALESCE(SUM(brilliants), 0)::int AS brilliants,
        COALESCE(SUM(greats), 0)::int AS greats,
        COALESCE(SUM(time_trouble_blunders), 0)::int AS "timeTroubleBlunders",
        COALESCE(SUM(CASE WHEN result = 'loss' AND (status = 'outoftime' OR status = 'timeout') THEN 1 ELSE 0 END), 0)::int AS "timeLossCount"
      FROM games WHERE ${where}`,
      params
    ),
    db.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM games WHERE username_lower = $1", [lower]),
    db.query<Record<string, unknown>>(
      `SELECT
        speed,
        COUNT(*)::int AS games,
        COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
        COALESCE(SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END), 0)::int AS losses,
        COALESCE(SUM(CASE WHEN result = 'draw' THEN 1 ELSE 0 END), 0)::int AS draws,
        AVG(CASE WHEN has_analysis >= 1 THEN user_accuracy END) AS "avgAccuracy",
        AVG(CASE WHEN has_analysis >= 1 THEN user_acpl END) AS "avgAcpl",
        COALESCE(SUM(blunders), 0)::int AS blunders,
        COALESCE(SUM(CASE WHEN result = 'loss' AND (status = 'outoftime' OR status = 'timeout') THEN 1 ELSE 0 END), 0)::int AS flags
      FROM games
      WHERE ${speedFilter.where}
      GROUP BY speed`,
      speedFilter.params
    ),
    db.query<{ speed: string; user_rating: number }>(
      `SELECT DISTINCT ON (speed) speed, user_rating
       FROM games
       WHERE username_lower = $1 AND user_rating IS NOT NULL
       ORDER BY speed, created_at DESC`,
      [lower]
    ),
    db.query<{
      id: string;
      speed: string;
      created_at: number;
      user_rating: number;
      user_rating_diff: number | null;
      result: string;
      opponent_name: string;
    }>(
      `SELECT id, speed, created_at, user_rating, user_rating_diff, result, opponent_name
       FROM games
       WHERE ${where} AND user_rating IS NOT NULL
       ORDER BY created_at ASC`,
      params
    ),
    db.query(
      `SELECT id, speed, rated, created_at, status, user_color, result, user_rating, user_rating_diff,
              opponent_name, opponent_rating, opening_eco, opening_name, ply_count, has_analysis,
              user_accuracy, opponent_accuracy, user_acpl, estimated_rating, blunders, mistakes, inaccuracies,
              misses, brilliants, greats, loss_reason, turning_point_ply
       FROM games WHERE ${where}
       ORDER BY created_at DESC LIMIT 10`,
      params
    ),
    db.query<{ pattern_type: PatternType; count: number; avgcp: number }>(
      `SELECT pattern_type, COUNT(*)::int AS count, AVG(cp_loss) AS avgcp
       FROM pattern_events
       WHERE ${pFilter.where} AND category = 'mistake'
       GROUP BY pattern_type
       ORDER BY count DESC LIMIT 1`,
      pFilter.params
    ),
    db.query<{
      opening_eco: string;
      opening_name: string;
      games: number;
      wins: number;
      avgeval10: number | null;
    }>(
      `SELECT opening_eco, MAX(opening_name) AS opening_name, COUNT(*)::int AS games,
              COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
              AVG(CASE WHEN has_analysis >= 1 THEN eval_at_move10_cp END) AS avgeval10
       FROM games
       WHERE ${where} AND opening_name IS NOT NULL AND opening_eco IS NOT NULL
       GROUP BY opening_eco
       HAVING COUNT(*) >= 4
       ORDER BY (SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END)::double precision / COUNT(*)) ASC, COUNT(*) DESC
       LIMIT 1`,
      params
    ),
    db.query<{ trade_type: TradeType; count: number; badcount: number; avgdelta: number }>(
      `SELECT trade_type, COUNT(*)::int AS count,
              COALESCE(SUM(CASE WHEN quality IN ('bad','blunder') THEN 1 ELSE 0 END), 0)::int AS badcount,
              AVG(eval_delta_cp) AS avgdelta
       FROM trade_events
       WHERE ${pFilter.where} AND initiator = 'user' AND trade_type != 'missed_simplification'
       GROUP BY trade_type
       HAVING COUNT(*) >= 5
       ORDER BY AVG(eval_delta_cp) ASC LIMIT 1`,
      pFilter.params
    ),
  ]);

  const profile = (userRow?.profile_json as Record<string, unknown> | null) ?? null;
  const perfs = (userRow?.perfs_json as Record<string, unknown> | null) ?? {};
  const summary = summaryRes.rows[0] ?? {};
  const totalGamesAll = totalAllRes.rows[0]?.c ?? 0;

  const latestRatingMap: Record<string, number> = {};
  for (const r of latestRatingsRes.rows) {
    latestRatingMap[r.speed] = r.user_rating;
  }

  const ratingRows = ratingRowsRes.rows;
  const ratingSeries =
    ratingRows.length > 500
      ? ratingRows.filter((_, idx) => idx % Math.ceil(ratingRows.length / 500) === 0 || idx === ratingRows.length - 1)
      : ratingRows;

  const total = Number(summary.total ?? 0);
  const analyzedCount = Number(summary.analyzedCount ?? 0);
  const insights: {
    id: string;
    title: string;
    stat: string;
    description: string;
    href: string;
    tone: "danger" | "warning" | "info" | "success";
  }[] = [];

  const totalLosses = Number(summary.losses ?? 0);
  const timeLossCount = Number(summary.timeLossCount ?? 0);
  if (totalLosses > 0 && timeLossCount > 0) {
    const flagPct = pct(timeLossCount, totalLosses);
    insights.push({
      id: "time-losses",
      title: flagPct >= 30 ? "Clock Management Is Costing You Games" : "Losses on Time",
      stat: `${flagPct}% of losses`,
      description: `${timeLossCount} of your ${totalLosses} losses ended by flagging or timeout (plus ${summary.timeTroubleBlunders ?? 0} time-trouble blunders).`,
      href: "/losses?reason=time_flag",
      tone: flagPct >= 30 ? "danger" : "warning",
    });
  }

  const topMistake = topMistakeRes.rows[0];
  if (topMistake) {
    const meta = PATTERN_META[topMistake.pattern_type];
    insights.push({
      id: "top-mistake",
      title: `Top Leak: ${meta?.label ?? topMistake.pattern_type}`,
      stat: `${topMistake.count} occurrences`,
      description: `Avg loss ${(topMistake.avgcp / 100).toFixed(1)} pawns (${analyzedCount > 0 ? ((topMistake.count / analyzedCount) * 10).toFixed(1) : "0"} per 10 analyzed games). ${meta?.shortTip ?? ""}`,
      href: `/patterns?tab=mistakes&type=${topMistake.pattern_type}`,
      tone: "danger",
    });
  }

  const worstOpening = worstOpeningRes.rows[0];
  if (worstOpening) {
    insights.push({
      id: "worst-opening",
      title: `Fix Opening: ${worstOpening.opening_name.split(":")[0]}`,
      stat: `${pct(worstOpening.wins, worstOpening.games)}% winrate`,
      description: `${worstOpening.wins}W in ${worstOpening.games} games (${worstOpening.opening_eco})${worstOpening.avgeval10 !== null ? `, avg eval ${(worstOpening.avgeval10 / 100).toFixed(1)} at move 10` : ""}.`,
      href: `/openings?eco=${encodeURIComponent(worstOpening.opening_eco)}`,
      tone: "warning",
    });
  }

  const worstTrade = worstTradeRes.rows[0];
  if (worstTrade) {
    insights.push({
      id: "worst-trade",
      title: `Trade Strategy: ${TRADE_LABELS[worstTrade.trade_type] ?? worstTrade.trade_type}`,
      stat: `${(worstTrade.avgdelta / 100).toFixed(2)} avg eval`,
      description: `${worstTrade.badcount} of ${worstTrade.count} ${TRADE_LABELS[worstTrade.trade_type].toLowerCase()}s you initiated hurt your position.`,
      href: `/trades?type=${worstTrade.trade_type}`,
      tone: worstTrade.avgdelta < -60 ? "danger" : "info",
    });
  }

  const profilePerfs = (profile?.perfs as Record<string, { rating?: number }> | undefined) ?? undefined;

  return {
    username: userRow?.username ?? username,
    totalSyncedGames: totalGamesAll,
    lastSyncedAt: userRow?.last_synced_at ?? null,
    profile,
    perfs,
    summary: {
      total,
      wins: Number(summary.wins ?? 0),
      losses: totalLosses,
      draws: Number(summary.draws ?? 0),
      winRate: pct(Number(summary.wins ?? 0), total),
      analyzedCount,
      avgAccuracy: round1(summary.avgAccuracy),
      avgAcpl: round1(summary.avgAcpl),
      avgOpeningAcc: round1(summary.avgOpeningAcc),
      avgMiddlegameAcc: round1(summary.avgMiddlegameAcc),
      avgEndgameAcc: round1(summary.avgEndgameAcc),
      blunders: Number(summary.blunders ?? 0),
      mistakes: Number(summary.mistakes ?? 0),
      inaccuracies: Number(summary.inaccuracies ?? 0),
      misses: Number(summary.misses ?? 0),
      brilliants: Number(summary.brilliants ?? 0),
      greats: Number(summary.greats ?? 0),
      timeTroubleBlunders: Number(summary.timeTroubleBlunders ?? 0),
    },
    bySpeed: bySpeedRes.rows.map((s) => ({
      ...s,
      currentRating: latestRatingMap[String(s.speed)] ?? profilePerfs?.[String(s.speed)]?.rating ?? null,
      winRate: pct(Number(s.wins ?? 0), Number(s.games ?? 0)),
      avgAccuracy: round1(s.avgAccuracy as number | null),
      avgAcpl: round1(s.avgAcpl as number | null),
    })),
    ratingHistory: ratingSeries,
    insights: insights.slice(0, 4),
    recentGames: recentGamesRes.rows,
  };
}

export async function getTimeControlReports(db: PgQueryable, username: string, filters: FilterParams) {
  const lower = username.toLowerCase();
  const { where, params } = buildFilterSql(lower, filters);
  const allSpeedFilter = buildFilterSql(lower, { ...filters, speed: "all" });

  const [userRow, comparisonRes, peakGamesRes, lowGamesRes, gamesRes] = await Promise.all([
    getUser(db, lower),
    db.query<Record<string, unknown>>(
      `SELECT
        speed,
        COUNT(*)::int AS games,
        COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
        COALESCE(SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END), 0)::int AS losses,
        COALESCE(SUM(CASE WHEN result = 'draw' THEN 1 ELSE 0 END), 0)::int AS draws,
        COALESCE(SUM(CASE WHEN has_analysis >= 1 THEN 1 ELSE 0 END), 0)::int AS "analyzedCount",
        AVG(CASE WHEN has_analysis >= 1 THEN user_accuracy END) AS "avgAccuracy",
        AVG(CASE WHEN has_analysis >= 1 THEN user_acpl END) AS "avgAcpl",
        AVG(CASE WHEN has_analysis >= 1 THEN opening_accuracy END) AS "openingAcc",
        AVG(CASE WHEN has_analysis >= 1 THEN middlegame_accuracy END) AS "middlegameAcc",
        AVG(CASE WHEN has_analysis >= 1 THEN endgame_accuracy END) AS "endgameAcc",
        AVG(CASE WHEN has_analysis >= 1 THEN blunders END) AS "blundersPerGame",
        AVG(CASE WHEN has_analysis >= 1 THEN mistakes END) AS "mistakesPerGame",
        COALESCE(SUM(time_trouble_blunders), 0)::int AS "timeTroubleBlunders",
        COALESCE(SUM(CASE WHEN result = 'loss' AND (status = 'outoftime' OR status = 'timeout') THEN 1 ELSE 0 END), 0)::int AS "flaggedLosses",
        COALESCE(SUM(CASE WHEN result = 'win' AND (status = 'outoftime' OR status = 'timeout') THEN 1 ELSE 0 END), 0)::int AS "flaggedWins",
        COALESCE(SUM(CASE WHEN result = 'loss' AND status = 'mate' THEN 1 ELSE 0 END), 0)::int AS "matedLosses",
        COALESCE(SUM(CASE WHEN result = 'loss' AND status = 'resign' THEN 1 ELSE 0 END), 0)::int AS "resignedLosses"
      FROM games
      WHERE ${allSpeedFilter.where}
      GROUP BY speed
      ORDER BY games DESC`,
      allSpeedFilter.params
    ),
    db.query<{ speed: string; id: string; user_rating: number; created_at: number }>(
      `SELECT DISTINCT ON (speed) speed, id, user_rating, created_at
       FROM games
       WHERE ${allSpeedFilter.where} AND user_rating IS NOT NULL
       ORDER BY speed, user_rating DESC, created_at DESC`,
      allSpeedFilter.params
    ),
    db.query<{ speed: string; id: string; user_rating: number; created_at: number }>(
      `SELECT DISTINCT ON (speed) speed, id, user_rating, created_at
       FROM games
       WHERE ${allSpeedFilter.where} AND user_rating IS NOT NULL
       ORDER BY speed, user_rating ASC, created_at DESC`,
      allSpeedFilter.params
    ),
    db.query<{
      id: string;
      speed: string;
      created_at: number;
      status: string;
      user_color: string;
      result: string;
      user_rating: number | null;
      user_rating_diff: number | null;
      opponent_name: string;
      opponent_rating: number | null;
      clock_initial: number | null;
      clock_increment: number | null;
      ply_count: number;
      has_analysis: number;
      user_accuracy: number | null;
      user_acpl: number | null;
      blunders: number;
      mistakes: number;
      time_trouble_blunders: number;
    }>(
      `SELECT id, speed, created_at, status, user_color, result, user_rating, user_rating_diff,
              opponent_name, opponent_rating, clock_initial, clock_increment, ply_count,
              has_analysis, user_accuracy, user_acpl, blunders, mistakes, time_trouble_blunders
       FROM games WHERE ${where} ORDER BY created_at ASC`,
      params
    ),
  ]);

  const perfs = (userRow?.perfs_json as Record<string, Record<string, unknown>> | null) ?? {};
  const peakMap = new Map(peakGamesRes.rows.map((r) => [r.speed, { id: r.id, user_rating: r.user_rating, created_at: r.created_at }]));
  const lowMap = new Map(lowGamesRes.rows.map((r) => [r.speed, { id: r.id, user_rating: r.user_rating, created_at: r.created_at }]));

  const comparison = comparisonRes.rows.map((r) => {
    const games = Number(r.games ?? 0);
    const losses = Number(r.losses ?? 0);
    const speed = String(r.speed);
    const perfObj = perfs?.[speed] as
      | {
          percentile?: number;
          rank?: number;
          stat?: {
            bestWins?: { results?: unknown[] };
            worstLosses?: { results?: unknown[] };
          };
        }
      | undefined;

    return {
      speed,
      games,
      wins: Number(r.wins ?? 0),
      losses,
      draws: Number(r.draws ?? 0),
      winRate: pct(Number(r.wins ?? 0), games),
      analyzedCount: Number(r.analyzedCount ?? 0),
      avgAccuracy: round1(r.avgAccuracy as number | null),
      avgAcpl: round1(r.avgAcpl as number | null),
      openingAcc: round1(r.openingAcc as number | null),
      middlegameAcc: round1(r.middlegameAcc as number | null),
      endgameAcc: round1(r.endgameAcc as number | null),
      blundersPerGame: round1(r.blundersPerGame as number | null),
      mistakesPerGame: round1(r.mistakesPerGame as number | null),
      timeTroubleBlunders: Number(r.timeTroubleBlunders ?? 0),
      flaggedLosses: Number(r.flaggedLosses ?? 0),
      flagLossRate: pct(Number(r.flaggedLosses ?? 0), losses),
      flaggedWins: Number(r.flaggedWins ?? 0),
      matedLosses: Number(r.matedLosses ?? 0),
      resignedLosses: Number(r.resignedLosses ?? 0),
      peakGame: peakMap.get(speed) ?? null,
      lowGame: lowMap.get(speed) ?? null,
      percentile: perfObj?.percentile ?? null,
      rank: perfObj?.rank ?? null,
      bestWins: perfObj?.stat?.bestWins?.results?.slice(0, 3) ?? [],
      worstLosses: perfObj?.stat?.worstLosses?.results?.slice(0, 3) ?? [],
    };
  });

  const games = gamesRes.rows;

  const colorSplit = {
    white: { games: 0, wins: 0, losses: 0, draws: 0, accSum: 0, accN: 0 },
    black: { games: 0, wins: 0, losses: 0, draws: 0, accSum: 0, accN: 0 },
  };
  const terminations: Record<string, { wins: number; losses: number; draws: number }> = {};
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, games: 0, wins: 0, losses: 0, draws: 0 }));

  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curWin = 0;
  let curLoss = 0;
  const afterLossStats = { games: 0, wins: 0, losses: 0 };
  const afterWinStats = { games: 0, wins: 0, losses: 0 };
  let prevGame: (typeof games)[number] | null = null;
  const tiltBuckets = {
    "1st Loss": { nextGames: 0, nextWins: 0 },
    "2nd Loss+": { nextGames: 0, nextWins: 0 },
    "After Win": { nextGames: 0, nextWins: 0 },
  };

  for (const g of games) {
    const cs = g.user_color === "white" ? colorSplit.white : colorSplit.black;
    cs.games++;
    if (g.result === "win") cs.wins++;
    else if (g.result === "loss") cs.losses++;
    else cs.draws++;
    if (g.has_analysis >= 1 && g.user_accuracy !== null) {
      cs.accSum += g.user_accuracy;
      cs.accN++;
    }

    if (!terminations[g.status]) terminations[g.status] = { wins: 0, losses: 0, draws: 0 };
    if (g.result === "win") terminations[g.status].wins++;
    else if (g.result === "loss") terminations[g.status].losses++;
    else terminations[g.status].draws++;

    const hour = new Date(g.created_at).getUTCHours();
    hourly[hour].games++;
    if (g.result === "win") hourly[hour].wins++;
    else if (g.result === "loss") hourly[hour].losses++;
    else hourly[hour].draws++;

    if (prevGame && g.created_at - prevGame.created_at <= 30 * 60 * 1000) {
      if (prevGame.result === "loss") {
        afterLossStats.games++;
        if (g.result === "win") afterLossStats.wins++;
        else if (g.result === "loss") afterLossStats.losses++;
        if (curLoss >= 2) {
          tiltBuckets["2nd Loss+"].nextGames++;
          if (g.result === "win") tiltBuckets["2nd Loss+"].nextWins++;
        } else {
          tiltBuckets["1st Loss"].nextGames++;
          if (g.result === "win") tiltBuckets["1st Loss"].nextWins++;
        }
      } else if (prevGame.result === "win") {
        afterWinStats.games++;
        if (g.result === "win") afterWinStats.wins++;
        else if (g.result === "loss") afterWinStats.losses++;
        tiltBuckets["After Win"].nextGames++;
        if (g.result === "win") tiltBuckets["After Win"].nextWins++;
      }
    }

    if (g.result === "win") {
      curWin++;
      curLoss = 0;
      if (curWin > maxWinStreak) maxWinStreak = curWin;
    } else if (g.result === "loss") {
      curLoss++;
      curWin = 0;
      if (curLoss > maxLossStreak) maxLossStreak = curLoss;
    } else {
      curWin = 0;
      curLoss = 0;
    }
    prevGame = g;
  }

  const presetMap = new Map<
    string,
    { label: string; games: number; wins: number; losses: number; draws: number; flags: number; ttBlunders: number }
  >();
  for (const g of games) {
    const label = formatClockPreset(g.clock_initial, g.clock_increment);
    if (!presetMap.has(label)) {
      presetMap.set(label, { label, games: 0, wins: 0, losses: 0, draws: 0, flags: 0, ttBlunders: 0 });
    }
    const p = presetMap.get(label)!;
    p.games++;
    if (g.result === "win") p.wins++;
    else if (g.result === "loss") p.losses++;
    else p.draws++;
    if (g.result === "loss" && (g.status === "outoftime" || g.status === "timeout")) p.flags++;
    p.ttBlunders += g.time_trouble_blunders;
  }

  const ratedGames = games.filter((g) => g.user_rating !== null);
  const ratingHistory = (
    ratedGames.length > 500
      ? ratedGames.filter((_, idx, arr) => idx % Math.ceil(arr.length / 500) === 0 || idx === arr.length - 1)
      : ratedGames
  ).map((g) => ({
    id: g.id,
    speed: g.speed,
    created_at: g.created_at,
    user_rating: g.user_rating!,
    user_rating_diff: g.user_rating_diff,
    result: g.result,
    opponent_name: g.opponent_name,
  }));

  return {
    comparison,
    ratingHistory,
    colorSplit: {
      white: {
        games: colorSplit.white.games,
        wins: colorSplit.white.wins,
        losses: colorSplit.white.losses,
        draws: colorSplit.white.draws,
        winRate: pct(colorSplit.white.wins, colorSplit.white.games),
        avgAccuracy: colorSplit.white.accN > 0 ? round1(colorSplit.white.accSum / colorSplit.white.accN) : null,
      },
      black: {
        games: colorSplit.black.games,
        wins: colorSplit.black.wins,
        losses: colorSplit.black.losses,
        draws: colorSplit.black.draws,
        winRate: pct(colorSplit.black.wins, colorSplit.black.games),
        avgAccuracy: colorSplit.black.accN > 0 ? round1(colorSplit.black.accSum / colorSplit.black.accN) : null,
      },
    },
    terminations: Object.entries(terminations)
      .map(([status, c]) => ({ status, ...c, total: c.wins + c.losses + c.draws }))
      .sort((a, b) => b.total - a.total),
    timePresets: Array.from(presetMap.values())
      .map((p) => ({ ...p, winRate: pct(p.wins, p.games), flagLossRate: pct(p.flags, p.losses) }))
      .sort((a, b) => b.games - a.games),
    tilt: {
      maxWinStreak,
      maxLossStreak,
      afterWinWinRate: pct(afterWinStats.wins, afterWinStats.games),
      afterLossWinRate: pct(afterLossStats.wins, afterLossStats.games),
      afterWinGames: afterWinStats.games,
      afterLossGames: afterLossStats.games,
      buckets: Object.entries(tiltBuckets).map(([label, v]) => ({
        label,
        games: v.nextGames,
        winRate: pct(v.nextWins, v.nextGames),
      })),
    },
    hourly: hourly.map((h) => ({ ...h, winRate: pct(h.wins, h.games) })),
  };
}

export async function getLossesReport(
  db: PgQueryable,
  username: string,
  filters: FilterParams,
  opts: { reason?: string; phase?: string; page?: number; pageSize?: number }
) {
  const lower = username.toLowerCase();
  const { where, params, nextIdx } = buildFilterSql(lower, filters);

  const extraClauses: string[] = [];
  const extraParams: (string | number)[] = [];
  let idx = nextIdx;

  if (opts.reason && opts.reason !== "all") {
    if (opts.reason === "thrown") {
      extraClauses.push("has_analysis >= 1 AND max_advantage_cp >= 200");
    } else {
      extraClauses.push(`COALESCE(loss_reason, 'other') = $${idx++}`);
      extraParams.push(opts.reason);
    }
  }
  if (opts.phase && opts.phase !== "all") {
    extraClauses.push(`COALESCE(loss_phase, 'unknown') = $${idx++}`);
    extraParams.push(opts.phase);
  }
  const extraSql = extraClauses.length ? `AND ${extraClauses.join(" AND ")}` : "";

  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(50, Math.max(5, opts.pageSize ?? 20));
  const offset = (page - 1) * pageSize;

  const limitParamIdx = idx++;
  const offsetParamIdx = idx++;

  const [
    totalLossesRes,
    byReasonRes,
    byPhaseRes,
    thrownRes,
    tpRowsRes,
    filteredTotalRes,
    rowsRes,
    biggestThrowsRes,
  ] = await Promise.all([
    db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM games WHERE ${where} AND result = 'loss'`, params),
    db.query<{ reason: string; count: number; avgaccuracy: number | null; avgblunders: number | null }>(
      `SELECT COALESCE(loss_reason, 'other') AS reason, COUNT(*)::int AS count,
              AVG(CASE WHEN has_analysis >= 1 THEN user_accuracy END) AS avgaccuracy,
              AVG(CASE WHEN has_analysis >= 1 THEN blunders END) AS avgblunders
       FROM games
       WHERE ${where} AND result = 'loss'
       GROUP BY COALESCE(loss_reason, 'other')
       ORDER BY count DESC`,
      params
    ),
    db.query<{ phase: string; count: number }>(
      `SELECT COALESCE(loss_phase, 'unknown') AS phase, COUNT(*)::int AS count
       FROM games
       WHERE ${where} AND result = 'loss'
       GROUP BY COALESCE(loss_phase, 'unknown')
       ORDER BY count DESC`,
      params
    ),
    db.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM games WHERE ${where} AND result = 'loss' AND has_analysis >= 1 AND max_advantage_cp >= 200`,
      params
    ),
    db.query<{ turning_point_ply: number }>(
      `SELECT turning_point_ply FROM games WHERE ${where} AND result = 'loss' AND turning_point_ply IS NOT NULL`,
      params
    ),
    db.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM games WHERE ${where} AND result = 'loss' ${extraSql}`,
      [...params, ...extraParams]
    ),
    // Extract ONLY summary + turning_move JSONB node inside PostgreSQL instead of shipping 100KB blobs per game!
    db.query<
      Omit<GameRow, "raw_json" | "analyzed_json"> & {
        loss_summary: string | null;
        turning_move: Record<string, unknown> | null;
      }
    >(
      `SELECT id, speed, created_at, status, user_color, user_rating, user_rating_diff,
              opponent_name, opponent_rating, opening_eco, opening_name, has_analysis,
              user_accuracy, user_acpl, blunders, mistakes, loss_reason, loss_phase,
              turning_point_ply, max_advantage_cp, eval_at_move10_cp, time_trouble_blunders,
              analyzed_json->'lossDiagnosis'->>'summary' AS loss_summary,
              CASE
                WHEN turning_point_ply IS NOT NULL
                THEN analyzed_json->'moves'->turning_point_ply
                ELSE NULL
              END AS turning_move
       FROM games
       WHERE ${where} AND result = 'loss' ${extraSql}
       ORDER BY created_at DESC
       LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
      [...params, ...extraParams, pageSize, offset]
    ),
    db.query(
      `SELECT id, speed, created_at, opponent_name, opponent_rating, user_color, max_advantage_cp, turning_point_ply, loss_phase, opening_name
       FROM games
       WHERE ${where} AND result = 'loss' AND has_analysis >= 1 AND max_advantage_cp >= 200
       ORDER BY max_advantage_cp DESC
       LIMIT 6`,
      params
    ),
  ]);

  const totalLosses = totalLossesRes.rows[0]?.c ?? 0;
  const thrownGamesCount = thrownRes.rows[0]?.c ?? 0;
  const filteredTotal = filteredTotalRes.rows[0]?.c ?? 0;

  const buckets = [
    { label: "1–10", min: 1, max: 10, count: 0 },
    { label: "11–20", min: 11, max: 20, count: 0 },
    { label: "21–30", min: 21, max: 30, count: 0 },
    { label: "31–40", min: 31, max: 40, count: 0 },
    { label: "41+", min: 41, max: 999, count: 0 },
  ];
  for (const r of tpRowsRes.rows) {
    const moveNum = Math.floor(r.turning_point_ply / 2) + 1;
    const b = buckets.find((x) => moveNum >= x.min && moveNum <= x.max);
    if (b) b.count++;
  }

  const losses = rowsRes.rows.map((r) => {
    const m = r.turning_move;
    const turningMove = m
      ? {
          ply: Number(m.ply),
          moveNumber: Number(m.moveNumber),
          san: String(m.san),
          bestSan: m.bestSan ? String(m.bestSan) : null,
          evalBeforeCp: typeof m.evalBeforeCp === "number" ? m.evalBeforeCp : null,
          evalAfterCp: typeof m.evalAfterCp === "number" ? m.evalAfterCp : null,
          winPctLoss: typeof m.winPctLoss === "number" ? m.winPctLoss : null,
          clockRemainingSec: typeof m.clockRemainingSec === "number" ? m.clockRemainingSec : null,
          coachNote: String(m.coachNote ?? ""),
        }
      : null;

    return {
      id: r.id,
      speed: r.speed,
      created_at: r.created_at,
      status: r.status,
      user_color: r.user_color,
      user_rating: r.user_rating,
      user_rating_diff: r.user_rating_diff,
      opponent_name: r.opponent_name,
      opponent_rating: r.opponent_rating,
      opening_eco: r.opening_eco,
      opening_name: r.opening_name,
      has_analysis: r.has_analysis,
      user_accuracy: r.user_accuracy,
      user_acpl: r.user_acpl,
      blunders: r.blunders,
      mistakes: r.mistakes,
      loss_reason: r.loss_reason ?? "other",
      loss_reason_label: LOSS_REASON_LABELS[r.loss_reason ?? "other"] ?? "Other",
      loss_phase: r.loss_phase ?? "unknown",
      turning_point_ply: r.turning_point_ply,
      max_advantage_cp: r.max_advantage_cp,
      eval_at_move10_cp: r.eval_at_move10_cp,
      time_trouble_blunders: r.time_trouble_blunders,
      summary: r.loss_summary,
      turningMove,
    };
  });

  return {
    totalLosses,
    thrownGamesCount,
    thrownRate: pct(thrownGamesCount, totalLosses),
    byReason: byReasonRes.rows.map((r) => ({
      reason: r.reason,
      label: LOSS_REASON_LABELS[r.reason] ?? r.reason,
      count: r.count,
      share: pct(r.count, totalLosses),
      avgAccuracy: round1(r.avgaccuracy),
      avgBlunders: round1(r.avgblunders),
    })),
    byPhase: byPhaseRes.rows.map((r) => ({
      phase: r.phase,
      count: r.count,
      share: pct(r.count, totalLosses),
    })),
    moveHistogram: buckets,
    biggestThrows: biggestThrowsRes.rows,
    losses,
    pagination: {
      page,
      pageSize,
      total: filteredTotal,
      totalPages: Math.max(1, Math.ceil(filteredTotal / pageSize)),
    },
  };
}

export async function getPatternsReport(db: PgQueryable, username: string, filters: FilterParams) {
  const lower = username.toLowerCase();
  const { where, params } = buildFilterSql(lower, filters);
  const pFilter = buildFilterSql(lower, filters, "p");

  const [analyzedRes, recentIdsRes] = await Promise.all([
    db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM games WHERE ${where} AND has_analysis >= 1`, params),
    db.query<{ id: string }>(
      `SELECT id FROM games WHERE ${where} AND has_analysis >= 1 ORDER BY created_at DESC LIMIT 30`,
      params
    ),
  ]);

  const analyzedGames = analyzedRes.rows[0]?.c ?? 0;
  const recentIds = recentIdsRes.rows.map((r) => r.id);
  const recentCount = recentIds.length;
  const olderCount = Math.max(0, analyzedGames - recentCount);

  const groupedFilter = buildFilterSql(lower, filters);
  const recentParamIdx = groupedFilter.nextIdx;

  const [groupedRes, examplesRes, missedDrillsRes, mistakeDrillsRes] = await Promise.all([
    db.query<{
      category: "mistake" | "missed_pattern";
      pattern_type: PatternType;
      count: number;
      avgcploss: number;
      totalcploss: number;
      avgwinpctloss: number;
      recentcount: number;
      oldercount: number;
    }>(
      `SELECT category, pattern_type,
              COUNT(*)::int AS count,
              AVG(cp_loss) AS avgcploss,
              SUM(cp_loss)::int AS totalcploss,
              AVG(win_pct_loss) AS avgwinpctloss,
              COUNT(*) FILTER (WHERE game_id = ANY($${recentParamIdx}::text[]))::int AS recentcount,
              COUNT(*) FILTER (WHERE NOT (game_id = ANY($${recentParamIdx}::text[])))::int AS oldercount
       FROM pattern_events
       WHERE ${groupedFilter.where}
       GROUP BY category, pattern_type
       ORDER BY count DESC`,
      [...groupedFilter.params, recentIds]
    ),
    // Window function fetches at most 8 examples per (category, pattern_type) inside Postgres!
    db.query<Record<string, unknown>>(
      `SELECT * FROM (
         SELECT p.*, g.opponent_name, g.opponent_rating, g.opening_name, g.result AS game_result,
                ROW_NUMBER() OVER (PARTITION BY p.category, p.pattern_type ORDER BY p.created_at DESC) AS rn
         FROM pattern_events p
         JOIN games g ON g.id = p.game_id
         WHERE ${pFilter.where}
       ) ranked
       WHERE rn <= 8
       ORDER BY created_at DESC`,
      pFilter.params
    ),
    db.query<Record<string, unknown>>(
      `SELECT p.*, g.opponent_name, g.opponent_rating, g.opening_name, g.result AS game_result
       FROM pattern_events p
       JOIN games g ON g.id = p.game_id
       WHERE ${pFilter.where} AND p.category = 'missed_pattern' AND p.cp_loss >= 150 AND p.best_uci != ''
       ORDER BY p.cp_loss DESC
       LIMIT 60`,
      pFilter.params
    ),
    db.query<Record<string, unknown>>(
      `SELECT p.*, g.opponent_name, g.opponent_rating, g.opening_name, g.result AS game_result
       FROM pattern_events p
       JOIN games g ON g.id = p.game_id
       WHERE ${pFilter.where} AND p.category = 'mistake' AND p.cp_loss >= 220 AND p.best_uci != ''
       ORDER BY p.cp_loss DESC
       LIMIT 60`,
      pFilter.params
    ),
  ]);

  const examplesByKey = new Map<string, Record<string, unknown>[]>();
  for (const ev of examplesRes.rows) {
    const key = `${ev.category}:${ev.pattern_type}`;
    if (!examplesByKey.has(key)) examplesByKey.set(key, []);
    examplesByKey.get(key)!.push(ev);
  }

  const formatGroup = (g: (typeof groupedRes.rows)[number]) => {
    const key = `${g.category}:${g.pattern_type}`;
    const meta = PATTERN_META[g.pattern_type];
    const recentRate = recentCount > 0 ? (g.recentcount / recentCount) * 10 : 0;
    const olderRate = olderCount > 0 ? (g.oldercount / olderCount) * 10 : recentRate;
    const trend: "improving" | "worsening" | "steady" =
      olderCount < 10
        ? "steady"
        : recentRate < olderRate * 0.8
          ? "improving"
          : recentRate > olderRate * 1.2
            ? "worsening"
            : "steady";

    return {
      category: g.category,
      pattern_type: g.pattern_type,
      label: meta?.label ?? g.pattern_type,
      tip: meta?.shortTip ?? "",
      count: g.count,
      per10Games: analyzedGames > 0 ? Math.round((g.count / analyzedGames) * 100) / 10 : 0,
      avgCpLoss: Math.round(g.avgcploss),
      totalCpLoss: Math.round(g.totalcploss),
      avgWinPctLoss: round1(g.avgwinpctloss),
      trend,
      recentRate: round1(recentRate),
      olderRate: round1(olderRate),
      examples: examplesByKey.get(key) ?? [],
    };
  };

  const mistakes = groupedRes.rows.filter((g) => g.category === "mistake").map(formatGroup);
  const missedPatterns = groupedRes.rows.filter((g) => g.category === "missed_pattern").map(formatGroup);

  const seen = new Set<string>();
  const drills: Record<string, unknown>[] = [];
  for (const d of [...missedDrillsRes.rows, ...mistakeDrillsRes.rows]) {
    const key = `${d.game_id}:${d.ply}`;
    if (seen.has(key)) continue;
    seen.add(key);
    drills.push({
      ...d,
      label: PATTERN_META[d.pattern_type as PatternType]?.label ?? d.pattern_type,
    });
    if (drills.length >= 30) break;
  }

  return {
    analyzedGames,
    mistakes,
    missedPatterns,
    drills,
  };
}

export async function getOpeningsReport(
  db: PgQueryable,
  username: string,
  filters: FilterParams,
  color: "white" | "black" = "white",
  fen?: string
) {
  const lower = username.toLowerCase();
  const scopedFilters: FilterParams = { ...filters, color };
  const { where, params } = buildFilterSql(lower, scopedFilters);
  const oFilter = buildFilterSql(lower, scopedFilters, "o");
  const targetFen = fen ? fen.split(" ").slice(0, 4).join(" ") : START_FEN4;
  const fenParamIdx = oFilter.nextIdx;

  const [openingRes, devRes, treeRes, leaksRes] = await Promise.all([
    db.query<{
      eco: string;
      name: string;
      games: number;
      wins: number;
      losses: number;
      draws: number;
      avgeval10: number | null;
      avgopeningacc: number | null;
      avgaccuracy: number | null;
      avgcastlemove: number | null;
      castledgames: number;
    }>(
      `SELECT
        opening_eco AS eco,
        opening_name AS name,
        COUNT(*)::int AS games,
        COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
        COALESCE(SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END), 0)::int AS losses,
        COALESCE(SUM(CASE WHEN result = 'draw' THEN 1 ELSE 0 END), 0)::int AS draws,
        AVG(CASE WHEN has_analysis >= 1 THEN eval_at_move10_cp END) AS avgeval10,
        AVG(CASE WHEN has_analysis >= 1 THEN opening_accuracy END) AS avgopeningacc,
        AVG(CASE WHEN has_analysis >= 1 THEN user_accuracy END) AS avgaccuracy,
        AVG(CASE WHEN castled_move IS NOT NULL THEN castled_move END) AS avgcastlemove,
        COALESCE(SUM(CASE WHEN castled_move IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS castledgames
       FROM games
       WHERE ${where} AND opening_name IS NOT NULL
       GROUP BY opening_eco, opening_name
       ORDER BY games DESC`,
      params
    ),
    db.query<Record<string, number | null>>(
      `SELECT
        COUNT(*)::int AS total,
        COALESCE(SUM(CASE WHEN castled_move IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS castled,
        COALESCE(SUM(CASE WHEN castled_move IS NOT NULL AND result = 'win' THEN 1 ELSE 0 END), 0)::int AS "castledWins",
        COALESCE(SUM(CASE WHEN castled_move IS NULL AND ply_count >= 20 THEN 1 ELSE 0 END), 0)::int AS "uncastledLong",
        COALESCE(SUM(CASE WHEN castled_move IS NULL AND ply_count >= 20 AND result = 'win' THEN 1 ELSE 0 END), 0)::int AS "uncastledLongWins",
        AVG(CASE WHEN castled_move IS NOT NULL THEN castled_move END) AS "avgCastleMove",
        AVG(developed_minors_m10) AS "avgDevelopedMinors",
        COALESCE(SUM(CASE WHEN early_queen_move IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS "earlyQueenGames",
        COALESCE(SUM(CASE WHEN early_queen_move IS NOT NULL AND result = 'win' THEN 1 ELSE 0 END), 0)::int AS "earlyQueenWins",
        AVG(CASE WHEN has_analysis >= 1 THEN eval_at_move10_cp END) AS "avgEval10",
        AVG(CASE WHEN has_analysis >= 1 THEN opening_accuracy END) AS "avgOpeningAcc"
      FROM games WHERE ${where}`,
      params
    ),
    db.query<Record<string, unknown>>(
      `SELECT
        o.move_san,
        o.move_uci,
        o.fen_after,
        o.is_user_move,
        COUNT(*)::int AS games,
        COALESCE(SUM(CASE WHEN o.game_result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
        COALESCE(SUM(CASE WHEN o.game_result = 'loss' THEN 1 ELSE 0 END), 0)::int AS losses,
        COALESCE(SUM(CASE WHEN o.game_result = 'draw' THEN 1 ELSE 0 END), 0)::int AS draws,
        AVG(o.eval_after_cp) AS "avgEvalAfter",
        AVG(o.cp_loss) AS "avgCpLoss",
        MAX(o.best_san) AS "sampleBestSan"
      FROM opening_positions o
      WHERE ${oFilter.where} AND o.fen_before = $${fenParamIdx}
      GROUP BY o.move_san, o.move_uci, o.fen_after, o.is_user_move
      ORDER BY games DESC
      LIMIT 15`,
      [...oFilter.params, targetFen]
    ),
    db.query<Record<string, unknown>>(
      `SELECT
        o.fen_before,
        o.move_san,
        MAX(o.move_uci) AS move_uci,
        MAX(o.best_san) AS best_san,
        MAX(o.best_uci) AS best_uci,
        MIN(o.ply)::int AS ply,
        COUNT(*)::int AS count,
        AVG(o.cp_loss) AS "avgCpLoss",
        MAX(o.game_id) AS "sampleGameId",
        MAX(g.opening_name) AS opening_name,
        COALESCE(SUM(CASE WHEN o.game_result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins
      FROM opening_positions o
      JOIN games g ON g.id = o.game_id
      WHERE ${oFilter.where}
        AND o.is_user_move = 1
        AND o.cp_loss >= 75
        AND o.best_san IS NOT NULL
        AND o.best_san != o.move_san
      GROUP BY o.fen_before, o.move_san
      HAVING COUNT(*) >= 2
      ORDER BY count DESC, AVG(o.cp_loss) DESC
      LIMIT 12`,
      oFilter.params
    ),
  ]);

  const familyMap = new Map<
    string,
    {
      family: string;
      eco: string;
      games: number;
      wins: number;
      losses: number;
      draws: number;
      evalSum: number;
      evalN: number;
      opAccSum: number;
      opAccN: number;
      variations: {
        eco: string;
        name: string;
        games: number;
        wins: number;
        losses: number;
        draws: number;
        winRate: number;
        avgEval10: number | null;
        avgOpeningAcc: number | null;
        avgAccuracy: number | null;
        avgCastleMove: number | null;
        castledGames: number;
      }[];
    }
  >();

  for (const r of openingRes.rows) {
    const familyName = r.name.split(":")[0].trim();
    if (!familyMap.has(familyName)) {
      familyMap.set(familyName, {
        family: familyName,
        eco: r.eco ?? "",
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        evalSum: 0,
        evalN: 0,
        opAccSum: 0,
        opAccN: 0,
        variations: [],
      });
    }
    const f = familyMap.get(familyName)!;
    f.games += r.games;
    f.wins += r.wins;
    f.losses += r.losses;
    f.draws += r.draws;
    if (r.avgeval10 !== null) {
      f.evalSum += r.avgeval10 * r.games;
      f.evalN += r.games;
    }
    if (r.avgopeningacc !== null) {
      f.opAccSum += r.avgopeningacc * r.games;
      f.opAccN += r.games;
    }
    f.variations.push({
      eco: r.eco ?? "",
      name: r.name,
      games: r.games,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      winRate: pct(r.wins, r.games),
      avgEval10: round1(r.avgeval10),
      avgOpeningAcc: round1(r.avgopeningacc),
      avgAccuracy: round1(r.avgaccuracy),
      avgCastleMove: round1(r.avgcastlemove),
      castledGames: r.castledgames,
    });
  }

  const families = Array.from(familyMap.values())
    .map((f) => ({
      family: f.family,
      eco: f.eco,
      games: f.games,
      wins: f.wins,
      losses: f.losses,
      draws: f.draws,
      winRate: pct(f.wins, f.games),
      avgEval10: f.evalN > 0 ? Math.round(f.evalSum / f.evalN) : null,
      avgOpeningAcc: f.opAccN > 0 ? round1(f.opAccSum / f.opAccN) : null,
      variations: f.variations.sort((a, b) => b.games - a.games),
    }))
    .sort((a, b) => b.games - a.games);

  const devRow = devRes.rows[0] ?? {};
  const treeTotal = treeRes.rows.reduce((s, m) => s + Number(m.games ?? 0), 0);
  const treeMoves = treeRes.rows.map((m) => ({
    san: String(m.move_san),
    uci: String(m.move_uci),
    fenAfter: String(m.fen_after),
    isUserMove: Boolean(m.is_user_move),
    games: Number(m.games ?? 0),
    share: pct(Number(m.games ?? 0), treeTotal),
    wins: Number(m.wins ?? 0),
    losses: Number(m.losses ?? 0),
    draws: Number(m.draws ?? 0),
    winRate: pct(Number(m.wins ?? 0), Number(m.games ?? 0)),
    avgEvalAfterCp: m.avgEvalAfter !== null ? Math.round(Number(m.avgEvalAfter)) : null,
    avgCpLoss: m.avgCpLoss !== null ? Math.round(Number(m.avgCpLoss)) : null,
    sampleBestSan: m.sampleBestSan ? String(m.sampleBestSan) : null,
  }));

  const leaks = leaksRes.rows.map((l) => ({
    fenBefore: String(l.fen_before),
    moveSan: String(l.move_san),
    moveUci: String(l.move_uci),
    bestSan: l.best_san ? String(l.best_san) : null,
    bestUci: l.best_uci ? String(l.best_uci) : null,
    ply: Number(l.ply),
    moveNumber: Math.floor(Number(l.ply) / 2) + 1,
    count: Number(l.count),
    avgCpLoss: Math.round(Number(l.avgCpLoss)),
    sampleGameId: String(l.sampleGameId),
    openingName: String(l.opening_name ?? "Opening"),
    winRate: pct(Number(l.wins ?? 0), Number(l.count)),
  }));

  const studyPlan: { priority: number; title: string; detail: string; targetFen?: string; gameId?: string }[] = [];
  const totalDev = Number(devRow.total ?? 0);
  const castledRate = pct(Number(devRow.castled ?? 0), totalDev);
  const earlyQRate = pct(Number(devRow.earlyQueenGames ?? 0), totalDev);

  if (leaks[0]) {
    studyPlan.push({
      priority: 1,
      title: `Fix your #1 recurring leak: ${leaks[0].moveNumber}. ${leaks[0].moveSan} → ${leaks[0].bestSan}`,
      detail: `In ${leaks[0].openingName}, you played ${leaks[0].moveSan} ${leaks[0].count} times (avg -${(leaks[0].avgCpLoss / 100).toFixed(2)} pawns). Switching to ${leaks[0].bestSan} gives you an immediate boost.`,
      targetFen: leaks[0].fenBefore,
      gameId: leaks[0].sampleGameId,
    });
  }

  const weakFamily = families.filter((f) => f.games >= 5).sort((a, b) => a.winRate - b.winRate)[0];
  if (weakFamily) {
    studyPlan.push({
      priority: 2,
      title: `Repair your ${weakFamily.family} (${weakFamily.winRate}% winrate)`,
      detail: `Across ${weakFamily.games} games as ${color}, you score ${weakFamily.wins}W / ${weakFamily.losses}L${weakFamily.avgEval10 !== null ? ` with ${(weakFamily.avgEval10 / 100).toFixed(1)} avg eval at move 10` : ""}. Review the worst-performing sub-variation.`,
    });
  }

  const strongFamily = families.filter((f) => f.games >= 5).sort((a, b) => b.winRate - a.winRate)[0];
  if (strongFamily && strongFamily.family !== weakFamily?.family) {
    studyPlan.push({
      priority: 3,
      title: `Lean into your best weapon: ${strongFamily.family} (${strongFamily.winRate}%)`,
      detail: `You win ${strongFamily.winRate}% across ${strongFamily.games} games. Deepen your preparation here so opponents fall out of book first.`,
    });
  }

  if (castledRate < 65) {
    studyPlan.push({
      priority: 4,
      title: `Castle earlier (currently ${castledRate}% of games)`,
      detail: `When you castle as ${color}, you win ${pct(Number(devRow.castledWins ?? 0), Number(devRow.castled ?? 0))}%, compared to ${pct(Number(devRow.uncastledLongWins ?? 0), Number(devRow.uncastledLong ?? 0))}% in long games where you leave your king in the center.`,
    });
  }

  if (earlyQRate >= 15) {
    studyPlan.push({
      priority: 5,
      title: `Delay early Queen sorties (${earlyQRate}% of games)`,
      detail: `Bringing your queen out by move 6 leaves her vulnerable to tempo-gaining attacks while your minor pieces wait on the back rank.`,
    });
  }

  if (studyPlan.length < 5) {
    studyPlan.push({
      priority: studyPlan.length + 1,
      title: "Aim for 3+ minor pieces developed by move 10",
      detail: `Currently you average ${round1(devRow.avgDevelopedMinors) ?? 0}/4 minor pieces developed by move 10 as ${color}. Follow the knights-before-bishops and control-the-center checklist.`,
    });
  }

  return {
    color,
    development: {
      totalGames: totalDev,
      castledCount: Number(devRow.castled ?? 0),
      castledRate,
      castledWinRate: pct(Number(devRow.castledWins ?? 0), Number(devRow.castled ?? 0)),
      uncastledLongWinRate: pct(Number(devRow.uncastledLongWins ?? 0), Number(devRow.uncastledLong ?? 0)),
      avgCastleMove: round1(devRow.avgCastleMove),
      avgDevelopedMinors: round1(devRow.avgDevelopedMinors),
      earlyQueenGames: Number(devRow.earlyQueenGames ?? 0),
      earlyQueenRate: earlyQRate,
      earlyQueenWinRate: pct(Number(devRow.earlyQueenWins ?? 0), Number(devRow.earlyQueenGames ?? 0)),
      avgEval10: devRow.avgEval10 !== null && devRow.avgEval10 !== undefined ? Math.round(Number(devRow.avgEval10)) : null,
      avgOpeningAcc: round1(devRow.avgOpeningAcc),
    },
    families,
    treeFen: targetFen,
    treeMoves,
    leaks,
    studyPlan: studyPlan.slice(0, 5),
  };
}

export async function getTradesReport(
  db: PgQueryable,
  username: string,
  filters: FilterParams,
  opts: { type?: string; quality?: string; initiator?: string; page?: number; pageSize?: number }
) {
  const lower = username.toLowerCase();
  const { where, params } = buildFilterSql(lower, filters);
  const tFilter = buildFilterSql(lower, filters, "t");

  const extra: string[] = [];
  const extraParams: (string | number)[] = [];
  let idx = tFilter.nextIdx;

  if (opts.type && opts.type !== "all") {
    extra.push(`t.trade_type = $${idx++}`);
    extraParams.push(opts.type);
  }
  if (opts.quality && opts.quality !== "all") {
    if (opts.quality === "bad_or_blunder") {
      extra.push("t.quality IN ('bad', 'blunder')");
    } else {
      extra.push(`t.quality = $${idx++}`);
      extraParams.push(opts.quality);
    }
  }
  if (opts.initiator && opts.initiator !== "all") {
    extra.push(`t.initiator = $${idx++}`);
    extraParams.push(opts.initiator);
  }
  const extraSql = extra.length ? `AND ${extra.join(" AND ")}` : "";

  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(50, Math.max(5, opts.pageSize ?? 20));
  const offset = (page - 1) * pageSize;
  const limitIdx = idx++;
  const offsetIdx = idx++;

  const orderBy =
    opts.quality === "good"
      ? "t.eval_delta_cp DESC"
      : opts.quality === "blunder" || opts.quality === "bad_or_blunder"
        ? "t.eval_delta_cp ASC"
        : "t.created_at DESC";

  const [scorecardRes, byTypeRes, matrixRes, totalMatchingRes, eventsRes] = await Promise.all([
    db.query<Record<string, number | null>>(
      `SELECT
        COUNT(*)::int AS total,
        COALESCE(SUM(CASE WHEN initiator = 'user' AND trade_type != 'missed_simplification' THEN 1 ELSE 0 END), 0)::int AS "userInitiated",
        COALESCE(SUM(CASE WHEN quality = 'good' AND trade_type != 'missed_simplification' THEN 1 ELSE 0 END), 0)::int AS good,
        COALESCE(SUM(CASE WHEN quality = 'neutral' AND trade_type != 'missed_simplification' THEN 1 ELSE 0 END), 0)::int AS neutral,
        COALESCE(SUM(CASE WHEN quality = 'bad' AND trade_type != 'missed_simplification' THEN 1 ELSE 0 END), 0)::int AS bad,
        COALESCE(SUM(CASE WHEN quality = 'blunder' AND trade_type != 'missed_simplification' THEN 1 ELSE 0 END), 0)::int AS blunder,
        COALESCE(SUM(CASE WHEN trade_type = 'missed_simplification' THEN 1 ELSE 0 END), 0)::int AS "missedSimplifications",
        AVG(CASE WHEN trade_type != 'missed_simplification' THEN eval_delta_cp END) AS "avgDeltaCp",
        AVG(CASE WHEN initiator = 'user' AND trade_type != 'missed_simplification' THEN eval_delta_cp END) AS "avgUserDeltaCp"
      FROM trade_events WHERE ${where}`,
      params
    ),
    db.query<Record<string, unknown>>(
      `SELECT
        trade_type,
        COUNT(*)::int AS count,
        COALESCE(SUM(CASE WHEN initiator = 'user' THEN 1 ELSE 0 END), 0)::int AS "userInitiated",
        COALESCE(SUM(CASE WHEN quality = 'good' THEN 1 ELSE 0 END), 0)::int AS good,
        COALESCE(SUM(CASE WHEN quality = 'neutral' THEN 1 ELSE 0 END), 0)::int AS neutral,
        COALESCE(SUM(CASE WHEN quality IN ('bad','blunder') THEN 1 ELSE 0 END), 0)::int AS bad,
        COALESCE(SUM(CASE WHEN game_result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins,
        AVG(eval_delta_cp) AS "avgDeltaCp"
      FROM trade_events
      WHERE ${where}
      GROUP BY trade_type
      ORDER BY count DESC`,
      params
    ),
    db.query<Record<string, unknown>>(
      `SELECT
        material_context,
        initiator,
        COUNT(*)::int AS count,
        AVG(eval_delta_cp) AS "avgDeltaCp",
        COALESCE(SUM(CASE WHEN quality IN ('bad','blunder') THEN 1 ELSE 0 END), 0)::int AS "badCount",
        COALESCE(SUM(CASE WHEN quality = 'good' THEN 1 ELSE 0 END), 0)::int AS "goodCount",
        COALESCE(SUM(CASE WHEN game_result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins
      FROM trade_events
      WHERE ${where} AND trade_type != 'missed_simplification'
      GROUP BY material_context, initiator`,
      params
    ),
    db.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM trade_events t WHERE ${tFilter.where} ${extraSql}`,
      [...tFilter.params, ...extraParams]
    ),
    db.query<Record<string, unknown>>(
      `SELECT t.*, g.opponent_name, g.opponent_rating, g.opening_name
       FROM trade_events t
       JOIN games g ON g.id = t.game_id
       WHERE ${tFilter.where} ${extraSql}
       ORDER BY ${orderBy}
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...tFilter.params, ...extraParams, pageSize, offset]
    ),
  ]);

  const scorecard = scorecardRes.rows[0] ?? {};
  const byType = byTypeRes.rows.map((r) => ({
    trade_type: String(r.trade_type) as TradeType,
    label: TRADE_LABELS[String(r.trade_type) as TradeType] ?? String(r.trade_type),
    count: Number(r.count ?? 0),
    userInitiated: Number(r.userInitiated ?? 0),
    good: Number(r.good ?? 0),
    neutral: Number(r.neutral ?? 0),
    bad: Number(r.bad ?? 0),
    winRate: pct(Number(r.wins ?? 0), Number(r.count ?? 0)),
    avgDeltaCp: Math.round(Number(r.avgDeltaCp ?? 0)),
  }));

  const matrix = matrixRes.rows.map((m) => ({
    material_context: String(m.material_context),
    initiator: String(m.initiator),
    count: Number(m.count ?? 0),
    avgDeltaCp: Math.round(Number(m.avgDeltaCp ?? 0)),
    badRate: pct(Number(m.badCount ?? 0), Number(m.count ?? 0)),
    goodRate: pct(Number(m.goodCount ?? 0), Number(m.count ?? 0)),
    winRate: pct(Number(m.wins ?? 0), Number(m.count ?? 0)),
  }));

  const queenStats = byType.find((t) => t.trade_type === "queen_trade");
  const missedSimpCount = Number(scorecard.missedSimplifications ?? 0);

  const insights: string[] = [];
  if (queenStats && queenStats.count >= 5) {
    insights.push(
      `Queen trades (${queenStats.count} games): average eval swing ${(queenStats.avgDeltaCp / 100).toFixed(2)} pawns, ${queenStats.winRate}% winrate.`
    );
  }
  const bForN = byType.find((t) => t.trade_type === "bishop_for_knight");
  const nForB = byType.find((t) => t.trade_type === "knight_for_bishop");
  if (bForN && nForB) {
    insights.push(
      `Minor piece preference: B→N averages ${(bForN.avgDeltaCp / 100).toFixed(2)} (${bForN.count}x) vs N→B averaging ${(nForB.avgDeltaCp / 100).toFixed(2)} (${nForB.count}x).`
    );
  }
  if (missedSimpCount > 0) {
    insights.push(
      `You missed ${missedSimpCount} simplification opportunity${missedSimpCount === 1 ? "" : "ies"} when up ≥ +2 material—trading pieces while ahead reduces counterplay.`
    );
  }
  const aheadUser = matrix.find((m) => m.material_context === "ahead" && m.initiator === "user");
  const behindUser = matrix.find((m) => m.material_context === "behind" && m.initiator === "user");
  if (aheadUser && behindUser) {
    insights.push(
      `When behind in material, your initiated trades average ${(behindUser.avgDeltaCp / 100).toFixed(2)} (${behindUser.badRate}% bad) vs ${(aheadUser.avgDeltaCp / 100).toFixed(2)} when ahead. Avoid trading pieces when you are down material!`
    );
  }

  const totalMatching = totalMatchingRes.rows[0]?.c ?? 0;

  return {
    scorecard: {
      total: Number(scorecard.total ?? 0),
      userInitiated: Number(scorecard.userInitiated ?? 0),
      good: Number(scorecard.good ?? 0),
      neutral: Number(scorecard.neutral ?? 0),
      bad: Number(scorecard.bad ?? 0),
      blunder: Number(scorecard.blunder ?? 0),
      missedSimplifications: missedSimpCount,
      avgDeltaCp: Math.round(Number(scorecard.avgDeltaCp ?? 0)),
      avgUserDeltaCp: Math.round(Number(scorecard.avgUserDeltaCp ?? 0)),
    },
    byType,
    matrix,
    insights,
    events: eventsRes.rows.map((e) => ({
      ...e,
      trade_label: TRADE_LABELS[String(e.trade_type) as TradeType] ?? String(e.trade_type),
    })),
    pagination: {
      page,
      pageSize,
      total: totalMatching,
      totalPages: Math.max(1, Math.ceil(totalMatching / pageSize)),
    },
  };
}

export async function getGamesList(
  db: PgQueryable,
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
  }
) {
  const lower = username.toLowerCase();
  const { where, params, nextIdx } = buildFilterSql(lower, filters);
  const extra: string[] = [];
  const extraParams: (string | number)[] = [];
  let idx = nextIdx;

  if (opts.result && opts.result !== "all") {
    extra.push(`result = $${idx++}`);
    extraParams.push(opts.result);
  }
  if (opts.status && opts.status !== "all") {
    extra.push(`status = $${idx++}`);
    extraParams.push(opts.status);
  }
  if (opts.analyzed === "yes") {
    extra.push("has_analysis >= 1");
  } else if (opts.analyzed === "no") {
    extra.push("has_analysis = 0");
  }
  if (opts.search && opts.search.trim()) {
    const q = `%${escapeLike(opts.search.trim().slice(0, 80))}%`;
    const pIdx = idx++;
    extra.push(
      `(opponent_name ILIKE $${pIdx} ESCAPE '\\' OR opening_name ILIKE $${pIdx} ESCAPE '\\' OR opening_eco ILIKE $${pIdx} ESCAPE '\\' OR id ILIKE $${pIdx} ESCAPE '\\')`
    );
    extraParams.push(q);
  }

  const extraSql = extra.length ? `AND ${extra.join(" AND ")}` : "";
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(100, Math.max(10, opts.pageSize ?? 25));
  const offset = (page - 1) * pageSize;
  const limitIdx = idx++;
  const offsetIdx = idx++;

  let orderBy = "created_at DESC";
  switch (opts.sort) {
    case "oldest":
      orderBy = "created_at ASC";
      break;
    case "accuracy_desc":
      orderBy = "(has_analysis >= 1) DESC, user_accuracy DESC NULLS LAST";
      break;
    case "accuracy_asc":
      orderBy = "(has_analysis >= 1) DESC, user_accuracy ASC NULLS LAST";
      break;
    case "blunders_desc":
      orderBy = "blunders DESC, created_at DESC";
      break;
    case "rating_desc":
      orderBy = "opponent_rating DESC NULLS LAST, created_at DESC";
      break;
  }

  const [totalRes, gamesRes] = await Promise.all([
    db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM games WHERE ${where} ${extraSql}`, [
      ...params,
      ...extraParams,
    ]),
    db.query(
      `SELECT id, rated, speed, perf, created_at, status, user_color, result,
              user_rating, user_rating_diff, opponent_name, opponent_rating,
              opening_eco, opening_name, clock_initial, clock_increment, ply_count,
              has_analysis, user_accuracy, opponent_accuracy, user_acpl,
              opening_accuracy, middlegame_accuracy, endgame_accuracy,
              estimated_rating, inaccuracies, mistakes, blunders, misses, brilliants, greats,
              loss_reason, loss_phase, turning_point_ply, max_advantage_cp, time_trouble_blunders
       FROM games
       WHERE ${where} ${extraSql}
       ORDER BY ${orderBy}
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, ...extraParams, pageSize, offset]
    ),
  ]);

  const total = totalRes.rows[0]?.c ?? 0;

  return {
    games: gamesRes.rows,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getGameDetail(db: PgQueryable, gameId: string) {
  const [gameRes, patternsRes, tradesRes] = await Promise.all([
    db.query<
      Omit<GameRow, "raw_json"> & {
        white_player: unknown;
        black_player: unknown;
      }
    >(
      `SELECT id, username_lower, rated, variant, speed, perf, created_at, last_move_at, status,
              user_color, result, user_rating, user_rating_diff, opponent_name, opponent_rating,
              opening_eco, opening_name, opening_ply, clock_initial, clock_increment, ply_count,
              has_analysis, user_accuracy, opponent_accuracy, user_acpl,
              opening_accuracy, middlegame_accuracy, endgame_accuracy, estimated_rating,
              inaccuracies, mistakes, blunders, misses, brilliants, greats,
              loss_reason, loss_phase, turning_point_ply, max_advantage_cp, eval_at_move10_cp,
              castled_move, developed_minors_m10, early_queen_move, time_trouble_blunders,
              analyzed_json,
              raw_json->'players'->'white' AS white_player,
              raw_json->'players'->'black' AS black_player
       FROM games WHERE id = $1`,
      [gameId]
    ),
    db.query<Record<string, unknown>>("SELECT * FROM pattern_events WHERE game_id = $1 ORDER BY ply ASC", [gameId]),
    db.query<Record<string, unknown>>("SELECT * FROM trade_events WHERE game_id = $1 ORDER BY ply ASC", [gameId]),
  ]);

  const row = gameRes.rows[0];
  if (!row) return null;

  const analyzed = (
    typeof row.analyzed_json === "string" ? JSON.parse(row.analyzed_json) : row.analyzed_json
  ) as AnalyzedGamePayload;

  return {
    meta: {
      id: row.id,
      username_lower: row.username_lower,
      rated: Boolean(row.rated),
      variant: row.variant,
      speed: row.speed,
      perf: row.perf,
      created_at: row.created_at,
      last_move_at: row.last_move_at,
      status: row.status,
      user_color: row.user_color,
      result: row.result,
      user_rating: row.user_rating,
      user_rating_diff: row.user_rating_diff,
      opponent_name: row.opponent_name,
      opponent_rating: row.opponent_rating,
      opening_eco: row.opening_eco,
      opening_name: row.opening_name,
      opening_ply: row.opening_ply,
      clock_initial: row.clock_initial,
      clock_increment: row.clock_increment,
      ply_count: row.ply_count,
      has_analysis: row.has_analysis >= 1,
      user_accuracy: row.user_accuracy,
      opponent_accuracy: row.opponent_accuracy,
      user_acpl: row.user_acpl,
      opening_accuracy: row.opening_accuracy,
      middlegame_accuracy: row.middlegame_accuracy,
      endgame_accuracy: row.endgame_accuracy,
      estimated_rating: row.estimated_rating,
      inaccuracies: row.inaccuracies,
      mistakes: row.mistakes,
      blunders: row.blunders,
      misses: row.misses,
      brilliants: row.brilliants,
      greats: row.greats,
      loss_reason: row.loss_reason,
      loss_reason_label: row.loss_reason ? LOSS_REASON_LABELS[row.loss_reason] ?? row.loss_reason : null,
      loss_phase: row.loss_phase,
      turning_point_ply: row.turning_point_ply,
      max_advantage_cp: row.max_advantage_cp,
      eval_at_move10_cp: row.eval_at_move10_cp,
      castled_move: row.castled_move,
      developed_minors_m10: row.developed_minors_m10,
      early_queen_move: row.early_queen_move,
      time_trouble_blunders: row.time_trouble_blunders,
      whitePlayer: row.white_player,
      blackPlayer: row.black_player,
    },
    analyzed,
    patterns: patternsRes.rows.map((p) => ({
      ...p,
      label: PATTERN_META[p.pattern_type as PatternType]?.label ?? p.pattern_type,
    })),
    trades: tradesRes.rows.map((t) => ({
      ...t,
      trade_label: TRADE_LABELS[t.trade_type as TradeType] ?? t.trade_type,
    })),
  };
}
