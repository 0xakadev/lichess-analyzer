import { describe, expect, test } from "bun:test";
import {
  createTree,
  deleteBranch,
  exportPgn,
  flipFenTurnForThreat,
  formatPvWithMoveNumbers,
  getEndNodeId,
  getMainChildId,
  getMaterialSummary,
  getParentId,
  loadFen,
  loadPgn,
  playMove,
  playUciSequence,
  promoteVariation,
  START_FEN,
} from "./moveTree";

describe("moveTree", () => {
  test("plays mainline moves, deduplicates identical branches, and creates sidelines", () => {
    let t = createTree(START_FEN);
    const r1 = playMove(t, t.rootId, "e4")!;
    t = r1.tree;
    const e4Id = r1.nodeId;

    const r2 = playMove(t, e4Id, "e5")!;
    t = r2.tree;
    const e5Id = r2.nodeId;

    // Playing e5 again from e4 must reuse the existing node (no duplicate branch)
    const r2Dup = playMove(t, e4Id, { from: "e7", to: "e5" })!;
    expect(r2Dup.nodeId).toBe(e5Id);
    expect(r2Dup.tree.nodes[e4Id].children).toHaveLength(1);

    // Playing c5 from e4 creates a sideline
    const rSic = playMove(t, e4Id, "c5")!;
    t = rSic.tree;
    const c5Id = rSic.nodeId;
    expect(t.nodes[e4Id].children).toEqual([e5Id, c5Id]);
    expect(getMainChildId(t, e4Id)).toBe(e5Id);
    expect(getParentId(t, c5Id)).toBe(e4Id);

    // Promote sideline to mainline
    const promoted = promoteVariation(t, c5Id);
    expect(promoted.nodes[e4Id].children).toEqual([c5Id, e5Id]);
    expect(getEndNodeId(promoted, promoted.rootId)).toBe(c5Id);

    // Export PGN preserves variation
    const pgn = exportPgn(promoted);
    expect(pgn).toContain("1. e4 c5");
    expect(pgn).toContain("(1... e5)");

    // Delete sideline returns parent cleanly
    const deleted = deleteBranch(promoted, e5Id);
    expect(deleted.nextActiveId).toBe(e4Id);
    expect(deleted.tree.nodes[e5Id]).toBeUndefined();
    expect(deleted.tree.nodes[e4Id].children).toEqual([c5Id]);
  });

  test("playUciSequence plays a multi-move engine line onto the tree", () => {
    const t = createTree(START_FEN);
    const res = playUciSequence(t, t.rootId, ["e2e4", "e7e5", "g1f3", "b8c6"]);
    expect(res.tree.nodes[res.nodeId].san).toBe("Nc6");
    expect(res.tree.nodes[res.nodeId].moveNumber).toBe(2);
    expect(res.tree.nodes[res.nodeId].color).toBe("black");
  });

  test("validates FEN and PGN import/export including custom FEN headers", () => {
    expect(loadFen("not-a-fen").ok).toBe(false);
    const okFen = loadFen("8/5pk1/6p1/3P4/8/5K2/6PP/8 w - - 0 1");
    expect(okFen.ok).toBe(true);

    const parsed = loadPgn("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.tree.nodes[parsed.lastNodeId].san).toBe("a6");
      expect(exportPgn(parsed.tree)).toBe("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");
    }

    const customFenPgn = `[SetUp "1"]\n[FEN "8/5pk1/6p1/3P4/8/5K2/6PP/8 w - - 0 1"]\n\n1. d6 Kf6`;
    const parsedCustom = loadPgn(customFenPgn);
    expect(parsedCustom.ok).toBe(true);
    if (parsedCustom.ok) {
      expect(parsedCustom.tree.nodes[parsedCustom.lastNodeId].san).toBe("Kf6");
      expect(exportPgn(parsedCustom.tree)).toContain(`[FEN "8/5pk1/6p1/3P4/8/5K2/6PP/8 w - - 0 1"]`);
    }
  });

  test("flipFenTurnForThreat flips legal positions and returns null when in check", () => {
    const afterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
    const flipped = flipFenTurnForThreat(afterE4);
    expect(flipped).toBe("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1");

    // Black king is in check from White queen on h5
    const inCheckFen = "rnbqkbnr/ppppp2p/5p2/6pQ/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 3";
    expect(flipFenTurnForThreat(inCheckFen)).toBeNull();
  });

  test("computes material summary and numbered PV tokens", () => {
    const summary = getMaterialSummary("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(summary.whiteDiff).toBe(9);
    expect(summary.blackDiff).toBe(0);
    expect(summary.capturedByWhite).toContain("♛");

    const tokens = formatPvWithMoveNumbers(
      "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      ["c5", "Nf3", "d6"]
    );
    expect(tokens.map((t) => t.label)).toEqual(["1... c5", "2. Nf3", "d6"]);
  });
});
