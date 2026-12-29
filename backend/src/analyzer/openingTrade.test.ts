import { describe, expect, test } from "bun:test";
import { Chess } from "chess.js";
import {
  classifyOpeningDeviation,
  isOpeningBookFen,
  lookupOpeningPlan,
} from "./openingBook";
import {
  analyzeTradesForGame,
  classifyTradeQuality,
  countBishopsInFen,
  evaluateTradeContext,
  hasBishopPairInFen,
} from "./tradeAnalyzer";

function fen4After(sans: string[]): string {
  const c = new Chess();
  for (const s of sans) c.move(s);
  return c.fen().split(" ").slice(0, 4).join(" ");
}

describe("expanded openingBook & strategic plans", () => {
  test("recognizes deep theory lines across Italian, Sicilian Najdorf, French, QGD, and Catalan", () => {
    expect(isOpeningBookFen(fen4After(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6", "O-O", "a6", "a4", "Ba7"]))).toBe(true);
    expect(isOpeningBookFen(fen4After(["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6", "Be3", "e5", "Nb3", "Be6", "f3", "Be7", "Qd2", "O-O"]))).toBe(true);
    expect(isOpeningBookFen(fen4After(["e4", "e6", "d4", "d5", "Nc3", "Bb4", "e5", "c5", "a3", "Bxc3+", "bxc3", "Ne7", "Qg4"]))).toBe(true);
    expect(isOpeningBookFen(fen4After(["d4", "Nf6", "c4", "e6", "g3", "d5", "Bg2", "Be7", "Nf3", "O-O", "O-O", "dxc4", "Qc2", "a6"]))).toBe(true);
    expect(isOpeningBookFen(fen4After(["e4", "h5", "d4", "Rh6"]))).toBe(false);
  });

  test("lookupOpeningPlan matches by keyword and ECO specificity", () => {
    const sicilian = lookupOpeningPlan("B90", "Sicilian Defense: Najdorf Variation");
    expect(sicilian.id).toBe("sicilian");
    expect(sicilian.pawnBreaks.length).toBeGreaterThanOrEqual(2);

    const french = lookupOpeningPlan("C02", "French Defense: Advance");
    expect(french.id).toBe("french");
    expect(french.pawnBreaks.some((b) => b.includes("c5"))).toBe(true);

    const london = lookupOpeningPlan("D02", "Queen's Pawn Game: London System");
    expect(london.id).toBe("london_colle");

    const ecoOnly = lookupOpeningPlan("E60", null);
    expect(ecoOnly.id).toBe("indian_defenses");

    const fallback = lookupOpeningPlan(null, "Unknown Opening");
    expect(fallback.id).toBe("general");
  });

  test("classifyOpeningDeviation identifies premature queen, king safety, and blocking pawn break", () => {
    const queenDiag = classifyOpeningDeviation({
      fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      moveSan: "Qh5",
      moveUci: "d1h5",
      bestSan: "Nf3",
      bestUci: "g1f3",
      ply: 2,
      avgCpLoss: 85,
      openingName: "King's Pawn Game",
    });
    expect(queenDiag.code).toBe("premature_queen");

    const castleDiag = classifyOpeningDeviation({
      fenBefore: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2P2N2/PP1P1PPP/RNBQK2R w KQkq - 1 5",
      moveSan: "h3",
      moveUci: "h2h3",
      bestSan: "O-O",
      bestUci: "e1g1",
      ply: 8,
      avgCpLoss: 75,
      openingName: "Italian Game",
    });
    expect(castleDiag.code).toBe("neglecting_king_safety");

    const blockDiag = classifyOpeningDeviation({
      fenBefore: "rnbqkbnr/pp3ppp/4p3/2ppP3/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 0 3",
      moveSan: "Nc6",
      moveUci: "b8c6",
      bestSan: "c5",
      bestUci: "c7c5",
      ply: 5,
      avgCpLoss: 65,
      openingName: "French Defense",
    });
    expect(blockDiag.code).toBe("blocking_pawn_break");

    const blunderDiag = classifyOpeningDeviation({
      fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
      moveSan: "f6",
      moveUci: "f7f6",
      bestSan: "Nc6",
      bestUci: "b8c6",
      ply: 3,
      avgCpLoss: 240,
      openingName: "King's Pawn Game",
    });
    expect(blunderDiag.code).toBe("tactical_blunder");
  });
});

describe("upgraded tradeAnalyzer context & Expected Points", () => {
  test("counts bishops and detects bishop pair directly from FEN", () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    expect(countBishopsInFen(startFen, "white")).toBe(2);
    expect(hasBishopPairInFen(startFen, "white")).toBe(true);
    expect(hasBishopPairInFen(startFen, "black")).toBe(true);

    const oneBishopFen = "rn1qkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQK2R w KQkq - 0 1";
    expect(countBishopsInFen(oneBishopFen, "white")).toBe(1);
    expect(hasBishopPairInFen(oneBishopFen, "white")).toBe(false);
    expect(hasBishopPairInFen(oneBishopFen, "black")).toBe(false);
  });

  test("evaluateTradeContext flags bishop-pair loss and queen trade while behind", () => {
    const bishopCtx = evaluateTradeContext({
      fenBefore: "r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4",
      moveFrom: "b5",
      moveTo: "c6",
      movePiece: "b",
      capturedPiece: "n",
      moveColor: "white",
      recapture: { from: "d7", to: "c6", piece: "p" },
      userColor: "white",
      tradeType: "bishop_for_knight",
      phase: "opening",
      materialDiffBefore: 0,
      evalBeforeWhiteCp: 35,
      evalAfterWhiteCp: -25,
      evalDeltaUserCp: -60,
    });
    expect(bishopCtx.gaveUpBishopPair).toBe(true);
    expect(bishopCtx.strategicTag).toBe("bishop_pair_lost");
    expect(bishopCtx.expectedPointsDelta).toBeLessThan(0);

    const queenCtx = evaluateTradeContext({
      fenBefore: "4k3/8/8/4q3/4Q3/8/8/4K3 w - - 0 1",
      moveFrom: "e4",
      moveTo: "e5",
      movePiece: "q",
      capturedPiece: "q",
      moveColor: "white",
      recapture: null,
      userColor: "white",
      tradeType: "queen_trade",
      phase: "middlegame",
      materialDiffBefore: -3,
      evalBeforeWhiteCp: -250,
      evalAfterWhiteCp: -340,
      evalDeltaUserCp: -90,
    });
    expect(queenCtx.isQueenlessEndgameTransition).toBe(true);
    expect(queenCtx.strategicTag).toBe("queen_trade_behind");
  });

  test("classifyTradeQuality stays backward-compatible and upgrades with bishop-pair opening context", () => {
    expect(classifyTradeQuality(55)).toBe("good");
    expect(classifyTradeQuality(-20)).toBe("neutral");
    expect(classifyTradeQuality(-80)).toBe("bad");
    expect(classifyTradeQuality(-180)).toBe("blunder");

    expect(
      classifyTradeQuality(-40, {
        phase: "opening",
        gaveUpBishopPair: true,
      })
    ).toBe("bad");

    expect(
      classifyTradeQuality(-130, {
        expectedPointsDelta: -19,
      })
    ).toBe("blunder");
  });

  test("analyzeTradesForGame includes Expected Points and bishop-pair coaching explanation", () => {
    const { trades, tradeBlunderPlies } = analyzeTradesForGame(
      "g2",
      "player_a",
      "rapid",
      "white",
      "loss",
      Date.now(),
      [
        {
          ply: 6,
          color: "white",
          san: "Bxc6",
          uci: "b5c6",
          from: "b5",
          to: "c6",
          piece: "b",
          captured: "n",
          fenBefore: "r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4",
          phase: "opening",
          evalBeforeCp: 40,
          evalAfterCp: 0,
          bestSan: "O-O",
          bestUci: "e1g1",
          materialWhiteBefore: 39,
          materialBlackBefore: 39,
        },
        {
          ply: 7,
          color: "black",
          san: "dxc6",
          uci: "d7c6",
          from: "d7",
          to: "c6",
          piece: "p",
          captured: "b",
          fenBefore: "r1bqkb1r/pppp1ppp/2B2n2/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4",
          phase: "opening",
          evalBeforeCp: 0,
          evalAfterCp: -10,
          bestSan: "dxc6",
          bestUci: "d7c6",
          materialWhiteBefore: 39,
          materialBlackBefore: 36,
        },
      ],
      true
    );

    expect(trades.length).toBe(1);
    expect(trades[0].quality).toBe("bad");
    expect(trades[0].explanation).toContain("EP");
    expect(trades[0].explanation.toLowerCase()).toContain("bishop pair");
    expect(tradeBlunderPlies.size).toBe(0);
  });
});
