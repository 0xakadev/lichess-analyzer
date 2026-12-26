import { describe, expect, test } from "bun:test";
import { resolvePlyFromChartState } from "./EvalGraph";

const SAMPLE_DATA = [
  { ply: 0 },
  { ply: 1 },
  { ply: 2 },
  { ply: 3 },
  { ply: 10 },
];

describe("resolvePlyFromChartState", () => {
  test("handles Recharts v3 string activeTooltipIndex", () => {
    expect(resolvePlyFromChartState({ activeTooltipIndex: "3" }, SAMPLE_DATA)).toBe(3);
    expect(resolvePlyFromChartState({ activeTooltipIndex: "4" }, SAMPLE_DATA)).toBe(10);
  });

  test("handles numeric activeTooltipIndex", () => {
    expect(resolvePlyFromChartState({ activeTooltipIndex: 2 }, SAMPLE_DATA)).toBe(2);
    expect(resolvePlyFromChartState({ activeTooltipIndex: 0 }, SAMPLE_DATA)).toBe(0);
  });

  test("falls back to activeIndex (string or number)", () => {
    expect(resolvePlyFromChartState({ activeIndex: "1" }, SAMPLE_DATA)).toBe(1);
    expect(resolvePlyFromChartState({ activeIndex: 4 }, SAMPLE_DATA)).toBe(10);
  });

  test("falls back to activeLabel matching ply when index is missing", () => {
    expect(resolvePlyFromChartState({ activeLabel: "10" }, SAMPLE_DATA)).toBe(10);
    expect(resolvePlyFromChartState({ activeLabel: 2 }, SAMPLE_DATA)).toBe(2);
  });

  test("returns null for invalid, empty, or out-of-range states", () => {
    expect(resolvePlyFromChartState(null, SAMPLE_DATA)).toBeNull();
    expect(resolvePlyFromChartState({}, SAMPLE_DATA)).toBeNull();
    expect(resolvePlyFromChartState({ activeTooltipIndex: "" }, SAMPLE_DATA)).toBeNull();
    expect(resolvePlyFromChartState({ activeTooltipIndex: "99" }, SAMPLE_DATA)).toBeNull();
    expect(resolvePlyFromChartState({ activeTooltipIndex: -1 }, SAMPLE_DATA)).toBeNull();
    expect(resolvePlyFromChartState({ activeLabel: "999" }, SAMPLE_DATA)).toBeNull();
    expect(resolvePlyFromChartState({ activeTooltipIndex: "0" }, [])).toBeNull();
  });
});
