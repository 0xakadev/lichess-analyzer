const MAX_CP = 1500;

/**
 * Calibrated CAPS2 v6 (V2_R_asym_elok_sqrt_mean) parameters fitted across
 * 444 pure 2023–2026 Chess.com reviewed games (888 player-sides, Elo 100–3428).
 */
export const CAPS2_K0 = 0.002871;
export const CAPS2_K1 = 0.000371;
export const CAPS2_B = 0.042581;
export const CAPS2_GAMMA = 1.612826;
export const CAPS2_ASYM = 0.311255;

export function caps2LogisticK(avgRating?: number | null): number {
  if (typeof avgRating !== "number" || !Number.isFinite(avgRating)) {
    return CAPS2_K0;
  }
  const raw = CAPS2_K0 + (CAPS2_K1 * (avgRating - 1500)) / 1000;
  return Math.max(0.0005, Math.min(0.015, raw));
}

export function winPctFromEval(
  cp: number | null,
  mate: number | null,
  avgRating?: number | null
): number {
  if (typeof mate === "number") {
    if (mate > 0) return 100;
    if (mate < 0) return 0;
    return 50;
  }
  const clamped = Math.max(-MAX_CP, Math.min(MAX_CP, cp ?? 0));
  const k = caps2LogisticK(avgRating);
  return 50 + 50 * (2 / (1 + Math.exp(-k * clamped)) - 1);
}

export function moveAccuracyCaps2(winPctLoss: number, winPctBefore = 50): number {
  const loss = Math.max(0, winPctLoss);
  if (loss === 0) return 100;
  const scale = Math.max(0.1, Math.min(3.0, 1 + (CAPS2_ASYM * (winPctBefore - 50)) / 50));
  const raw = 100 * Math.exp(-CAPS2_B * scale * Math.pow(loss, CAPS2_GAMMA));
  if (raw < 1e-4) return 0;
  return Math.max(0, Math.min(100, raw));
}

export function computeCaps2Accuracy(moveAccuracies: number[]): number | null {
  if (moveAccuracies.length === 0) return null;
  let sqrtSum = 0;
  for (let i = 0; i < moveAccuracies.length; i++) {
    sqrtSum += Math.sqrt(Math.max(0, Math.min(100, moveAccuracies[i])));
  }
  const meanSqrt = sqrtSum / moveAccuracies.length;
  const score = meanSqrt * meanSqrt;
  return Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
}
