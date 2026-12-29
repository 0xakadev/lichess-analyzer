import { describe, expect, test } from "bun:test";
import {
  CAPS2_ASYM,
  CAPS2_B,
  CAPS2_GAMMA,
  CAPS2_K0,
  CAPS2_K1,
  caps2LogisticK,
  computeCaps2Accuracy,
  moveAccuracyCaps2,
  winPctFromEval,
} from "./caps2";

describe("frontend CAPS2 v6 (V2_R) parity", () => {
  test("matches exact calibrated backend V2_R constants", () => {
    expect(CAPS2_K0).toBe(0.002871);
    expect(CAPS2_K1).toBe(0.000371);
    expect(CAPS2_B).toBe(0.042581);
    expect(CAPS2_GAMMA).toBe(1.612826);
    expect(CAPS2_ASYM).toBe(0.311255);
  });

  test("caps2LogisticK scales with avgRating and falls back to CAPS2_K0", () => {
    expect(caps2LogisticK(null)).toBe(CAPS2_K0);
    expect(caps2LogisticK(undefined)).toBe(CAPS2_K0);
    expect(caps2LogisticK(1500)).toBeCloseTo(CAPS2_K0, 9);
    expect(caps2LogisticK(500)).toBeLessThan(caps2LogisticK(1500));
    expect(caps2LogisticK(2500)).toBeGreaterThan(caps2LogisticK(1500));
    expect(caps2LogisticK(-10000)).toBe(0.0005);
    expect(caps2LogisticK(50000)).toBe(0.015);
  });

  test("winPctFromEval clamps cp to ±1500 and handles mates", () => {
    expect(winPctFromEval(0, null)).toBeCloseTo(50, 5);
    expect(winPctFromEval(3000, null)).toBeCloseTo(winPctFromEval(1500, null), 6);
    expect(winPctFromEval(-3000, null)).toBeCloseTo(winPctFromEval(-1500, null), 6);
    expect(winPctFromEval(null, 2)).toBe(100);
    expect(winPctFromEval(null, -2)).toBe(0);
    expect(winPctFromEval(null, 0)).toBe(50);
  });

  test("moveAccuracyCaps2 applies position-state asymmetry and exact boundary clamps", () => {
    expect(moveAccuracyCaps2(0, 50)).toBe(100);
    expect(moveAccuracyCaps2(100, 50)).toBe(0);
    expect(moveAccuracyCaps2(10, 80)).toBeLessThan(moveAccuracyCaps2(10, 50));
    expect(moveAccuracyCaps2(10, 50)).toBeLessThan(moveAccuracyCaps2(10, 20));
  });

  test("computeCaps2Accuracy uses exact sqrt power mean (p = 0.5, floor = 0)", () => {
    expect(computeCaps2Accuracy([])).toBeNull();
    expect(computeCaps2Accuracy([100, 100])).toBe(100);
    expect(computeCaps2Accuracy([100, 100, 100, 100, 0])).toBe(64);
  });
});
