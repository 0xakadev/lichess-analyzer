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
} from "./evalMath";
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

export const ANALYSIS_ENGINE_VERSION = 3;

function emptyBadges(): BadgeCounts {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    interesting: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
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

/**
 * Legal-move SEE-style sacrifice detector for Brilliant move classification.
 * Catches direct piece sacrifices, exchange sacrifices, outnumbered sacrifices,
 * and indirect/ignored-piece sacrifices (e.g., Legal's Mate), while avoiding
 * checkmates and pinned-attacker false positives.
 */
function detectTrueSacrifice(
  chessAfter: Chess,
  mv: Move,
  moveColor: Color,
  prevMatForMover: number
): boolean {
  if (prevMatForMover < -3) return false;

  const moverChessColor = moveColor === "white" ? "w" : "b";
  const enemyChessColor = moveColor === "white" ? "b" : "w";
  const movedVal = PIECE_VALUES[mv.piece] ?? 0;
  const pieceOnDestVal = mv.captured ? (PIECE_VALUES[mv.captured] ?? 0) : 0;

  // Fast geometric attacker pre-check avoids expensive chessAfter.moves({ verbose: true }) on quiet moves
  const directAttacked =
    movedVal >= 3 &&
    movedVal - pieceOnDestVal >= 2 &&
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
        if ((PIECE_VALUES[p.type] ?? 0) - pieceOnDestVal >= 2) {
          if (chessAfter.attackers(p.square, enemyChessColor).length > 0) {
            indirectAttacked = true;
            break;
          }
        }
      }
    }
  }

  if (!directAttacked && !indirectAttacked) {
    return false;
  }

  const oppMoves = chessAfter.moves({ verbose: true });
  if (oppMoves.length === 0) return false; // checkmate or stalemate is not a sacrifice

  // 1) Direct sacrifice on the destination square mv.to
  if (directAttacked) {
    const legalCapsOnDest = oppMoves.filter((m) => m.to === mv.to && m.captured);
    if (legalCapsOnDest.length > 0) {
      const friendlyDefenders = chessAfter.attackers(mv.to as Square, moverChessColor);
      const minCapVal = Math.min(
        ...legalCapsOnDest.map((m) => (m.piece === "k" ? 10 : (PIECE_VALUES[m.piece] ?? 10)))
      );
      if (friendlyDefenders.length === 0 && movedVal - pieceOnDestVal >= 2) {
        return true;
      }
      if (movedVal - pieceOnDestVal - minCapVal >= 2) {
        return true;
      }
      if (legalCapsOnDest.length > friendlyDefenders.length && movedVal - pieceOnDestVal >= 2) {
        return true;
      }
    }
  }

  // 2) Indirect sacrifice: moving leaves another friendly piece (>= minor) undefended or en prise to a cheaper piece
  const minLegalCapBySquare = new Map<string, number>();
  for (const om of oppMoves) {
    if (!om.captured || om.to === mv.to) continue;
    const capVal = om.piece === "k" ? 10 : (PIECE_VALUES[om.piece] ?? 10);
    const prev = minLegalCapBySquare.get(om.to);
    if (prev === undefined || capVal < prev) {
      minLegalCapBySquare.set(om.to, capVal);
    }
  }

  for (const [sq, minAttackerVal] of minLegalCapBySquare.entries()) {
    const victim = chessAfter.get(sq as Square);
    if (!victim || victim.color !== moverChessColor || victim.type === "p" || victim.type === "k") {
      continue;
    }
    const victimVal = PIECE_VALUES[victim.type] ?? 0;
    if (victimVal < 3 || pieceOnDestVal > victimVal - 2) continue;
    const defenders = chessAfter.attackers(sq as Square, moverChessColor);
    if (defenders.length === 0 || minAttackerVal <= victimVal - 2) {
      return true;
    }
  }

  return false;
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
    mateAfter: number | null;
    color: Color;
    lichessJudgment: string | null;
  },
  patternExplanation: string | null
): string {
  if (!mv.classification) {
    return `${mv.san} played. Run in-browser Stockfish analysis to evaluate this game.`;
  }
  const evalStr = formatEval(mv.evalAfterCp, mv.mateAfter);
  switch (mv.classification) {
    case "book":
      return `Book move. Standard opening theory (${evalStr}).`;
    case "brilliant":
      return `Brilliant! ${mv.san} sacrifices material for a strong tactical or positional payoff (${evalStr}).`;
    case "great":
      return `Great move! ${mv.san} finds the critical resource to stay ahead or hold the position (${evalStr}).`;
    case "best":
      return `Best move. ${mv.san} matches the engine's top choice (${evalStr}).`;
    case "excellent":
      return `Excellent move. Nearly identical to the engine's best line (${evalStr}).`;
    case "good":
      return `Good move. Keeps the position solid (${evalStr}).`;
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
    case "miss":
      return (
        patternExplanation ||
        (mv.bestSan
          ? `Missed opportunity! ${mv.bestSan} would have seized a big advantage or mate (${evalStr}).`
          : `Missed opportunity (${evalStr}).`)
      );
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
  analysisSourceOverride?: "lichess" | "stockfish"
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

  const whiteBadges = emptyBadges();
  const blackBadges = emptyBadges();
  const whiteMoveAccs: number[] = [];
  const blackMoveAccs: number[] = [];
  const whiteWinPctPairs: Array<{ before: number; after: number }> = [];
  const blackWinPctPairs: Array<{ before: number; after: number }> = [];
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

  // Incremental O(1) material tracking (initialized once before the loop)
  const initialMat = computeMaterial(chess);
  let runningMatWhite = initialMat.white;
  let runningMatBlack = initialMat.black;

  const patternEventsRaw: { ply: number; event: ReturnType<typeof detectPatternsForMove>[number] }[] = [];

  for (let i = 0; i < sanTokens.length; i++) {
    const token = sanTokens[i];
    const moveColor: Color = i % 2 === 0 ? "white" : "black";
    const isUserMove = moveColor === userColor;
    const fenBefore = chess.fen();
    const matBeforeWhite = runningMatWhite;
    const matBeforeBlack = runningMatBlack;

    // Only inspect legal evasion count when in check (very small branching factor)
    let legalBeforeCount = 0;
    if (hasAnalysis && prevPlyInCheck) {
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
    let classification: MoveClassification | null = null;
    const lichessJudgment = analysisArr[i]?.judgment?.name ?? null;

    if (hasAnalysis && evalBeforeEntry && evalAfterEntry && evalBeforeCp !== null && evalAfterCp !== null) {
      winPctBefore = Math.round(winPctForColor(evalBeforeEntry, moveColor) * 10) / 10;
      winPctAfter = Math.round(winPctForColor(evalAfterEntry, moveColor) * 10) / 10;
      winPctLoss = Math.max(0, Math.round((winPctBefore - winPctAfter) * 10) / 10);
      const cpBeforeMover = cpForColor(evalBeforeCp, moveColor);
      const cpAfterMover = cpForColor(evalAfterCp, moveColor);
      cpLoss = Math.max(0, Math.round(cpBeforeMover - cpAfterMover));
      accuracy = Math.round(moveAccuracy(winPctLoss) * 10) / 10;

      // Legal-move SEE sacrifice detection for Brilliant (and sharp Interesting candidates)
      const prevMatForMover = moveColor === "white" ? matBeforeWhite - matBeforeBlack : matBeforeBlack - matBeforeWhite;
      const isSacrifice =
        i >= 6 &&
        winPctLoss < 6.5 &&
        cpAfterMover >= -90 &&
        prevMatForMover >= -3 &&
        winPctBefore <= 92
          ? detectTrueSacrifice(chess, mv, moveColor, prevMatForMover)
          : false;

      const isInterestingCandidate =
        !isBestMatch &&
        i >= Math.max(6, openingPly) &&
        winPctLoss >= 2.3 &&
        winPctLoss < 6.5 &&
        cpAfterMover >= -90 &&
        (isSacrifice ||
          isCheckNow ||
          (mv.captured !== undefined && (PIECE_VALUES[mv.captured] ?? 0) >= 3 && Math.abs(cpBeforeMover) <= 260));

      const mateBeforeMover = mateBefore === null ? null : moveColor === "white" ? mateBefore : -mateBefore;
      const mateAfterMover = mateAfter === null ? null : moveColor === "white" ? mateAfter : -mateAfter;

      const isForcedMove = prevPlyInCheck && legalBeforeCount === 1;
      const isOnlyGoodMove =
        !isForcedMove &&
        prevPlyInCheck &&
        legalBeforeCount === 2 &&
        (isBestMatch || winPctLoss <= 0.6) &&
        cpAfterMover >= -80 &&
        prevPlyWinPctLoss >= 5;

      const prevEvalMoverBeforeOppBlunder =
        i >= 2 && analysisArr[i - 2] ? cpForColor(evalToCp(analysisArr[i - 2]), moveColor) : 0;

      // Punishing opponent's preceding blunder/mistake or finding a forced mate sequence
      const isSimpleRecapture = mv.isCapture() && prevPlyToSquare === mv.to;
      const foundCriticalPunishment =
        i >= 6 &&
        winPctLoss <= 1.2 &&
        !isSimpleRecapture &&
        ((mateBeforeMover !== null && mateBeforeMover > 0 && mateBeforeMover <= 8) ||
          (prevPlyWinPctLoss >= 12 &&
            cpBeforeMover >= 80 &&
            cpBeforeMover <= 600 &&
            prevEvalMoverBeforeOppBlunder < 250));

      classification = classifyMove({
        ply: i,
        openingPly,
        winPctBefore,
        winPctAfter,
        winPctLoss,
        cpLoss,
        cpBeforeForMover: cpBeforeMover,
        cpAfterForMover: cpAfterMover,
        mateBeforeForMover: mateBeforeMover,
        mateAfterForMover: mateAfterMover,
        isBestMatch,
        isSacrifice,
        isOnlyGoodMove,
        isInterestingCandidate,
        foundCriticalPunishment,
        isCheckmate: isCheckmateNow,
        isForcedMove,
        prevOpponentWinPctLoss: prevPlyWinPctLoss,
        lichessJudgment,
      });

      if (moveColor === "white") {
        whiteBadges[classification]++;
        whiteMoveAccs.push(accuracy);
        whiteWinPctPairs.push({ before: winPctBefore, after: winPctAfter });
        whitePhaseAccs[phase].push(accuracy);
        whiteCpLosses.push(Math.min(1000, cpLoss));
      } else {
        blackBadges[classification]++;
        blackMoveAccs.push(accuracy);
        blackWinPctPairs.push({ before: winPctBefore, after: winPctAfter });
        blackPhaseAccs[phase].push(accuracy);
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
    mv.coachNote = buildCoachNote(mv, primaryPatternByPly.get(mv.ply) ?? null);
  }

  // Compute accuracies & ACPL using volatility-weighted + harmonic mean blending
  const whiteComputedAcc = computeOverallAccuracy(whiteMoveAccs, whiteWinPctPairs);
  const blackComputedAcc = computeOverallAccuracy(blackMoveAccs, blackWinPctPairs);
  const whiteAccuracy =
    typeof raw.players.white.analysis?.accuracy === "number"
      ? raw.players.white.analysis.accuracy
      : whiteComputedAcc;
  const blackAccuracy =
    typeof raw.players.black.analysis?.accuracy === "number"
      ? raw.players.black.analysis.accuracy
      : blackComputedAcc;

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
    if (typeof lichessVal === "number") return lichessVal;
    if (arr.length === 0) return null;
    return Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10;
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
    loss_reason: lossReason,
    loss_phase: lossPhase,
    turning_point_ply: turningPointPly,
    max_advantage_cp: maxAdvantageCp,
    eval_at_move10_cp: evalAtMove10Cp,
    castled_move: castledMove,
    developed_minors_m10: developedMinorsM10,
    early_queen_move: earlyQueenMove,
    time_trouble_blunders: timeTroubleBlunders,
    raw_json: JSON.stringify(raw),
    analyzed_json: JSON.stringify(analyzedPayload),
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
