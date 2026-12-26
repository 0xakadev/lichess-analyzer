import { describe, expect, test } from "bun:test";
import { classifyMoveSound, playChessSound, playMoveAudio, shouldPlayBrilliantChime } from "./chessAudio";

describe("chessAudio", () => {
  test("classifies regular moves", () => {
    expect(classifyMoveSound({ san: "e4" })).toBe("move");
    expect(classifyMoveSound({ san: "Nf3" })).toBe("move");
    expect(classifyMoveSound({})).toBe("move");
  });

  test("classifies captures", () => {
    expect(classifyMoveSound({ san: "exd5" })).toBe("capture");
    expect(classifyMoveSound({ san: "Nxf7" })).toBe("capture");
    expect(classifyMoveSound({ isCapture: true, san: "d5" })).toBe("capture");
  });

  test("classifies castling", () => {
    expect(classifyMoveSound({ san: "O-O" })).toBe("castle");
    expect(classifyMoveSound({ san: "O-O-O" })).toBe("castle");
    expect(classifyMoveSound({ san: "0-0" })).toBe("castle");
    expect(classifyMoveSound({ isCastle: true })).toBe("castle");
  });

  test("classifies promotions", () => {
    expect(classifyMoveSound({ san: "e8=Q" })).toBe("promote");
    expect(classifyMoveSound({ san: "axb8=N" })).toBe("promote");
    expect(classifyMoveSound({ isPromotion: true })).toBe("promote");
  });

  test("classifies checks with priority over capture, castle, and promotion", () => {
    expect(classifyMoveSound({ san: "Qh5+" })).toBe("check");
    expect(classifyMoveSound({ san: "Bxf7+" })).toBe("check");
    expect(classifyMoveSound({ san: "O-O+" })).toBe("check");
    expect(classifyMoveSound({ san: "exd8=Q+" })).toBe("check");
    expect(classifyMoveSound({ isCheck: true, isCapture: true })).toBe("check");
  });

  test("classifies checkmate and draw with highest priority", () => {
    expect(classifyMoveSound({ san: "Qxf7#" })).toBe("checkmate");
    expect(classifyMoveSound({ san: "e8=Q#" })).toBe("checkmate");
    expect(classifyMoveSound({ isCheckmate: true, isCheck: true, isCapture: true })).toBe("checkmate");
    expect(classifyMoveSound({ isDraw: true, san: "Kd7" })).toBe("gameDraw");
  });

  test("detects brilliant chime eligibility", () => {
    expect(shouldPlayBrilliantChime("brilliant")).toBe(true);
    expect(shouldPlayBrilliantChime("great")).toBe(false);
    expect(shouldPlayBrilliantChime("best")).toBe(false);
    expect(shouldPlayBrilliantChime(null)).toBe(false);
  });

  test("no-ops safely in SSR / non-browser environments", () => {
    expect(() => playChessSound("move")).not.toThrow();
    expect(() => playChessSound("checkmate", { enabled: true, volume: 1 })).not.toThrow();
    expect(() => playChessSound("capture", { enabled: false, volume: 0.7 })).not.toThrow();
    expect(() => playChessSound("wrong", { enabled: true, volume: 0 })).not.toThrow();
    expect(() => playMoveAudio({ san: "Qxf7#", classification: "brilliant" })).not.toThrow();
    expect(() => playMoveAudio({ san: "Nxf7", classification: "brilliant" })).not.toThrow();
  });
});
