import { Chess, type Move, type Square } from "chess.js";
import {
  classifyMove,
  computeMaterial,
  computeOverallAccuracy,
  cpForColor,
  estimateGameRating,
  evalToCp,
  formatEval,
  getPieceAtFenSquare,
  moveAccuracy,
  normalizeFen4,
  normalizeUci,
  winPctForColor,
  winPctFromCpWhite,
} from "./evalMath";
import { isOpeningBookFen } from "./openingBook";
import { detectPatternsForMove } from "./patternDetector";
import { analyzeTradesForGame, type SimpleMoveForTrade } from "./tradeAnalyzer";
import type {
  AnalyzedGamePayload,
  AnalyzedMove,
  BadgeCounts,
  Color,
  GameAnalysisResult,
  GameRow,
  LichessEvalEntry,
  LichessGameRaw,
  LossReason,
  MoveClassification,
  OpeningPositionEvent,
  Phase,
  Result,
} from "./types";
import { PIECE_NAMES, PIECE_VALUES } from "./types";

export const ANALYSIS_ENGINE_VERSION = 6;

function emptyBadges(): BadgeCounts {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    forced: 0,
    interesting: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

/**
 * Computes Stockfish 10's hardcoded ~20 cp side-to-move tempo offset,
 * tapering smoothly to 0 in already-decided positions (|cp| >= 700).
 */
function stockfishTempoCp(cp: number): number {
  const abs = Math.abs(cp);
  if (abs <= 300) return 20;
  if (abs >= 700) return 0;
  return Math.round(20 * (1 - (abs - 300) / 400));
}

function resolveBestMove(
  fenBefore: string,
  entry: LichessEvalEntry | undefined
): { bestSan: string | null; bestUci: string | null; variationSan: string[] } {
  if (!entry?.best && !entry?.variation) {
    return { bestSan: null, bestUci: null, variationSan: [] };
  }

  const variationSan: string[] = [];
  let bestSan: string | null = null;
  let bestUci: string | null = null;

  if (entry.variation) {
    const tokens = entry.variation.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      const replay = new Chess(fenBefore);
      for (const tok of tokens) {
        try {
          const mv = replay.move(tok);
          if (mv) {
            if (variationSan.length === 0) {
              bestSan = mv.san;
              bestUci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
            }
            variationSan.push(mv.san);
          } else {
            break;
          }
        } catch {
          break;
        }
      }
    }
  }

  if (!bestSan && entry.best) {
    const chess = new Chess(fenBefore);
    const norm = normalizeUci(chess, entry.best);
    if (norm) {
      try {
        const mv = chess.move({
          from: norm.slice(0, 2),
          to: norm.slice(2, 4),
          promotion: norm.length > 4 ? norm[4] : undefined,
        });
        if (mv) {
          bestSan = mv.san;
          bestUci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
          if (variationSan.length === 0) variationSan.push(mv.san);
        }
      } catch {
        bestUci = norm;
      }
    }
  }

  return { bestSan, bestUci, variationSan };
}

interface SacrificeInfo {
  isSacrifice: boolean;
  sacrificedValue: number;
  netMaterialRisk: number;
  sacrificedPiece: string | null;
}

const NO_SACRIFICE: SacrificeInfo = {
  isSacrifice: false,
  sacrificedValue: 0,
  netMaterialRisk: 0,
  sacrificedPiece: null,
};

/**
 * 2-ply value-aware SEE sacrifice detector for strict Chess.com-style Brilliant (!!) moves.
 * Filters out desperado counter-attacks (where mover regains material on the next move),
 * pawn-defended outposts, already-trapped pieces, and checkmates.
 */
function detectSacrificeInfo(
  fenBefore: string,
  chessAfter: Chess,
  mv: Move,
  moveColor: Color,
  prevMatForMover: number
): SacrificeInfo {
  if (prevMatForMover < -3) return NO_SACRIFICE;

  const moverChessColor = moveColor === "white" ? "w" : "b";
  const enemyChessColor = moveColor === "white" ? "b" : "w";
  const movedVal = PIECE_VALUES[mv.piece] ?? 0;
  const gainedOnMove =
    (mv.captured ? (PIECE_VALUES[mv.captured] ?? 0) : 0) +
    (mv.promotion ? (PIECE_VALUES[mv.promotion] ?? 1) - 1 : 0);

  // Fast geometric attacker pre-check avoids expensive move generation on quiet moves
  const directAttacked =
    movedVal >= 3 &&
    movedVal - gainedOnMove >= 2 &&
    chessAfter.attackers(mv.to as Square, enemyChessColor).length > 0;

  let indirectAttacked = false;
  if (!directAttacked) {
    const board = chessAfter.board();
    for (let r = 0; r < 8 && !indirectAttacked; r++) {
      const row = board[r];
      for (let c = 0; c < 8; c++) {
        const p = row[c];
        if (!p || p.color !== moverChessColor || p.type === "p" || p.type === "k" || p.square === mv.to) {
          continue;
        }
        if ((PIECE_VALUES[p.type] ?? 0) - gainedOnMove >= 2) {
          if (chessAfter.attackers(p.square, enemyChessColor).length > 0) {
            indirectAttacked = true;
            break;
          }
        }
      }
    }
  }

  if (!directAttacked && !indirectAttacked) {
    return NO_SACRIFICE;
  }

  const oppMoves = chessAfter.moves({ verbose: true });
  if (oppMoves.length === 0) return NO_SACRIFICE; // checkmate or stalemate is not a sacrifice

  const candidateCaps: Array<{
    oppMove: Move;
    victimVal: number;
    victimPiece: string;
    victimSq: Square;
    isIndirect: boolean;
  }> = [];

  // 1) Direct sacrifice on destination square mv.to (cheapest legal enemy capturer)
  if (directAttacked) {
    const legalCapsOnDest = oppMoves.filter((m) => m.to === mv.to && m.captured);
    if (legalCapsOnDest.length > 0) {
      let cheapest = legalCapsOnDest[0];
      let cheapestVal = cheapest.piece === "k" ? 0 : (PIECE_VALUES[cheapest.piece] ?? 10);
      for (let k = 1; k < legalCapsOnDest.length; k++) {
        const cand = legalCapsOnDest[k];
        const v = cand.piece === "k" ? 0 : (PIECE_VALUES[cand.piece] ?? 10);
        if (v < cheapestVal) {
          cheapest = cand;
          cheapestVal = v;
        }
      }
      candidateCaps.push({
        oppMove: cheapest,
        victimVal: movedVal,
        victimPiece: mv.promotion ?? mv.piece,
        victimSq: mv.to as Square,
        isIndirect: false,
      });
    }
  }

  // 2) Indirect sacrifice: moving leaves another friendly piece (>= minor) capturable
  let chessBefore: Chess | null = null;
  let beforeMoves: Move[] | null = null;
  const bestIndirectCap = new Map<Square, { oppMove: Move; attackerVal: number }>();

  for (const om of oppMoves) {
    if (!om.captured || om.to === mv.to) continue;
    const sq = om.to as Square;
    const attVal = om.piece === "k" ? 0 : (PIECE_VALUES[om.piece] ?? 10);
    const prev = bestIndirectCap.get(sq);
    if (!prev || attVal < prev.attackerVal) {
      bestIndirectCap.set(sq, { oppMove: om, attackerVal: attVal });
    }
  }

  for (const [sq, entry] of bestIndirectCap.entries()) {
    const victim = chessAfter.get(sq);
    if (!victim || victim.color !== moverChessColor || victim.type === "p" || victim.type === "k") {
      continue;
    }
    const victimVal = PIECE_VALUES[victim.type] ?? 0;
    if (victimVal < 3 || victimVal - gainedOnMove < 2) continue;

    // Pre-existing doomed piece filter: skip pieces that were already trapped & attacked before this move
    if (!chessBefore) chessBefore = new Chess(fenBefore);
    const prevAttackers = chessBefore.attackers(sq, enemyChessColor);
    if (prevAttackers.length > 0) {
      if (!beforeMoves) beforeMoves = chessBefore.moves({ verbose: true });
      const couldEscapeOrTake = beforeMoves.some(
        (bm) =>
          bm.from === sq ||
          (bm.captured !== undefined && prevAttackers.length === 1 && bm.to === prevAttackers[0])
      );
      if (!couldEscapeOrTake) continue;
    }

    candidateCaps.push({
      oppMove: entry.oppMove,
      victimVal,
      victimPiece: victim.type,
      victimSq: sq,
      isIndirect: true,
    });
  }

  if (candidateCaps.length === 0) return NO_SACRIFICE;

  // Test largest sacrificed piece first so Queen sacrifices report sacrificedValue = 9
  candidateCaps.sort((a, b) => b.victimVal - a.victimVal);

  // 2-ply Opponent-Acceptance SEE Test
  for (const cand of candidateCaps) {
    const netAfterOppCap = gainedOnMove - cand.victimVal;
    if (netAfterOppCap > -2) continue;

    const sim = new Chess(chessAfter.fen());
    let applied: Move | null = null;
    try {
      applied = sim.move(cand.oppMove);
    } catch {
      continue;
    }
    if (!applied) continue;

    const replies = sim.moves({ verbose: true });
    let hasImmediateMate = false;
    let maxSafeRecovery = 0;

    for (const r of replies) {
      // Check immediate mate-in-1 payoff after accepting the sacrifice
      if (r.san.endsWith("#")) {
        hasImmediateMate = true;
        break;
      }
      if (!r.captured) continue;

      const capGain =
        (PIECE_VALUES[r.captured] ?? 0) +
        (r.promotion ? (PIECE_VALUES[r.promotion] ?? 1) - 1 : 0);
      if (capGain <= maxSafeRecovery) continue;

      sim.move(r);
      const oppRecaps = sim.attackers(r.to as Square, enemyChessColor);
      let safeGain: number;
      if (oppRecaps.length === 0) {
        safeGain = capGain;
      } else {
        const myPieceVal = PIECE_VALUES[r.promotion ?? r.piece] ?? 0;
        safeGain = Math.max(0, capGain - myPieceVal);
      }
      sim.undo();

      if (safeGain > maxSafeRecovery) {
        maxSafeRecovery = safeGain;
      }
    }

    if (hasImmediateMate) {
      return {
        isSacrifice: true,
        sacrificedValue: cand.victimVal,
        netMaterialRisk: -netAfterOppCap,
        sacrificedPiece: cand.victimPiece,
      };
    }

    const residual = netAfterOppCap + maxSafeRecovery;
    if (residual <= -2) {
      return {
        isSacrifice: true,
        sacrificedValue: cand.victimVal,
        netMaterialRisk: -residual,
        sacrificedPiece: cand.victimPiece,
      };
    }
  }

  return NO_SACRIFICE;
}

function buildCoachNote(
  mv: {
    san: string;
    classification: MoveClassification | null;
    bestSan: string | null;
    winPctLoss: number | null;
    cpLoss: number | null;
    evalBeforeCp: number | null;
    evalAfterCp: number | null;
    mateBefore: number | null;
    mateAfter: number | null;
    color: Color;
    lichessJudgment: string | null;
  },
  patternExplanation: string | null,
  extra?: { sacrificedPiece?: string | null; isOnlyMove?: boolean; isMateDiscovery?: boolean }
): string {
  if (!mv.classification) {
    return `${mv.san} played. Run in-browser Stockfish analysis to evaluate this game.`;
  }
  const evalStr = formatEval(mv.evalAfterCp, mv.mateAfter);
  switch (mv.classification) {
    case "book":
      return `Book move. Standard opening theory (${evalStr}).`;
    case "brilliant": {
      const pieceName = extra?.sacrificedPiece ? PIECE_NAMES[extra.sacrificedPiece] ?? "material" : "material";
      return `Brilliant! ${mv.san} sacrifices the ${pieceName} with a decisive tactical or positional payoff (${evalStr}).`;
    }
    case "great":
      if (extra?.isMateDiscovery) {
        return `Great move! ${mv.san} finds the forced mating attack (${evalStr}).`;
      }
      if (extra?.isOnlyMove) {
        return `Great move! ${mv.san} finds the only resource to keep the position intact (${evalStr}).`;
      }
      return `Great move! ${mv.san} seizes the critical turning point of the game (${evalStr}).`;
    case "best":
      return `Best move. ${mv.san} matches the engine's top choice (${evalStr}).`;
    case "excellent":
      return `Excellent move. Nearly identical to the engine's best line (${evalStr}).`;
    case "good":
      return `Good move. Keeps the position solid (${evalStr}).`;
    case "forced":
      return `Forced move. ${mv.san} was the only legal move (${evalStr}).`;
    case "interesting":
      return `Interesting move (!?). ${mv.san} creates practical tactical complications (${evalStr}).`;
    case "inaccuracy":
      return mv.bestSan && mv.bestSan !== mv.san
        ? `Inaccuracy. ${mv.bestSan} was slightly more precise (${evalStr}).`
        : `Inaccuracy (${evalStr}).`;
    case "mistake":
      return (
        patternExplanation ||
        (mv.bestSan && mv.bestSan !== mv.san
          ? `Mistake. ${mv.san} gave away ground; ${mv.bestSan} was much better (${evalStr}).`
          : `Mistake (${evalStr}).`)
      );
    case "miss": {
      const hadForcedMate =
        mv.mateBefore !== null &&
        ((mv.color === "white" && mv.mateBefore > 0 && mv.mateBefore <= 6) ||
          (mv.color === "black" && mv.mateBefore < 0 && mv.mateBefore >= -6));
      return (
        patternExplanation ||
        (hadForcedMate && mv.bestSan
          ? `Missed mate! ${mv.bestSan} forced checkmate (${evalStr}).`
          : mv.bestSan
            ? `Missed tactical punishment! ${mv.bestSan} would have seized a big advantage (${evalStr}).`
            : `Missed opportunity (${evalStr}).`)
      );
    }
    case "blunder":
      return (
        patternExplanation ||
        (mv.bestSan && mv.bestSan !== mv.san
          ? `Blunder! ${mv.san} severely damaged your position (${evalStr}). ${mv.bestSan} was best.`
          : `Blunder! Eval shifted to ${evalStr}.`)
      );
  }
}

function detectPhase(
  ply: number,
  middleBoundary: number | null,
  endBoundary: number | null,
  matWhite: number,
  matBlack: number
): Phase {
  if (endBoundary !== null && ply >= endBoundary) return "endgame";
  if (middleBoundary !== null && ply >= middleBoundary) return "middlegame";
  // Fallback heuristics when Lichess division is absent
  if (endBoundary === null && matWhite + matBlack <= 26 && ply >= 24) return "endgame";
  if (middleBoundary === null && ply >= 16) return "middlegame";
  return "opening";
}

function countDevelopedMinors(chess: Chess, color: "w" | "b"): number {
  const home =
    color === "w"
      ? new Map<Square, string>([
          ["b1", "n"],
          ["g1", "n"],
          ["c1", "b"],
          ["f1", "b"],
        ])
      : new Map<Square, string>([
          ["b8", "n"],
          ["g8", "n"],
          ["c8", "b"],
          ["f8", "b"],
        ]);
  let remaining = 0;
  for (const [sq, type] of home.entries()) {
    const p = chess.get(sq);
    if (p && p.color === color && p.type === type) {
      remaining++;
    }
  }
  return Math.max(0, 4 - remaining);
}

export function analyzeGame(
  raw: LichessGameRaw,
  username: string,
  analysisSourceOverride?: "lichess" | "stockfish",
  opts?: { includeSerialized?: boolean }
): GameAnalysisResult | null {
  if (raw.variant && raw.variant !== "standard") return null;
  if (!raw.moves || !raw.moves.trim()) return null;

  const usernameLower = username.toLowerCase();
  const whiteId = raw.players.white.user?.id?.toLowerCase();
  const blackId = raw.players.black.user?.id?.toLowerCase();
  const userColor: Color =
    whiteId === usernameLower ? "white" : blackId === usernameLower ? "black" : "white";
  const opponentSide = userColor === "white" ? raw.players.black : raw.players.white;
  const userSide = userColor === "white" ? raw.players.white : raw.players.black;

  const result: Result = !raw.winner
    ? "draw"
    : raw.winner === userColor
      ? "win"
      : "loss";

  const sanTokens = raw.moves.trim().split(/\s+/).filter(Boolean);
  const analysisArr = raw.analysis ?? [];
  const hasAnalysis = analysisArr.length > 0;
  const analysisSource: "lichess" | "stockfish" | "none" = hasAnalysis
    ? analysisSourceOverride ?? "lichess"
    : "none";

  const clocks = raw.clocks ?? [];
  const clockInitialSec = raw.clock?.initial ?? null;
  const clockIncrementSec = raw.clock?.increment ?? 0;

  const openingPly = raw.opening?.ply ?? 0;
  const middleBoundary = raw.division?.middle ?? null;
  const endBoundary = raw.division?.end ?? null;

  const chess = new Chess();
  const analyzedMoves: AnalyzedMove[] = [];
  const tradeMoves: SimpleMoveForTrade[] = [];
  const openingPositions: OpeningPositionEvent[] = [];

  const whiteRating = typeof raw.players.white.rating === "number" ? raw.players.white.rating : null;
  const blackRating = typeof raw.players.black.rating === "number" ? raw.players.black.rating : null;
  const avgGameRating =
    whiteRating !== null && blackRating !== null
      ? (whiteRating + blackRating) / 2
      : whiteRating ?? blackRating;

  const whiteBadges = emptyBadges();
  const blackBadges = emptyBadges();
  const whiteMoveAccs: number[] = [];
  const blackMoveAccs: number[] = [];
  const whitePhaseAccs: Record<Phase, number[]> = { opening: [], middlegame: [], endgame: [] };
  const blackPhaseAccs: Record<Phase, number[]> = { opening: [], middlegame: [], endgame: [] };
  const whiteCpLosses: number[] = [];
  const blackCpLosses: number[] = [];

  let castledMove: number | null = null;
  let developedMinorsM10 = 0;
  let earlyQueenMove: number | null = null;
  let evalAtMove10Cp: number | null = null;
  let timeTroubleBlunders = 0;
  let userMoveTimeSum = 0;
  let userMoveTimeCount = 0;
  let maxAdvantageCp: number | null = null;
  let prevPlyWinPctLoss = 0;
  let prevPlyToSquare: string | null = null;
  let prevPlyInCheck = false;
  let stillInBook = true;

  // Incremental O(1) material tracking (initialized once before the loop)
  const initialMat = computeMaterial(chess);
  let runningMatWhite = initialMat.white;
  let runningMatBlack = initialMat.black;

  const patternEventsRaw: { ply: number; event: ReturnType<typeof detectPatternsForMove>[number] }[] = [];
  const coachExtrasByPly = new Map<number, { sacrificedPiece?: string | null; isOnlyMove?: boolean; isMateDiscovery?: boolean }>();

  for (let i = 0; i < sanTokens.length; i++) {
    const token = sanTokens[i];
    const moveColor: Color = i % 2 === 0 ? "white" : "black";
    const isUserMove = moveColor === userColor;
    const fenBefore = chess.fen();
    const matBeforeWhite = runningMatWhite;
    const matBeforeBlack = runningMatBlack;

    // Check legal move count when in check or in sparse endgames so Forced moves are detected accurately
    let legalBeforeCount = 0;
    if (hasAnalysis && (prevPlyInCheck || matBeforeWhite <= 5 || matBeforeBlack <= 5)) {
      legalBeforeCount = chess.moves().length;
    }

    let mv;
    try {
      mv = chess.move(token);
    } catch {
      break;
    }
    if (!mv) break;

    if (mv.captured) {
      const capVal = PIECE_VALUES[mv.captured] ?? 0;
      if (moveColor === "white") runningMatBlack -= capVal;
      else runningMatWhite -= capVal;
    }
    if (mv.promotion) {
      const gain = (PIECE_VALUES[mv.promotion] ?? 1) - 1;
      if (moveColor === "white") runningMatWhite += gain;
      else runningMatBlack += gain;
    }

    const fenAfter = chess.fen();
    const matAfterWhite = runningMatWhite;
    const matAfterBlack = runningMatBlack;
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ""}`;
    const moveNumber = Math.floor(i / 2) + 1;
    const phase = detectPhase(i, middleBoundary, endBoundary, matBeforeWhite, matBeforeBlack);
    const isCheckNow = chess.isCheck();
    const isCheckmateNow = isCheckNow && chess.isCheckmate();

    // Track opening development metrics for user
    if (isUserMove) {
      if (castledMove === null && (mv.isKingsideCastle() || mv.isQueensideCastle())) {
        castledMove = moveNumber;
      }
      if (earlyQueenMove === null && mv.piece === "q" && moveNumber <= 6) {
        earlyQueenMove = moveNumber;
      }
      if (moveNumber <= 10) {
        developedMinorsM10 = countDevelopedMinors(chess, moveColor === "white" ? "w" : "b");
      }
    }

    // Clock computation (centiseconds -> seconds)
    let clockRemainingSec: number | null = null;
    let timeSpentSec: number | null = null;
    if (i < clocks.length && typeof clocks[i] === "number") {
      clockRemainingSec = Math.round((clocks[i] / 100) * 10) / 10;
      if (i < 2 && clockInitialSec !== null) {
        timeSpentSec = Math.max(0, clockInitialSec * 100 - clocks[i]) / 100;
      } else if (i >= 2 && typeof clocks[i - 2] === "number") {
        timeSpentSec = Math.max(0, clocks[i - 2] + clockIncrementSec * 100 - clocks[i]) / 100;
      }
      if (timeSpentSec !== null) {
        timeSpentSec = Math.round(timeSpentSec * 10) / 10;
        if (isUserMove) {
          userMoveTimeSum += timeSpentSec;
          userMoveTimeCount++;
        }
      }
    }

    // Eval extraction (White perspective)
    let evalBeforeEntry: LichessEvalEntry | undefined;
    let evalAfterEntry: LichessEvalEntry | undefined;
    if (hasAnalysis) {
      evalBeforeEntry = i === 0 ? { eval: 18 } : analysisArr[i - 1];
      evalAfterEntry = analysisArr[i];
      if (!evalAfterEntry && isCheckmateNow) {
        // Checkmate delivered by mover on last ply
        evalAfterEntry = { mate: moveColor === "white" ? 1 : -1 };
      } else if (!evalAfterEntry && chess.isDraw()) {
        evalAfterEntry = { eval: 0 };
      }
    }

    const evalBeforeCp = evalBeforeEntry ? evalToCp(evalBeforeEntry) : null;
    const evalAfterCp = evalAfterEntry ? evalToCp(evalAfterEntry) : null;
    const mateBefore = typeof evalBeforeEntry?.mate === "number" ? evalBeforeEntry.mate : null;
    const mateAfter = typeof evalAfterEntry?.mate === "number" ? evalAfterEntry.mate : null;

    if (evalAfterCp !== null) {
      const userEvalNow = cpForColor(evalAfterCp, userColor);
      if (maxAdvantageCp === null || userEvalNow > maxAdvantageCp) {
        maxAdvantageCp = userEvalNow;
      }
      if (i === 19 || (evalAtMove10Cp === null && i === sanTokens.length - 1 && i < 19)) {
        evalAtMove10Cp = userEvalNow;
      }
    }

    const { bestSan, bestUci, variationSan } = hasAnalysis
      ? resolveBestMove(fenBefore, analysisArr[i])
      : { bestSan: null, bestUci: null, variationSan: [] };

    const isBestMatch = bestUci !== null && uci === bestUci;

    let winPctBefore: number | null = null;
    let winPctAfter: number | null = null;
    let winPctLoss: number | null = null;
    let cpLoss: number | null = null;
    let accuracy: number | null = null;
    let rawAccuracy: number | null = null;
    let classification: MoveClassification | null = null;
    const lichessJudgment = analysisArr[i]?.judgment?.name ?? null;

    if (hasAnalysis && evalBeforeEntry && evalAfterEntry && evalBeforeCp !== null && evalAfterCp !== null) {
      const cpBeforeMover = cpForColor(evalBeforeCp, moveColor);
      const cpAfterMover = cpForColor(evalAfterCp, moveColor);

      const mateBeforeMover = mateBefore === null ? null : moveColor === "white" ? mateBefore : -mateBefore;
      const mateAfterMover = mateAfter === null ? null : moveColor === "white" ? mateAfter : -mateAfter;

      let rawWinPctBefore: number;
      let rawWinPctAfter: number;
      // Neutralize Stockfish 10's hardcoded side-to-move tempo bonus (~20 cp) when scoring win% deltas
      if (analysisSource === "stockfish" && mateBeforeMover === null && mateAfterMover === null) {
        const adjBefore = cpBeforeMover - stockfishTempoCp(cpBeforeMover);
        const adjAfter = cpAfterMover + stockfishTempoCp(cpAfterMover);
        rawWinPctBefore = winPctFromCpWhite(adjBefore, avgGameRating);
        rawWinPctAfter = winPctFromCpWhite(adjAfter, avgGameRating);
      } else {
        rawWinPctBefore = winPctForColor(evalBeforeEntry, moveColor, avgGameRating);
        rawWinPctAfter = winPctForColor(evalAfterEntry, moveColor, avgGameRating);
      }
      winPctBefore = Math.round(rawWinPctBefore * 10) / 10;
      winPctAfter = Math.round(rawWinPctAfter * 10) / 10;
      let rawWinPctLoss = Math.max(0, rawWinPctBefore - rawWinPctAfter);
      winPctLoss = Math.max(0, Math.round((winPctBefore - winPctAfter) * 10) / 10);
      cpLoss =
        analysisSource === "stockfish" && mateBeforeMover === null && mateAfterMover === null
          ? Math.max(0, Math.round(cpBeforeMover - stockfishTempoCp(cpBeforeMover) - (cpAfterMover + stockfishTempoCp(cpAfterMover))))
          : Math.max(0, Math.round(cpBeforeMover - cpAfterMover));

      const isForcedMove = legalBeforeCount === 1;

      // Horizon-noise clamping: never penalize #1 engine choice, forced single move, checkmate delivery, or faster/equal forced mate
      if (
        isBestMatch ||
        isForcedMove ||
        isCheckmateNow ||
        (mateBeforeMover !== null &&
          mateBeforeMover > 0 &&
          mateAfterMover !== null &&
          mateAfterMover > 0 &&
          mateAfterMover <= mateBeforeMover)
      ) {
        rawWinPctLoss = 0;
        winPctLoss = 0;
        cpLoss = 0;
      }

      rawAccuracy = moveAccuracy(rawWinPctLoss, rawWinPctBefore);
      accuracy = Math.round(rawAccuracy * 10) / 10;

      // MultiPV-2 gap when available (from Stockfish MultiPV-2 analysis)
      const curEntry = analysisArr[i];
      let multiPvWinPctGap: number | null = null;
      if (curEntry && (typeof curEntry.secondEval === "number" || typeof curEntry.secondMate === "number")) {
        const secondWinPct =
          Math.round(
            winPctForColor({ eval: curEntry.secondEval, mate: curEntry.secondMate }, moveColor, avgGameRating) * 10
          ) / 10;
        const rawBefore = Math.round(winPctForColor(evalBeforeEntry, moveColor, avgGameRating) * 10) / 10;
        multiPvWinPctGap = Math.max(0, Math.round((rawBefore - secondWinPct) * 10) / 10);
      }

      // Opening book check: curated ECO theory FENs + Lichess opening.ply
      const matchesBook = i < 16 && (i < openingPly || isOpeningBookFen(normalizeFen4(fenAfter)));
      const inOpeningBook = stillInBook && matchesBook;

      // 2-ply SEE sacrifice detection for strict Brilliant (!!) classification
      const prevMatForMover =
        moveColor === "white" ? matBeforeWhite - matBeforeBlack : matBeforeBlack - matBeforeWhite;
      const isMateSacrificeCandidate =
        mateAfterMover !== null &&
        mateAfterMover >= 2 &&
        (mateBeforeMover === null || mateBeforeMover <= 0 || mateAfterMover <= mateBeforeMover);
      const canBeSacrifice =
        i >= 6 &&
        !inOpeningBook &&
        lichessJudgment === null &&
        (isBestMatch || (winPctLoss <= 1.2 && cpLoss <= 20)) &&
        prevMatForMover >= -3 &&
        (isMateSacrificeCandidate ||
          ((mateBeforeMover === null || mateBeforeMover <= 0) &&
            cpBeforeMover <= 420 &&
            (cpAfterMover >= 35 ||
              (mateAfterMover !== null && mateAfterMover > 0) ||
              (cpBeforeMover <= -70 && cpAfterMover >= -20))));

      const canBeInterestingSac =
        !canBeSacrifice &&
        !inOpeningBook &&
        !isBestMatch &&
        i >= Math.max(8, openingPly) &&
        winPctLoss > 2.0 &&
        winPctLoss < 5.0 &&
        cpAfterMover >= -65 &&
        prevMatForMover >= -3 &&
        winPctBefore <= 90;

      const sacInfo =
        canBeSacrifice || canBeInterestingSac
          ? detectSacrificeInfo(fenBefore, chess, mv, moveColor, prevMatForMover)
          : NO_SACRIFICE;

      // Only genuine sacrifice tries steal from Good (✓) into Interesting (!?)
      const isInterestingCandidate =
        !isBestMatch &&
        i >= Math.max(8, openingPly) &&
        winPctLoss > 2.0 &&
        winPctLoss < 5.0 &&
        cpAfterMover >= -65 &&
        sacInfo.isSacrifice;

      const prevEvalMover2 =
        i >= 2 && analysisArr[i - 2] ? cpForColor(evalToCp(analysisArr[i - 2]), moveColor) : 0;
      const prevMateMover2 =
        i >= 2 && typeof analysisArr[i - 2]?.mate === "number"
          ? moveColor === "white"
            ? analysisArr[i - 2]!.mate!
            : -analysisArr[i - 2]!.mate!
          : null;

      const isSimpleRecapture = mv.isCapture() && prevPlyToSquare === mv.to;

      const isOnlyGoodMove =
        !isForcedMove &&
        ((multiPvWinPctGap !== null &&
          multiPvWinPctGap >= 14 &&
          !isSimpleRecapture &&
          winPctAfter >= 38 &&
          winPctBefore <= 86 &&
          (isBestMatch || winPctLoss <= 0.6)) ||
          (prevPlyInCheck &&
            legalBeforeCount >= 2 &&
            legalBeforeCount <= 3 &&
            (isBestMatch || winPctLoss <= 0.5) &&
            cpAfterMover >= -60 &&
            prevPlyWinPctLoss >= 8 &&
            prevEvalMover2 <= 200));

      // Strict Great (!): eliminate ladder-mate spam & trivial undefended free-piece captures
      const alreadyWinningTwoPliesAgo =
        prevEvalMover2 > 220 || (prevMateMover2 !== null && prevMateMover2 > 0);
      const enemyChessColor = moveColor === "white" ? "b" : "w";
      const capturedFreeUndefendedPiece =
        mv.captured !== undefined &&
        (PIECE_VALUES[mv.captured] ?? 0) >= 3 &&
        chess.attackers(mv.to as Square, enemyChessColor).length === 0 &&
        !isCheckmateNow &&
        !(mateAfterMover !== null && mateAfterMover > 0 && mateAfterMover <= 4);

      const isNewMateDiscovery =
        mateAfterMover !== null &&
        mateAfterMover > 0 &&
        mateAfterMover <= 6 &&
        prevPlyWinPctLoss >= 12;

      const foundCriticalPunishment =
        i >= Math.max(6, openingPly) &&
        !alreadyWinningTwoPliesAgo &&
        (isBestMatch || (lichessJudgment === null && winPctLoss <= 0.8 && cpLoss <= 12)) &&
        !isSimpleRecapture &&
        !capturedFreeUndefendedPiece &&
        (isNewMateDiscovery ||
          (prevPlyWinPctLoss >= 18 &&
            cpBeforeMover >= 140 &&
            cpBeforeMover <= 500 &&
            cpAfterMover >= 130));

      classification = classifyMove({
        ply: i,
        openingPly,
        inOpeningBook,
        winPctBefore,
        winPctAfter,
        winPctLoss,
        cpLoss,
        cpBeforeForMover: cpBeforeMover,
        cpAfterForMover: cpAfterMover,
        mateBeforeForMover: mateBeforeMover,
        mateAfterForMover: mateAfterMover,
        isBestMatch,
        isSacrifice: sacInfo.isSacrifice,
        sacrificedValue: sacInfo.sacrificedValue,
        isOnlyGoodMove,
        isInterestingCandidate,
        foundCriticalPunishment,
        isCheckmate: isCheckmateNow,
        isForcedMove,
        prevOpponentWinPctLoss: prevPlyWinPctLoss,
        multiPvWinPctGap,
        lichessJudgment,
      });

      if (classification === "book") {
        rawAccuracy = 100;
        accuracy = 100;
        cpLoss = 0;
      } else {
        stillInBook = false;
        if (classification === "forced") {
          rawAccuracy = 100;
          accuracy = 100;
          cpLoss = 0;
          winPctLoss = 0;
        } else if (classification === "brilliant") {
          coachExtrasByPly.set(i, { sacrificedPiece: sacInfo.sacrificedPiece });
        } else if (classification === "great") {
          coachExtrasByPly.set(i, {
            isOnlyMove: isOnlyGoodMove,
            isMateDiscovery: isNewMateDiscovery,
          });
        }
      }

      const accForMean = rawAccuracy ?? accuracy;
      if (moveColor === "white") {
        whiteBadges[classification]++;
        // Forced single-legal moves display 100% on the move row but are excluded from game/phase accuracy means
        if (classification !== "forced") {
          whiteMoveAccs.push(accForMean);
          whitePhaseAccs[phase].push(accForMean);
        }
        whiteCpLosses.push(Math.min(1000, cpLoss));
      } else {
        blackBadges[classification]++;
        if (classification !== "forced") {
          blackMoveAccs.push(accForMean);
          blackPhaseAccs[phase].push(accForMean);
        }
        blackCpLosses.push(Math.min(1000, cpLoss));
      }

      if (isUserMove && clockRemainingSec !== null) {
        const thresh =
          clockInitialSec !== null && clockInitialSec <= 60
            ? 5
            : clockInitialSec !== null && clockInitialSec <= 180
              ? 10
              : clockInitialSec !== null && clockInitialSec <= 600
                ? 20
                : 30;
        if (clockRemainingSec < thresh && (classification === "blunder" || classification === "miss")) {
          timeTroubleBlunders++;
        }
      }
    }

    const bestSanDisplay = bestSan ?? (isBestMatch ? mv.san : null);
    const bestUciDisplay = bestUci ?? (isBestMatch ? uci : null);

    const analyzedMove: AnalyzedMove = {
      ply: i,
      moveNumber,
      color: moveColor,
      san: mv.san,
      uci,
      from: mv.from,
      to: mv.to,
      fenBefore,
      fenAfter,
      phase,
      clockRemainingSec,
      timeSpentSec,
      evalBeforeCp,
      evalAfterCp,
      mateBefore,
      mateAfter,
      winPctBefore,
      winPctAfter,
      winPctLoss,
      cpLoss,
      accuracy,
      classification,
      bestSan: bestSanDisplay,
      bestUci: bestUciDisplay,
      variation: analysisArr[i]?.variation ?? null,
      variationMovesSan: variationSan,
      lichessJudgment,
      coachNote: "",
      isUserMove,
      captured: mv.captured ?? null,
      piece: mv.piece,
      isCheck: isCheckNow,
      isCapture: mv.isCapture(),
      materialWhite: matAfterWhite,
      materialBlack: matAfterBlack,
    };
    analyzedMoves.push(analyzedMove);

    tradeMoves.push({
      ply: i,
      color: moveColor,
      san: mv.san,
      uci,
      from: mv.from,
      to: mv.to,
      piece: mv.piece,
      captured: mv.captured ?? null,
      fenBefore,
      phase,
      evalBeforeCp,
      evalAfterCp,
      bestSan: bestSanDisplay,
      bestUci: bestUciDisplay,
      materialWhiteBefore: matBeforeWhite,
      materialBlackBefore: matBeforeBlack,
    });

    if (i < 16) {
      openingPositions.push({
        game_id: raw.id,
        username_lower: usernameLower,
        speed: raw.speed,
        user_color: userColor,
        game_result: result,
        created_at: raw.createdAt,
        ply: i,
        fen_before: normalizeFen4(fenBefore),
        move_san: mv.san,
        move_uci: uci,
        fen_after: normalizeFen4(fenAfter),
        is_user_move: isUserMove ? 1 : 0,
        eval_after_cp: evalAfterCp,
        cp_loss: cpLoss,
        best_san: bestSanDisplay,
        best_uci: bestUciDisplay,
        classification,
      });
    }

    prevPlyWinPctLoss = winPctLoss ?? 0;
    prevPlyToSquare = mv.to;
    prevPlyInCheck = isCheckNow;
  }

  // Trade Analysis
  const { trades: tradeEvents, tradeBlunderPlies } = analyzeTradesForGame(
    raw.id,
    usernameLower,
    raw.speed,
    userColor,
    result,
    raw.createdAt,
    tradeMoves,
    hasAnalysis
  );

  // Pattern Detection on user moves
  const patternEvents: ReturnType<typeof detectPatternsForMove> = [];
  const primaryPatternByPly = new Map<number, string>();

  if (hasAnalysis) {
    for (const mv of analyzedMoves) {
      if (!mv.isUserMove) continue;
      if (mv.evalBeforeCp === null || mv.evalAfterCp === null || mv.cpLoss === null || mv.winPctLoss === null) continue;
      if (
        mv.classification === "book" ||
        mv.classification === "best" ||
        mv.classification === "excellent" ||
        mv.classification === "good" ||
        mv.classification === "forced" ||
        mv.classification === "interesting" ||
        mv.classification === "great" ||
        mv.classification === "brilliant"
      ) {
        continue;
      }

      const bestUci = mv.bestUci;
      let isBestTrade = false;
      let isBestCapture = false;
      if (bestUci && bestUci.length >= 4) {
        const victim = getPieceAtFenSquare(mv.fenBefore, bestUci.slice(2, 4));
        if (victim && victim.color !== (mv.color === "white" ? "w" : "b")) {
          isBestCapture = true;
          if ((PIECE_VALUES[victim.type] ?? 0) >= 3) {
            isBestTrade = true;
          }
        }
      }

      const matDiffBefore =
        userColor === "white"
          ? tradeMoves[mv.ply].materialWhiteBefore - tradeMoves[mv.ply].materialBlackBefore
          : tradeMoves[mv.ply].materialBlackBefore - tradeMoves[mv.ply].materialWhiteBefore;

      const detected = detectPatternsForMove({
        gameId: raw.id,
        usernameLower,
        speed: raw.speed,
        userColor,
        createdAt: raw.createdAt,
        ply: mv.ply,
        phase: mv.phase,
        fenBefore: mv.fenBefore,
        fenAfter: mv.fenAfter,
        playedSan: mv.san,
        playedUci: mv.uci,
        playedFrom: mv.from,
        playedTo: mv.to,
        playedPiece: mv.piece,
        playedCaptured: mv.captured,
        bestSan: mv.bestSan,
        bestUci: mv.bestUci,
        variation: mv.variation,
        variationMovesSan: mv.variationMovesSan,
        evalBeforeCp: mv.evalBeforeCp,
        evalAfterCp: mv.evalAfterCp,
        mateBefore: mv.mateBefore,
        mateAfter: mv.mateAfter,
        cpLoss: mv.cpLoss,
        winPctLoss: mv.winPctLoss,
        clockRemainingSec: mv.clockRemainingSec,
        clockInitialSec,
        materialDiffBefore: matDiffBefore,
        lichessJudgment: mv.lichessJudgment,
        isTradeBlunder: tradeBlunderPlies.has(mv.ply),
        isBestTrade,
        isBestCapture,
      });

      if (detected.length > 0) {
        patternEvents.push(...detected);
        primaryPatternByPly.set(mv.ply, detected[0].explanation);
        patternEventsRaw.push({ ply: mv.ply, event: detected[0] });
      }
    }
  }

  // Populate human-readable coachNote on every move
  for (const mv of analyzedMoves) {
    mv.coachNote = buildCoachNote(
      mv,
      primaryPatternByPly.get(mv.ply) ?? null,
      coachExtrasByPly.get(mv.ply)
    );
  }

  // Compute accuracies using calibrated CAPS2 v6 sqrt power mean (excluding forced single-legal moves)
  const whiteComputedAcc =
    computeOverallAccuracy(whiteMoveAccs) ?? (whiteBadges.forced > 0 ? 100 : null);
  const blackComputedAcc =
    computeOverallAccuracy(blackMoveAccs) ?? (blackBadges.forced > 0 ? 100 : null);
  const whiteAccuracy =
    whiteComputedAcc ??
    (typeof raw.players.white.analysis?.accuracy === "number"
      ? raw.players.white.analysis.accuracy
      : null);
  const blackAccuracy =
    blackComputedAcc ??
    (typeof raw.players.black.analysis?.accuracy === "number"
      ? raw.players.black.analysis.accuracy
      : null);

  const userAccuracy = userColor === "white" ? whiteAccuracy : blackAccuracy;
  const opponentAccuracy = userColor === "white" ? blackAccuracy : whiteAccuracy;

  const userCpArr = userColor === "white" ? whiteCpLosses : blackCpLosses;
  const userAcpl =
    typeof userSide.analysis?.acpl === "number"
      ? userSide.analysis.acpl
      : userCpArr.length > 0
        ? Math.round(userCpArr.reduce((a, b) => a + b, 0) / userCpArr.length)
        : null;

  const phaseAvg = (arr: number[], lichessVal?: number): number | null => {
    const computed = computeOverallAccuracy(arr);
    if (computed !== null) return computed;
    if (typeof lichessVal === "number") return lichessVal;
    return null;
  };

  const whitePhases = {
    opening: phaseAvg(whitePhaseAccs.opening, raw.players.white.analysis?.phases?.opening),
    middlegame: phaseAvg(whitePhaseAccs.middlegame, raw.players.white.analysis?.phases?.middlegame),
    endgame: phaseAvg(whitePhaseAccs.endgame, raw.players.white.analysis?.phases?.endgame),
  };
  const blackPhases = {
    opening: phaseAvg(blackPhaseAccs.opening, raw.players.black.analysis?.phases?.opening),
    middlegame: phaseAvg(blackPhaseAccs.middlegame, raw.players.black.analysis?.phases?.middlegame),
    endgame: phaseAvg(blackPhaseAccs.endgame, raw.players.black.analysis?.phases?.endgame),
  };
  const userPhases = userColor === "white" ? whitePhases : blackPhases;

  const userBadges = userColor === "white" ? whiteBadges : blackBadges;
  const whiteEstimatedRating = estimateGameRating(
    raw.players.black.rating ?? null,
    whiteAccuracy,
    raw.players.white.analysis?.acpl ?? null,
    !raw.winner ? "draw" : raw.winner === "white" ? "win" : "loss"
  );
  const blackEstimatedRating = estimateGameRating(
    raw.players.white.rating ?? null,
    blackAccuracy,
    raw.players.black.analysis?.acpl ?? null,
    !raw.winner ? "draw" : raw.winner === "black" ? "win" : "loss"
  );
  const userEstimatedRating = userColor === "white" ? whiteEstimatedRating : blackEstimatedRating;

  // Loss Autopsy Diagnosis
  let lossReason: LossReason | null = null;
  let lossPhase: Phase | null = null;
  let turningPointPly: number | null = null;
  let lossSummary: string | null = null;

  if (result === "loss") {
    const userErrors = analyzedMoves
      .filter((m) => m.isUserMove && m.winPctLoss !== null)
      .sort((a, b) => (b.winPctLoss ?? 0) - (a.winPctLoss ?? 0));

    const biggestSwing = userErrors[0] ?? null;
    if (biggestSwing && (biggestSwing.winPctLoss ?? 0) >= 8) {
      turningPointPly = biggestSwing.ply;
      lossPhase = biggestSwing.phase;
    } else if (analyzedMoves.length > 0) {
      const lastUser = [...analyzedMoves].reverse().find((m) => m.isUserMove);
      lossPhase = lastUser?.phase ?? "middlegame";
      turningPointPly = lastUser?.ply ?? null;
    }

    const lastMoveEvalUser =
      analyzedMoves.length > 0 && analyzedMoves[analyzedMoves.length - 1].evalAfterCp !== null
        ? cpForColor(analyzedMoves[analyzedMoves.length - 1].evalAfterCp!, userColor)
        : null;

    if (raw.status === "outoftime" || raw.status === "timeout") {
      if (lastMoveEvalUser !== null && lastMoveEvalUser >= -100) {
        lossReason = "time_flag";
        lossSummary = `Lost on time while the position was still ${lastMoveEvalUser >= 150 ? "winning" : "playable"} (${(lastMoveEvalUser / 100).toFixed(1)}).`;
      } else if (timeTroubleBlunders > 0) {
        lossReason = "time_trouble_blunder";
        lossSummary = `Clock pressure caused ${timeTroubleBlunders} critical blunder(s) before flagging.`;
      } else {
        lossReason = "time_flag";
        lossSummary = `Ran out of time in the ${lossPhase ?? "endgame"}.`;
      }
    } else if (!hasAnalysis) {
      lossReason = "other";
      lossSummary = `Lost by ${raw.status} (analyze with in-browser Stockfish for exact turning point).`;
    } else if (timeTroubleBlunders > 0 && biggestSwing && (biggestSwing.clockRemainingSec ?? 999) < 30) {
      lossReason = "time_trouble_blunder";
      lossSummary = `Time trouble blunder on move ${biggestSwing.moveNumber} (${biggestSwing.san}) swung the game.`;
    } else if (maxAdvantageCp !== null && maxAdvantageCp >= 200 && biggestSwing) {
      const evalBeforeSwingUser =
        biggestSwing.evalBeforeCp !== null ? cpForColor(biggestSwing.evalBeforeCp, userColor) : null;
      const wasWinningBeforeSwing = evalBeforeSwingUser !== null && evalBeforeSwingUser >= 180;
      if (biggestSwing.phase === "endgame") {
        lossReason = "endgame_throw";
        lossSummary = wasWinningBeforeSwing
          ? `Threw a winning endgame (+${(evalBeforeSwingUser / 100).toFixed(1)}) with ${biggestSwing.moveNumber}. ${biggestSwing.san}.`
          : `Reached +${(maxAdvantageCp / 100).toFixed(1)} earlier before ${biggestSwing.moveNumber}. ${biggestSwing.san} decided the endgame.`;
      } else {
        lossReason = "blunder_throw";
        lossSummary = wasWinningBeforeSwing
          ? `Had a +${(evalBeforeSwingUser / 100).toFixed(1)} winning position before ${biggestSwing.moveNumber}. ${biggestSwing.san} flipped the game.`
          : `Peaked at +${(maxAdvantageCp / 100).toFixed(1)} earlier, then ${biggestSwing.moveNumber}. ${biggestSwing.san} sealed the collapse.`;
      }
    } else if (evalAtMove10Cp !== null && evalAtMove10Cp <= -200) {
      lossReason = "opening_disaster";
      lossSummary = `Fell behind early (${(evalAtMove10Cp / 100).toFixed(1)} by move 10) in ${raw.opening?.name ?? "the opening"}.`;
    } else if (biggestSwing && tradeBlunderPlies.has(biggestSwing.ply)) {
      lossReason = "bad_trade";
      lossSummary = `A damaging trade on move ${biggestSwing.moveNumber} (${biggestSwing.san}) decided the game.`;
    } else if (biggestSwing && biggestSwing.phase === "endgame" && (biggestSwing.winPctLoss ?? 0) >= 12) {
      lossReason = "endgame_throw";
      lossSummary = `Decisive endgame mistake: ${biggestSwing.moveNumber}. ${biggestSwing.san}.`;
    } else if (userBadges.blunder >= 2 || (biggestSwing && (biggestSwing.winPctLoss ?? 0) >= 18)) {
      lossReason = "tactical_collapse";
      lossSummary = biggestSwing
        ? `Tactical blunder ${biggestSwing.moveNumber}. ${biggestSwing.san} (-${(biggestSwing.cpLoss! / 100).toFixed(1)} pawns) collapsed the position.`
        : `Multiple tactical blunders decided the game.`;
    } else {
      lossReason = "positional_squeeze";
      lossSummary = `Gradually outplayed without a single catastrophic blunder (${userAcpl ?? "?"} ACPL).`;
    }
  }

  const analyzedPayload: AnalyzedGamePayload = {
    moves: analyzedMoves,
    division: { middle: middleBoundary, end: endBoundary },
    whiteAccuracy,
    blackAccuracy,
    whiteEstimatedRating,
    blackEstimatedRating,
    whiteBadges,
    blackBadges,
    whitePhases,
    blackPhases,
    lossDiagnosis: {
      reason: lossReason,
      phase: lossPhase,
      turningPointPly,
      maxAdvantageCp,
      summary: lossSummary,
    },
    openingStats: {
      evalAtMove10Cp,
      castledMove,
      developedMinorsM10,
      earlyQueenMove,
    },
    clockStats: {
      timeTroubleBlunders,
      avgMoveTimeSec:
        userMoveTimeCount > 0 ? Math.round((userMoveTimeSum / userMoveTimeCount) * 10) / 10 : null,
    },
    analysisSource,
  };

  const gameRow: GameRow = {
    id: raw.id,
    username_lower: usernameLower,
    rated: raw.rated ? 1 : 0,
    variant: raw.variant || "standard",
    speed: raw.speed || "blitz",
    perf: raw.perf || raw.speed || "blitz",
    created_at: raw.createdAt,
    last_move_at: raw.lastMoveAt || raw.createdAt,
    status: raw.status || "unknown",
    user_color: userColor,
    result,
    user_rating: userSide.rating ?? null,
    user_rating_diff: userSide.ratingDiff ?? null,
    opponent_name: opponentSide.user?.name ?? (opponentSide.aiLevel ? `Stockfish Lv.${opponentSide.aiLevel}` : "Anonymous"),
    opponent_rating: opponentSide.rating ?? null,
    opening_eco: raw.opening?.eco ?? null,
    opening_name: raw.opening?.name ?? null,
    opening_ply: raw.opening?.ply ?? null,
    clock_initial: clockInitialSec,
    clock_increment: clockIncrementSec,
    ply_count: analyzedMoves.length,
    has_analysis: !hasAnalysis ? 0 : analysisSource === "stockfish" ? 2 : 1,
    user_accuracy: userAccuracy,
    opponent_accuracy: opponentAccuracy,
    user_acpl: userAcpl,
    opening_accuracy: userPhases.opening,
    middlegame_accuracy: userPhases.middlegame,
    endgame_accuracy: userPhases.endgame,
    estimated_rating: userEstimatedRating,
    inaccuracies: hasAnalysis ? userBadges.inaccuracy : (userSide.analysis?.inaccuracy ?? 0),
    mistakes: hasAnalysis ? userBadges.mistake : (userSide.analysis?.mistake ?? 0),
    blunders: hasAnalysis ? userBadges.blunder : (userSide.analysis?.blunder ?? 0),
    misses: hasAnalysis ? userBadges.miss : 0,
    brilliants: hasAnalysis ? userBadges.brilliant : 0,
    greats: hasAnalysis ? userBadges.great : 0,
    books: hasAnalysis ? userBadges.book : 0,
    bests: hasAnalysis ? userBadges.best : 0,
    excellents: hasAnalysis ? userBadges.excellent : 0,
    goods: hasAnalysis ? userBadges.good : 0,
    loss_reason: lossReason,
    loss_phase: lossPhase,
    turning_point_ply: turningPointPly,
    max_advantage_cp: maxAdvantageCp,
    eval_at_move10_cp: evalAtMove10Cp,
    castled_move: castledMove,
    developed_minors_m10: developedMinorsM10,
    early_queen_move: earlyQueenMove,
    time_trouble_blunders: timeTroubleBlunders,
    raw_json: opts?.includeSerialized ? JSON.stringify(raw) : "",
    analyzed_json: opts?.includeSerialized ? JSON.stringify(analyzedPayload) : "",
  };

  return {
    game: gameRow,
    patternEvents,
    tradeEvents,
    openingPositions,
    analyzed: analyzedPayload,
  };
}

export function formatPieceName(sym: string): string {
  return PIECE_NAMES[sym] ?? sym;
}
