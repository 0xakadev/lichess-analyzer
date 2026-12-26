import { getPieceAtFenSquare } from "./evalMath";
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

export function classifyTradeQuality(evalDeltaForUserCp: number): TradeQuality {
  if (evalDeltaForUserCp >= 40) return "good";
  if (evalDeltaForUserCp >= -45) return "neutral";
  if (evalDeltaForUserCp >= -149) return "bad";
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
            explanation: `Up +${matDiffBefore} material, trading down with ${mv.bestSan ?? mv.bestUci} simplified into an easier win. Playing ${mv.san} gave back ${(drop / 100).toFixed(2)} pawns of advantage.`,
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
    const quality = classifyTradeQuality(evalDeltaUser);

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
    const who = initiator === "user" ? "You initiated" : "Opponent initiated";
    const recapText = recapture ? ` (recapture ${recapture.san})` : "";
    const explanation =
      quality === "good"
        ? `${who} a strong ${tradeLabel(tradeType).toLowerCase()} with ${mv.san}${recapText} ${matDiffText} (${deltaStr} eval).`
        : quality === "neutral"
          ? `${who} a balanced ${tradeLabel(tradeType).toLowerCase()} with ${mv.san}${recapText} ${matDiffText} (${deltaStr} eval).`
          : `${who} a questionable ${tradeLabel(tradeType).toLowerCase()} with ${mv.san}${recapText} ${matDiffText} (${deltaStr} eval). ${mv.bestSan && initiator === "user" ? `Engine preferred ${mv.bestSan}.` : ""}`.trim();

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
