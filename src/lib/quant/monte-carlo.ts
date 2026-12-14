import type { MonteCarloResult, ValuationAssumptions } from "@/lib/domain/schemas";
import { type CompanyValuationBaseline, computeWacc, runValuationCore } from "./valuation-router";

/** Fast deterministic Mulberry32 PRNG so 10,000 Monte Carlo paths are reproducible and jitter-free. */
function mulberry32(seed: number) {
  let a = seed | 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalSample(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Executes a 10,000-trial probabilistic valuation using Float64Array buffers in ~3–5ms.
 * Perturbs growthStart, targetMargin, WACC, and terminalGrowth around base assumptions.
 */
export function runMonteCarloValuation(
  base: CompanyValuationBaseline,
  assumptions: ValuationAssumptions,
  trials = 10000,
  seed = 42
): MonteCarloResult {
  const rand = mulberry32(seed);
  const results = new Float64Array(trials);
  const { wacc: baseWacc } = computeWacc(assumptions, base.marketCapReporting, base.debtReporting);

  const growthStd = Math.max(0.03, Math.abs(assumptions.growthStart) * 0.3);
  const marginStd = Math.max(0.025, Math.abs(assumptions.targetMargin) * 0.2);
  const waccStd = 0.0085; // 85 bps WACC uncertainty
  const tgStd = 0.004; // 40 bps terminal growth uncertainty

  let validCount = 0;
  let sum = 0;
  let abovePrice = 0;
  let upside15 = 0;

  // Fast inline loop for revenue-driven models to keep 10,000 runs under 4ms
  const isExcessReturn = (assumptions.modelType ?? base.recommendedModel) === "excess_return";

  for (let t = 0; t < trials; t++) {
    const g1 = clamp(assumptions.growthStart + normalSample(rand) * growthStd, -0.35, 0.85);
    const gEnd = clamp(assumptions.growthEnd + normalSample(rand) * (growthStd * 0.35), -0.05, 0.2);
    const margin = clamp(assumptions.targetMargin + normalSample(rand) * marginStd, -0.15, 0.65);
    const wacc = clamp(baseWacc + normalSample(rand) * waccStd, 0.035, 0.25);
    const tg = clamp(assumptions.terminalGrowth + normalSample(rand) * tgStd, 0.0, Math.min(0.055, wacc - 0.01));

    let iv = 0;
    if (isExcessReturn) {
      iv = runValuationCore(
        base,
        { ...assumptions, growthStart: g1, growthEnd: gEnd, targetMargin: margin, terminalGrowth: tg },
        { waccOverride: wacc, skipReverseDcf: true }
      ).intrinsicValuePerShare;
    } else {
      // Ultra-fast unrolled 5-10yr FCFF path matching runValuationCore mid-year convention
      const n = assumptions.years || 5;
      const baseRev = base.revenueReporting ?? 0;
      const startM =
        base.avgFcffMargin3Y != null ? base.avgFcffMargin3Y : margin;
      let rev = baseRev;
      let pvExplicit = 0;
      let lastCf = 0;
      for (let i = 0; i < n; i++) {
        const gi = n > 1 ? g1 + ((gEnd - g1) * i) / (n - 1) : gEnd;
        const mi = startM + ((margin - startM) * (i + 1)) / n;
        const sbcDrag = assumptions.subtractSbc ? base.sbcToRevenue * Math.max(0.4, 1 - i * 0.08) : 0;
        rev *= 1 + gi;
        lastCf = rev * (mi - sbcDrag);
        pvExplicit += lastCf / Math.pow(1 + wacc, i + 0.5);
      }
      const tv = (lastCf * (1 + tg)) / (wacc - tg);
      const pvTv = tv / Math.pow(1 + wacc, n - 0.5);
      const eqReporting = pvExplicit + pvTv - base.netDebtReporting;
      const eqTrading = eqReporting * base.fxRateReportingToTrading;
      iv = eqTrading / base.tradedShares;
    }

    if (Number.isFinite(iv) && iv > 0) {
      results[validCount++] = iv;
      sum += iv;
      if (iv > base.priceTrading) abovePrice++;
      if (iv > base.priceTrading * 1.15) upside15++;
    }
  }

  if (validCount === 0) {
    return {
      trials,
      mean: 0,
      stdDev: 0,
      p10: 0,
      p25: 0,
      p50: 0,
      p75: 0,
      p90: 0,
      probabilityUpside15Pct: 0,
      probabilityAboveCurrentPrice: 0,
      histogram: [],
    };
  }

  const validSlice = results.subarray(0, validCount);
  validSlice.sort();

  const mean = sum / validCount;
  let sqDiff = 0;
  for (let i = 0; i < validCount; i++) {
    const d = validSlice[i] - mean;
    sqDiff += d * d;
  }
  const stdDev = Math.sqrt(sqDiff / Math.max(validCount - 1, 1));

  const pct = (p: number) => validSlice[Math.min(validCount - 1, Math.floor(validCount * p))];
  const p10 = pct(0.1);
  const p25 = pct(0.25);
  const p50 = pct(0.5);
  const p75 = pct(0.75);
  const p90 = pct(0.9);

  // Build 22 clean histogram buckets between P2 and P98 to avoid extreme tail squashing
  const lowBound = pct(0.02);
  const highBound = Math.max(pct(0.98), lowBound + 1);
  const numBins = 22;
  const binWidth = (highBound - lowBound) / numBins;
  const counts = new Array<number>(numBins).fill(0);

  for (let i = 0; i < validCount; i++) {
    const v = validSlice[i];
    if (v < lowBound || v > highBound) continue;
    const idx = Math.min(numBins - 1, Math.floor((v - lowBound) / binWidth));
    counts[idx]++;
  }

  const histogram = counts.map((count, i) => ({
    binStart: Number((lowBound + i * binWidth).toFixed(2)),
    binEnd: Number((lowBound + (i + 1) * binWidth).toFixed(2)),
    count,
  }));

  return {
    trials: validCount,
    mean,
    stdDev,
    p10,
    p25,
    p50,
    p75,
    p90,
    probabilityUpside15Pct: upside15 / validCount,
    probabilityAboveCurrentPrice: abovePrice / validCount,
    histogram,
  };
}
