import { Chess, type Square } from "chess.js";
import type { BoardArrow } from "@/components/chess/ChessBoard";
import type { TradeEventItem } from "@/lib/types";

// ---------------------------------------------------------------------------
// Shared Expected Points (CAPS2 v6 logistic curve matching backend evalMath)
// ---------------------------------------------------------------------------

const CAPS2_K0 = 0.002871;
const MAX_CP = 1500;

export function expectedPointsWhite(cpWhite: number): number {
  const clamped = Math.max(-MAX_CP, Math.min(MAX_CP, cpWhite));
  return 50 + 50 * (2 / (1 + Math.exp(-CAPS2_K0 * clamped)) - 1);
}

export function expectedPointsDeltaForColor(
  evalBeforeWhiteCp: number,
  evalAfterWhiteCp: number,
  color: "white" | "black"
): number {
  const before =
    color === "white" ? expectedPointsWhite(evalBeforeWhiteCp) : 100 - expectedPointsWhite(evalBeforeWhiteCp);
  const after =
    color === "white" ? expectedPointsWhite(evalAfterWhiteCp) : 100 - expectedPointsWhite(evalAfterWhiteCp);
  return Math.round((after - before) * 10) / 10;
}

function normalizeCastlingMove(chess: Chess, uci: string): { from: string; to: string; promotion?: string } {
  const from = uci.slice(0, 2);
  let to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  const p = chess.get(from as Square);
  if (p && p.type === "k") {
    if (from === "e1" && to === "h1") to = "g1";
    else if (from === "e1" && to === "a1") to = "c1";
    else if (from === "e8" && to === "h8") to = "g8";
    else if (from === "e8" && to === "a8") to = "c8";
  }
  return { from, to, promotion };
}

export function normalizeMoveUci(fen: string, uci: string | null | undefined): string | null {
  if (!uci || uci.length < 4) return null;
  try {
    const c = new Chess(fen);
    const n = normalizeCastlingMove(c, uci);
    return `${n.from}${n.to}${n.promotion ?? ""}`;
  } catch {
    return uci.slice(0, 5);
  }
}

export function countBishops(fen: string, color: "white" | "black"): number {
  const target = color === "white" ? "B" : "b";
  const placement = fen.split(" ")[0] ?? "";
  let n = 0;
  for (let i = 0; i < placement.length; i++) {
    if (placement[i] === target) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// 1. Opening Family Plans & Deviation Coach Lessons
// ---------------------------------------------------------------------------

export interface OpeningPlanInfo {
  id: string;
  ecoPrefixes: string[];
  nameKeywords: string[];
  familyName: string;
  character: "Open" | "Semi-Open" | "Closed" | "Semi-Closed" | "Flank" | "Hypermodern";
  pawnStructure: string;
  whitePlan: string;
  blackPlan: string;
  typicalPieces: string;
  pawnBreaks: string[];
  keySquares: string[];
  commonTraps: string[];
}

export const OPENING_PLANS: OpeningPlanInfo[] = [
  {
    id: "italian",
    ecoPrefixes: ["C50", "C51", "C52", "C53", "C54", "C55", "C56", "C57", "C58", "C59"],
    nameKeywords: ["italian", "giuoco", "two knights", "evans", "fried liver"],
    familyName: "Italian Game",
    character: "Open",
    pawnStructure: "Symmetrical e4/e5 center with c3–d3 or c3–d4 tension",
    whitePlan: "Castle quickly, build a central duo with c3 and d4, and route Nb1–d2–f1–g3 toward the kingside.",
    blackPlan: "Develop harmoniously, retreat Bc5 to a7 if attacked, contest d5, and counter-pressure e4.",
    typicalPieces: "White: Bc4/b3, Nf3, c3, Nbd2, Re1 · Black: Bc5/a7, Nf6, Nc6, d6, O-O",
    pawnBreaks: ["d4", "d5", "f5"],
    keySquares: ["f7", "d5", "f5"],
    commonTraps: ["Ignoring Ng5 targeting f7 in Two Knights", "Pinning Nf6 with Bg5 before castling into h6/g5"],
  },
  {
    id: "ruy_lopez",
    ecoPrefixes: ["C6", "C7", "C8", "C9"],
    nameKeywords: ["ruy lopez", "spanish"],
    familyName: "Ruy Lopez",
    character: "Open",
    pawnStructure: "Closed or tension-rich e4/e5 chain (c3–d4 vs c5–d6)",
    whitePlan: "Pressure e5 indirectly, build c3–d4, tuck the bishop on c2, and maneuver Nd2–f1–g3.",
    blackPlan: "Reroute Nc6–a5 to push c5, hold e5 solidly, and seek dynamic play via Marshall d5 or Chigorin c5.",
    typicalPieces: "White: Bb5→a4→b3→c2, Re1, c3, d4 · Black: a6, Be7, O-O, b5, d6, c5",
    pawnBreaks: ["d4", "c5", "d5"],
    keySquares: ["d5", "f5", "e5"],
    commonTraps: ["Noah's Ark Trap winning the b3 bishop", "Trading Bxc6+ without gaining concrete compensation"],
  },
  {
    id: "scotch_four_knights",
    ecoPrefixes: ["C44", "C45", "C46", "C47", "C48", "C49"],
    nameKeywords: ["scotch", "four knights", "ponziani"],
    familyName: "Scotch & Central Open Games",
    character: "Open",
    pawnStructure: "Open central files after d4 exd4 Nxd4",
    whitePlan: "Use central space and fast piece development on the open d-file to pressure f7/c6.",
    blackPlan: "Challenge immediately with Bc5, Qf6, or the freeing d5 break after Nxc6 bxc6.",
    typicalPieces: "White: Nd4, Nc3, Be3, Qd2/Bc4 · Black: Bc5/Bb4, Nf6, d6/d5, O-O",
    pawnBreaks: ["d5", "e5", "f4"],
    keySquares: ["d4", "d5", "f7"],
    commonTraps: ["Leaving Nd4 under-defended against Bc5/Qf6", "Trading on c6 blindly without checking central control"],
  },
  {
    id: "petrov_philidor",
    ecoPrefixes: ["C41", "C42", "C43"],
    nameKeywords: ["petrov", "petroff", "russian", "philidor"],
    familyName: "Petrov & Philidor Defenses",
    character: "Open",
    pawnStructure: "Solid symmetry (Petrov) or compact e5/d6 wedge (Philidor)",
    whitePlan: "Use extra space and active development with d4/c4 to squeeze Black's coordination.",
    blackPlan: "Secure e5, castle swiftly without losing f7, and free your pieces with d5 or c6.",
    typicalPieces: "White: d4, Bd3/Bc4, Nc3, Re1 · Black: d5/d6, Nf6, Be7, Nbd7, O-O",
    pawnBreaks: ["d5", "c4", "f4"],
    keySquares: ["e5", "d5", "f7"],
    commonTraps: ["Copycat Nxe5 Nxe4?? Qe2 trapping the knight", "Legal's Mate on f7/e5 after Bg4 in the Philidor"],
  },
  {
    id: "sicilian",
    ecoPrefixes: ["B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"],
    nameKeywords: ["sicilian", "najdorf", "dragon", "scheveningen", "sveshnikov", "alapin", "kan", "taimanov"],
    familyName: "Sicilian Defense",
    character: "Semi-Open",
    pawnStructure: "Asymmetrical Open Sicilian (2 center pawns vs 1, semi-open c-file)",
    whitePlan: "Use faster development and kingside space (Be3–f3–g4 or Bc4) to attack before Black's c-file play hits.",
    blackPlan: "Generate counterplay along the c-file (Rc8, b5–b4) and time the liberating d5 or e5 pawn break.",
    typicalPieces: "White: Nd4, Nc3, Be3, Qd2, O-O-O · Black: Nf6, Nc6/d7, a6/g6, Qc7, Rc8",
    pawnBreaks: ["d5", "e5", "f5", "b5"],
    keySquares: ["d5", "d4", "c4", "e5"],
    commonTraps: ["Allowing Nd5 sacrifices against d6/e6", "Launching wing attacks without securing the center"],
  },
  {
    id: "french",
    ecoPrefixes: ["C0", "C1"],
    nameKeywords: ["french", "winawer", "tarrasch", "rubinstein"],
    familyName: "French Defense",
    character: "Semi-Open",
    pawnStructure: "Locked central chain (White e5–d4 vs Black e6–d5–c5)",
    whitePlan: "Protect d4 firmly, push kingside threats (Qg4, f4–f5), and keep Black's c8 bishop passive.",
    blackPlan: "Attack the d4 base right away with c5, Nc6, Qb6, and undermine e5 with f6.",
    typicalPieces: "White: c3, Bd3, Nf3, O-O, f4 · Black: c5, Nc6, Qb6, Nge7–f5, Bd7",
    pawnBreaks: ["c5", "f6", "f5", "c4"],
    keySquares: ["d4", "e5", "f5"],
    commonTraps: ["Blocking the c-pawn break by putting Nc6 before c5", "Ignoring Qg4 pressure on g7"],
  },
  {
    id: "caro_kann",
    ecoPrefixes: ["B1"],
    nameKeywords: ["caro-kann", "caro kann", "panov"],
    familyName: "Caro-Kann Defense",
    character: "Semi-Open",
    pawnStructure: "Solid c6–d5 chain with light-squared bishop developed outside",
    whitePlan: "Gain central space (e5) and challenge Bf5 early with h4–h5 or Ng3.",
    blackPlan: "Develop Bf5/Bg4 outside before e6, break with c5, and aim for a favorable pawn endgame.",
    typicalPieces: "White: d4, e5/Bd3, Nf3, h4, c3 · Black: Bf5/g6, e6, c5, Nc6, Ne7",
    pawnBreaks: ["c5", "f6", "h5"],
    keySquares: ["d5", "e5", "e4", "f5"],
    commonTraps: ["Trapping Bf5 after h4 without making an h6 escape square", "Playing e6 before solving the c8 bishop"],
  },
  {
    id: "scandinavian_pirc_modern",
    ecoPrefixes: ["B0"],
    nameKeywords: ["scandinavian", "pirc", "modern", "alekhine", "owen", "nimzowitsch"],
    familyName: "Scandinavian & Hypermodern Defenses",
    character: "Hypermodern",
    pawnStructure: "Early queen confrontation or flexible fianchetto shell",
    whitePlan: "Claim the center with pawns, develop with tempo against the queen/knight, and castle safely.",
    blackPlan: "Avoid wasting tempos, tuck the queen safely (Qa5/Qd6 + c6), or strike the center with c5/e5.",
    typicalPieces: "White: e4, d4, Nc3, Nf3, Bc4 · Black: Bg7, d6/c6, Nf6, Nbd7, O-O",
    pawnBreaks: ["c5", "e5", "f5"],
    keySquares: ["d5", "e5", "c5"],
    commonTraps: ["Leaving the queen exposed to tempo-gaining Nc3/Bd2/Nf3", "Over-pushing e5/f4 before castling"],
  },
  {
    id: "queens_gambit_slav",
    ecoPrefixes: ["D0", "D1", "D2", "D3", "D4", "D5", "D6"],
    nameKeywords: ["queen's gambit", "slav", "semi-slav", "tarrasch", "ragozin", "albin", "chigorin"],
    familyName: "Queen's Gambit & Slav Complex",
    character: "Closed",
    pawnStructure: "Central d4/d5 tension with c4 lever (Carlsbad / Slav / IQP)",
    whitePlan: "Keep central pressure, develop smoothly, and execute the minority attack (b4–b5) or e4 break.",
    blackPlan: "Maintain d5 solidly, solve the c8 bishop, and equalize with timely c5 or e5 breaks.",
    typicalPieces: "White: c4, Nc3, Nf3, Bg5/f4, Rc1 · Black: d5, e6/c6, Nf6, Nbd7, Be7, O-O",
    pawnBreaks: ["e4", "c5", "e5", "b5"],
    keySquares: ["c5", "e4", "d5"],
    commonTraps: ["Blocking the c-pawn with Nc6 before c5", "Clinging greedily to c4 in QGA while falling behind"],
  },
  {
    id: "london_colle",
    ecoPrefixes: ["D02", "D03", "D04", "D05"],
    nameKeywords: ["london", "colle", "torre", "trompowsky", "jobava", "stonewall"],
    familyName: "London & d4 Systems",
    character: "Closed",
    pawnStructure: "Solid d4–e3–c3 pyramid controlling the e5 outpost",
    whitePlan: "Build the pyramid, anchor Ne5, and launch a kingside attack.",
    blackPlan: "Challenge actively with c5, Nc6, and Qb6 hitting b2, or dispute e5 with Bd6.",
    typicalPieces: "White: Bf4, e3, c3, Nf3, Nbd2, Bd3 · Black: d5, c5, Nc6, Nf6, Qb6",
    pawnBreaks: ["c5", "e4", "e5"],
    keySquares: ["e5", "b2", "c5"],
    commonTraps: ["Playing autopilot moves against c5+Qb6 leaving b2 hanging"],
  },
  {
    id: "indian_defenses",
    ecoPrefixes: ["E0", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9"],
    nameKeywords: ["king's indian", "grunfeld", "grünfeld", "nimzo", "queen's indian", "catalan", "bogo"],
    familyName: "Indian Defenses & Catalan",
    character: "Hypermodern",
    pawnStructure: "Dynamic central space vs piece pressure & fianchetto diagonals",
    whitePlan: "Claim central space, restrain Black's pawn breaks, and break on the queenside (c5) or center (e5).",
    blackPlan: "Pressure the center with active pieces (Bb4, Bg7) and strike back with e5, c5, or d5.",
    typicalPieces: "White: d4, c4, Nc3, Nf3, e4/g3 · Black: Nf6, g6/e6, Bg7/Bb4, O-O, d6/d5",
    pawnBreaks: ["e5", "f5", "c5", "d5"],
    keySquares: ["e4", "d5", "c5", "e5"],
    commonTraps: ["Conceding e4+d4+c4 without preparing a pawn break", "Starting f5 before castling"],
  },
  {
    id: "benoni_dutch",
    ecoPrefixes: ["A4", "A5", "A6", "A7", "A8", "A9"],
    nameKeywords: ["benoni", "benko", "dutch"],
    familyName: "Benoni, Benko & Dutch",
    character: "Semi-Closed",
    pawnStructure: "Asymmetrical space imbalance (d5 wedge or open f-file)",
    whitePlan: "Use central space (e4–e5) or target weakened dark squares around Black's king.",
    blackPlan: "Push b5/a6 for queenside counterplay (Benoni/Benko) or expand kingside via e5/g5 (Dutch).",
    typicalPieces: "White: d4/d5, c4, Nc3, Nf3, e4/g3 · Black: Nf6, c5/f5, g6/e6, Bg7, O-O",
    pawnBreaks: ["e5", "b5", "f5"],
    keySquares: ["e5", "e6", "b5", "d6"],
    commonTraps: ["Weakening king diagonals carelessly in the Dutch", "Allowing e5 while uncastled"],
  },
  {
    id: "flank",
    ecoPrefixes: ["A0", "A1", "A2", "A3"],
    nameKeywords: ["english", "reti", "réti", "bird", "polish", "larsen", "king's indian attack"],
    familyName: "Flank & Réti Openings",
    character: "Flank",
    pawnStructure: "Flexible transpositional control via c4, g3, b3, or Nf3",
    whitePlan: "Exert long-diagonal pressure from g2/b2 while keeping central flexibility.",
    blackPlan: "Seize central space with d5/e5 when offered and blunt White's fianchetto diagonal.",
    typicalPieces: "White: g3, Bg2, Nf3, c4, Nc3, O-O · Black: d5/e5, Nf6, Nc6, Be7/Bg7, O-O",
    pawnBreaks: ["d4", "c4", "d5", "e5"],
    keySquares: ["d5", "e4", "c5"],
    commonTraps: ["Delaying central pawns too long and losing space", "Hanging a1/h1 rooks on the long diagonal"],
  },
];

const FALLBACK_OPENING_PLAN: OpeningPlanInfo = {
  id: "general",
  ecoPrefixes: [],
  nameKeywords: [],
  familyName: "Classical Opening Principles",
  character: "Open",
  pawnStructure: "Balanced fight for central control and development",
  whitePlan: "Claim the center, develop knights before bishops, castle early, and connect rooks.",
  blackPlan: "Contest the center immediately, develop each minor piece once, and castle for king safety.",
  typicalPieces: "Central pawns on e/d files, knights on c3/f3 (c6/f6), active bishops, castled king",
  pawnBreaks: ["d4/d5", "e4/e5", "c4/c5"],
  keySquares: ["e4", "d4", "e5", "d5"],
  commonTraps: ["Early queen raids losing tempo", "Leaving the king in the center past move 8–10"],
};

export function getOpeningPlan(eco?: string | null, openingName?: string | null): OpeningPlanInfo {
  const nameLower = (openingName ?? "").toLowerCase();
  const ecoNorm = (eco ?? "").trim().toUpperCase();

  if (nameLower) {
    for (const plan of OPENING_PLANS) {
      if (plan.nameKeywords.some((kw) => nameLower.includes(kw))) return plan;
    }
  }
  if (ecoNorm) {
    const sorted = [...OPENING_PLANS].sort(
      (a, b) => Math.max(0, ...b.ecoPrefixes.map((p) => p.length)) - Math.max(0, ...a.ecoPrefixes.map((p) => p.length))
    );
    for (const plan of sorted) {
      if (plan.ecoPrefixes.some((p) => ecoNorm.startsWith(p))) return plan;
    }
  }
  return FALLBACK_OPENING_PLAN;
}

export interface OpeningLeakInput {
  fenBefore: string;
  moveSan: string;
  moveUci: string;
  bestSan: string | null;
  bestUci: string | null;
  ply: number;
  moveNumber: number;
  count: number;
  avgCpLoss: number;
  sampleGameId: string;
  openingName: string;
  winRate: number;
}

export type OpeningPrincipleCode =
  | "premature_queen"
  | "moving_same_piece_twice"
  | "neglecting_king_safety"
  | "ceding_center"
  | "blocking_pawn_break"
  | "tactical_blunder"
  | "passive_development";

export interface OpeningLessonDiagnostic {
  leak: OpeningLeakInput;
  plan: OpeningPlanInfo;
  principleCode: OpeningPrincipleCode;
  principleLabel: string;
  severity: "high" | "medium" | "low";
  whyPlayedLostGround: string;
  whyBestWorks: string;
  coachTip: string;
  priorityScore: number;
  drillBestUci: string | null;
}

export function diagnoseOpeningDeviation(
  leak: OpeningLeakInput,
  side: "white" | "black"
): OpeningLessonDiagnostic {
  const plan = getOpeningPlan(null, leak.openingName);
  const from = leak.moveUci.slice(0, 2);
  const to = leak.moveUci.slice(2, 4);
  const isCapture = leak.moveSan.includes("x");
  const isCastle = leak.moveSan === "O-O" || leak.moveSan === "O-O-O";
  const bestIsCastle = leak.bestSan === "O-O" || leak.bestSan === "O-O-O";
  const bestIsCapture = Boolean(leak.bestSan?.includes("x"));
  const drillBestUci = normalizeMoveUci(leak.fenBefore, leak.bestUci);

  let movedPieceType: string | null = null;
  let movedColor: "w" | "b" = side === "white" ? "w" : "b";
  let kingInCenter = false;
  let bestPieceType: string | null = null;
  let bestDevelops = false;
  try {
    const chess = new Chess(leak.fenBefore);
    movedColor = chess.turn();
    movedPieceType = chess.get(from as Square)?.type ?? null;
    const kingSq = chess.findPiece({ type: "k", color: movedColor })[0];
    if (kingSq === "e1" || kingSq === "e8") kingInCenter = true;
    if (drillBestUci && drillBestUci.length >= 4) {
      bestPieceType = chess.get(drillBestUci.slice(0, 2) as Square)?.type ?? null;
      const homeRank = movedColor === "w" ? "1" : "8";
      if ((bestPieceType === "n" || bestPieceType === "b") && drillBestUci[1] === homeRank) {
        bestDevelops = true;
      }
    }
  } catch {
    // keep safe defaults
  }

  const pawnsLost = (leak.avgCpLoss / 100).toFixed(2);
  const priorityScore = Math.round(
    leak.count * 25 + leak.avgCpLoss * 0.45 + (100 - leak.winRate) * 0.6 + Math.max(0, 12 - leak.moveNumber) * 6
  );

  const buildBestReason = (): string => {
    if (!leak.bestSan) return "Look for moves that develop toward the center and protect your king.";
    if (bestIsCastle) return `${leak.bestSan} tucks your king into safety and brings the rook into the game immediately.`;
    if (bestIsCapture) return `${leak.bestSan} resolves tension favorably or punishes an exposed target right away.`;
    if (bestDevelops) return `${leak.bestSan} develops a fresh piece toward active central squares without losing tempo.`;
    if (["e4", "d4", "e5", "d5", "c4", "c5"].some((sq) => leak.bestSan!.includes(sq))) {
      return `${leak.bestSan} fights directly for central control and opens lines for your pieces.`;
    }
    return `${leak.bestSan} keeps your structure compact and follows the key plan in the ${plan.familyName}.`;
  };

  if (leak.avgCpLoss >= 180) {
    return {
      leak,
      plan,
      principleCode: "tactical_blunder",
      principleLabel: "Tactical Oversight",
      severity: "high",
      whyPlayedLostGround: `On move ${leak.moveNumber}, ${leak.moveSan} walks into a tactical problem and loses an average of ${pawnsLost} pawns (${leak.winRate}% win rate across ${leak.count}× games).`,
      whyBestWorks: buildBestReason(),
      coachTip: "Before leaving book theory, run the CCA check: opponent Checks, Captures, and Attacks.",
      priorityScore,
      drillBestUci,
    };
  }

  if (movedPieceType === "q" && leak.moveNumber <= 6 && !isCapture) {
    return {
      leak,
      plan,
      principleCode: "premature_queen",
      principleLabel: "Premature Queen Sortie",
      severity: "high",
      whyPlayedLostGround: `Moving the queen early (${leak.moveSan} on move ${leak.moveNumber}) lets your opponent develop minor pieces with tempo while chasing your queen, costing ${pawnsLost} pawns on average.`,
      whyBestWorks: buildBestReason(),
      coachTip: "Keep your queen home until at least two minor pieces are developed.",
      priorityScore,
      drillBestUci,
    };
  }

  const weakensFPawn =
    movedPieceType === "p" &&
    ((movedColor === "w" && (from === "f2" || to === "f3" || to === "f4")) ||
      (movedColor === "b" && (from === "f7" || to === "f6" || to === "f5")));
  if ((bestIsCastle && !isCastle) || (weakensFPawn && kingInCenter && leak.moveNumber <= 9)) {
    return {
      leak,
      plan,
      principleCode: "neglecting_king_safety",
      principleLabel: "Neglecting King Safety",
      severity: "high",
      whyPlayedLostGround: weakensFPawn
        ? `Pushing the f-pawn (${leak.moveSan}) opens dangerous diagonals toward your uncastled king, dropping ${pawnsLost} pawns on average.`
        : `Skipping castling with ${leak.moveSan} leaves your king exposed in the center and delays rook activation (-${pawnsLost} avg).`,
      whyBestWorks: buildBestReason(),
      coachTip: "Secure your king before starting side attacks or pawn grabs.",
      priorityScore,
      drillBestUci,
    };
  }

  const opLower = leak.openingName.toLowerCase();
  const closedChain =
    opLower.includes("french") ||
    opLower.includes("caro") ||
    opLower.includes("queen's gambit") ||
    opLower.includes("slav") ||
    opLower.includes("london");
  if (
    closedChain &&
    movedPieceType === "n" &&
    ((movedColor === "w" && to === "c3") || (movedColor === "b" && to === "c6"))
  ) {
    return {
      leak,
      plan,
      principleCode: "blocking_pawn_break",
      principleLabel: "Blocking Key Pawn Break",
      severity: "medium",
      whyPlayedLostGround: `Putting the knight on ${to} (${leak.moveSan}) blocks your thematic c-pawn break against the center, losing ${pawnsLost} pawns on average.`,
      whyBestWorks: buildBestReason(),
      coachTip: `In ${plan.familyName}, keep your pawn breaks (${plan.pawnBreaks.slice(0, 2).join(", ")}) unobstructed.`,
      priorityScore,
      drillBestUci,
    };
  }

  const homeRank = movedColor === "w" ? "1" : "8";
  if (
    leak.moveNumber <= 9 &&
    (movedPieceType === "n" || movedPieceType === "b") &&
    from[1] !== homeRank &&
    !isCapture &&
    bestDevelops
  ) {
    return {
      leak,
      plan,
      principleCode: "moving_same_piece_twice",
      principleLabel: "Moving Same Piece Twice",
      severity: "medium",
      whyPlayedLostGround: `${leak.moveSan} moves an already active piece again while teammates still sit on the back rank, surrendering tempo (-${pawnsLost} avg).`,
      whyBestWorks: buildBestReason(),
      coachTip: "Aim to develop every minor piece once before maneuvering a second time.",
      priorityScore,
      drillBestUci,
    };
  }

  const isCenterTarget = ["e4", "d4", "e5", "d5", "c4", "c5"].includes(to);
  const isEdgePawn = movedPieceType === "p" && ["a", "b", "g", "h"].includes(from[0]) && leak.moveNumber <= 8;
  if ((leak.bestSan && ["e4", "d4", "e5", "d5", "c4", "c5"].some((sq) => leak.bestSan!.includes(sq)) && !isCenterTarget) || isEdgePawn) {
    return {
      leak,
      plan,
      principleCode: "ceding_center",
      principleLabel: "Ceding the Center",
      severity: "medium",
      whyPlayedLostGround: `${leak.moveSan} neglects central space, allowing your opponent to dominate the e4/d4/e5/d5 squares (-${pawnsLost} avg).`,
      whyBestWorks: buildBestReason(),
      coachTip: `Contest the key squares (${plan.keySquares.join(", ")}) before pushing flank pawns.`,
      priorityScore,
      drillBestUci,
    };
  }

  return {
    leak,
    plan,
    principleCode: "passive_development",
    principleLabel: "Passive Development",
    severity: leak.avgCpLoss >= 90 ? "medium" : "low",
    whyPlayedLostGround: `${leak.moveSan} is slightly passive on move ${leak.moveNumber}, giving back ${pawnsLost} pawns across ${leak.count}× occurrences.`,
    whyBestWorks: buildBestReason(),
    coachTip: `Remember your core plan as ${side}: ${side === "white" ? plan.whitePlan : plan.blackPlan}`,
    priorityScore,
    drillBestUci,
  };
}

export interface OpeningSummaryInput {
  color: "white" | "black";
  development: {
    totalGames: number;
    castledRate: number;
    avgDevelopedMinors: number | null;
    earlyQueenRate: number;
    avgEval10: number | null;
    avgOpeningAcc: number | null;
  };
  families: Array<{
    eco: string;
    family: string;
    games: number;
    wins: number;
    losses: number;
    draws: number;
    winRate: number;
    avgEval10: number | null;
    avgOpeningAcc: number | null;
  }>;
  leaks: OpeningLeakInput[];
}

export interface RepertoireHealthReport {
  whiteMastery: number | null;
  blackMastery: number | null;
  exitPositiveRate: number; // % of games in families with avgEval10 >= 0
  funnel: Array<{
    stage: string;
    count: number;
    rate: number;
    hint: string;
  }>;
  topPriorityLessons: OpeningLessonDiagnostic[];
}

export function computeMasteryScore(input: OpeningSummaryInput | null | undefined): number | null {
  if (!input || input.development.totalGames === 0) return null;
  const dev = input.development;
  const accPart = dev.avgOpeningAcc !== null ? dev.avgOpeningAcc : 65;
  const castlePart = dev.castledRate;
  const minorPart = dev.avgDevelopedMinors !== null ? Math.min(100, (dev.avgDevelopedMinors / 3.5) * 100) : 60;
  const queenDiscipline = Math.max(0, 100 - dev.earlyQueenRate * 2.2);
  const evalBonus =
    dev.avgEval10 !== null ? Math.max(-15, Math.min(15, (dev.avgEval10 / 100) * 10)) : 0;
  const score = accPart * 0.45 + castlePart * 0.2 + minorPart * 0.2 + queenDiscipline * 0.15 + evalBonus;
  return Math.round(Math.max(0, Math.min(100, score)));
}

export function computeRepertoireHealth(
  whiteData: OpeningSummaryInput | null,
  blackData: OpeningSummaryInput | null,
  activeData: OpeningSummaryInput | null
): RepertoireHealthReport {
  const whiteMastery = computeMasteryScore(whiteData);
  const blackMastery = computeMasteryScore(blackData);

  if (!activeData || activeData.development.totalGames === 0) {
    return {
      whiteMastery,
      blackMastery,
      exitPositiveRate: 0,
      funnel: [],
      topPriorityLessons: [],
    };
  }

  const totalGames = activeData.development.totalGames;
  const castledGames = Math.round((activeData.development.castledRate / 100) * totalGames);

  const evalTrackedGames = activeData.families.reduce((acc, f) => acc + (f.avgEval10 !== null ? f.games : 0), 0);
  const positiveFamilyGames = activeData.families.reduce(
    (acc, f) => acc + (f.avgEval10 !== null && f.avgEval10 >= 0 ? f.games : 0),
    0
  );
  const exitPositiveRate =
    evalTrackedGames > 0
      ? Math.round((positiveFamilyGames / evalTrackedGames) * 100)
      : activeData.development.avgEval10 !== null && activeData.development.avgEval10 >= 0
        ? 60
        : 35;
  const exitPositiveCount = Math.round((exitPositiveRate / 100) * totalGames);

  const totalWins = activeData.families.reduce((acc, f) => acc + f.wins, 0);
  const winRate = totalGames > 0 ? Math.round((totalWins / totalGames) * 100) : 0;

  const topPriorityLessons = activeData.leaks
    .map((l) => diagnoseOpeningDeviation(l, activeData.color))
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 3);

  return {
    whiteMastery,
    blackMastery,
    exitPositiveRate,
    funnel: [
      { stage: "Played", count: totalGames, rate: 100, hint: `All ${activeData.color} games in filter` },
      {
        stage: "Safe & Castled",
        count: castledGames,
        rate: activeData.development.castledRate,
        hint: "King castled early in the game",
      },
      {
        stage: "Exit ≥ 0.0 Eval",
        count: exitPositiveCount,
        rate: exitPositiveRate,
        hint: "Families averaging equal or better at move 10",
      },
      { stage: "Converted Wins", count: totalWins, rate: winRate, hint: "Games turned into victories" },
    ],
    topPriorityLessons,
  };
}

// ---------------------------------------------------------------------------
// 2. Trade Coach 3-Step Walkthrough, Principles Scorecard & Quiz Mode
// ---------------------------------------------------------------------------

export interface TradeWalkthroughStep {
  index: 0 | 1 | 2;
  label: string;
  shortLabel: string;
  fen: string;
  lastMove: [string, string] | null;
  arrows: BoardArrow[];
  caption: string;
  available: boolean;
}

export interface TradeLesson {
  event: TradeEventItem;
  steps: TradeWalkthroughStep[];
  verdictTitle: string;
  verdictTone: "good" | "neutral" | "bad" | "blunder";
  expectedPointsDelta: number;
  strategicMotif: string;
  speechBubble: string;
  ruleReminder: string;
}

export function buildTradeLesson(event: TradeEventItem): TradeLesson {
  const epDelta = expectedPointsDeltaForColor(event.eval_before_cp, event.eval_after_cp, event.user_color);
  const playedUciNorm = normalizeMoveUci(event.fen_before, event.played_uci);
  const bestUciNorm = normalizeMoveUci(event.fen_before, event.best_uci);

  // Step 1: Position Before
  const beforeArrows: BoardArrow[] = [];
  if (playedUciNorm && playedUciNorm.length >= 4) {
    beforeArrows.push({
      orig: playedUciNorm.slice(0, 2),
      dest: playedUciNorm.slice(2, 4),
      brush: event.trade_type === "missed_simplification" ? "yellow" : "blue",
    });
  }

  // Step 2: Your Trade & Recapture
  let afterTradeFen = event.fen_before;
  let tradeLastMove: [string, string] | null = null;
  const tradeArrows: BoardArrow[] = [];
  let playedApplied = false;
  let recaptureApplied = false;

  try {
    const chess = new Chess(event.fen_before);
    const mv =
      playedUciNorm && playedUciNorm.length >= 4
        ? chess.move(normalizeCastlingMove(chess, playedUciNorm))
        : chess.move(event.played_san);
    if (mv) {
      playedApplied = true;
      tradeLastMove = [mv.from, mv.to];
      tradeArrows.push({
        orig: mv.from,
        dest: mv.to,
        brush: event.quality === "good" ? "green" : event.quality === "neutral" ? "yellow" : "red",
      });

      if (event.recapture_san) {
        try {
          const recap = chess.move(event.recapture_san);
          if (recap) {
            recaptureApplied = true;
            tradeLastMove = [recap.from, recap.to];
            tradeArrows.push({ orig: recap.from, dest: recap.to, brush: "yellow" });
          }
        } catch {
          // recapture may occur one tempo later (zwischenzug)
        }
      }
      afterTradeFen = chess.fen();
    }
  } catch {
    afterTradeFen = event.fen_before;
  }

  // Step 3: Coach's Best Alternative
  let bestFen = event.fen_before;
  let bestLastMove: [string, string] | null = null;
  const bestArrows: BoardArrow[] = [];
  let hasDistinctBest = Boolean(
    bestUciNorm &&
      bestUciNorm.length >= 4 &&
      (!playedUciNorm || bestUciNorm !== playedUciNorm) &&
      event.best_san !== event.played_san
  );

  if (hasDistinctBest && bestUciNorm) {
    try {
      const chessBest = new Chess(event.fen_before);
      const bmv = chessBest.move(normalizeCastlingMove(chessBest, bestUciNorm));
      if (bmv) {
        bestFen = chessBest.fen();
        bestLastMove = [bmv.from, bmv.to];
        bestArrows.push({ orig: bmv.from, dest: bmv.to, brush: "green" });
      } else {
        hasDistinctBest = false;
      }
    } catch {
      hasDistinctBest = false;
    }
  }

  // Determine Chess.com Coach speech bubble & strategic motif
  const userHadPairBefore = countBishops(event.fen_before, event.user_color) >= 2;
  const gaveUpPair =
    userHadPairBefore &&
    (event.trade_type === "bishop_for_knight" || (event.initiator === "opponent" && event.trade_type === "knight_for_bishop"));

  let strategicMotif = "Positional Exchange";
  let ruleReminder = "Ask before every capture: who benefits from the resulting position and pawn structure?";
  if (event.trade_type === "missed_simplification") {
    strategicMotif = "Missed Simplification";
    ruleReminder = "When ahead in material, trade pieces (not pawns!) to shrink your opponent's counterplay.";
  } else if (event.trade_type === "queen_trade" && event.material_context === "behind") {
    strategicMotif = "Queenless Endgame (Down)";
    ruleReminder = "Avoid trading queens when down material—queens maximize your practical drawing and attacking chances.";
  } else if (event.trade_type === "queen_trade" && event.material_context === "ahead") {
    strategicMotif = "Simplifying Ahead";
    ruleReminder = "Trading queens when ahead removes mating threats and makes conversion clean and simple.";
  } else if (gaveUpPair && event.quality !== "good") {
    strategicMotif = "Bishop Pair Conceded";
    ruleReminder = "Only trade the bishop pair when you win material, damage their pawns, or gain a concrete initiative.";
  } else if (event.trade_type === "exchange_sacrifice") {
    strategicMotif = "Exchange Imbalance";
    ruleReminder = "Giving up rook for minor piece requires lasting compensation (monster outpost, weak king, or passed pawns).";
  } else if (event.phase === "opening" && (event.quality === "bad" || event.quality === "blunder")) {
    strategicMotif = "Central Tension / Tempo";
    ruleReminder = "Don't release central tension early if the recapture simply helps your opponent develop.";
  } else if (event.trade_type === "rook_trade") {
    strategicMotif = "Open File Control";
    ruleReminder = "Contest open files—only trade rooks if you won't hand over the remaining open file.";
  }

  const verdictTitle =
    event.trade_type === "missed_simplification"
      ? "Missed Simplification"
      : event.quality === "good"
        ? "Good Trade"
        : event.quality === "neutral"
          ? "Balanced Trade"
          : event.quality === "bad"
            ? "Questionable Trade"
            : "Trade Blunder";

  const epStr = `${epDelta >= 0 ? "+" : ""}${epDelta.toFixed(1)}% EP`;
  const speechBubble =
    event.explanation ||
    (event.quality === "good"
      ? `${event.played_san} improved your position (${epStr}).`
      : `${event.played_san} shifted the evaluation against you (${epStr}).`);

  const steps: TradeWalkthroughStep[] = [
    {
      index: 0,
      label: "1. Position Before",
      shortLabel: "Before",
      fen: event.fen_before,
      lastMove: null,
      arrows: beforeArrows,
      caption:
        event.trade_type === "missed_simplification"
          ? `Up +${event.material_diff_before} material on move ${Math.floor(event.ply / 2) + 1}: spot the cleanest simplifying trade.`
          : `Move ${Math.floor(event.ply / 2) + 1} (${event.phase}): evaluate the tension before ${event.played_san}.`,
      available: true,
    },
    {
      index: 1,
      label: "2. Trade & Recapture",
      shortLabel: "Played",
      fen: afterTradeFen,
      lastMove: tradeLastMove,
      arrows: tradeArrows,
      caption: playedApplied
        ? `${event.initiator === "user" ? "You" : "Opponent"} played ${event.played_san}${recaptureApplied && event.recapture_san ? ` → ${event.recapture_san}` : event.recapture_san ? ` (recapture ${event.recapture_san})` : ""} (${epStr}).`
        : `${event.played_san} (${epStr}).`,
      available: true,
    },
    {
      index: 2,
      label: "3. Coach's Best Move",
      shortLabel: "Best",
      fen: hasDistinctBest ? bestFen : event.fen_before,
      lastMove: hasDistinctBest ? bestLastMove : null,
      arrows: hasDistinctBest ? bestArrows : beforeArrows,
      caption: hasDistinctBest
        ? `Coach prefers ${event.best_san} — ${ruleReminder}`
        : `Played move ${event.played_san} matched the top engine choice.`,
      available: hasDistinctBest,
    },
  ];

  return {
    event,
    steps,
    verdictTitle,
    verdictTone: event.quality,
    expectedPointsDelta: epDelta,
    strategicMotif,
    speechBubble,
    ruleReminder,
  };
}

export interface TradePrincipleRule {
  id: string;
  title: string;
  rule: string;
  sampleCount: number;
  badCount: number;
  complianceRate: number;
  avgDeltaCp: number;
  status: "strength" | "watch" | "needs_work";
}

export interface TradePrinciplesScorecard {
  rules: TradePrincipleRule[];
  phaseBreakdown: Array<{
    phase: string;
    total: number;
    bad: number;
    avgDeltaCp: number;
  }>;
  pieceBreakdown: Array<{
    tradeType: string;
    label: string;
    count: number;
    badRate: number;
    avgDeltaCp: number;
  }>;
}

export function buildTradePrinciplesScorecard(
  events: TradeEventItem[],
  byType: Array<{
    trade_type: string;
    label: string;
    count: number;
    userInitiated: number;
    good: number;
    neutral: number;
    bad: number;
    winRate: number;
    avgDeltaCp: number;
  }>,
  matrix: Array<{
    material_context: string;
    initiator: string;
    count: number;
    avgDeltaCp: number;
    badRate: number;
    goodRate: number;
    winRate: number;
  }>
): TradePrinciplesScorecard {
  const statusFromCompliance = (rate: number): TradePrincipleRule["status"] =>
    rate >= 70 ? "strength" : rate >= 48 ? "watch" : "needs_work";

  const rules: TradePrincipleRule[] = [];

  // Rule 1: Simplify when ahead
  const aheadUser = matrix.find((m) => m.material_context === "ahead" && m.initiator === "user");
  const missedSimp = byType.find((t) => t.trade_type === "missed_simplification");
  const aheadCount = (aheadUser?.count ?? 0) + (missedSimp?.count ?? 0);
  if (aheadCount > 0) {
    const aheadBad =
      Math.round(((aheadUser?.badRate ?? 0) / 100) * (aheadUser?.count ?? 0)) + (missedSimp?.count ?? 0);
    const comp = Math.max(0, Math.round(((aheadCount - aheadBad) / aheadCount) * 100));
    rules.push({
      id: "ahead_simplify",
      title: "Simplify When Ahead (+2)",
      rule: "Trade equal pieces and queens when up material to remove counterplay.",
      sampleCount: aheadCount,
      badCount: aheadBad,
      complianceRate: comp,
      avgDeltaCp: aheadUser?.avgDeltaCp ?? missedSimp?.avgDeltaCp ?? 0,
      status: statusFromCompliance(comp),
    });
  }

  // Rule 2: Keep pieces when behind
  const behindUser = matrix.find((m) => m.material_context === "behind" && m.initiator === "user");
  if (behindUser && behindUser.count > 0) {
    const comp = Math.max(0, Math.round(100 - behindUser.badRate));
    rules.push({
      id: "behind_keep_tension",
      title: "Keep Tension When Behind",
      rule: "Avoid initiating trades when down material—keep pieces on to create tactical chances.",
      sampleCount: behindUser.count,
      badCount: Math.round((behindUser.badRate / 100) * behindUser.count),
      complianceRate: comp,
      avgDeltaCp: behindUser.avgDeltaCp,
      status: statusFromCompliance(comp),
    });
  }

  // Rule 3: Queen trade discipline
  const queenStats = byType.find((t) => t.trade_type === "queen_trade");
  if (queenStats && queenStats.count > 0) {
    const comp = Math.max(0, Math.round(((queenStats.count - queenStats.bad) / queenStats.count) * 100));
    rules.push({
      id: "queen_discipline",
      title: "Queen Trade Timing",
      rule: "Trade queens to neutralize an opponent's attack or simplify a winning game—not when passively worse.",
      sampleCount: queenStats.count,
      badCount: queenStats.bad,
      complianceRate: comp,
      avgDeltaCp: queenStats.avgDeltaCp,
      status: statusFromCompliance(comp),
    });
  }

  // Rule 4: Respect the bishop pair
  const b4n = byType.find((t) => t.trade_type === "bishop_for_knight");
  if (b4n && b4n.count > 0) {
    const comp = Math.max(0, Math.round(((b4n.count - b4n.bad) / b4n.count) * 100));
    rules.push({
      id: "bishop_pair",
      title: "Guard Your Bishop Pair",
      rule: "Avoid trading a bishop for a knight unless it ruins their pawn structure or wins a clear tempo/target.",
      sampleCount: b4n.count,
      badCount: b4n.bad,
      complianceRate: comp,
      avgDeltaCp: b4n.avgDeltaCp,
      status: statusFromCompliance(comp),
    });
  }

  // Rule 5: Phase discipline from loaded events
  const phaseMap = new Map<string, { total: number; bad: number; sumDelta: number }>();
  for (const ev of events) {
    const key = ev.phase || "middlegame";
    const cur = phaseMap.get(key) ?? { total: 0, bad: 0, sumDelta: 0 };
    cur.total++;
    if (ev.quality === "bad" || ev.quality === "blunder") cur.bad++;
    cur.sumDelta += ev.eval_delta_cp;
    phaseMap.set(key, cur);
  }
  const phaseOrder = ["opening", "middlegame", "endgame"];
  const phaseBreakdown = phaseOrder
    .filter((p) => phaseMap.has(p))
    .map((p) => {
      const s = phaseMap.get(p)!;
      return {
        phase: p,
        total: s.total,
        bad: s.bad,
        avgDeltaCp: Math.round(s.sumDelta / s.total),
      };
    });

  const pieceBreakdown = byType
    .filter((t) => t.count > 0)
    .map((t) => ({
      tradeType: t.trade_type,
      label: t.label,
      count: t.count,
      badRate: Math.round((t.bad / t.count) * 100),
      avgDeltaCp: t.avgDeltaCp,
    }))
    .sort((a, b) => b.badRate - a.badRate);

  return { rules, phaseBreakdown, pieceBreakdown };
}

export interface TradeQuizItem {
  event: TradeEventItem;
  prompt: string;
  correctDecision: "trade" | "avoid_trade";
  bestUciNorm: string | null;
  playedUciNorm: string | null;
  hintText: string;
  explanation: string;
}

export function buildTradeQuizPool(events: TradeEventItem[]): TradeQuizItem[] {
  return events
    .filter(
      (ev) =>
        ev.initiator === "user" &&
        (ev.quality === "bad" || ev.quality === "blunder") &&
        Boolean(ev.best_san) &&
        ev.best_san !== ev.played_san
    )
    .map((ev) => {
      const isMissedSimp = ev.trade_type === "missed_simplification";
      const lesson = buildTradeLesson(ev);
      return {
        event: ev,
        prompt: isMissedSimp
          ? `Up +${ev.material_diff_before} material on move ${Math.floor(ev.ply / 2) + 1}: should you simplify with a trade or keep pieces on?`
          : `Move ${Math.floor(ev.ply / 2) + 1} (${ev.phase}): you played ${ev.played_san}. Should you trade here or play a better alternative?`,
        correctDecision: isMissedSimp ? "trade" : "avoid_trade",
        bestUciNorm: normalizeMoveUci(ev.fen_before, ev.best_uci),
        playedUciNorm: normalizeMoveUci(ev.fen_before, ev.played_uci),
        hintText: isMissedSimp
          ? `Look for a simplifying capture starting from ${ev.best_uci?.slice(0, 2) ?? "your active piece"}.`
          : `Better than trading: try moving the piece on ${ev.best_uci?.slice(0, 2) ?? "another square"} (${lesson.strategicMotif}).`,
        explanation: lesson.speechBubble,
      };
    });
}
