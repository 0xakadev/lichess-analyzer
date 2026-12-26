import { Chess, type Square, type PieceSymbol, type Color as ChessColor, type Move } from "chess.js";
import type {
  Color,
  MissedPatternType,
  MistakePatternType,
  PatternEvent,
  Phase,
} from "./types";
import { PIECE_NAMES, PIECE_VALUES } from "./types";

export interface PatternDetectInput {
  gameId: string;
  usernameLower: string;
  speed: string;
  userColor: Color;
  createdAt: number;
  ply: number;
  phase: Phase;
  fenBefore: string;
  fenAfter: string;
  playedSan: string;
  playedUci: string;
  playedFrom: string;
  playedTo: string;
  playedPiece: string;
  playedCaptured: string | null;
  bestSan: string | null;
  bestUci: string | null;
  variation: string | null;
  variationMovesSan: string[];
  evalBeforeCp: number;
  evalAfterCp: number;
  mateBefore: number | null;
  mateAfter: number | null;
  cpLoss: number;
  winPctLoss: number;
  clockRemainingSec: number | null;
  clockInitialSec: number | null;
  materialDiffBefore: number; // positive = user ahead
  lichessJudgment: string | null;
  isTradeBlunder: boolean;
  isBestTrade: boolean;
  isBestCapture: boolean;
}

interface BoardCache {
  getBefore: () => Chess | null;
  getAfterBest: () => { chess: Chess; move: Move } | null;
  getAfterPlayed: () => Chess | null;
  getLegalEnemyCapturesByDest: () => Map<string, Array<{ from: Square; piece: PieceSymbol }>>;
}

function createBoardCache(fenBefore: string, fenAfter: string, bestUci: string | null): BoardCache {
  let beforeLoaded = false;
  let before: Chess | null = null;
  let afterBestLoaded = false;
  let afterBest: { chess: Chess; move: Move } | null = null;
  let afterPlayedLoaded = false;
  let afterPlayed: Chess | null = null;
  let capturesMap: Map<string, Array<{ from: Square; piece: PieceSymbol }>> | null = null;

  const getBefore = (): Chess | null => {
    if (!beforeLoaded) {
      beforeLoaded = true;
      try {
        before = new Chess(fenBefore);
      } catch {
        before = null;
      }
    }
    return before;
  };

  const getAfterBest = (): { chess: Chess; move: Move } | null => {
    if (!afterBestLoaded) {
      afterBestLoaded = true;
      if (!bestUci || bestUci.length < 4) {
        afterBest = null;
      } else {
        try {
          const chess = new Chess(fenBefore);
          const mv = chess.move({
            from: bestUci.slice(0, 2),
            to: bestUci.slice(2, 4),
            promotion: bestUci.length > 4 ? bestUci[4] : undefined,
          });
          afterBest = mv ? { chess, move: mv } : null;
        } catch {
          afterBest = null;
        }
      }
    }
    return afterBest;
  };

  const getAfterPlayed = (): Chess | null => {
    if (!afterPlayedLoaded) {
      afterPlayedLoaded = true;
      try {
        afterPlayed = new Chess(fenAfter);
      } catch {
        afterPlayed = null;
      }
    }
    return afterPlayed;
  };

  const getLegalEnemyCapturesByDest = (): Map<string, Array<{ from: Square; piece: PieceSymbol }>> => {
    if (capturesMap) return capturesMap;
    capturesMap = new Map();
    const after = getAfterPlayed();
    if (!after) return capturesMap;
    try {
      const moves = after.moves({ verbose: true });
      for (const m of moves) {
        if (m.captured) {
          let list = capturesMap.get(m.to);
          if (!list) {
            list = [];
            capturesMap.set(m.to, list);
          }
          list.push({ from: m.from as Square, piece: m.piece });
        }
      }
    } catch {
      // ignore
    }
    return capturesMap;
  };

  return { getBefore, getAfterBest, getAfterPlayed, getLegalEnemyCapturesByDest };
}

function toChessColor(c: Color): ChessColor {
  return c === "white" ? "w" : "b";
}

function opposite(c: ChessColor): ChessColor {
  return c === "w" ? "b" : "w";
}

function isPromotionMove(uci: string | null, san: string | null): boolean {
  if (san && san.includes("=")) return true;
  if (uci && uci.length === 5 && /[qrbn]/.test(uci[4])) return true;
  return false;
}

function minPieceVal(chess: Chess, squares: Square[]): number {
  let best = 100;
  for (const sq of squares) {
    const p = chess.get(sq);
    if (!p) continue;
    const v = p.type === "k" ? 10 : (PIECE_VALUES[p.type] ?? 0);
    if (v < best) best = v;
  }
  return best;
}

function countAttackedHighValueTargets(
  chess: Chess,
  attackerSquare: Square,
  attackerColor: ChessColor
): { square: Square; type: PieceSymbol; value: number; attackers: number; defenders: number }[] {
  const enemy = opposite(attackerColor);
  const attacked: { square: Square; type: PieceSymbol; value: number; attackers: number; defenders: number }[] = [];
  const board = chess.board();
  for (const row of board) {
    for (const piece of row) {
      if (!piece || piece.color !== enemy) continue;
      if (piece.type === "p") continue;
      const attackers = chess.attackers(piece.square, attackerColor);
      if (attackers.includes(attackerSquare)) {
        const defenders = piece.type === "k" ? [] : chess.attackers(piece.square, enemy);
        attacked.push({
          square: piece.square,
          type: piece.type,
          value: piece.type === "k" ? 100 : (PIECE_VALUES[piece.type] ?? 0),
          attackers: attackers.length,
          defenders: defenders.length,
        });
      }
    }
  }
  return attacked;
}

function detectBackRankVulnerability(chess: Chess, kingColor: ChessColor): boolean {
  const kingSquares = chess.findPiece({ type: "k", color: kingColor });
  if (kingSquares.length === 0) return false;
  const kingSq = kingSquares[0];
  const rank = kingSq[1];
  const backRank = kingColor === "w" ? "1" : "8";
  if (rank !== backRank) return false;
  const escapeRank = kingColor === "w" ? "2" : "7";
  const fileIdx = kingSq.charCodeAt(0) - 97;
  let blockedCount = 0;
  let possibleSquares = 0;
  for (let df = -1; df <= 1; df++) {
    const f = fileIdx + df;
    if (f < 0 || f > 7) continue;
    possibleSquares++;
    const sq = `${String.fromCharCode(97 + f)}${escapeRank}` as Square;
    const p = chess.get(sq);
    if (p && p.color === kingColor && p.type === "p") {
      blockedCount++;
    }
  }
  return possibleSquares >= 2 && blockedCount === possibleSquares;
}

function detectForkFromBestMove(cache: BoardCache, moverColor: ChessColor): string | null {
  const ab = cache.getAfterBest();
  if (!ab) return null;
  const { chess, move: mv } = ab;
  const enemy = opposite(moverColor);
  const targets = countAttackedHighValueTargets(chess, mv.to as Square, moverColor);
  const movingVal = PIECE_VALUES[mv.piece] ?? 0;

  const valuableTargets = targets.filter(
    (t) =>
      t.type === "k" ||
      t.value > movingVal ||
      (t.value >= 3 && (t.defenders === 0 || t.attackers > t.defenders))
  );
  if (valuableTargets.length < 2) return null;

  const hasKingTarget = valuableTargets.some((t) => t.type === "k");
  if (!hasKingTarget) {
    const enemyAttackersOfForkSq = chess.attackers(mv.to as Square, enemy);
    if (enemyAttackersOfForkSq.length > 0) {
      const friendlyDefendersOfForkSq = chess.attackers(mv.to as Square, moverColor);
      const minEnemyAttackerVal = minPieceVal(chess, enemyAttackersOfForkSq);
      const forkSquareSafe =
        friendlyDefendersOfForkSq.length >= enemyAttackersOfForkSq.length &&
        minEnemyAttackerVal >= movingVal;
      if (!forkSquareSafe) return null;
    }
  }

  const names = valuableTargets
    .slice(0, 2)
    .map((t) => `${PIECE_NAMES[t.type]} on ${t.square}`);
  return `${mv.san} forks the ${names[0]} and ${names[1]}`;
}

function detectDiscoveredAttack(cache: BoardCache, moverColor: ChessColor): string | null {
  const before = cache.getBefore();
  const ab = cache.getAfterBest();
  if (!before || !ab) return null;
  const { chess: after, move: mv } = ab;
  const enemy = opposite(moverColor);

  const highTargets = before
    .board()
    .flat()
    .filter((p): p is NonNullable<typeof p> => !!p && p.color === enemy && (p.type === "q" || p.type === "r" || p.type === "k"));

  const beforeAttacked = new Map<string, Set<string>>();
  for (const t of highTargets) {
    beforeAttacked.set(t.square, new Set(before.attackers(t.square, moverColor)));
  }

  for (const t of highTargets) {
    const nowOnTarget = after.get(t.square);
    if (!nowOnTarget || nowOnTarget.color !== enemy) continue;
    const oldAttackers = beforeAttacked.get(t.square) ?? new Set();
    const newAttackers = after.attackers(t.square, moverColor);
    for (const atkSq of newAttackers) {
      if (atkSq !== mv.to && !oldAttackers.has(atkSq)) {
        const slider = after.get(atkSq);
        if (slider && (slider.type === "b" || slider.type === "r" || slider.type === "q")) {
          return `${mv.san} uncovers a discovered attack by the ${PIECE_NAMES[slider.type]} on ${atkSq} against the ${PIECE_NAMES[t.type]} on ${t.square}`;
        }
      }
    }
  }
  return null;
}

function detectPinOrSkewer(cache: BoardCache, moverColor: ChessColor): string | null {
  const ab = cache.getAfterBest();
  if (!ab) return null;
  const { chess, move: mv } = ab;
  if (mv.piece !== "b" && mv.piece !== "r" && mv.piece !== "q") return null;

  const enemy = opposite(moverColor);
  const dirs: [number, number][] =
    mv.piece === "b"
      ? [[1, 1], [1, -1], [-1, 1], [-1, -1]]
      : mv.piece === "r"
        ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
        : [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

  const startFile = mv.to.charCodeAt(0) - 97;
  const startRank = parseInt(mv.to[1], 10) - 1;

  for (const [df, dr] of dirs) {
    let f = startFile + df;
    let r = startRank + dr;
    const hit: { sq: Square; type: PieceSymbol; color: ChessColor }[] = [];
    while (f >= 0 && f < 8 && r >= 0 && r < 8 && hit.length < 2) {
      const sq = `${String.fromCharCode(97 + f)}${r + 1}` as Square;
      const p = chess.get(sq);
      if (p) {
        hit.push({ sq, type: p.type, color: p.color });
      }
      f += df;
      r += dr;
    }
    if (hit.length === 2 && hit[0].color === enemy && hit[1].color === enemy) {
      const v0 = hit[0].type === "k" ? 100 : (PIECE_VALUES[hit[0].type] ?? 0);
      const v1 = hit[1].type === "k" ? 100 : (PIECE_VALUES[hit[1].type] ?? 0);
      if (v1 > v0 && v0 >= 1 && v1 >= 5) {
        return `${mv.san} pins the ${PIECE_NAMES[hit[0].type]} on ${hit[0].sq} to the ${PIECE_NAMES[hit[1].type]} on ${hit[1].sq}`;
      }
      if (v0 >= 5 && v1 >= 3 && v0 > v1) {
        return `${mv.san} skewers the ${PIECE_NAMES[hit[0].type]} on ${hit[0].sq} and ${PIECE_NAMES[hit[1].type]} on ${hit[1].sq}`;
      }
    }
  }
  return null;
}

function detectHangingPieceLeft(
  cache: BoardCache,
  playedTo: string,
  userChessColor: ChessColor
): string | null {
  const chess = cache.getAfterPlayed();
  if (!chess) return null;
  const legalCapturesByDest = cache.getLegalEnemyCapturesByDest();
  const board = chess.board();
  let bestHanging: { priority: number; reason: string } | null = null;

  for (const row of board) {
    for (const p of row) {
      if (!p || p.color !== userChessColor || p.type === "k" || p.type === "p") continue;
      // Require at least one legal opponent capture (eliminates pinned-attacker false positives)
      const legalAttackers = legalCapturesByDest.get(p.square);
      if (!legalAttackers || legalAttackers.length === 0) continue;

      const defenders = chess.attackers(p.square, userChessColor);
      const minLegalAttackerVal = Math.min(
        ...legalAttackers.map((a) => (a.piece === "k" ? 10 : (PIECE_VALUES[a.piece] ?? 0)))
      );
      const myVal = PIECE_VALUES[p.type] ?? 0;

      const isUndefended = defenders.length === 0;
      const isEnPriseToCheaper = minLegalAttackerVal < myVal;
      const isOutnumbered = legalAttackers.length > defenders.length;

      if (isUndefended || isEnPriseToCheaper || isOutnumbered) {
        const priority = (p.square === playedTo ? 10 : 0) + myVal;
        if (!bestHanging || priority > bestHanging.priority) {
          const reason = isUndefended
            ? `left your ${PIECE_NAMES[p.type]} on ${p.square} undefended`
            : isEnPriseToCheaper
              ? `allowed a lower-value piece to win your ${PIECE_NAMES[p.type]} on ${p.square}`
              : `left your ${PIECE_NAMES[p.type]} on ${p.square} outnumbered (${legalAttackers.length} attackers vs ${defenders.length} defender${defenders.length === 1 ? "" : "s"})`;
          bestHanging = { priority, reason };
        }
      }
    }
  }
  return bestHanging?.reason ?? null;
}

function detectMissedHangingCapture(
  cache: BoardCache,
  bestUci: string,
  moverColor: ChessColor
): string | null {
  const before = cache.getBefore();
  const ab = cache.getAfterBest();
  if (!before || !ab) return null;

  const targetSq = bestUci.slice(2, 4) as Square;
  const victim = before.get(targetSq);
  if (!victim || victim.color === moverColor || victim.type === "p") return null;

  const enemy = opposite(moverColor);
  const ourAttackersBefore = before.attackers(targetSq, moverColor);
  const defenders = before.attackers(targetSq, enemy);
  const mv = ab.move;
  const victimVal = PIECE_VALUES[victim.type] ?? 0;
  const moverVal = PIECE_VALUES[mv.piece] ?? 0;

  const isFree = defenders.length === 0;
  const isMuchMoreValuable = victimVal >= moverVal + 2;
  const isOutnumbered = ourAttackersBefore.length > defenders.length && victimVal >= moverVal;

  if (isFree || isMuchMoreValuable || isOutnumbered) {
    return `${mv.san} wins the ${isFree ? "free" : "hanging"} ${PIECE_NAMES[victim.type]} on ${targetSq}`;
  }
  return null;
}

export function detectPatternsForMove(input: PatternDetectInput): PatternEvent[] {
  const events: PatternEvent[] = [];
  const { cpLoss, winPctLoss, bestSan, bestUci, fenBefore, fenAfter, userColor } = input;

  if (!bestSan || !bestUci) return events;
  // Only record meaningful errors
  if (winPctLoss < 8 && cpLoss < 120 && input.lichessJudgment !== "Blunder" && input.lichessJudgment !== "Mistake") {
    return events;
  }

  const moverColor = toChessColor(userColor);
  const mateBeforeForUser =
    input.mateBefore === null ? null : userColor === "white" ? input.mateBefore : -input.mateBefore;
  const mateAfterForUser =
    input.mateAfter === null ? null : userColor === "white" ? input.mateAfter : -input.mateAfter;
  const evalBeforeUser = userColor === "white" ? input.evalBeforeCp : -input.evalBeforeCp;
  const evalAfterUser = userColor === "white" ? input.evalAfterCp : -input.evalAfterCp;

  // Lazy board cache cuts Chess parses from up to 9 down to at most 3 per move
  const cache = createBoardCache(fenBefore, fenAfter, bestUci);

  const base = {
    game_id: input.gameId,
    username_lower: input.usernameLower,
    speed: input.speed,
    user_color: userColor,
    created_at: input.createdAt,
    ply: input.ply,
    phase: input.phase,
    fen_before: fenBefore,
    played_san: input.playedSan,
    played_uci: input.playedUci,
    best_san: bestSan,
    best_uci: bestUci,
    variation: input.variation,
    eval_before_cp: input.evalBeforeCp,
    eval_after_cp: input.evalAfterCp,
    cp_loss: Math.round(cpLoss),
    win_pct_loss: Math.round(winPctLoss * 10) / 10,
    clock_remaining_sec: input.clockRemainingSec,
  };

  const pushMistake = (type: MistakePatternType, explanation: string) => {
    if (!events.some((e) => e.category === "mistake" && e.pattern_type === type)) {
      events.push({ ...base, category: "mistake", pattern_type: type, explanation });
    }
  };

  const pushMissed = (type: MissedPatternType, explanation: string) => {
    if (!events.some((e) => e.category === "missed_pattern" && e.pattern_type === type)) {
      events.push({ ...base, category: "missed_pattern", pattern_type: type, explanation });
    }
  };

  const timeThreshold =
    input.clockInitialSec !== null && input.clockInitialSec <= 60
      ? 5
      : input.clockInitialSec !== null && input.clockInitialSec <= 180
        ? 10
        : input.clockInitialSec !== null && input.clockInitialSec <= 600
          ? 20
          : 30;

  // --- MISSED PATTERNS (what you failed to play) ---
  if (
    mateBeforeForUser !== null &&
    mateBeforeForUser > 0 &&
    mateBeforeForUser <= 8 &&
    (mateAfterForUser === null || mateAfterForUser <= 0)
  ) {
    pushMissed(
      "missed_mate",
      `You had forced mate in ${mateBeforeForUser} with ${bestSan}, but played ${input.playedSan} instead.`
    );
  }

  if (cpLoss >= 180 && isPromotionMove(bestUci, bestSan) && !isPromotionMove(input.playedUci, input.playedSan)) {
    pushMissed(
      "missed_promotion",
      `You missed a decisive pawn promotion opportunity (${bestSan}) and played ${input.playedSan}.`
    );
  }

  if (cpLoss >= 150) {
    const forkText = detectForkFromBestMove(cache, moverColor);
    if (forkText) {
      pushMissed("missed_fork", `Missed fork: ${forkText}. Playing ${input.playedSan} lost ${(cpLoss / 100).toFixed(1)} pawns.`);
    }

    const pinText = detectPinOrSkewer(cache, moverColor);
    if (pinText) {
      pushMissed("missed_pin_skewer", `Missed pin/skewer: ${pinText}, instead of ${input.playedSan}.`);
    }

    const discText = detectDiscoveredAttack(cache, moverColor);
    if (discText) {
      pushMissed("missed_discovered_attack", `Missed discovered attack: ${discText}, instead of ${input.playedSan}.`);
    }

    if (input.isBestCapture) {
      const freeText = detectMissedHangingCapture(cache, bestUci, moverColor);
      if (freeText) {
        pushMissed("missed_hanging_capture", `Missed capture: ${freeText}, instead of ${input.playedSan}.`);
      }
    }
  }

  // Missed back-rank mate/tactic against opponent
  const before = cache.getBefore();
  if (before) {
    const enemyColor = opposite(moverColor);
    if (
      detectBackRankVulnerability(before, enemyColor) &&
      (bestSan.includes("#") || (mateBeforeForUser !== null && mateBeforeForUser > 0) || (cpLoss >= 250 && /[18]/.test(bestUci.slice(2, 4))))
    ) {
      pushMissed(
        "missed_back_rank",
        `Opponent's king was trapped on the back rank! ${bestSan} exploited it, but you played ${input.playedSan}.`
      );
    }
  }

  // Missed simplification when ahead in material
  if (
    input.materialDiffBefore >= 2 &&
    evalBeforeUser >= 200 &&
    input.isBestTrade &&
    cpLoss >= 100
  ) {
    pushMissed(
      "missed_simplification",
      `Up ${input.materialDiffBefore} material points, trading down with ${bestSan} simplified into an easy win; ${input.playedSan} kept counterplay alive.`
    );
  }

  // --- REPETITIVE MISTAKES (why your move went wrong) ---
  if (
    input.clockRemainingSec !== null &&
    input.clockRemainingSec < timeThreshold &&
    (winPctLoss >= 12 || input.lichessJudgment === "Blunder")
  ) {
    pushMistake(
      "time_trouble_blunder",
      `With only ${input.clockRemainingSec.toFixed(1)}s on the clock, ${input.playedSan} dropped ${(cpLoss / 100).toFixed(1)} pawns (best was ${bestSan}).`
    );
  }

  if (input.isTradeBlunder && cpLoss >= 150) {
    pushMistake(
      "bad_trade_blunder",
      `The exchange ${input.playedSan} backfired and dropped ${(cpLoss / 100).toFixed(1)} pawns; ${bestSan} was much better.`
    );
  }

  if (input.playedCaptured === "p" && input.phase !== "endgame" && cpLoss >= 180) {
    pushMistake(
      "greedy_pawn_grab",
      `Grabbing the pawn with ${input.playedSan} left your position vulnerable (-${(cpLoss / 100).toFixed(1)}). ${bestSan} was safer.`
    );
  }

  if (input.phase === "endgame" && (winPctLoss >= 12 || cpLoss >= 150)) {
    pushMistake(
      "endgame_error",
      `Critical endgame error: ${input.playedSan} swung the evaluation from ${(evalBeforeUser / 100).toFixed(1)} to ${(evalAfterUser / 100).toFixed(1)}. ${bestSan} held the position.`
    );
  }

  // King safety / back-rank vulnerability left open
  const after = cache.getAfterPlayed();
  if (after) {
    if (
      detectBackRankVulnerability(after, moverColor) &&
      ((mateAfterForUser !== null && mateAfterForUser < 0 && mateAfterForUser >= -6) || (cpLoss >= 250 && evalAfterUser <= -250))
    ) {
      pushMistake(
        "back_rank_vuln",
        `Your king remained trapped on the back rank after ${input.playedSan}, allowing a devastating back-rank tactic. ${bestSan} prevented it.`
      );
    } else if (
      input.playedPiece === "k" ||
      (mateAfterForUser !== null && mateAfterForUser < 0 && mateAfterForUser >= -6 && mateBeforeForUser === null)
    ) {
      pushMistake(
        "king_safety",
        `${input.playedSan} exposed your king to a dangerous attack (${mateAfterForUser !== null && mateAfterForUser < 0 ? `mate in ${Math.abs(mateAfterForUser)}` : `eval ${(evalAfterUser / 100).toFixed(1)}`}). ${bestSan} kept your king safe.`
      );
    }
  }

  // Hanging piece left after move
  const hangingText = detectHangingPieceLeft(cache, input.playedTo, moverColor);
  if (hangingText && cpLoss >= 150) {
    pushMistake(
      "hanging_piece",
      `${input.playedSan} ${hangingText}. Better was ${bestSan}.`
    );
  }

  // Catch-all missed threat when no other mistake pattern matched for a severe mistake/blunder
  const hasMistake = events.some((e) => e.category === "mistake");
  if (!hasMistake && (winPctLoss >= 12 || input.lichessJudgment === "Blunder" || input.lichessJudgment === "Mistake")) {
    pushMistake(
      "missed_threat",
      `After ${input.playedSan}, you missed your opponent's strongest reply (${cpLoss >= 0 ? `-${(cpLoss / 100).toFixed(1)} eval` : ""}). ${bestSan} addressed the threat.`
    );
  }

  return events;
}
