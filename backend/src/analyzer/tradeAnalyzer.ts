import { getPieceAtFenSquare, winPctFromCpWhite } from "./evalMath";
import type { Color, Phase, Result, TradeEvent, TradeQuality, TradeType } from "./types";
import { PIECE_NAMES, PIECE_VALUES } from "./types";

export interface SimpleMoveForTrade {
  ply: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured: string | null;
  fenBefore: string;
  phase: Phase;
  evalBeforeCp: number | null; // White perspective
  evalAfterCp: number | null; // White perspective
  bestSan: string | null;
  bestUci: string | null;
  materialWhiteBefore: number;
  materialBlackBefore: number;
}

export interface TradeContextEvaluation {
  expectedPointsDelta: number; // -100..+100 from user perspective
  gaveUpBishopPair: boolean;
  wonBishopPair: boolean;
  isQueenlessEndgameTransition: boolean;
  activeVsUndevelopedNote: string | null;
  centralTensionResolved: boolean;
  strategicTag:
    | "bishop_pair_lost"
    | "bishop_pair_won"
    | "queen_trade_ahead"
    | "queen_trade_behind"
    | "active_piece_traded"
    | "central_tension"
    | "missed_simplification"
    | "balanced_exchange"
    | "tactical_loss";
}

export function classifyTradeType(capturerPiece: string, capturedPiece: string): TradeType {
  if (capturerPiece === "q" && capturedPiece === "q") return "queen_trade";
  if (capturerPiece === "b" && capturedPiece === "n") return "bishop_for_knight";
  if (capturerPiece === "n" && capturedPiece === "b") return "knight_for_bishop";
  if (capturerPiece === "b" && capturedPiece === "b") return "bishop_for_bishop";
  if (capturerPiece === "n" && capturedPiece === "n") return "knight_for_knight";
  if (capturerPiece === "r" && capturedPiece === "r") return "rook_trade";
  if (
    (capturerPiece === "r" && (capturedPiece === "b" || capturedPiece === "n")) ||
    ((capturerPiece === "b" || capturerPiece === "n") && capturedPiece === "r")
  ) {
    return "exchange_sacrifice";
  }
  return "unequal_trade";
}

/**
 * Counts bishops for a side directly from a FEN placement string without chess.js overhead.
 */
export function countBishopsInFen(fen: string, color: Color): number {
  if (!fen) return 0;
  const target = color === "white" ? "B" : "b";
  const placement = fen.split(" ")[0] ?? "";
  let count = 0;
  for (let i = 0; i < placement.length; i++) {
    if (placement[i] === target) count++;
  }
  return count;
}

export function hasBishopPairInFen(fen: string, color: Color): boolean {
  return countBishopsInFen(fen, color) >= 2;
}

function isCentralSquare(sq: string): boolean {
  return ["c4", "d4", "e4", "f4", "c5", "d5", "e5", "f5", "d6", "e6", "d3", "e3"].includes(sq);
}

function isHomeSquare(sq: string, piece: string, color: Color): boolean {
  const rank = color === "white" ? "1" : "8";
  if (piece === "n") return sq === `b${rank}` || sq === `g${rank}`;
  if (piece === "b") return sq === `c${rank}` || sq === `f${rank}`;
  if (piece === "r") return sq === `a${rank}` || sq === `h${rank}`;
  if (piece === "q") return sq === `d${rank}`;
  return false;
}

function isInOpponentHalf(sq: string, color: Color): boolean {
  const rank = parseInt(sq[1] ?? "0", 10);
  return color === "white" ? rank >= 5 : rank <= 4;
}

export function evaluateTradeContext(input: {
  fenBefore: string;
  moveFrom: string;
  moveTo: string;
  movePiece: string;
  capturedPiece: string | null;
  moveColor: Color;
  recapture: { from: string; to: string; piece: string } | null;
  userColor: Color;
  tradeType: TradeType;
  phase: Phase;
  materialDiffBefore: number;
  evalBeforeWhiteCp: number;
  evalAfterWhiteCp: number;
  evalDeltaUserCp: number;
}): TradeContextEvaluation {
  const {
    fenBefore,
    moveFrom,
    moveTo,
    movePiece,
    capturedPiece,
    moveColor,
    recapture,
    userColor,
    tradeType,
    phase,
    materialDiffBefore,
    evalBeforeWhiteCp,
    evalAfterWhiteCp,
    evalDeltaUserCp,
  } = input;

  const wpBeforeUser =
    userColor === "white" ? winPctFromCpWhite(evalBeforeWhiteCp) : 100 - winPctFromCpWhite(evalBeforeWhiteCp);
  const wpAfterUser =
    userColor === "white" ? winPctFromCpWhite(evalAfterWhiteCp) : 100 - winPctFromCpWhite(evalAfterWhiteCp);
  const expectedPointsDelta = Math.round((wpAfterUser - wpBeforeUser) * 10) / 10;

  const oppColor: Color = userColor === "white" ? "black" : "white";
  const userHadPair = hasBishopPairInFen(fenBefore, userColor);
  const oppHadPair = hasBishopPairInFen(fenBefore, oppColor);

  const userLostBishop =
    (moveColor === userColor && movePiece === "b" && recapture !== null) ||
    (moveColor === oppColor && capturedPiece === "b");
  const oppLostBishop =
    (moveColor === oppColor && movePiece === "b" && recapture !== null) ||
    (moveColor === userColor && capturedPiece === "b");

  const gaveUpBishopPair = userHadPair && userLostBishop && !oppLostBishop;
  const wonBishopPair = oppHadPair && oppLostBishop && !userLostBishop;

  const isQueenlessEndgameTransition = tradeType === "queen_trade" && phase !== "endgame";

  const moverIsUser = moveColor === userColor;
  let activeVsUndevelopedNote: string | null = null;
  if (recapture && capturedPiece && movePiece === capturedPiece) {
    const moverActive = isInOpponentHalf(moveFrom, moveColor) || isCentralSquare(moveFrom);
    const victimHome = isHomeSquare(moveTo, capturedPiece, moveColor === "white" ? "black" : "white");
    const recaptureHelpsDevelop = isHomeSquare(recapture.from, recapture.piece, moveColor === "white" ? "black" : "white");

    if (moverIsUser && moverActive && victimHome) {
      activeVsUndevelopedNote = "You traded an active piece for an undeveloped opponent piece.";
    } else if (moverIsUser && recaptureHelpsDevelop && phase === "opening") {
      activeVsUndevelopedNote = "The recapture helped your opponent develop a new piece with tempo.";
    } else if (!moverIsUser && isHomeSquare(moveFrom, movePiece, oppColor) && (isInOpponentHalf(moveTo, userColor) || isCentralSquare(moveTo))) {
      activeVsUndevelopedNote = "Your opponent traded off your well-placed active piece.";
    }
  }

  const centralTensionResolved =
    phase !== "endgame" && isCentralSquare(moveTo) && capturedPiece !== null && movePiece !== "q";

  let strategicTag: TradeContextEvaluation["strategicTag"] = "balanced_exchange";
  if (tradeType === "missed_simplification") {
    strategicTag = "missed_simplification";
  } else if (isQueenlessEndgameTransition && materialDiffBefore <= -2) {
    strategicTag = "queen_trade_behind";
  } else if (isQueenlessEndgameTransition && materialDiffBefore >= 2) {
    strategicTag = "queen_trade_ahead";
  } else if (gaveUpBishopPair && evalDeltaUserCp < 30) {
    strategicTag = "bishop_pair_lost";
  } else if (wonBishopPair && evalDeltaUserCp >= -35) {
    strategicTag = "bishop_pair_won";
  } else if (evalDeltaUserCp <= -150) {
    strategicTag = "tactical_loss";
  } else if (activeVsUndevelopedNote && evalDeltaUserCp < -30) {
    strategicTag = "active_piece_traded";
  } else if (centralTensionResolved && evalDeltaUserCp < -35) {
    strategicTag = "central_tension";
  }

  return {
    expectedPointsDelta,
    gaveUpBishopPair,
    wonBishopPair,
    isQueenlessEndgameTransition,
    activeVsUndevelopedNote,
    centralTensionResolved,
    strategicTag,
  };
}

/**
 * Classifies trade quality from centipawn delta (user perspective).
 * Optionally factors Expected Points delta, phase, bishop-pair concessions,
 * and queenless endgame transitions when provided.
 */
export function classifyTradeQuality(
  evalDeltaForUserCp: number,
  context?: {
    expectedPointsDelta?: number;
    phase?: Phase;
    gaveUpBishopPair?: boolean;
    materialDiffBefore?: number;
    tradeType?: TradeType;
  }
): TradeQuality {
  if (evalDeltaForUserCp >= 40) return "good";
  if (evalDeltaForUserCp >= -45) {
    // Only downgrade borderline-negative neutral exchanges when Expected Points drop sharply
    if (context?.expectedPointsDelta !== undefined && context.expectedPointsDelta <= -7.5) {
      return "bad";
    }
    if (context?.gaveUpBishopPair && evalDeltaForUserCp <= -35 && context.phase === "opening") {
      return "bad";
    }
    return "neutral";
  }
  if (evalDeltaForUserCp >= -149) {
    if (
      context?.expectedPointsDelta !== undefined &&
      context.expectedPointsDelta <= -18 &&
      evalDeltaForUserCp <= -120
    ) {
      return "blunder";
    }
    return "bad";
  }
  return "blunder";
}

function tradeLabel(type: TradeType): string {
  switch (type) {
    case "queen_trade":
      return "Queen trade";
    case "bishop_for_knight":
      return "Bishop for knight";
    case "knight_for_bishop":
      return "Knight for bishop";
    case "bishop_for_bishop":
      return "Bishop trade";
    case "knight_for_knight":
      return "Knight trade";
    case "rook_trade":
      return "Rook trade";
    case "exchange_sacrifice":
      return "Exchange trade";
    case "unequal_trade":
      return "Unequal piece trade";
    case "missed_simplification":
      return "Missed simplification";
  }
}

export function analyzeTradesForGame(
  gameId: string,
  usernameLower: string,
  speed: string,
  userColor: Color,
  gameResult: Result,
  createdAt: number,
  moves: SimpleMoveForTrade[],
  hasAnalysis: boolean
): { trades: TradeEvent[]; tradeBlunderPlies: Set<number> } {
  const trades: TradeEvent[] = [];
  const tradeBlunderPlies = new Set<number>();

  if (!hasAnalysis) {
    return { trades, tradeBlunderPlies };
  }

  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    if (mv.evalBeforeCp === null || mv.evalAfterCp === null) continue;

    const evalBeforeUser = userColor === "white" ? mv.evalBeforeCp : -mv.evalBeforeCp;
    const matDiffBefore =
      userColor === "white"
        ? mv.materialWhiteBefore - mv.materialBlackBefore
        : mv.materialBlackBefore - mv.materialWhiteBefore;
    const materialContext: "ahead" | "equal" | "behind" =
      matDiffBefore >= 2 ? "ahead" : matDiffBefore <= -2 ? "behind" : "equal";

    // Detect missed simplification: user ahead >= +2 material and >= +200cp, engine recommends a piece trade, user declines and drops >= 100cp
    if (
      mv.color === userColor &&
      matDiffBefore >= 2 &&
      evalBeforeUser >= 200 &&
      mv.bestUci &&
      mv.bestUci.length >= 4 &&
      mv.bestUci !== mv.uci &&
      (!mv.captured || mv.captured === "p")
    ) {
      const evalAfterUser = userColor === "white" ? mv.evalAfterCp : -mv.evalAfterCp;
      const drop = evalBeforeUser - evalAfterUser;
      if (drop >= 100) {
        const victim = getPieceAtFenSquare(mv.fenBefore, mv.bestUci.slice(2, 4));
        const mover = getPieceAtFenSquare(mv.fenBefore, mv.bestUci.slice(0, 2));
        if (
          victim &&
          mover &&
          victim.color !== mover.color &&
          (PIECE_VALUES[victim.type] ?? 0) >= 3 &&
          (PIECE_VALUES[mover.type] ?? 0) >= 3
        ) {
          const wpBefore = userColor === "white" ? winPctFromCpWhite(mv.evalBeforeCp) : 100 - winPctFromCpWhite(mv.evalBeforeCp);
          const wpAfter = userColor === "white" ? winPctFromCpWhite(mv.evalAfterCp) : 100 - winPctFromCpWhite(mv.evalAfterCp);
          const epDelta = Math.round((wpAfter - wpBefore) * 10) / 10;
          const isQueenSimp = victim.type === "q" && mover.type === "q";
          trades.push({
            game_id: gameId,
            username_lower: usernameLower,
            speed,
            user_color: userColor,
            game_result: gameResult,
            created_at: createdAt,
            ply: mv.ply,
            phase: mv.phase,
            trade_type: "missed_simplification",
            initiator: "user",
            material_context: materialContext,
            material_diff_before: matDiffBefore,
            quality: drop >= 200 ? "blunder" : "bad",
            eval_before_cp: mv.evalBeforeCp,
            eval_after_cp: mv.evalAfterCp,
            eval_delta_cp: Math.round(evalAfterUser - evalBeforeUser),
            fen_before: mv.fenBefore,
            played_san: mv.san,
            played_uci: mv.uci,
            best_san: mv.bestSan,
            best_uci: mv.bestUci,
            recapture_san: null,
            explanation: `Up +${matDiffBefore} material in the ${mv.phase}, trading ${isQueenSimp ? "queens" : "pieces"} with ${mv.bestSan ?? mv.bestUci} simplified into an easier win. Playing ${mv.san} gave back ${(drop / 100).toFixed(2)} pawns (${epDelta >= 0 ? "+" : ""}${epDelta.toFixed(1)}% EP).`,
          });
        }
      }
    }

    // Actual piece trades
    if (!mv.captured || mv.captured === "p" || mv.piece === "p") continue;

    // Look for recapture on the same square within 1–2 plies
    let recapture: SimpleMoveForTrade | null = null;
    if (i + 1 < moves.length && moves[i + 1].to === mv.to && moves[i + 1].captured) {
      recapture = moves[i + 1];
    } else if (
      i + 2 < moves.length &&
      moves[i + 2].to === mv.to &&
      moves[i + 2].color !== mv.color &&
      moves[i + 2].captured
    ) {
      recapture = moves[i + 2];
    }

    // Only count as a trade if it was actually recaptured (or an exchange sacrifice / queen trade)
    const isMajorExchange =
      (mv.piece === "q" && mv.captured === "q") ||
      (mv.piece === "r" && (mv.captured === "b" || mv.captured === "n")) ||
      ((mv.piece === "b" || mv.piece === "n") && mv.captured === "r");

    if (!recapture && !isMajorExchange) continue;

    const evalAfterSeqWhite = recapture && recapture.evalAfterCp !== null ? recapture.evalAfterCp : mv.evalAfterCp;
    const evalAfterUser = userColor === "white" ? evalAfterSeqWhite : -evalAfterSeqWhite;
    const evalDeltaUser = Math.round(evalAfterUser - evalBeforeUser);

    const initiator: "user" | "opponent" = mv.color === userColor ? "user" : "opponent";
    const tradeType = classifyTradeType(mv.piece, mv.captured);
    const ctx = evaluateTradeContext({
      fenBefore: mv.fenBefore,
      moveFrom: mv.from,
      moveTo: mv.to,
      movePiece: mv.piece,
      capturedPiece: mv.captured,
      moveColor: mv.color,
      recapture,
      userColor,
      tradeType,
      phase: mv.phase,
      materialDiffBefore: matDiffBefore,
      evalBeforeWhiteCp: mv.evalBeforeCp,
      evalAfterWhiteCp: evalAfterSeqWhite,
      evalDeltaUserCp: evalDeltaUser,
    });

    const quality = classifyTradeQuality(evalDeltaUser, {
      expectedPointsDelta: ctx.expectedPointsDelta,
      phase: mv.phase,
      gaveUpBishopPair: ctx.gaveUpBishopPair,
      materialDiffBefore: matDiffBefore,
      tradeType,
    });

    if (initiator === "user" && quality === "blunder") {
      tradeBlunderPlies.add(mv.ply);
    }

    const matDiffText =
      materialContext === "ahead"
        ? `while up +${matDiffBefore}`
        : materialContext === "behind"
          ? `while down ${matDiffBefore}`
          : "in equal material";

    const deltaStr = `${evalDeltaUser >= 0 ? "+" : ""}${(evalDeltaUser / 100).toFixed(2)}`;
    const epStr = `${ctx.expectedPointsDelta >= 0 ? "+" : ""}${ctx.expectedPointsDelta.toFixed(1)}% EP`;
    const who = initiator === "user" ? "You initiated" : "Opponent initiated";
    const recapText = recapture ? ` (recapture ${recapture.san})` : "";

    const notes: string[] = [];
    if (ctx.isQueenlessEndgameTransition && materialContext === "behind") {
      notes.push("Trading queens while down material simplifies into a tougher endgame.");
    } else if (ctx.isQueenlessEndgameTransition && materialContext === "ahead") {
      notes.push("Transitioning to a queenless endgame reduces opponent counterplay.");
    }
    if (ctx.gaveUpBishopPair) {
      notes.push("Gave up the bishop pair without clearing theirs.");
    } else if (ctx.wonBishopPair) {
      notes.push("Eliminated the opponent's bishop pair.");
    }
    if (ctx.activeVsUndevelopedNote) {
      notes.push(ctx.activeVsUndevelopedNote);
    } else if (ctx.centralTensionResolved && (quality === "bad" || quality === "blunder")) {
      notes.push("Resolved central tension prematurely.");
    }

    const base =
      quality === "good"
        ? `${who} a strong ${tradeLabel(tradeType).toLowerCase()} with ${mv.san}${recapText} ${matDiffText} (${deltaStr} eval, ${epStr}).`
        : quality === "neutral"
          ? `${who} a balanced ${tradeLabel(tradeType).toLowerCase()} with ${mv.san}${recapText} ${matDiffText} (${deltaStr} eval, ${epStr}).`
          : `${who} a ${quality === "blunder" ? "costly" : "questionable"} ${tradeLabel(tradeType).toLowerCase()} with ${mv.san}${recapText} ${matDiffText} (${deltaStr} eval, ${epStr}).`;

    const engineHint =
      (quality === "bad" || quality === "blunder") && mv.bestSan && initiator === "user"
        ? `Engine preferred ${mv.bestSan}.`
        : "";
    const explanation = [base, ...notes, engineHint].filter(Boolean).join(" ");

    trades.push({
      game_id: gameId,
      username_lower: usernameLower,
      speed,
      user_color: userColor,
      game_result: gameResult,
      created_at: createdAt,
      ply: mv.ply,
      phase: mv.phase,
      trade_type: tradeType,
      initiator,
      material_context: materialContext,
      material_diff_before: matDiffBefore,
      quality,
      eval_before_cp: mv.evalBeforeCp,
      eval_after_cp: evalAfterSeqWhite,
      eval_delta_cp: evalDeltaUser,
      fen_before: mv.fenBefore,
      played_san: mv.san,
      played_uci: mv.uci,
      best_san: mv.bestSan,
      best_uci: mv.bestUci,
      recapture_san: recapture?.san ?? null,
      explanation,
    });
  }

  return { trades, tradeBlunderPlies };
}

export function isCaptureMoveUci(
  pieceOnTarget: { type: string; color: string } | undefined,
  moverColor: "w" | "b"
): boolean {
  return !!pieceOnTarget && pieceOnTarget.color !== moverColor && (PIECE_VALUES[pieceOnTarget.type] ?? 0) >= 3;
}

export function describeCapturePair(a: string, b: string): string {
  return `${PIECE_NAMES[a] ?? a} takes ${PIECE_NAMES[b] ?? b}`;
}
