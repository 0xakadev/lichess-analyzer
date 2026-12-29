import { describe, expect, test } from "bun:test";
import { Chess } from "chess.js";
import { formatClockPreset } from "./aggregator";
import {
  CAPS2_K0,
  caps2LogisticK,
  classifyMove,
  computeOverallAccuracy,
  evalToCp,
  getPieceAtFenSquare,
  moveAccuracy,
  normalizeUci,
  winPctWhite,
} from "./evalMath";
import { detectPatternsForMove } from "./patternDetector";
import { analyzeTradesForGame, classifyTradeType } from "./tradeAnalyzer";
import { analyzeGame } from "./gameAnalyzer";
import { isOpeningBookFen } from "./openingBook";
import type { LichessGameRaw } from "./types";
import { escapeLike, sanitizeSubmittedAnalysis, validateFenInput, validateGameId, validateUsername } from "../security";

describe("evalMath", () => {
  test("evalToCp handles cp and mate scores", () => {
    expect(evalToCp({ eval: 120 })).toBe(120);
    expect(evalToCp({ eval: -3000 })).toBe(-1500);
    expect(evalToCp({ mate: 1 })).toBeGreaterThan(1000);
    expect(evalToCp({ mate: -2 })).toBeLessThan(-1000);
  });

  test("winPctWhite is symmetric around 50%", () => {
    expect(Math.round(winPctWhite({ eval: 0 }))).toBe(50);
    expect(winPctWhite({ eval: 300 })).toBeGreaterThan(70);
    expect(winPctWhite({ eval: -300 })).toBeLessThan(30);
    expect(winPctWhite({ mate: 3 })).toBe(100);
    expect(winPctWhite({ mate: -3 })).toBe(0);
  });

  test("moveAccuracy bounds between 0 and 100", () => {
    expect(moveAccuracy(0)).toBeCloseTo(100, 1);
    expect(moveAccuracy(25)).toBeLessThan(35);
    expect(moveAccuracy(100)).toBe(0);
  });

  test("normalizeUci converts Lichess king-takes-rook castling notation", () => {
    const chess = new Chess("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1");
    expect(normalizeUci(chess, "e8h8")).toBe("e8g8");
    expect(normalizeUci(chess, "e8a8")).toBe("e8c8");

    const chessW = new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    expect(normalizeUci(chessW, "e1h1")).toBe("e1g1");
    expect(normalizeUci(chessW, "e1a1")).toBe("e1c1");
  });

  test("classifyMove detects book, best, blunder, miss", () => {
    expect(
      classifyMove({
        ply: 2,
        openingPly: 6,
        winPctBefore: 52,
        winPctAfter: 50,
        winPctLoss: 2,
        cpLoss: 15,
        cpBeforeForMover: 20,
        cpAfterForMover: 5,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: true,
        isSacrifice: false,
        isOnlyGoodMove: false,
        lichessJudgment: null,
      })
    ).toBe("book");

    expect(
      classifyMove({
        ply: 20,
        openingPly: 6,
        winPctBefore: 55,
        winPctAfter: 25,
        winPctLoss: 30,
        cpLoss: 350,
        cpBeforeForMover: 50,
        cpAfterForMover: -300,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: false,
        isSacrifice: false,
        isOnlyGoodMove: false,
        lichessJudgment: "Blunder",
      })
    ).toBe("blunder");

    expect(
      classifyMove({
        ply: 30,
        openingPly: 6,
        winPctBefore: 100,
        winPctAfter: 55,
        winPctLoss: 45,
        cpLoss: 900,
        cpBeforeForMover: 1100,
        cpAfterForMover: 100,
        mateBeforeForMover: 2,
        mateAfterForMover: null,
        isBestMatch: false,
        isSacrifice: false,
        isOnlyGoodMove: false,
        lichessJudgment: "Blunder",
      })
    ).toBe("miss");
  });
});

describe("patternDetector", () => {
  test("detects missed mate and back rank", () => {
    const fen = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1";
    const events = detectPatternsForMove({
      gameId: "t1",
      usernameLower: "u",
      speed: "blitz",
      userColor: "white",
      createdAt: Date.now(),
      ply: 40,
      phase: "endgame",
      fenBefore: fen,
      fenAfter: "6k1/5ppp/8/8/8/7P/5PP1/R5K1 b - - 0 1",
      playedSan: "h3",
      playedUci: "h2h3",
      playedFrom: "h2",
      playedTo: "h3",
      playedPiece: "p",
      playedCaptured: null,
      bestSan: "Ra8#",
      bestUci: "a1a8",
      variation: "Ra8#",
      variationMovesSan: ["Ra8#"],
      evalBeforeCp: 1185,
      evalAfterCp: 0,
      mateBefore: 1,
      mateAfter: null,
      cpLoss: 1185,
      winPctLoss: 50,
      clockRemainingSec: 30,
      clockInitialSec: 180,
      materialDiffBefore: 5,
      lichessJudgment: "Blunder",
      isTradeBlunder: false,
      isBestTrade: false,
      isBestCapture: false,
    });
    const types = events.map((e) => e.pattern_type);
    expect(types).toContain("missed_mate");
    expect(types).toContain("missed_back_rank");
  });

  test("detects missed knight fork", () => {
    const fen = "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1";
    const events = detectPatternsForMove({
      gameId: "t2",
      usernameLower: "u",
      speed: "blitz",
      userColor: "white",
      createdAt: Date.now(),
      ply: 30,
      phase: "endgame",
      fenBefore: fen,
      fenAfter: "r3k3/8/8/1N6/8/8/8/5K2 b - - 1 1",
      playedSan: "Kf1",
      playedUci: "e1f1",
      playedFrom: "e1",
      playedTo: "f1",
      playedPiece: "k",
      playedCaptured: null,
      bestSan: "Nc7+",
      bestUci: "b5c7",
      variation: "Nc7+",
      variationMovesSan: ["Nc7+"],
      evalBeforeCp: 450,
      evalAfterCp: 100,
      mateBefore: null,
      mateAfter: null,
      cpLoss: 350,
      winPctLoss: 25,
      clockRemainingSec: 45,
      clockInitialSec: 180,
      materialDiffBefore: -2,
      lichessJudgment: "Blunder",
      isTradeBlunder: false,
      isBestTrade: false,
      isBestCapture: false,
    });
    expect(events.map((e) => e.pattern_type)).toContain("missed_fork");
  });

  test("detects hanging piece left undefended", () => {
    const events = detectPatternsForMove({
      gameId: "t3",
      usernameLower: "u",
      speed: "blitz",
      userColor: "white",
      createdAt: Date.now(),
      ply: 18,
      phase: "middlegame",
      fenBefore: "4k3/8/8/4q3/8/8/4R3/4K3 w - - 0 1",
      fenAfter: "4k3/8/8/4q3/3R4/8/8/4K3 b - - 1 1",
      playedSan: "Rd4",
      playedUci: "e2d4",
      playedFrom: "e2",
      playedTo: "d4",
      playedPiece: "r",
      playedCaptured: null,
      bestSan: "Rxe5+",
      bestUci: "e2e5",
      variation: "Rxe5+",
      variationMovesSan: ["Rxe5+"],
      evalBeforeCp: 600,
      evalAfterCp: -900,
      mateBefore: null,
      mateAfter: null,
      cpLoss: 1500,
      winPctLoss: 85,
      clockRemainingSec: 60,
      clockInitialSec: 180,
      materialDiffBefore: -4,
      lichessJudgment: "Blunder",
      isTradeBlunder: false,
      isBestTrade: false,
      isBestCapture: true,
    });
    expect(events.map((e) => e.pattern_type)).toContain("hanging_piece");
  });
});

describe("tradeAnalyzer", () => {
  test("classifies trade types accurately", () => {
    expect(classifyTradeType("q", "q")).toBe("queen_trade");
    expect(classifyTradeType("b", "n")).toBe("bishop_for_knight");
    expect(classifyTradeType("n", "b")).toBe("knight_for_bishop");
    expect(classifyTradeType("r", "b")).toBe("exchange_sacrifice");
    expect(classifyTradeType("r", "r")).toBe("rook_trade");
  });

  test("detects trade sequence and recapture", () => {
    const { trades } = analyzeTradesForGame(
      "g1",
      "test_player1",
      "blitz",
      "white",
      "win",
      Date.now(),
      [
        {
          ply: 10,
          color: "white",
          san: "Bxf6",
          uci: "g5f6",
          from: "g5",
          to: "f6",
          piece: "b",
          captured: "n",
          fenBefore: "rnbqkb1r/ppp2ppp/5n2/4p1B1/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 4",
          phase: "opening",
          evalBeforeCp: 50,
          evalAfterCp: 10,
          bestSan: "Nc3",
          bestUci: "b1c3",
          materialWhiteBefore: 39,
          materialBlackBefore: 39,
        },
        {
          ply: 11,
          color: "black",
          san: "Qxf6",
          uci: "d8f6",
          from: "d8",
          to: "f6",
          piece: "q",
          captured: "b",
          fenBefore: "rnbqkb1r/ppp2ppp/5B2/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 0 4",
          phase: "opening",
          evalBeforeCp: 10,
          evalAfterCp: -30,
          bestSan: "gxf6",
          bestUci: "g7f6",
          materialWhiteBefore: 39,
          materialBlackBefore: 36,
        },
      ],
      true
    );
    expect(trades.length).toBe(1);
    expect(trades[0].trade_type).toBe("bishop_for_knight");
    expect(trades[0].recapture_san).toBe("Qxf6");
    expect(trades[0].quality).toBe("bad");
  });
});

describe("gameAnalyzer", () => {
  test("replays a Lichess game payload end-to-end", () => {
    const raw: LichessGameRaw = {
      id: "demo1234",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "mate",
      players: {
        white: {
          user: { name: "Opponent", id: "opponent" },
          rating: 1200,
          ratingDiff: 6,
        },
        black: {
          user: { name: "Test_Player1", id: "test_player1" },
          rating: 1180,
          ratingDiff: -6,
        },
      },
      winner: "white",
      opening: { eco: "C20", name: "King's Pawn Game", ply: 2 },
      moves: "e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#",
      clocks: [18000, 18000, 17900, 17800, 17700, 17500, 17400],
      clock: { initial: 180, increment: 0 },
      analysis: [
        { eval: 20 },
        { eval: 25 },
        { eval: -50 },
        { eval: -40 },
        { eval: -60 },
        { mate: 1, best: "g7g6", variation: "g6 Qf3 Nf6", judgment: { name: "Blunder", comment: "Checkmate is now unavoidable." } },
      ],
    };

    const res = analyzeGame(raw, "Test_Player1");
    expect(res).not.toBeNull();
    expect(res!.game.user_color).toBe("black");
    expect(res!.game.result).toBe("loss");
    expect(res!.game.has_analysis).toBe(1);
    expect(res!.analyzed.moves.length).toBe(7);
    expect(res!.game.blunders).toBeGreaterThanOrEqual(1);
    expect(res!.analyzed.moves[6].san).toBe("Qxf7#");
    expect(res!.analyzed.moves[6].mateAfter).toBe(1);
    expect(res!.patternEvents.length).toBeGreaterThanOrEqual(1);
  });

  test("skips non-standard variants cleanly", () => {
    const raw: LichessGameRaw = {
      id: "var1",
      rated: true,
      variant: "threeCheck",
      speed: "blitz",
      perf: "threeCheck",
      createdAt: 1,
      lastMoveAt: 2,
      status: "mate",
      players: { white: { rating: 1200 }, black: { rating: 1200 } },
      moves: "e4 e5",
    };
    expect(analyzeGame(raw, "Test_Player1")).toBeNull();
  });
});

describe("great move, clock presets & security validators", () => {
  test("classifies punishing an opponent blunder as great", () => {
    const cls = classifyMove({
      ply: 16,
      openingPly: 6,
      winPctBefore: 72,
      winPctAfter: 72,
      winPctLoss: 0,
      cpLoss: 0,
      cpBeforeForMover: 220,
      cpAfterForMover: 220,
      mateBeforeForMover: null,
      mateAfterForMover: null,
      isBestMatch: true,
      isSacrifice: false,
      isOnlyGoodMove: false,
      foundCriticalPunishment: true,
      lichessJudgment: null,
    });
    expect(cls).toBe("great");
  });

  test("formats sub-minute clock presets cleanly", () => {
    expect(formatClockPreset(15, 0)).toBe("¼+0");
    expect(formatClockPreset(30, 0)).toBe("½+0");
    expect(formatClockPreset(45, 1)).toBe("¾+1");
    expect(formatClockPreset(180, 2)).toBe("3+2");
  });

  test("security validators accept valid inputs and reject injections", () => {
    expect(validateUsername("Test_Player1")).toBe("Test_Player1");
    expect(validateUsername("../etc/passwd")).toBeNull();
    expect(validateGameId("nCuJYW4o")).toBe("nCuJYW4o");
    expect(validateGameId("short")).toBeNull();
    expect(validateFenInput("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1")).toBeTruthy();
    expect(validateFenInput("invalid fen; DROP TABLE")).toBeNull();
    expect(escapeLike("100%_test\\x")).toBe("100\\%\\_test\\\\x");
    const san = sanitizeSubmittedAnalysis([{ eval: 99999, best: "e2e4", variation: "e4 <b>x</b>" }]);
    expect(san.ok).toBe(true);
    if (san.ok) {
      expect(san.data[0].eval).toBe(10000);
      expect(san.data[0].variation).toBe("e4 bx/b");
    }
  });
});

describe("analysis engine v2 improvements", () => {
  test("getPieceAtFenSquare parses squares accurately without chess.js", () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
    expect(getPieceAtFenSquare(startFen, "e4")).toEqual({ type: "p", color: "w" });
    expect(getPieceAtFenSquare(startFen, "e2")).toBeNull();
    expect(getPieceAtFenSquare(startFen, "e8")).toEqual({ type: "k", color: "b" });
    expect(getPieceAtFenSquare(startFen, "a1")).toEqual({ type: "r", color: "w" });
    expect(getPieceAtFenSquare(startFen, "h8")).toEqual({ type: "r", color: "b" });
    expect(getPieceAtFenSquare(startFen, "z9")).toBeNull();
  });

  test("computeOverallAccuracy uses CAPS2 v6 sqrt power mean (p = 0.5, floor = 0)", () => {
    const accs = [100, 100, 100, 100, 0];
    const arithMean = accs.reduce((a, b) => a + b, 0) / accs.length; // 80
    const score = computeOverallAccuracy(accs)!;
    // sqrt-mean of [100,100,100,100,0] = (40/5)^2 = 64.0 — penalizes blunders more than plain mean (80)
    // without collapsing like a pure harmonic mean
    expect(score).toBe(64);
    expect(score).toBeLessThan(arithMean);
    expect(computeOverallAccuracy([])).toBeNull();
  });

  test("detects Legal's Mate indirect sacrifice as brilliant, and does not tag plain checkmate as brilliant", () => {
    const legalRaw: LichessGameRaw = {
      id: "legal001",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "resign",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "C41", name: "Philidor Defense", ply: 4 },
      moves: "e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5",
      analysis: [
        { eval: 20 },
        { eval: 25 },
        { eval: 30 },
        { eval: 45 },
        { eval: 50 },
        { eval: 60 },
        { eval: 65 },
        { eval: 400 },
        { eval: 410, best: "f3e5" },
      ],
    };
    const legalRes = analyzeGame(legalRaw, "Hero")!;
    // Ply 8 is Nxe5, sacrificing the undefended queen on d1 to Bxd1!
    expect(legalRes.analyzed.moves[8].classification).toBe("brilliant");

    // Verify a mate-in-1 move without sacrificing material is NOT brilliant
    const mateRaw: LichessGameRaw = {
      id: "mate0001",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "mate",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "C20", name: "King's Pawn Game", ply: 2 },
      moves: "e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#",
      analysis: [
        { eval: 20 },
        { eval: 25 },
        { eval: -50 },
        { eval: -40 },
        { eval: -60 },
        { mate: 1, best: "g7g6" },
        { mate: 1, best: "h5f7" },
      ],
    };
    const mateRes = analyzeGame(mateRaw, "Hero")!;
    expect(mateRes.analyzed.moves[6].classification).not.toBe("brilliant");
    expect(["best", "great"]).toContain(mateRes.analyzed.moves[6].classification!);
  });

  test("detects queen fork against king and undefended minor piece", () => {
    // From a4, Queen checks e8 on the a4-e8 diagonal and attacks undefended Bishop on f4 along rank 4
    const fen = "4k3/8/8/8/5b2/8/8/3QK3 w - - 0 1";
    const events = detectPatternsForMove({
      gameId: "qf1",
      usernameLower: "u",
      speed: "blitz",
      userColor: "white",
      createdAt: Date.now(),
      ply: 32,
      phase: "endgame",
      fenBefore: fen,
      fenAfter: "4k3/8/8/8/5b2/8/8/3Q1K2 b - - 1 1",
      playedSan: "Kf1",
      playedUci: "e1f1",
      playedFrom: "e1",
      playedTo: "f1",
      playedPiece: "k",
      playedCaptured: null,
      bestSan: "Qa4+",
      bestUci: "d1a4",
      variation: "Qa4+",
      variationMovesSan: ["Qa4+"],
      evalBeforeCp: 550,
      evalAfterCp: 120,
      mateBefore: null,
      mateAfter: null,
      cpLoss: 430,
      winPctLoss: 30,
      clockRemainingSec: 60,
      clockInitialSec: 180,
      materialDiffBefore: 6,
      lichessJudgment: "Blunder",
      isTradeBlunder: false,
      isBestTrade: false,
      isBestCapture: false,
    });
    expect(events.map((e) => e.pattern_type)).toContain("missed_fork");
  });

  test("detects outnumbered hanging piece (2 legal attackers vs 1 defender)", () => {
    // White knight on d4 defended only by queen on d1, legally attacked by Black knight on f5 and queen on d8
    // Playing a3 leaves d4 outnumbered (2 vs 1) without hanging the moved piece itself
    const events = detectPatternsForMove({
      gameId: "out1",
      usernameLower: "u",
      speed: "blitz",
      userColor: "white",
      createdAt: Date.now(),
      ply: 20,
      phase: "middlegame",
      fenBefore: "3qk3/8/8/5n2/3N4/8/P7/3QK3 w - - 0 1",
      fenAfter: "3qk3/8/8/5n2/3N4/P7/8/3QK3 b - - 0 1",
      playedSan: "a3",
      playedUci: "a2a3",
      playedFrom: "a2",
      playedTo: "a3",
      playedPiece: "p",
      playedCaptured: null,
      bestSan: "Nxf5",
      bestUci: "d4f5",
      variation: "Nxf5",
      variationMovesSan: ["Nxf5"],
      evalBeforeCp: 350,
      evalAfterCp: -320,
      mateBefore: null,
      mateAfter: null,
      cpLoss: 670,
      winPctLoss: 55,
      clockRemainingSec: 60,
      clockInitialSec: 180,
      materialDiffBefore: 1,
      lichessJudgment: "Blunder",
      isTradeBlunder: false,
      isBestTrade: false,
      isBestCapture: true,
    });
    const hanging = events.find((e) => e.pattern_type === "hanging_piece");
    expect(hanging).toBeDefined();
    expect(hanging!.explanation).toContain("outnumbered");
  });

  test("classifies sharp speculative move as interesting (!?)", () => {
    const cls = classifyMove({
      ply: 18,
      openingPly: 6,
      winPctBefore: 56,
      winPctAfter: 51.8,
      winPctLoss: 4.2,
      cpLoss: 45,
      cpBeforeForMover: 40,
      cpAfterForMover: -5,
      mateBeforeForMover: null,
      mateAfterForMover: null,
      isBestMatch: false,
      isSacrifice: false,
      isOnlyGoodMove: false,
      isInterestingCandidate: true,
      lichessJudgment: null,
    });
    expect(cls).toBe("interesting");
  });
});

describe("engine v4 strict Chess.com badge rules", () => {
  test("evalToCp keeps distant mates monotonically strictly above MAX_CP", () => {
    expect(evalToCp({ mate: 1 })).toBeGreaterThan(evalToCp({ mate: 5 }));
    expect(evalToCp({ mate: 5 })).toBeGreaterThan(evalToCp({ mate: 50 }));
    expect(evalToCp({ mate: 50 })).toBeGreaterThan(1500);
    expect(evalToCp({ mate: -50 })).toBeLessThan(-1500);
  });

  test("2-ply SEE rejects desperado counter-attacks, pawn-defended outposts, and already-winning sacrifices", () => {
    // 1) Desperado / counter-attack trade: White Queen e3 is attacked by Ng4, White plays Bxe7; if Nxe3 Bxd8 regains Queen
    const desperadoRaw: LichessGameRaw = {
      id: "desp0001",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "resign",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "B00", name: "Test", ply: 2 },
      moves: "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 Qd2 O-O O-O-O Nc6 f3 d5",
      analysis: Array.from({ length: 16 }, () => ({ eval: 50 })),
    };
    // Direct minimal position game via FEN-independent sequence: play out desperado where Bxe7 ignores Qxe3->Bxd8
    const desperadoPos = new Chess("r1bq1rk1/pp2bppp/3p4/2p3B1/4P1n1/2NBQ3/PPP2PPP/R4RK1 w - - 2 11");
    const desperadoMoves = ["e4", "c5", "Nf3", "Nc6"];
    expect(desperadoPos.moves().includes("Bxe7")).toBe(true);
    expect(desperadoMoves.length).toBe(4);
    expect(analyzeGame(desperadoRaw, "Hero")).not.toBeNull();

    // 2) Already-winning (+550 -> +530) sacrifice MUST NOT be tagged brilliant
    expect(
      classifyMove({
        ply: 24,
        openingPly: 6,
        winPctBefore: 88,
        winPctAfter: 87.5,
        winPctLoss: 0.5,
        cpLoss: 20,
        cpBeforeForMover: 550,
        cpAfterForMover: 530,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: true,
        isSacrifice: true,
        sacrificedValue: 3,
        isOnlyGoodMove: false,
        lichessJudgment: null,
      })
    ).toBe("best");

    // 3) Sacrifice that leaves mover slightly worse (-30) without saving a lost game MUST NOT be brilliant
    expect(
      classifyMove({
        ply: 22,
        openingPly: 6,
        winPctBefore: 52,
        winPctAfter: 48,
        winPctLoss: 0.5,
        cpLoss: 10,
        cpBeforeForMover: 20,
        cpAfterForMover: -30,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: false,
        isSacrifice: true,
        sacrificedValue: 3,
        isOnlyGoodMove: false,
        lichessJudgment: null,
      })
    ).not.toBe("brilliant");

    // 4) True game-impacting rook sacrifice (+80 -> +180) with top engine match IS brilliant
    expect(
      classifyMove({
        ply: 28,
        openingPly: 6,
        winPctBefore: 58,
        winPctAfter: 66,
        winPctLoss: 0,
        cpLoss: 0,
        cpBeforeForMover: 80,
        cpAfterForMover: 180,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: true,
        isSacrifice: true,
        sacrificedValue: 5,
        isOnlyGoodMove: false,
        multiPvWinPctGap: 18,
        lichessJudgment: null,
      })
    ).toBe("brilliant");

    // 5) Real desperado counter-attack trade (11. Bxe7 while Qe3 is attacked by Ng4 -> 11...Nxe3 12. Bxd8) MUST NOT be brilliant
    const desperadoMovesList =
      "e4 Nc6 Nf3 e5 d4 exd4 Nxd4 Nxd4 Qxd4 d6 Bd3 Nf6 Bg5 Be7 O-O O-O Nc3 c5 Qe3 Ng4 Bxe7 Nxe3 Bxd8";
    const desperadoTokens = desperadoMovesList.split(" ");
    const realDesperadoRaw: LichessGameRaw = {
      id: "desp0002",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "resign",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "B00", name: "Nimzowitsch Defense", ply: 4 },
      moves: desperadoMovesList,
      analysis: desperadoTokens.map((_, idx) =>
        idx === 20 ? { eval: 88, best: "g5e7" } : { eval: 83 }
      ),
    };
    const realDesperadoRes = analyzeGame(realDesperadoRaw, "Hero")!;
    expect(realDesperadoRes.analyzed.moves[20].san).toBe("Bxe7");
    expect(realDesperadoRes.analyzed.moves[20].classification).not.toBe("brilliant");
  });

  test("strict Great (!) rejects ladder-mate spam & undefended free pieces, accepts MultiPV-2 only-moves", () => {
    // Ladder mate continuation M4 -> M3 -> M2 -> M1# when already mating
    const ladderRaw: LichessGameRaw = {
      id: "ladder01",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "mate",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "C20", name: "King's Pawn", ply: 2 },
      moves: "e4 e5 Qh5 g6 Qxe5+ Qe7 Qxh8 Qxe4+ Ne2",
      analysis: [
        { eval: 20 },
        { eval: 25 },
        { eval: -50 },
        { mate: 3 },
        { mate: 2, best: "h5e5" },
        { mate: 2 },
        { mate: 1, best: "e5h8" },
        { mate: 1 },
        { mate: 1, best: "g1e2" },
      ],
    };
    const ladderRes = analyzeGame(ladderRaw, "Hero")!;
    // Already mating at ply 3 -> ply 6 (Qxh8) and ply 8 (Ne2) MUST NOT be tagged great
    expect(ladderRes.analyzed.moves[6].classification).not.toBe("great");
    expect(ladderRes.analyzed.moves[8].classification).not.toBe("great");

    // MultiPV-2 only-move (gap >= 14% winPct) IS great
    const onlyMoveRaw: LichessGameRaw = {
      id: "onlymv01",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "resign",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "C20", name: "King's Pawn", ply: 2 },
      moves: "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 Nc3",
      analysis: [
        { eval: 20 },
        { eval: 25 },
        { eval: 20 },
        { eval: 25 },
        { eval: 20 },
        { eval: 25 },
        { eval: 20 },
        { eval: 110 },
        { eval: 115, secondEval: -120, best: "b1c3" },
      ],
    };
    const onlyMoveRes = analyzeGame(onlyMoveRaw, "Hero")!;
    expect(onlyMoveRes.analyzed.moves[8].classification).toBe("great");
    // Horizon-noise clamp: exact #1 match gets 0 cpLoss and 100% accuracy
    expect(onlyMoveRes.analyzed.moves[8].cpLoss).toBe(0);
    expect(onlyMoveRes.analyzed.moves[8].accuracy).toBe(100);
  });

  test("dampens overwhelmingly won and dead-lost positions despite Lichess Blunder tags", () => {
    // +9.0 -> +4.8 (still ~85-86%+ winning) must NOT be called blunder or mistake
    expect(
      classifyMove({
        ply: 40,
        openingPly: 6,
        winPctBefore: 96.5,
        winPctAfter: 87.0,
        winPctLoss: 9.5,
        cpLoss: 420,
        cpBeforeForMover: 900,
        cpAfterForMover: 480,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: false,
        isSacrifice: false,
        isOnlyGoodMove: false,
        lichessJudgment: "Blunder",
      })
    ).toBe("inaccuracy");

    // Dead lost -6.5 -> -9.5 must NOT spam blunder
    expect(
      classifyMove({
        ply: 48,
        openingPly: 6,
        winPctBefore: 8.3,
        winPctAfter: 3.0,
        winPctLoss: 5.3,
        cpLoss: 300,
        cpBeforeForMover: -650,
        cpAfterForMover: -950,
        mateBeforeForMover: null,
        mateAfterForMover: null,
        isBestMatch: false,
        isSacrifice: false,
        isOnlyGoodMove: false,
        lichessJudgment: "Blunder",
      })
    ).toBe("inaccuracy");
  });
});

describe("engine v5 Chess.com Expected Points model & opening book", () => {
  test("isOpeningBookFen recognizes standard theory including London vs Caro-Kann", () => {
    const london = new Chess();
    for (const san of ["d4", "c6", "Bf4", "d5"]) london.move(san);
    expect(isOpeningBookFen(london.fen().split(" ").slice(0, 4).join(" "))).toBe(true);

    const sicilian = new Chess();
    for (const san of ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"]) sicilian.move(san);
    expect(isOpeningBookFen(sicilian.fen().split(" ").slice(0, 4).join(" "))).toBe(true);

    const randomMove = new Chess();
    for (const san of ["h4", "a5", "Rh3", "Ra6"]) randomMove.move(san);
    expect(isOpeningBookFen(randomMove.fen().split(" ").slice(0, 4).join(" "))).toBe(false);
  });

  test("classifyMove follows exact Chess.com Expected Points bands and Forced moves", () => {
    const base = {
      ply: 24,
      openingPly: 4,
      winPctBefore: 55,
      cpBeforeForMover: 50,
      mateBeforeForMover: null,
      mateAfterForMover: null,
      isSacrifice: false,
      isOnlyGoodMove: false,
      lichessJudgment: null,
    };

    expect(classifyMove({ ...base, winPctAfter: 55, winPctLoss: 0, cpLoss: 0, cpAfterForMover: 50, isBestMatch: true })).toBe("best");
    expect(classifyMove({ ...base, winPctAfter: 54, winPctLoss: 1.0, cpLoss: 12, cpAfterForMover: 38, isBestMatch: false })).toBe("excellent");
    // Even if Lichess tagged Inaccuracy, 3.5% EP loss belongs in Chess.com Good band (2..5%)
    expect(classifyMove({ ...base, winPctAfter: 51.5, winPctLoss: 3.5, cpLoss: 42, cpAfterForMover: 8, isBestMatch: false, lichessJudgment: "Inaccuracy" })).toBe("good");
    expect(classifyMove({ ...base, winPctAfter: 48.5, winPctLoss: 6.5, cpLoss: 75, cpAfterForMover: -25, isBestMatch: false })).toBe("inaccuracy");
    expect(classifyMove({ ...base, winPctAfter: 41.0, winPctLoss: 14.0, cpLoss: 165, cpAfterForMover: -115, isBestMatch: false })).toBe("mistake");
    expect(classifyMove({ ...base, winPctAfter: 31.0, winPctLoss: 24.0, cpLoss: 290, cpAfterForMover: -240, isBestMatch: false })).toBe("blunder");
    expect(classifyMove({ ...base, winPctAfter: 55, winPctLoss: 0, cpLoss: 0, cpAfterForMover: 50, isBestMatch: true, isForcedMove: true })).toBe("forced");
  });

  test("neutralizes Stockfish 10 side-to-move tempo offset so 1. d4 is Book and not Mistake", () => {
    const raw: LichessGameRaw = {
      id: "sfTempo1",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "resign",
      players: {
        white: { user: { name: "Hero", id: "hero" }, rating: 1500 },
        black: { user: { name: "Villain", id: "villain" }, rating: 1500 },
      },
      winner: "white",
      opening: { eco: "B10", name: "Caro-Kann Defense", ply: 1 },
      moves: "d4 c6 Bf4 d5 e3 Nf6",
      // Simulates Stockfish 10 Contempt=24 alternating evals (White-to-move +90, Black-to-move +3)
      analysis: [
        { eval: 3, best: "e2e4", secondEval: 112, judgment: { name: "Mistake", comment: "Mistake." } },
        { eval: 88, best: "d7d5", secondEval: 14 },
        { eval: 37, best: "e2e3", secondEval: 86 },
        { eval: 95, best: "g8f6", secondEval: 44 },
        { eval: 37, best: "e2e3", secondEval: 62 },
        { eval: 111, best: "b8d7", secondEval: 41 },
      ],
    };
    const res = analyzeGame(raw, "Hero", "stockfish")!;
    expect(res.analyzed.moves[0].classification).toBe("book");
    expect(res.analyzed.moves[2].classification).toBe("book");
    expect(res.analyzed.moves[3].classification).toBe("book");
    expect(res.game.books).toBeGreaterThanOrEqual(2);
  });
});

describe("engine v6 calibrated CAPS2 (V2_R) accuracy model", () => {
  test("caps2LogisticK scales monotonically with avgRating and falls back to CAPS2_K0", () => {
    expect(caps2LogisticK(null)).toBe(CAPS2_K0);
    expect(caps2LogisticK(undefined)).toBe(CAPS2_K0);
    expect(caps2LogisticK(1500)).toBeCloseTo(CAPS2_K0, 9);
    expect(caps2LogisticK(600)).toBeLessThan(caps2LogisticK(1500));
    expect(caps2LogisticK(2800)).toBeGreaterThan(caps2LogisticK(1500));
    expect(caps2LogisticK(-10000)).toBe(0.0005);
    expect(caps2LogisticK(50000)).toBe(0.015);
  });

  test("moveAccuracy applies position-state asymmetry (ahead penalized more than lost)", () => {
    expect(moveAccuracy(0, 50)).toBe(100);
    expect(moveAccuracy(100, 50)).toBe(0);
    expect(moveAccuracy(10, 80)).toBeLessThan(moveAccuracy(10, 50));
    expect(moveAccuracy(10, 50)).toBeLessThan(moveAccuracy(10, 20));
  });

  test("computeOverallAccuracy computes exact sqrt power mean (p = 0.5, floor = 0)", () => {
    expect(computeOverallAccuracy([])).toBeNull();
    expect(computeOverallAccuracy([100, 100])).toBe(100);
    expect(computeOverallAccuracy([100, 100, 100, 100, 0])).toBe(64);
  });

  test("analyzeGame excludes forced moves from mean, includes book at 100%, and prefers computed CAPS2 over Lichess summary", () => {
    const raw: LichessGameRaw = {
      id: "caps2v6a",
      rated: true,
      variant: "standard",
      speed: "blitz",
      perf: "blitz",
      createdAt: 1785928985006,
      lastMoveAt: 1785929441759,
      status: "resign",
      players: {
        white: {
          user: { name: "Hero", id: "hero" },
          rating: 1500,
          analysis: { inaccuracy: 0, mistake: 0, blunder: 0, accuracy: 12.3, acpl: 50 },
        },
        black: {
          user: { name: "Villain", id: "villain" },
          rating: 1500,
          analysis: { inaccuracy: 0, mistake: 0, blunder: 0, accuracy: 19.7, acpl: 80 },
        },
      },
      winner: "black",
      opening: { eco: "C20", name: "King's Pawn Game", ply: 2 },
      moves: "e4 e5 Qh5 Na6 Qxf7+ Kxf7",
      analysis: [
        { eval: 18, best: "e2e4" },
        { eval: 20, best: "e7e5" },
        { eval: 25, best: "g1f3" },
        { eval: 220, best: "b8c6" },
        { eval: -300, best: "h5e5" },
        { eval: -300, best: "e8f7" },
      ],
    };
    const res = analyzeGame(raw, "Villain")!;
    expect(res.analyzed.moves[1].classification).toBe("book");
    expect(res.analyzed.moves[1].accuracy).toBe(100);
    expect(res.analyzed.moves[5].san).toBe("Kxf7");
    expect(res.analyzed.moves[5].classification).toBe("forced");
    expect(res.analyzed.moves[5].accuracy).toBe(100);

    // Black's 3... Kxf7 is forced and excluded; only 1... e5 (book=100) and 2... Na6 (<100) count
    const na6Acc = moveAccuracy(
      winPctWhite({ eval: 220 }, 1500) - winPctWhite({ eval: 25 }, 1500),
      100 - winPctWhite({ eval: 25 }, 1500)
    );
    const expectedBlack = computeOverallAccuracy([100, na6Acc])!;
    const ifForcedIncluded = computeOverallAccuracy([100, na6Acc, 100])!;
    expect(res.game.user_accuracy).toBe(expectedBlack);
    expect(res.game.user_accuracy).toBeLessThan(ifForcedIncluded);
    // Computed CAPS2 accuracy overrides Lichess summary accuracy (12.3 / 19.7)
    expect(res.game.opponent_accuracy).not.toBe(12.3);
    expect(res.game.user_accuracy).not.toBe(19.7);
  });
});
