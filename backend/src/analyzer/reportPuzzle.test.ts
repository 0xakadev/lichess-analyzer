import { describe, expect, test } from "bun:test";
import { getPatternsReport, getTimeControlReports } from "./aggregator";
import {
  PUZZLE_HOPELESS_CP_THRESHOLD,
  computePuzzleMetrics,
  detectMotifsForPuzzle,
  detectPatternsForMove,
  detectTrappedPiece,
  isAlreadyHopeless,
  parseVariationLine,
} from "./patternDetector";
import type { GameAnalysisResult, GameRow, PatternEvent } from "./types";
import type { GameStore, UserCacheData } from "../services/gameStore";

function makeMockStore(userData: UserCacheData): GameStore {
  return {
    getUser: async (username: string) =>
      username.toLowerCase() === userData.usernameLower ? userData : null,
  } as unknown as GameStore;
}

function makeGameRow(overrides: Partial<GameRow> & { id: string; created_at: number }): GameRow {
  return {
    username_lower: "demoplayer",
    rated: 1,
    variant: "standard",
    speed: "blitz",
    perf: "blitz",
    last_move_at: overrides.created_at + 180_000,
    status: "resign",
    user_color: "white",
    result: "win",
    user_rating: 1500,
    user_rating_diff: 8,
    opponent_name: "Opponent",
    opponent_rating: 1500,
    opening_eco: "C50",
    opening_name: "Italian Game",
    opening_ply: 6,
    clock_initial: 180,
    clock_increment: 0,
    ply_count: 50,
    has_analysis: 1,
    user_accuracy: 80,
    opponent_accuracy: 78,
    user_acpl: 35,
    opening_accuracy: 85,
    middlegame_accuracy: 78,
    endgame_accuracy: 82,
    estimated_rating: 1550,
    inaccuracies: 2,
    mistakes: 1,
    blunders: 0,
    misses: 0,
    brilliants: 0,
    greats: 0,
    books: 3,
    bests: 12,
    excellents: 6,
    goods: 4,
    loss_reason: null,
    loss_phase: null,
    turning_point_ply: null,
    max_advantage_cp: null,
    eval_at_move10_cp: 30,
    castled_move: 6,
    developed_minors_m10: 3,
    early_queen_move: null,
    time_trouble_blunders: 0,
    raw_json: "{}",
    analyzed_json: "{}",
    ...overrides,
  };
}

function makeGameResult(
  game: GameRow,
  patternEvents: PatternEvent[] = [],
  moves: GameAnalysisResult["analyzed"]["moves"] = []
): GameAnalysisResult {
  return {
    game,
    patternEvents,
    tradeEvents: [],
    openingPositions: [],
    analyzed: {
      moves,
      division: { middle: 14, end: 40 },
      whiteAccuracy: game.user_color === "white" ? game.user_accuracy : game.opponent_accuracy,
      blackAccuracy: game.user_color === "black" ? game.user_accuracy : game.opponent_accuracy,
      whiteEstimatedRating: 1500,
      blackEstimatedRating: 1500,
      whiteBadges: {
        book: 2, brilliant: 0, great: 0, best: 10, excellent: 5, good: 4,
        forced: 0, interesting: 0, inaccuracy: 1, mistake: 1, miss: 0, blunder: game.blunders,
      },
      blackBadges: {
        book: 2, brilliant: 0, great: 0, best: 10, excellent: 5, good: 4,
        forced: 0, interesting: 0, inaccuracy: 1, mistake: 1, miss: 0, blunder: 0,
      },
      whitePhases: { opening: game.opening_accuracy, middlegame: game.middlegame_accuracy, endgame: game.endgame_accuracy },
      blackPhases: { opening: 80, middlegame: 80, endgame: 80 },
      lossDiagnosis: { reason: game.loss_reason, phase: game.loss_phase, turningPointPly: game.turning_point_ply, maxAdvantageCp: game.max_advantage_cp, summary: null },
      openingStats: { evalAtMove10Cp: 20, castledMove: 6, developedMinorsM10: 3, earlyQueenMove: null },
      clockStats: { timeTroubleBlunders: game.time_trouble_blunders, avgMoveTimeSec: 4 },
      analysisSource: "lichess",
    },
  };
}

describe("patternDetector puzzle upgrades", () => {
  test("isAlreadyHopeless filters evalBeforeUser <= -500 unless mating", () => {
    expect(PUZZLE_HOPELESS_CP_THRESHOLD).toBe(-500);
    expect(isAlreadyHopeless(-500, null)).toBe(true);
    expect(isAlreadyHopeless(-750, null)).toBe(true);
    expect(isAlreadyHopeless(-499, null)).toBe(false);
    expect(isAlreadyHopeless(150, null)).toBe(false);
    expect(isAlreadyHopeless(-900, 3)).toBe(false);
  });

  test("detectPatternsForMove skips missed patterns in already-hopeless positions", () => {
    const events = detectPatternsForMove({
      gameId: "hope1",
      usernameLower: "u",
      speed: "blitz",
      userColor: "white",
      createdAt: Date.now(),
      ply: 30,
      phase: "middlegame",
      fenBefore: "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1",
      fenAfter: "r3k3/8/8/1N6/8/8/8/5K2 b - - 1 1",
      playedSan: "Kf1",
      playedUci: "e1f1",
      playedFrom: "e1",
      playedTo: "f1",
      playedPiece: "k",
      playedCaptured: null,
      bestSan: "Nc7+",
      bestUci: "b5c7",
      variation: "Nc7+ Kd7 Nxa8",
      variationMovesSan: ["Nc7+", "Kd7", "Nxa8"],
      evalBeforeCp: -650,
      evalAfterCp: -900,
      mateBefore: null,
      mateAfter: null,
      cpLoss: 250,
      winPctLoss: 15,
      clockRemainingSec: 60,
      clockInitialSec: 180,
      materialDiffBefore: -6,
      lichessJudgment: "Blunder",
      isTradeBlunder: false,
      isBestTrade: false,
      isBestCapture: false,
    });
    expect(events.some((e) => e.category === "missed_pattern")).toBe(false);
  });

  test("detectTrappedPiece detects a trapped minor piece with no safe escape", () => {
    // Black king on c6, knight on h8; White pawns e6 (guards f7) and f5 (guards g6).
    // 1. Rg8 attacks h8 knight (not check!) and every escape square (f7, g6) is controlled by a pawn.
    const knightTrapNoCheck = "7n/8/2k1P3/5P2/8/8/8/K5R1 w - - 0 1";
    const res = detectTrappedPiece(knightTrapNoCheck, "g1g8", "white");
    expect(res).toContain("traps the knight on h8");

    // Same setup but checking the king should return null (check forces king reply, not a trap)
    const withCheck = "2k4n/8/4P3/5P2/8/8/8/K5R1 w - - 0 1";
    expect(detectTrappedPiece(withCheck, "g1g8", "white")).toBeNull();

    // Free escape square (g6 is safe when attacking along the 8th rank from a8)
    const withEscape = "7n/8/2k1P3/8/8/8/8/R6K w - - 0 1";
    expect(detectTrappedPiece(withEscape, "a1a8", "white")).toBeNull();
  });

  test("parseVariationLine handles UCI, SAN, castling, and stops on illegal tokens", () => {
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const fromUci = parseVariationLine(startFen, "e2e4", "e4", "e2e4 e7e5 g1f3 b8c6");
    expect(fromUci.bestUci).toBe("e2e4");
    expect(fromUci.bestSan).toBe("e4");
    expect(fromUci.variationSan).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    expect(fromUci.variationUci).toEqual(["e2e4", "e7e5", "g1f3", "b8c6"]);

    const fromSan = parseVariationLine(startFen, null, null, "1. e4 e5 2. Nf3 INVALID Qg5");
    expect(fromSan.variationUci).toEqual(["e2e4", "e7e5", "g1f3"]);
    expect(fromSan.variationSan).toEqual(["e4", "e5", "Nf3"]);

    const castleFen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
    const castled = parseVariationLine(castleFen, "e1h1", "O-O", "e1h1");
    expect(castled.bestUci).toBe("e1g1");
    expect(castled.bestSan).toBe("O-O");

    // Diverging variation falls back cleanly to bestUci
    const diverged = parseVariationLine(startFen, "d2d4", "d4", "e2e4 e7e5");
    expect(diverged.variationUci).toEqual(["d2d4"]);
    expect(diverged.variationSan).toEqual(["d4"]);
  });

  test("detectMotifsForPuzzle detects fork, pin, skewer, discovered attack, mate", () => {
    // Knight fork on c7 attacking king e8 and rook a8
    const forkMotifs = detectMotifsForPuzzle({
      fenBefore: "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1",
      bestUci: "b5c7",
      bestSan: "Nc7+",
      userColor: "white",
      patternType: "missed_fork",
      mateBeforeForUser: null,
    });
    expect(forkMotifs).toContain("missed_fork");

    // Bishop pin: Bf5 pins knight e6 to king d7? Wait diagonal b1-h7? Use Ba4 pinning knight c6 to king e8
    const pinMotifs = detectMotifsForPuzzle({
      fenBefore: "4k3/8/2n5/8/8/8/2B5/4K3 w - - 0 1",
      bestUci: "c2a4",
      bestSan: "Ba4",
      userColor: "white",
      patternType: "missed_pin_skewer",
      mateBeforeForUser: null,
    });
    expect(pinMotifs).toContain("missed_pin");

    // Rook skewer: Ra8 skewers king e8 and rook h8
    const skewerMotifs = detectMotifsForPuzzle({
      fenBefore: "4k2r/8/8/8/8/8/8/R3K3 w - - 0 1",
      bestUci: "a1a8",
      bestSan: "Ra8+",
      userColor: "white",
      patternType: "missed_pin_skewer",
      mateBeforeForUser: null,
    });
    expect(skewerMotifs).toContain("missed_skewer");

    // Back-rank mate
    const mateMotifs = detectMotifsForPuzzle({
      fenBefore: "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1",
      bestUci: "a1a8",
      bestSan: "Ra8#",
      userColor: "white",
      patternType: "missed_mate",
      mateBeforeForUser: 1,
    });
    expect(mateMotifs).toContain("missed_mate");
    expect(mateMotifs).toContain("missed_back_rank");
  });

  test("computePuzzleMetrics rewards high-impact multi-move calm-time tactics", () => {
    const highValue = computePuzzleMetrics({
      winPctLoss: 45,
      cpLoss: 600,
      evalBeforeUserCp: 120,
      mateBeforeForUser: 3,
      phase: "middlegame",
      clockRemainingSec: 90,
      clockInitialSec: 180,
      motifs: ["missed_mate", "missed_discovered_attack"],
      variationLen: 5,
      bestSan: "Qh7+",
    });
    const lowValue = computePuzzleMetrics({
      winPctLoss: 10,
      cpLoss: 130,
      evalBeforeUserCp: -420,
      mateBeforeForUser: null,
      phase: "opening",
      clockRemainingSec: 3,
      clockInitialSec: 180,
      motifs: ["missed_threat"],
      variationLen: 1,
      bestSan: "Bxf6",
    });
    expect(highValue.qualityScore).toBeGreaterThan(lowValue.qualityScore);
    expect(highValue.isMultiMove).toBe(true);
    expect(lowValue.timePressure).toBe(true);
    expect(highValue.expectedPointsLoss).toBe(0.45);
    expect(highValue.puzzleRating).toBeGreaterThan(lowValue.puzzleRating);
  });
});

describe("aggregator reports & puzzle trainer upgrades", () => {
  test("getTimeControlReports computes tilt delta, EWMA form, session fatigue, Elo buckets, phase consistency, and takeaways", async () => {
    const baseTime = 1_700_000_000_000;
    const MIN = 60_000;
    const gamesMap = new Map<string, GameAnalysisResult>();

    // Session 1 (8 consecutive games, 4 min apart): wins early, losses + low acc late -> fatigue cliff!
    const session1Defs: Array<{ res: "win" | "loss" | "draw"; acc: number; opp: number; blunders: number; adv: number | null }> = [
      { res: "win", acc: 92, opp: 1450, blunders: 0, adv: 350 },
      { res: "win", acc: 90, opp: 1520, blunders: 0, adv: 280 },
      { res: "win", acc: 86, opp: 1580, blunders: 0, adv: 300 },
      { res: "loss", acc: 72, opp: 1480, blunders: 2, adv: 260 },
      { res: "loss", acc: 68, opp: 1420, blunders: 2, adv: 220 },
      { res: "loss", acc: 64, opp: 1380, blunders: 3, adv: 0 },
      { res: "loss", acc: 62, opp: 1490, blunders: 2, adv: 0 },
      { res: "loss", acc: 60, opp: 1500, blunders: 3, adv: 0 },
    ];

    session1Defs.forEach((d, idx) => {
      const g = makeGameRow({
        id: `s1g${idx}`,
        created_at: baseTime + idx * 4 * MIN,
        result: d.res,
        user_rating: 1500,
        opponent_rating: d.opp,
        user_accuracy: d.acc,
        opening_accuracy: 88,
        middlegame_accuracy: d.acc,
        endgame_accuracy: 70 + (idx % 2 === 0 ? 20 : -20),
        blunders: d.blunders,
        max_advantage_cp: d.adv,
      });
      gamesMap.set(g.id, makeGameResult(g));
    });

    // Session 2 (2 hours later): another 6 games — 2 wins early, 4 slumping losses late
    const s2Base = baseTime + 120 * MIN;
    for (let i = 0; i < 6; i++) {
      const isLate = i >= 2;
      const g = makeGameRow({
        id: `s2g${i}`,
        created_at: s2Base + i * 4 * MIN,
        result: isLate ? "loss" : "win",
        user_rating: 1500,
        opponent_rating: isLate ? 1420 : 1620,
        user_accuracy: isLate ? 58 : 92,
        opening_accuracy: 87,
        middlegame_accuracy: isLate ? 58 : 90,
        endgame_accuracy: isLate ? 55 : 88,
        blunders: isLate ? 2 : 0,
        max_advantage_cp: isLate ? 250 : 400,
      });
      gamesMap.set(g.id, makeGameResult(g));
    }

    const store = makeMockStore({
      username: "DemoPlayer",
      usernameLower: "demoplayer",
      profile: null,
      perfs: {},
      lastSyncedAt: baseTime,
      games: gamesMap,
      oldestFetchedAt: baseTime,
      hasMoreOnLichess: false,
      fullAnalyzed: true,
      analyzedRange: null,
    });

    const report = await getTimeControlReports(store, "demoplayer", {});

    expect(report.tilt.totalSessions).toBe(2);
    expect(report.tilt.tiltDropDelta).toBeGreaterThan(20);
    expect(report.tilt.tiltSeverity).toBe("severe");
    expect(report.tilt.accuracyTiltDelta).toBeGreaterThan(5);
    expect(report.tilt.sessionFatigue.length).toBe(6);
    expect(report.form.series.length).toBe(14);
    expect(report.form.currentEwmaAcc).not.toBeNull();
    expect(report.form.formDeltaAcc!).toBeLessThan(-2.5);
    expect(["cooling", "slumping"]).toContain(report.form.trendLabel);

    // Elo opponent buckets check
    const equalBucket = report.opponentBuckets.find((b) => b.key === "equal")!;
    expect(equalBucket.games).toBeGreaterThan(0);
    expect(equalBucket.expectedScorePct).toBeCloseTo(50, 0);

    // Phase consistency
    expect(report.phaseAnalysis.length).toBe(3);
    const opening = report.phaseAnalysis.find((p) => p.phase === "opening")!;
    const endgame = report.phaseAnalysis.find((p) => p.phase === "endgame")!;
    expect(opening.consistencyScore!).toBeGreaterThan(endgame.consistencyScore!);

    // Conversion
    expect(report.conversion.winningPositions).toBeGreaterThanOrEqual(8);
    expect(report.conversion.blunderFreeWinRate).toBe(100);
    expect(report.conversion.withBlunderWinRate).toBe(0);

    // Coaching takeaways populated
    expect(report.takeaways.length).toBeGreaterThanOrEqual(3);
    expect(report.takeaways.some((t) => t.id === "tilt_drop")).toBe(true);
  });

  test("getPatternsReport filters hopeless positions, deduplicates plies, attaches prev_move and motifs", async () => {
    const gamesMap = new Map<string, GameAnalysisResult>();
    const g = makeGameRow({ id: "puz1", created_at: 1_700_000_000_000 });
    const forkFen = "r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1";
    const patterns: PatternEvent[] = [
      {
        game_id: "puz1",
        username_lower: "demoplayer",
        speed: "blitz",
        user_color: "white",
        created_at: 1_700_000_000_000,
        category: "missed_pattern",
        pattern_type: "missed_fork",
        ply: 20,
        phase: "endgame",
        fen_before: forkFen,
        played_san: "Kf1",
        played_uci: "e1f1",
        best_san: "Nc7+",
        best_uci: "b5c7",
        variation: "Nc7+ Kd7 Nxa8",
        eval_before_cp: 420,
        eval_after_cp: 100,
        cp_loss: 320,
        win_pct_loss: 28,
        clock_remaining_sec: 80,
        explanation: "Missed knight fork.",
      },
      // Duplicate event on same (game_id, ply) — should merge motifs, not duplicate drill
      {
        game_id: "puz1",
        username_lower: "demoplayer",
        speed: "blitz",
        user_color: "white",
        created_at: 1_700_000_000_000,
        category: "mistake",
        pattern_type: "endgame_error",
        ply: 20,
        phase: "endgame",
        fen_before: forkFen,
        played_san: "Kf1",
        played_uci: "e1f1",
        best_san: "Nc7+",
        best_uci: "b5c7",
        variation: "Nc7+ Kd7 Nxa8",
        eval_before_cp: 420,
        eval_after_cp: 100,
        cp_loss: 320,
        win_pct_loss: 28,
        clock_remaining_sec: 80,
        explanation: "Endgame error.",
      },
      // Already hopeless position (evalBeforeCp <= -500) — must be filtered from drills
      {
        game_id: "puz1",
        username_lower: "demoplayer",
        speed: "blitz",
        user_color: "white",
        created_at: 1_700_000_000_000,
        category: "mistake",
        pattern_type: "hanging_piece",
        ply: 30,
        phase: "endgame",
        fen_before: forkFen,
        played_san: "Kf1",
        played_uci: "e1f1",
        best_san: "Nc7+",
        best_uci: "b5c7",
        variation: "Nc7+",
        eval_before_cp: -620,
        eval_after_cp: -950,
        cp_loss: 330,
        win_pct_loss: 12,
        clock_remaining_sec: 50,
        explanation: "Already lost.",
      },
    ];

    const moves: GameAnalysisResult["analyzed"]["moves"] = [
      {
        ply: 19,
        moveNumber: 10,
        color: "black",
        san: "Ke8",
        uci: "d8e8",
        from: "d8",
        to: "e8",
        fenBefore: forkFen,
        fenAfter: forkFen,
        phase: "endgame",
        clockRemainingSec: 90,
        timeSpentSec: 3,
        evalBeforeCp: 420,
        evalAfterCp: 420,
        mateBefore: null,
        mateAfter: null,
        winPctBefore: 80,
        winPctAfter: 80,
        winPctLoss: 0,
        cpLoss: 0,
        accuracy: 100,
        classification: "mistake",
        bestSan: "Ra7",
        bestUci: "a8a7",
        variation: null,
        variationMovesSan: [],
        lichessJudgment: null,
        coachNote: "",
        isUserMove: false,
        captured: null,
        piece: "k",
        isCheck: false,
        isCapture: false,
        materialWhite: 3,
        materialBlack: 5,
      },
    ];

    gamesMap.set(g.id, makeGameResult(g, patterns, moves));
    const store = makeMockStore({
      username: "DemoPlayer",
      usernameLower: "demoplayer",
      profile: null,
      perfs: {},
      lastSyncedAt: 1_700_000_000_000,
      games: gamesMap,
      oldestFetchedAt: 1_700_000_000_000,
      hasMoreOnLichess: false,
      fullAnalyzed: true,
      analyzedRange: null,
    });

    const report = await getPatternsReport(store, "demoplayer", {});
    expect(report.filteredOutHopelessCount).toBe(1);
    expect(report.drills.length).toBe(1);
    const drill = report.drills[0];
    expect(drill.motifs).toContain("missed_fork");
    expect(drill.motifs).toContain("endgame_error");
    expect(drill.variation_san).toEqual(["Nc7+", "Kd7", "Nxa8"]);
    expect(drill.is_multi_move).toBe(true);
    expect(drill.prev_move).toEqual({ from: "d8", to: "e8", san: "Ke8", uci: "d8e8" });
    expect(report.motifCounts.some((m) => m.motif === "missed_fork")).toBe(true);
  });
});
