import { Chess, type Square, type PieceSymbol, type Color as ChessColor, type Move } from "chess.js";
import type {
  Color,
  MissedPatternType,
  MistakePatternType,
  PatternEvent,
  Phase,
} from "./types";
import { PIECE_NAMES, PIECE_VALUES } from "./types";

/** Already-hopeless threshold from the user's perspective (centipawns). */
export const PUZZLE_HOPELESS_CP_THRESHOLD = -500;

export type PuzzleDifficulty = "easy" | "medium" | "hard" | "master";

export type TacticalMotifKey =
  | "missed_mate"
  | "missed_back_rank"
  | "missed_fork"
  | "missed_pin"
  | "missed_skewer"
  | "missed_discovered_attack"
  | "trapped_piece"
  | "missed_hanging_capture"
  | "missed_promotion"
  | "missed_simplification"
  | "hanging_piece"
  | "back_rank_vuln"
  | "king_safety"
  | "bad_trade_blunder"
  | "greedy_pawn_grab"
  | "endgame_error"
  | "time_trouble_blunder"
  | "missed_threat";

export const MOTIF_LABELS: Record<string, string> = {
  missed_mate: "Mate",
  missed_back_rank: "Back Rank",
  missed_fork: "Fork",
  missed_pin: "Pin",
  missed_skewer: "Skewer",
  missed_pin_skewer: "Pin / Skewer",
  missed_discovered_attack: "Discovered Attack",
  trapped_piece: "Trapped Piece",
  missed_hanging_capture: "Free Capture",
  missed_promotion: "Promotion",
  missed_simplification: "Simplification",
  hanging_piece: "Hanging Piece",
  back_rank_vuln: "Back-Rank Defense",
  king_safety: "King Safety",
  bad_trade_blunder: "Trade Precision",
  greedy_pawn_grab: "Poisoned Pawn",
  endgame_error: "Endgame",
  time_trouble_blunder: "Time Trouble",
  missed_threat: "Missed Threat",
};

export interface ParsedVariationLine {
  bestUci: string | null;
  bestSan: string | null;
  variationUci: string[];
  variationSan: string[];
}

export interface PuzzleMetrics {
  expectedPointsLoss: number;
  qualityScore: number; // 0..100
  puzzleRating: number; // ~850..2250 estimate
  difficulty: PuzzleDifficulty;
  difficultyLabel: "Easy" | "Medium" | "Hard" | "Master";
  isMultiMove: boolean;
  timePressure: boolean;
}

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

function normalizeCastlingUciRaw(chess: Chess, uci: string): string {
  if (uci.length < 4) return uci;
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4);
  const promo = uci.length > 4 ? uci[4] : "";
  const p = chess.get(from);
  if (p && p.type === "k") {
    if (from === "e1" && to === "h1") return `e1g1${promo}`;
    if (from === "e1" && to === "a1") return `e1c1${promo}`;
    if (from === "e8" && to === "h8") return `e8g8${promo}`;
    if (from === "e8" && to === "a8") return `e8c8${promo}`;
  }
  return uci;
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
          const norm = normalizeCastlingUciRaw(chess, bestUci);
          const mv = chess.move({
            from: norm.slice(0, 2),
            to: norm.slice(2, 4),
            promotion: norm.length > 4 ? norm[4] : undefined,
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
  const enemy = opposite(kingColor);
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
    } else if (!p && chess.attackers(sq, enemy).length > 0 && blockedCount >= 1) {
      // Escape square covered by enemy while king is otherwise boxed in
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

function detectDiscoveredAttack(
  cache: BoardCache,
  moverColor: ChessColor
): { text: string; isCheck: boolean } | null {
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
          const isCheck = t.type === "k";
          return {
            isCheck,
            text: isCheck
              ? `${mv.san} delivers a discovered check from the ${PIECE_NAMES[slider.type]} on ${atkSq}`
              : `${mv.san} uncovers a discovered attack by the ${PIECE_NAMES[slider.type]} on ${atkSq} against the ${PIECE_NAMES[t.type]} on ${t.square}`,
          };
        }
      }
    }
  }
  return null;
}

function detectPinOrSkewer(
  cache: BoardCache,
  moverColor: ChessColor
): { kind: "pin" | "skewer"; text: string } | null {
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
        return {
          kind: "pin",
          text: `${mv.san} pins the ${PIECE_NAMES[hit[0].type]} on ${hit[0].sq} to the ${PIECE_NAMES[hit[1].type]} on ${hit[1].sq}`,
        };
      }
      if (v0 >= 5 && v1 >= 3 && v0 > v1) {
        return {
          kind: "skewer",
          text: `${mv.san} skewers the ${PIECE_NAMES[hit[0].type]} on ${hit[0].sq} and ${PIECE_NAMES[hit[1].type]} on ${hit[1].sq}`,
        };
      }
    }
  }
  return null;
}

/**
 * Detects if the best move traps a valuable enemy piece (minor, rook, or queen)
 * so that it is attacked and every legal move it makes leaves it winningly capturable.
 */
export function detectTrappedPiece(
  fenBefore: string,
  bestUci: string,
  moverColor: Color
): string | null {
  const cache = createBoardCache(fenBefore, fenBefore, bestUci);
  return detectTrappedPieceFromCache(cache, toChessColor(moverColor));
}

function detectTrappedPieceFromCache(cache: BoardCache, moverColor: ChessColor): string | null {
  const ab = cache.getAfterBest();
  if (!ab) return null;
  const { chess, move: mv } = ab;
  const enemy = opposite(moverColor);

  // Skip if it's already check — check forces king/block replies rather than trapping
  if (chess.isCheck()) return null;

  const legalEnemyMoves = chess.moves({ verbose: true });
  if (legalEnemyMoves.length === 0) return null;

  const movesByFrom = new Map<Square, Move[]>();
  for (const em of legalEnemyMoves) {
    const sq = em.from as Square;
    let list = movesByFrom.get(sq);
    if (!list) {
      list = [];
      movesByFrom.set(sq, list);
    }
    list.push(em);
  }

  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== enemy || p.type === "p" || p.type === "k") continue;
      const myVal = PIECE_VALUES[p.type] ?? 0;
      if (myVal < 3) continue;

      const attackers = chess.attackers(p.square, moverColor);
      if (attackers.length === 0) continue;

      const minAtkVal = minPieceVal(chess, attackers);
      const defenders = chess.attackers(p.square, enemy);
      const genuinelyThreatened =
        defenders.length === 0 || minAtkVal < myVal || attackers.length > defenders.length;
      if (!genuinelyThreatened) continue;

      // Require that the best move directly contributed (either attacked the piece or took away its escape square)
      const escapes = movesByFrom.get(p.square) ?? [];
      if (escapes.length > 4) continue;

      let hasSafeEscape = false;
      for (const esc of escapes) {
        const capturedVal = esc.captured ? (PIECE_VALUES[esc.captured] ?? 0) : 0;
        if (capturedVal >= myVal) {
          hasSafeEscape = true;
          break;
        }
        const sim = new Chess(chess.fen());
        try {
          if (!sim.move(esc)) continue;
        } catch {
          continue;
        }
        const escAttackers = sim.attackers(esc.to as Square, moverColor);
        if (escAttackers.length === 0) {
          hasSafeEscape = true;
          break;
        }
        const escDefenders = sim.attackers(esc.to as Square, enemy);
        const minEscAtk = minPieceVal(sim, escAttackers);
        if (minEscAtk >= myVal && escDefenders.length >= escAttackers.length && capturedVal === 0) {
          // Equal trade escape — piece is not strictly trapped unless attacker is cheaper
          hasSafeEscape = true;
          break;
        }
        if (escDefenders.length > 0 && capturedVal + minEscAtk >= myVal) {
          hasSafeEscape = true;
          break;
        }
      }

      if (!hasSafeEscape && (attackers.includes(mv.to as Square) || escapes.length <= 2)) {
        return `${mv.san} traps the ${PIECE_NAMES[p.type]} on ${p.square}`;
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

/**
 * Checks whether a position is already completely hopeless from the user's side.
 * Forced mates FOR the user are never hopeless.
 */
export function isAlreadyHopeless(
  evalBeforeUserCp: number,
  mateBeforeForUser: number | null
): boolean {
  if (mateBeforeForUser !== null && mateBeforeForUser > 0) return false;
  return evalBeforeUserCp <= PUZZLE_HOPELESS_CP_THRESHOLD;
}

/**
 * Parses and validates a principal variation line (accepting either UCI or SAN tokens)
 * into clean parallel UCI and SAN arrays anchored at `fenBefore`.
 */
export function parseVariationLine(
  fenBefore: string,
  bestUci: string | null,
  bestSan: string | null,
  variation: string | null,
  maxPlies = 8
): ParsedVariationLine {
  let chess: Chess;
  try {
    chess = new Chess(fenBefore);
  } catch {
    return { bestUci: null, bestSan: null, variationUci: [], variationSan: [] };
  }

  const variationUci: string[] = [];
  const variationSan: string[] = [];

  const applyToken = (c: Chess, tok: string): Move | null => {
    const clean = tok.trim();
    if (!clean) return null;
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(clean)) {
      const norm = normalizeCastlingUciRaw(c, clean.toLowerCase());
      try {
        return c.move({
          from: norm.slice(0, 2),
          to: norm.slice(2, 4),
          promotion: norm.length > 4 ? norm[4] : undefined,
        });
      } catch {
        return null;
      }
    }
    try {
      return c.move(clean);
    } catch {
      return null;
    }
  };

  if (variation && variation.trim()) {
    const tokens = variation.trim().split(/\s+/).filter(Boolean);
    const replay = new Chess(fenBefore);
    for (const tok of tokens) {
      if (variationUci.length >= maxPlies) break;
      // Skip move numbers if present (e.g. "21.")
      if (/^\d+\.+$/.test(tok)) continue;
      const mv = applyToken(replay, tok);
      if (!mv) break;
      variationUci.push(`${mv.from}${mv.to}${mv.promotion ?? ""}`);
      variationSan.push(mv.san);
    }
  }

  // Ensure the line starts with bestUci / bestSan when provided
  if (bestUci || bestSan) {
    const rootTest = new Chess(fenBefore);
    const rootMove = (bestUci ? applyToken(rootTest, bestUci) : null) ?? (bestSan ? applyToken(rootTest, bestSan) : null);
    if (rootMove) {
      const rootUci = `${rootMove.from}${rootMove.to}${rootMove.promotion ?? ""}`;
      if (variationUci.length === 0) {
        variationUci.push(rootUci);
        variationSan.push(rootMove.san);
      } else if (variationUci[0] !== rootUci) {
        // Variation didn't match best move — anchor safely on bestMove alone
        return {
          bestUci: rootUci,
          bestSan: rootMove.san,
          variationUci: [rootUci],
          variationSan: [rootMove.san],
        };
      }
      return {
        bestUci: rootUci,
        bestSan: rootMove.san,
        variationUci,
        variationSan,
      };
    }
  }

  if (variationUci.length === 0) {
    return { bestUci: null, bestSan: null, variationUci: [], variationSan: [] };
  }

  return {
    bestUci: variationUci[0],
    bestSan: variationSan[0],
    variationUci,
    variationSan,
  };
}

/**
 * Computes tactical motif tags for a candidate puzzle position so the UI can
 * filter accurately by pin, skewer, fork, discovered attack, trapped piece, mate, etc.
 */
export function detectMotifsForPuzzle(params: {
  fenBefore: string;
  bestUci: string;
  bestSan: string;
  userColor: Color;
  patternType: string;
  mateBeforeForUser: number | null;
}): string[] {
  const motifs = new Set<string>();
  const { fenBefore, bestUci, bestSan, userColor, patternType, mateBeforeForUser } = params;
  const moverColor = toChessColor(userColor);
  const cache = createBoardCache(fenBefore, fenBefore, bestUci);

  if (bestSan.includes("#") || (mateBeforeForUser !== null && mateBeforeForUser > 0 && mateBeforeForUser <= 8)) {
    motifs.add("missed_mate");
  }
  if (isPromotionMove(bestUci, bestSan)) {
    motifs.add("missed_promotion");
  }

  if (detectForkFromBestMove(cache, moverColor)) {
    motifs.add("missed_fork");
  }

  const pinSkewer = detectPinOrSkewer(cache, moverColor);
  if (pinSkewer) {
    motifs.add(pinSkewer.kind === "pin" ? "missed_pin" : "missed_skewer");
    motifs.add("missed_pin_skewer");
  }

  if (detectDiscoveredAttack(cache, moverColor)) {
    motifs.add("missed_discovered_attack");
  }

  if (detectTrappedPieceFromCache(cache, moverColor)) {
    motifs.add("trapped_piece");
  }

  const before = cache.getBefore();
  if (before && detectBackRankVulnerability(before, opposite(moverColor))) {
    if (bestSan.includes("#") || (mateBeforeForUser !== null && mateBeforeForUser > 0) || /[18]/.test(bestUci.slice(2, 4))) {
      motifs.add("missed_back_rank");
    }
  }

  if (detectMissedHangingCapture(cache, bestUci, moverColor)) {
    motifs.add("missed_hanging_capture");
  }

  // Always preserve the primary stored pattern type
  if (patternType) {
    motifs.add(patternType);
  }

  return Array.from(motifs);
}

/**
 * Computes Expected Points swing, Puzzle Quality Score (0–100), Difficulty tier,
 * and estimated puzzle rating for sorting and displaying generated puzzles.
 */
export function computePuzzleMetrics(params: {
  winPctLoss: number;
  cpLoss: number;
  evalBeforeUserCp: number;
  mateBeforeForUser: number | null;
  phase: Phase;
  clockRemainingSec: number | null;
  clockInitialSec: number | null;
  motifs: string[];
  variationLen: number;
  bestSan: string;
}): PuzzleMetrics {
  const {
    winPctLoss,
    cpLoss,
    evalBeforeUserCp,
    mateBeforeForUser,
    phase,
    clockRemainingSec,
    clockInitialSec,
    motifs,
    variationLen,
    bestSan,
  } = params;

  const expectedPointsLoss = Math.round(Math.max(0, Math.min(1, winPctLoss / 100)) * 100) / 100;

  const timeThreshold =
    clockInitialSec !== null && clockInitialSec <= 60
      ? 5
      : clockInitialSec !== null && clockInitialSec <= 180
        ? 10
        : clockInitialSec !== null && clockInitialSec <= 600
          ? 20
          : 30;
  const timePressure = clockRemainingSec !== null && clockRemainingSec < timeThreshold;

  // 1) Expected Points Impact (0..40)
  const impactScore = Math.min(40, Math.max(4, expectedPointsLoss * 72));

  // 2) Tactical Sharpness / Motif Bonus (0..25)
  const motifSet = new Set(motifs);
  let motifScore = 6;
  if (motifSet.has("missed_mate")) motifScore = 25;
  else if (motifSet.has("missed_discovered_attack")) motifScore = 23;
  else if (motifSet.has("missed_back_rank")) motifScore = 22;
  else if (motifSet.has("trapped_piece")) motifScore = 20;
  else if (motifSet.has("missed_pin") || motifSet.has("missed_skewer") || motifSet.has("missed_pin_skewer")) motifScore = 19;
  else if (motifSet.has("missed_fork")) motifScore = 19;
  else if (motifSet.has("missed_promotion")) motifScore = 17;
  else if (motifSet.has("missed_hanging_capture")) motifScore = 13;
  else if (motifSet.has("hanging_piece") || motifSet.has("back_rank_vuln")) motifScore = 11;
  else if (motifSet.has("missed_simplification")) motifScore = 9;

  // 3) Solution Depth Bonus (0..15)
  const depthScore = variationLen >= 5 ? 15 : variationLen >= 3 ? 11 : variationLen === 2 ? 7 : 4;

  // 4) Position Clarity & Phase Bonus (0..12)
  const phaseBonus = phase === "endgame" ? 12 : phase === "middlegame" ? 10 : 5;
  const clarityPenalty =
    evalBeforeUserCp >= 750 && !(mateBeforeForUser !== null && mateBeforeForUser > 0)
      ? 4
      : evalBeforeUserCp <= -350 && !(mateBeforeForUser !== null && mateBeforeForUser > 0)
        ? 3
        : 0;

  // 5) Time Pressure Context (0..8) — calm-time oversights are higher-signal training puzzles
  const clockBonus = timePressure ? 2 : 8;

  const qualityScore = Math.max(
    1,
    Math.min(100, Math.round(impactScore + motifScore + depthScore + Math.max(0, phaseBonus - clarityPenalty) + clockBonus))
  );

  // Estimated puzzle difficulty rating (~850 to 2200)
  const isQuietMove = !bestSan.includes("x") && !bestSan.includes("+") && !bestSan.includes("#");
  let rating = 1050;
  if (mateBeforeForUser === 1 || bestSan.includes("#")) rating = 950;
  else if (mateBeforeForUser !== null && mateBeforeForUser >= 2) rating = 1150 + Math.min(5, mateBeforeForUser - 1) * 140;
  if (motifSet.has("missed_discovered_attack")) rating += 180;
  if (motifSet.has("trapped_piece")) rating += 190;
  if (motifSet.has("missed_pin") || motifSet.has("missed_skewer")) rating += 120;
  if (motifSet.has("missed_fork")) rating += 80;
  if (motifSet.has("missed_hanging_capture") && !motifSet.has("missed_fork") && !motifSet.has("missed_pin_skewer")) rating -= 120;
  if (isQuietMove) rating += 180;
  if (variationLen >= 5) rating += 170;
  else if (variationLen >= 3) rating += 90;
  if (phase === "endgame") rating += 80;
  if (cpLoss >= 500 && bestSan.includes("x")) rating -= 80;
  const puzzleRating = Math.max(850, Math.min(2250, Math.round(rating / 25) * 25));

  let difficulty: PuzzleDifficulty = "medium";
  let difficultyLabel: "Easy" | "Medium" | "Hard" | "Master" = "Medium";
  if (puzzleRating < 1125) {
    difficulty = "easy";
    difficultyLabel = "Easy";
  } else if (puzzleRating < 1425) {
    difficulty = "medium";
    difficultyLabel = "Medium";
  } else if (puzzleRating < 1725) {
    difficulty = "hard";
    difficultyLabel = "Hard";
  } else {
    difficulty = "master";
    difficultyLabel = "Master";
  }

  return {
    expectedPointsLoss,
    qualityScore,
    puzzleRating,
    difficulty,
    difficultyLabel,
    isMultiMove: variationLen >= 3,
    timePressure,
  };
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
  const hopelessPosition = isAlreadyHopeless(evalBeforeUser, mateBeforeForUser);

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
  // Filter out already-hopeless positions (cpBefore <= -500) so puzzles stay instructive
  if (!hopelessPosition) {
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

      const pinSkewer = detectPinOrSkewer(cache, moverColor);
      if (pinSkewer) {
        pushMissed(
          "missed_pin_skewer",
          `Missed ${pinSkewer.kind}: ${pinSkewer.text}, instead of ${input.playedSan}.`
        );
      }

      const disc = detectDiscoveredAttack(cache, moverColor);
      if (disc) {
        pushMissed(
          "missed_discovered_attack",
          `Missed ${disc.isCheck ? "discovered check" : "discovered attack"}: ${disc.text}, instead of ${input.playedSan}.`
        );
      }

      if (input.isBestCapture) {
        const freeText = detectMissedHangingCapture(cache, bestUci, moverColor);
        if (freeText) {
          pushMissed("missed_hanging_capture", `Missed capture: ${freeText}, instead of ${input.playedSan}.`);
        }
      } else {
        const trappedText = detectTrappedPieceFromCache(cache, moverColor);
        if (trappedText && !forkText && !pinSkewer && !disc) {
          pushMissed(
            "missed_hanging_capture",
            `Missed trapped piece: ${trappedText}, instead of ${input.playedSan}.`
          );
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
