import { describe, expect, test } from "bun:test";
import {
  buildTradeLesson,
  buildTradePrinciplesScorecard,
  buildTradeQuizPool,
  computeMasteryScore,
  computeRepertoireHealth,
  diagnoseOpeningDeviation,
  expectedPointsDeltaForColor,
  getOpeningPlan,
} from "./chessCoachTeaching";
import type { TradeEventItem } from "./types";

describe("chessCoachTeaching — openings", () => {
  test("getOpeningPlan resolves strategic plans by name and ECO", () => {
    const italian = getOpeningPlan("C53", "Italian Game: Giuoco Piano");
    expect(italian.id).toBe("italian");
    expect(italian.commonTraps.length).toBeGreaterThan(0);

    const ruy = getOpeningPlan("C78", null);
    expect(ruy.id).toBe("ruy_lopez");
    expect(ruy.pawnBreaks).toContain("d4");
  });

  test("diagnoseOpeningDeviation detects premature queen and king-safety violations", () => {
    const queenLesson = diagnoseOpeningDeviation(
      {
        fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
        moveSan: "Qh5",
        moveUci: "d1h5",
        bestSan: "Nf3",
        bestUci: "g1f3",
        ply: 2,
        moveNumber: 2,
        count: 4,
        avgCpLoss: 80,
        sampleGameId: "abc12345",
        openingName: "King's Pawn Game",
        winRate: 35,
      },
      "white"
    );
    expect(queenLesson.principleCode).toBe("premature_queen");
    expect(queenLesson.drillBestUci).toBe("g1f3");
    expect(queenLesson.priorityScore).toBeGreaterThan(150);

    const kingLesson = diagnoseOpeningDeviation(
      {
        fenBefore: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2P2N2/PP1P1PPP/RNBQK2R w KQkq - 1 5",
        moveSan: "h3",
        moveUci: "h2h3",
        bestSan: "O-O",
        bestUci: "e1g1",
        ply: 8,
        moveNumber: 5,
        count: 3,
        avgCpLoss: 90,
        sampleGameId: "def12345",
        openingName: "Italian Game",
        winRate: 40,
      },
      "white"
    );
    expect(kingLesson.principleCode).toBe("neglecting_king_safety");
    expect(kingLesson.drillBestUci).toBe("e1g1");
  });

  test("computeMasteryScore & computeRepertoireHealth compute funnel and top 3 priorities", () => {
    const whiteData = {
      color: "white" as const,
      development: {
        totalGames: 40,
        castledCount: 32,
        castledRate: 80,
        avgDevelopedMinors: 3.1,
        earlyQueenRate: 5,
        avgEval10: 45,
        avgOpeningAcc: 78,
      },
      families: [
        { eco: "C50", family: "Italian Game", games: 25, wins: 15, losses: 8, draws: 2, winRate: 60, avgEval10: 60, avgOpeningAcc: 80 },
        { eco: "D02", family: "London System", games: 15, wins: 7, losses: 7, draws: 1, winRate: 47, avgEval10: -15, avgOpeningAcc: 74 },
      ],
      leaks: [
        { fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", moveSan: "Qh5", moveUci: "d1h5", bestSan: "Nf3", bestUci: "g1f3", ply: 2, moveNumber: 2, count: 5, avgCpLoss: 95, sampleGameId: "g1", openingName: "Italian Game", winRate: 30 },
        { fenBefore: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", moveSan: "a6", moveUci: "a7a6", bestSan: "Nc6", bestUci: "b8c6", ply: 3, moveNumber: 2, count: 2, avgCpLoss: 60, sampleGameId: "g2", openingName: "King's Pawn", winRate: 45 },
      ],
    };

    const score = computeMasteryScore(whiteData);
    expect(score).not.toBeNull();
    expect(score!).toBeGreaterThan(70);

    const health = computeRepertoireHealth(whiteData, null, whiteData);
    expect(health.whiteMastery).toBe(score);
    expect(health.blackMastery).toBeNull();
    expect(health.exitPositiveRate).toBe(Math.round((25 / 40) * 100));
    expect(health.funnel.length).toBe(4);
    expect(health.topPriorityLessons.length).toBe(2);
    expect(health.topPriorityLessons[0].leak.moveSan).toBe("Qh5");
  });
});

describe("chessCoachTeaching — trades", () => {
  const sampleBadQueenTrade: TradeEventItem = {
    id: 1,
    game_id: "game1234",
    speed: "blitz",
    user_color: "white",
    game_result: "loss",
    created_at: 1700000000000,
    ply: 24,
    phase: "middlegame",
    trade_type: "queen_trade",
    initiator: "user",
    material_context: "behind",
    material_diff_before: -3,
    quality: "bad",
    eval_before_cp: -180,
    eval_after_cp: -290,
    eval_delta_cp: -110,
    fen_before: "3rk2r/ppp2ppp/8/4q3/4Q3/8/PPP2PPP/3RK2R w Kk - 0 13",
    played_san: "Qxe5+",
    played_uci: "e4e5",
    best_san: "O-O",
    best_uci: "e1g1",
    recapture_san: null,
    explanation: "Trading queens while down material simplifies into a tougher endgame.",
  };

  const sampleMissedSimp: TradeEventItem = {
    id: 2,
    game_id: "game5678",
    speed: "rapid",
    user_color: "white",
    game_result: "win",
    created_at: 1700000000000,
    ply: 30,
    phase: "middlegame",
    trade_type: "missed_simplification",
    initiator: "user",
    material_context: "ahead",
    material_diff_before: 3,
    quality: "bad",
    eval_before_cp: 420,
    eval_after_cp: 270,
    eval_delta_cp: -150,
    fen_before: "4k3/8/8/4q3/4Q3/8/8/4K3 w - - 0 16",
    played_san: "Kf1",
    played_uci: "e1f1",
    best_san: "Qxe5+",
    best_uci: "e4e5",
    recapture_san: null,
    explanation: "Up +3 material, trading queens with Qxe5+ simplifies into an easier win.",
  };

  test("expectedPointsDeltaForColor is negative when White eval drops", () => {
    const ep = expectedPointsDeltaForColor(50, -150, "white");
    expect(ep).toBeLessThan(-10);
    const epBlack = expectedPointsDeltaForColor(50, -150, "black");
    expect(epBlack).toBeGreaterThan(10);
  });

  test("buildTradeLesson produces 3 legal walkthrough steps with distinct best alternative", () => {
    const lesson = buildTradeLesson(sampleBadQueenTrade);
    expect(lesson.steps.length).toBe(3);
    expect(lesson.steps[0].fen).toBe(sampleBadQueenTrade.fen_before);
    expect(lesson.steps[1].fen).not.toBe(sampleBadQueenTrade.fen_before);
    expect(lesson.steps[2].available).toBe(true);
    expect(lesson.steps[2].fen).not.toBe(sampleBadQueenTrade.fen_before);
    expect(lesson.strategicMotif).toBe("Queenless Endgame (Down)");
    expect(lesson.verdictTone).toBe("bad");
  });

  test("buildTradePrinciplesScorecard builds tailored rules and phase breakdown", () => {
    const scorecard = buildTradePrinciplesScorecard(
      [sampleBadQueenTrade, sampleMissedSimp],
      [
        { trade_type: "queen_trade", label: "Queen trade", count: 5, userInitiated: 4, good: 1, neutral: 1, bad: 3, winRate: 40, avgDeltaCp: -70 },
        { trade_type: "missed_simplification", label: "Missed simplification", count: 2, userInitiated: 2, good: 0, neutral: 0, bad: 2, winRate: 50, avgDeltaCp: -130 },
      ],
      [
        { material_context: "ahead", initiator: "user", count: 4, avgDeltaCp: 20, badRate: 25, goodRate: 50, winRate: 75 },
        { material_context: "behind", initiator: "user", count: 5, avgDeltaCp: -90, badRate: 60, goodRate: 20, winRate: 20 },
      ]
    );
    expect(scorecard.rules.length).toBeGreaterThanOrEqual(3);
    expect(scorecard.phaseBreakdown[0].phase).toBe("middlegame");
    expect(scorecard.phaseBreakdown[0].total).toBe(2);
    expect(scorecard.rules.find((r) => r.id === "behind_keep_tension")?.status).toBe("needs_work");
  });

  test("buildTradeQuizPool distinguishes avoid_trade vs trade (missed simplification)", () => {
    const pool = buildTradeQuizPool([sampleBadQueenTrade, sampleMissedSimp]);
    expect(pool.length).toBe(2);
    expect(pool[0].correctDecision).toBe("avoid_trade");
    expect(pool[0].bestUciNorm).toBe("e1g1");
    expect(pool[1].correctDecision).toBe("trade");
    expect(pool[1].bestUciNorm).toBe("e4e5");
  });
});
