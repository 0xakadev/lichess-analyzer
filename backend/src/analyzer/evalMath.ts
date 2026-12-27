import { Chess, type Square } from "chess.js";
import type { Color, LichessEvalEntry, MoveClassification } from "./types";

const MAX_CP = 1500;

export function evalToCp(entry: LichessEvalEntry | null | undefined): number {
  if (!entry) return 0;
  if (typeof entry.mate === "number") {
    if (entry.mate === 0) return 0;
    const sign = entry.mate > 0 ? 1 : -1;
    const dist = Math.max(1, Math.abs(entry.mate));
    // Monotonic mate scoring strictly above MAX_CP (1500) so distant mates (e.g. M50) never decay below normal evals
    const mag = Math.max(1520, 2000 - Math.min(480, (dist - 1) * 12));
    return sign * mag;
  }
  if (typeof entry.eval === "number") {
    return Math.max(-MAX_CP, Math.min(MAX_CP, Math.round(entry.eval)));
  }
  return 0;
}

/**
 * Chess.com-calibrated Expected Points win% logistic formula from White's perspective (0..100).
 * Steepness k=0.0032 matches Chess.com's 5%/10%/20% Expected Points classification bands.
 */
export function winPctWhite(entry: LichessEvalEntry | null | undefined): number {
  if (!entry) return 50;
  if (typeof entry.mate === "number") {
    if (entry.mate > 0) return 100;
    if (entry.mate < 0) return 0;
    return 50;
  }
  const cp = typeof entry.eval === "number" ? entry.eval : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.0032 * cp)) - 1);
}

export function winPctForColor(entry: LichessEvalEntry | null | undefined, color: Color): number {
  const whitePct = winPctWhite(entry);
  return color === "white" ? whitePct : 100 - whitePct;
}

export function winPctFromCpWhite(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.0032 * cp)) - 1);
}

/**
 * Chess.com CAPS2-calibrated move accuracy formula given Expected Points win% loss (>= 0).
 */
export function moveAccuracy(winPctLoss: number): number {
  const loss = Math.max(0, winPctLoss);
  const raw = 103.1668 * Math.exp(-0.085 * loss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function cpForColor(cpWhite: number, color: Color): number {
  return color === "white" ? cpWhite : -cpWhite;
}

export function formatEval(cpWhite: number | null, mateWhite: number | null): string {
  if (typeof mateWhite === "number" && mateWhite !== 0) {
    return mateWhite > 0 ? `M${mateWhite}` : `-M${Math.abs(mateWhite)}`;
  }
  if (cpWhite === null) return "—";
  const pawns = cpWhite / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

/**
 * Normalize Lichess king-takes-rook castling UCI (e.g. e8h8 -> e8g8) when the piece on `from` is a king.
 */
export function normalizeUci(chess: Chess, uci: string | null | undefined): string | null {
  if (!uci || uci.length < 4) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promo = uci.length > 4 ? uci[4] : "";
  const piece = chess.get(from as Square);
  if (piece && piece.type === "k") {
    if (from === "e1" && to === "h1") return "e1g1";
    if (from === "e1" && to === "a1") return "e1c1";
    if (from === "e8" && to === "h8") return "e8g8";
    if (from === "e8" && to === "a8") return "e8c8";
  }
  return `${from}${to}${promo}`;
}

export interface ClassifyMoveInput {
  ply: number;
  openingPly: number;
  inOpeningBook?: boolean;
  winPctBefore: number;
  winPctAfter: number;
  winPctLoss: number;
  cpLoss: number;
  cpBeforeForMover: number;
  cpAfterForMover: number;
  mateBeforeForMover: number | null;
  mateAfterForMover: number | null;
  isBestMatch: boolean;
  isSacrifice: boolean;
  sacrificedValue?: number;
  isOnlyGoodMove: boolean;
  isInterestingCandidate?: boolean;
  foundCriticalPunishment?: boolean;
  isCheckmate?: boolean;
  isForcedMove?: boolean;
  prevOpponentWinPctLoss?: number;
  multiPvWinPctGap?: number | null;
  lichessJudgment: string | null;
}

/**
 * Classifies a move using Chess.com's official Expected Points model
 * (support.chess.com/en/articles/8572705):
 *   Best: 0.00 | Excellent: 0.00..0.02 | Good: 0.02..0.05
 *   Inaccuracy: 0.05..0.10 | Mistake: 0.10..0.20 | Blunder: >0.20
 */
export function classifyMove(input: ClassifyMoveInput): MoveClassification {
  const {
    ply,
    openingPly,
    inOpeningBook = false,
    winPctBefore,
    winPctAfter,
    winPctLoss,
    cpLoss,
    cpBeforeForMover,
    cpAfterForMover,
    mateBeforeForMover,
    mateAfterForMover,
    isBestMatch,
    isSacrifice,
    sacrificedValue = 0,
    isOnlyGoodMove,
    isInterestingCandidate = false,
    foundCriticalPunishment = false,
    isCheckmate = false,
    isForcedMove = false,
    prevOpponentWinPctLoss = 0,
    multiPvWinPctGap = null,
    lichessJudgment,
  } = input;

  // 1) Checkmate delivery: never brilliant (no opponent reply); great only on critical/only-move finish
  if (isCheckmate) {
    if ((isOnlyGoodMove || foundCriticalPunishment) && ply >= 6) return "great";
    return "best";
  }

  // 2) Forced move (strictly one legal move)
  if (isForcedMove) {
    return "forced";
  }

  // 3) Book theory move (curated ECO opening book or Lichess opening.ply)
  if (
    (inOpeningBook || ply < openingPly) &&
    winPctLoss <= 5.5 &&
    cpAfterForMover >= -110 &&
    !(multiPvWinPctGap !== null && multiPvWinPctGap >= 14)
  ) {
    return "book";
  }

  // 4) Brilliant (!!): strict, rare, game-impacting verified sacrifice (including sacrifices into forced mate >= M2, e.g. 20. Rxg6+)
  const isMateSacrifice =
    mateAfterForMover !== null &&
    mateAfterForMover >= 2 &&
    (mateBeforeForMover === null || mateBeforeForMover <= 0 || mateAfterForMover <= mateBeforeForMover);

  if (
    isSacrifice &&
    ply >= 6 &&
    (isBestMatch || (winPctLoss <= 1.2 && cpLoss <= 20)) &&
    lichessJudgment === null &&
    (multiPvWinPctGap === null || cpBeforeForMover <= 150 || multiPvWinPctGap >= 3.0 || isMateSacrifice) &&
    (isMateSacrifice ||
      ((mateBeforeForMover === null || mateBeforeForMover <= 0) &&
        (cpBeforeForMover <= 280 ||
          (cpBeforeForMover <= 420 &&
            (sacrificedValue >= 9 ||
              (mateAfterForMover !== null && mateAfterForMover > 0 && mateAfterForMover <= 8)))) &&
        (cpAfterForMover >= 35 ||
          (mateAfterForMover !== null && mateAfterForMover > 0) ||
          (cpBeforeForMover <= -70 && cpAfterForMover >= -20))))
  ) {
    return "brilliant";
  }

  // 5) Great (!): strict only-move or non-trivial turning-point punishment (including punishing opponent blunders like 2... dxe4 & 19. Rxf6)
  const isBlunderPunishment =
    isBestMatch &&
    prevOpponentWinPctLoss >= 14 &&
    (winPctAfter >= 62 || cpAfterForMover >= 110);

  if (
    ((ply >= Math.max(6, openingPly) &&
      (isBestMatch || (lichessJudgment === null && winPctLoss <= 0.8 && cpLoss <= 12)) &&
      winPctBefore <= 90 &&
      (isOnlyGoodMove || foundCriticalPunishment)) ||
      (ply >= 3 && isBlunderPunishment))
  ) {
    return "great";
  }

  // 6) Still-forced-mate continuation
  if (
    mateBeforeForMover !== null &&
    mateBeforeForMover > 0 &&
    mateAfterForMover !== null &&
    mateAfterForMover > 0
  ) {
    if (isBestMatch || mateAfterForMover <= mateBeforeForMover) return "best";
    if (mateAfterForMover <= mateBeforeForMover + 2) return "excellent";
    return "good";
  }

  const droppedForcedMate =
    mateBeforeForMover !== null &&
    mateBeforeForMover > 0 &&
    mateBeforeForMover <= 6 &&
    (mateAfterForMover === null || mateAfterForMover <= 0);

  // 7) Overwhelmingly won (+9.0 -> +4.5 stays winning) & hopelessly lost (-6.5 -> -9.5) dampening
  if (
    (!droppedForcedMate && winPctAfter >= 86) ||
    (winPctBefore <= 9 && cpBeforeForMover <= -500)
  ) {
    if (isBestMatch || (winPctLoss <= 0.15 && cpLoss <= 5)) return "best";
    if (winPctLoss <= 2.0) return "excellent";
    if (winPctLoss <= 5.0) return "good";
    return "inaccuracy";
  }

  // 8) Interesting / Tricky (!?): sharp sacrifice-style practical move inside Good band
  if (
    isInterestingCandidate &&
    !isBestMatch &&
    ply >= Math.max(8, openingPly) &&
    winPctLoss > 2.0 &&
    winPctLoss < 5.0 &&
    cpAfterForMover >= -65 &&
    lichessJudgment !== "Blunder" &&
    lichessJudgment !== "Mistake"
  ) {
    return "interesting";
  }

  // 9) Miss (×): missed forced mate or missed tactical punishment
  if (
    !isBestMatch &&
    ((droppedForcedMate && winPctAfter >= 40 && (winPctLoss >= 8 || cpAfterForMover < 450)) ||
      (prevOpponentWinPctLoss >= 15 &&
        winPctBefore >= 66 &&
        winPctAfter >= 38 &&
        winPctAfter <= 76 &&
        winPctLoss >= 12) ||
      (winPctBefore >= 72 &&
        winPctAfter >= 42 &&
        winPctAfter <= 62 &&
        winPctLoss >= 15 &&
        cpBeforeForMover <= 450))
  ) {
    return "miss";
  }

  // 10) Exact Chess.com Expected Points Error & Standard Bands
  if (
    winPctLoss > 20.0 ||
    (mateBeforeForMover === null &&
      mateAfterForMover !== null &&
      mateAfterForMover < 0 &&
      mateAfterForMover >= -6 &&
      cpBeforeForMover > -300 &&
      winPctBefore >= 20) ||
    (droppedForcedMate && winPctAfter < 40)
  ) {
    return "blunder";
  }

  if (winPctLoss > 10.0) {
    return "mistake";
  }

  if (winPctLoss > 5.0) {
    return "inaccuracy";
  }

  if (isBestMatch || (winPctLoss <= 0.15 && cpLoss <= 5)) {
    return "best";
  }

  if (winPctLoss <= 2.0) {
    return "excellent";
  }

  return "good";
}

/**
 * Aggregate move accuracies into a game accuracy using a blend of volatility-weighted and harmonic mean.
 */
export function computeOverallAccuracy(
  moveAccuracies: number[],
  moveWinPcts?: Array<{ before: number; after: number }>
): number | null {
  if (moveAccuracies.length === 0) return null;

  let weightedMean: number;
  if (moveWinPcts && moveWinPcts.length === moveAccuracies.length && moveWinPcts.length >= 2) {
    const n = moveAccuracies.length;
    const radius = 2;
    let weightedSum = 0;
    let totalWeight = 0;

    for (let i = 0; i < n; i++) {
      const start = Math.max(0, i - radius);
      const end = Math.min(n - 1, i + radius);
      const samples: number[] = [];
      for (let j = start; j <= end; j++) {
        samples.push(moveWinPcts[j].before, moveWinPcts[j].after);
      }
      const avg = samples.reduce((s, v) => s + v, 0) / samples.length;
      const variance = samples.reduce((s, v) => s + (v - avg) * (v - avg), 0) / samples.length;
      const stdDev = Math.sqrt(variance);
      const weight = Math.max(0.5, Math.min(12, stdDev));
      weightedSum += moveAccuracies[i] * weight;
      totalWeight += weight;
    }
    weightedMean = totalWeight > 0 ? weightedSum / totalWeight : moveAccuracies.reduce((a, b) => a + b, 0) / n;
  } else {
    weightedMean = moveAccuracies.reduce((a, b) => a + b, 0) / moveAccuracies.length;
  }

  const harmonicInput = moveAccuracies.map((a) => Math.max(18, a));
  const harmonic = harmonicInput.length / harmonicInput.reduce((s, a) => s + 1 / a, 0);
  // CAPS2 school-grade calibration: volatility-weighted mean dominates with a gentle harmonic floor
  const blended =
    moveWinPcts && moveWinPcts.length === moveAccuracies.length && moveWinPcts.length >= 2
      ? weightedMean * 0.72 + harmonic * 0.28
      : weightedMean * 0.75 + harmonic * 0.25;
  return Math.round(Math.max(0, Math.min(100, blended)) * 10) / 10;
}

/**
 * Estimate single-game rating (Chess.com-style Game Rating, rounded to nearest 50)
 * calibrated against live Chess.com Game Reviews (e.g., ~750 Elo: 83.8% win -> 1400, 70% loss -> 900).
 */
export function estimateGameRating(
  opponentRating: number | null,
  userAccuracy: number | null,
  userAcpl: number | null,
  result: "win" | "loss" | "draw"
): number | null {
  if (opponentRating === null) return null;
  if (userAccuracy === null && userAcpl === null) return null;
  const base = opponentRating;
  let perf = 0;
  if (userAccuracy !== null) {
    const expectedAcc = Math.max(52, Math.min(92, 50 + base * 0.016));
    perf += (userAccuracy - expectedAcc) * 24;
  } else if (userAcpl !== null) {
    const expectedAcpl = Math.max(18, Math.min(120, 125 - base * 0.04));
    perf += (expectedAcpl - userAcpl) * 7;
  }
  const resultAdj = result === "win" ? 160 : result === "loss" ? -160 : 0;
  const est = Math.round((base + perf * 0.85 + resultAdj) / 50) * 50;
  return Math.max(400, Math.min(2900, est));
}

export function normalizeFen4(fen: string): string {
  const parts = fen.split(" ");
  return parts.slice(0, 4).join(" ");
}

/**
 * Pure O(64) string scan returning the piece at an algebraic square from a FEN without constructing chess.js.
 */
export function getPieceAtFenSquare(
  fen: string,
  square: string
): { type: "p" | "n" | "b" | "r" | "q" | "k"; color: "w" | "b" } | null {
  if (!fen || square.length < 2) return null;
  const targetFile = square.charCodeAt(0) - 97;
  const targetRank = square.charCodeAt(1) - 49; // '1' -> 0 .. '8' -> 7
  if (targetFile < 0 || targetFile > 7 || targetRank < 0 || targetRank > 7) return null;

  const targetRow = 7 - targetRank; // FEN starts at rank 8 (row 0)
  const spaceIdx = fen.indexOf(" ");
  const placementLen = spaceIdx === -1 ? fen.length : spaceIdx;

  let row = 0;
  let file = 0;
  for (let i = 0; i < placementLen; i++) {
    const ch = fen.charCodeAt(i);
    if (ch === 47) {
      // '/'
      row++;
      file = 0;
      if (row > targetRow) return null;
      continue;
    }
    if (ch >= 49 && ch <= 56) {
      // '1'..'8'
      file += ch - 48;
      continue;
    }
    if (row === targetRow && file === targetFile) {
      const lower = String.fromCharCode(ch).toLowerCase();
      if (lower === "p" || lower === "n" || lower === "b" || lower === "r" || lower === "q" || lower === "k") {
        return { type: lower, color: ch >= 65 && ch <= 90 ? "w" : "b" };
      }
      return null;
    }
    file++;
  }
  return null;
}

export function computeMaterial(chess: Chess): { white: number; black: number } {
  const board = chess.board();
  let white = 0;
  let black = 0;
  const vals: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  for (const row of board) {
    for (const sq of row) {
      if (!sq) continue;
      if (sq.color === "w") white += vals[sq.type] ?? 0;
      else black += vals[sq.type] ?? 0;
    }
  }
  return { white, black };
}
