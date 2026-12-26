import { describe, expect, test } from "bun:test";
import {
  BADGE_CONFIG,
  SPECIAL_BADGE_CONFIG,
  formatClock,
  formatEvalScore,
  formatTimeControl,
  parseUsernameInput,
  playTimeHours,
  speedLabel,
  statusLabel,
} from "./format";
import type { MoveClassification, SpecialBadgeType } from "./types";

describe("format helpers", () => {
  test("formatEvalScore handles centipawns, mate, zero, and nulls", () => {
    expect(formatEvalScore(150, null)).toBe("+1.5");
    expect(formatEvalScore(-85, null)).toBe("-0.8");
    expect(formatEvalScore(3, null)).toBe("0.0");
    expect(formatEvalScore(-4, null)).toBe("0.0");
    expect(formatEvalScore(null, 3)).toBe("M3");
    expect(formatEvalScore(200, -2)).toBe("-M2");
    expect(formatEvalScore(null, null)).toBe("—");
    expect(formatEvalScore(undefined, undefined)).toBe("—");
  });

  test("formatClock formats sub-10s tenths, minutes, hours, and clamps negative", () => {
    expect(formatClock(null)).toBe("—");
    expect(formatClock(NaN)).toBe("—");
    expect(formatClock(-5)).toBe("0:00.0");
    expect(formatClock(4.3)).toBe("0:04.3");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(180)).toBe("3:00");
    expect(formatClock(3665)).toBe("1:01:05");
  });

  test("formatTimeControl handles sub-minute bullet presets without rounding to 1+0 or 0+0", () => {
    expect(formatTimeControl(15, 0)).toBe("¼+0");
    expect(formatTimeControl(30, 0)).toBe("½+0");
    expect(formatTimeControl(45, 1)).toBe("¾+1");
    expect(formatTimeControl(20, 1)).toBe("20s+1");
    expect(formatTimeControl(60, 0)).toBe("1+0");
    expect(formatTimeControl(180, 2)).toBe("3+2");
    expect(formatTimeControl(600, 0)).toBe("10+0");
    expect(formatTimeControl(null, 0)).toBe("—");
  });

  test("parseUsernameInput extracts username from URLs, @handles, and raw strings", () => {
    expect(parseUsernameInput("https://lichess.org/@/ChessPlayer1")).toBe("ChessPlayer1");
    expect(parseUsernameInput("https://lichess.org/@/ChessPlayer1/all")).toBe("ChessPlayer1");
    expect(parseUsernameInput("http://lichess.org/@/DrNykterstein?perf=blitz")).toBe("DrNykterstein");
    expect(parseUsernameInput("@ChessPlayer1")).toBe("ChessPlayer1");
    expect(parseUsernameInput("  ChessPlayer1  ")).toBe("ChessPlayer1");
    expect(parseUsernameInput("ChessPlayer1/perf/bullet")).toBe("ChessPlayer1");
    expect(parseUsernameInput("   ")).toBe("");
  });

  test("speedLabel, statusLabel, playTimeHours, and BADGE_CONFIG cover all classifications", () => {
    expect(speedLabel("ultraBullet")).toBe("UltraBullet");
    expect(speedLabel("blitz")).toBe("Blitz");
    expect(statusLabel("outoftime")).toBe("Flagged (Time)");
    expect(statusLabel("mate")).toBe("Checkmate");
    expect(playTimeHours(0)).toBe("0h");
    expect(playTimeHours(5400)).toBe("1h 30m");
    expect(playTimeHours(90000)).toBe("1d 1h");

    const allBadges: MoveClassification[] = [
      "brilliant",
      "great",
      "best",
      "excellent",
      "good",
      "forced",
      "interesting",
      "book",
      "inaccuracy",
      "mistake",
      "miss",
      "blunder",
    ];
    for (const cls of allBadges) {
      expect(BADGE_CONFIG[cls]).toBeDefined();
      expect(BADGE_CONFIG[cls].label.length).toBeGreaterThan(0);
      expect(BADGE_CONFIG[cls].symbol.length).toBeGreaterThan(0);
    }

    const allSpecial: SpecialBadgeType[] = [
      "critical",
      "free_piece",
      "fork",
      "winner",
      "checkmate_dark",
      "checkmate_light",
      "draw_dark",
      "draw_light",
      "resign_dark",
      "resign_light",
      "timeout_dark",
      "timeout_light",
    ];
    for (const sp of allSpecial) {
      expect(SPECIAL_BADGE_CONFIG[sp]).toBeDefined();
      expect(SPECIAL_BADGE_CONFIG[sp].label.length).toBeGreaterThan(0);
      expect(SPECIAL_BADGE_CONFIG[sp].symbol.length).toBeGreaterThan(0);
    }
  });
});
