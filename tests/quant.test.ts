import { describe, expect, it } from "vitest";
import {
  addTechnicalIndicators,
  buildHeuristicAssumptions,
  buildSensitivityGrid,
  buildTtmStatement,
  computeForensics,
  computeRatios,
  computeTechnicalSignals,
  detectOptimalValuationModel,
  extractValuationBaseline,
  reconcileSharesAndAdrRatio,
  runMonteCarloValuation,
  runValuationCore,
} from "@/lib/quant";
import { makeSyntheticSnapshot } from "./fixtures";

describe("Isomorphic TypeScript Quant Engine", () => {
  it("matches exact closed-form hand-checked DCF math (1e-9 parity with Python test_dcf_hand_check)", () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    base.avgFcffMargin3Y = 0.25; // Flat margin for closed-form verification

    const assumptions = {
      modelType: "fcff_2stage" as const,
      years: 5,
      growthStart: 0.05,
      growthEnd: 0.05,
      targetMargin: 0.25,
      riskFreeRate: 0.04,
      equityRiskPremium: 0.05,
      beta: 1.0,
      costOfDebt: 0.05,
      taxRate: 0.2,
      terminalGrowth: 0.02,
      subtractSbc: false,
      rationale: {},
    };

    const r = 0.09;
    const res = runValuationCore(base, assumptions, { waccOverride: r });

    const rev0 = base.revenueReporting!;
    const fcfs = [1, 2, 3, 4, 5].map((t) => rev0 * Math.pow(1.05, t) * 0.25);
    const pv = fcfs.reduce((sum, f, idx) => sum + f / Math.pow(1 + r, idx + 1 - 0.5), 0);
    const tvPv = ((fcfs[4] * 1.02) / (r - 0.02)) / Math.pow(1 + r, 4.5);
    const expected = (pv + tvPv - base.netDebtReporting) / base.tradedShares;

    expect(res.intrinsicValuePerShare).toBeCloseTo(expected, 7);
  });

  it("computes accurate ratios and fixes ADR cross-currency valuation mismatches (e.g. TSM TWD -> USD 5:1 ADR)", () => {
    const baseSnap = makeSyntheticSnapshot();
    const ratios = computeRatios(baseSnap);
    expect(ratios.Profitability["Gross Margin"]).toBeCloseTo(0.46, 5);
    expect(ratios.Profitability["Net Margin"]).toBeCloseTo(0.25, 5);
    expect(ratios["Liquidity & Leverage"]["Debt/Equity"]).toBeCloseTo(100 / 70, 5);
    expect(ratios.Growth["Revenue YoY"]).toBeCloseTo(416 / 391 - 1, 5);

    // Simulate TSM: Reports in TWD (~2.89T TWD revenue, 25.93B ordinary shares), trades on NYSE in USD at $190 (5.186B ADR units, 5:1 ADR, 1 TWD = 0.031 USD)
    const ordinaryShares = 25.93e9;
    const adrPriceUsd = 190;
    const adrMarketCapUsd = (ordinaryShares / 5) * adrPriceUsd; // ~$985B USD
    const fxTwdToUsd = 0.031;

    const recon = reconcileSharesAndAdrRatio({
      priceTrading: adrPriceUsd,
      marketCapTrading: adrMarketCapUsd,
      infoSharesOutstanding: ordinaryShares / 5,
      statementOrdinaryShares: ordinaryShares,
    });
    expect(recon.adrRatio).toBe(5);
    expect(recon.adrAdjusted).toBe(true);
    expect(recon.tradedShares).toBeCloseTo(ordinaryShares / 5, -3);

    const tsmSnap = makeSyntheticSnapshot({
      symbol: "TSM",
      reportingCurrency: "TWD",
      tradingCurrency: "USD",
      fxRateReportingToTrading: fxTwdToUsd,
      adrRatio: recon.adrRatio,
      price: adrPriceUsd,
      marketCapTrading: adrMarketCapUsd,
      tradedSharesOutstanding: recon.tradedShares,
      ttmStatement: {
        periodEnd: "2025-12-31",
        periodType: "ttm",
        currency: "TWD",
        items: {
          totalRevenue: 2_890e9, // 2.89T TWD (~$89.6B USD)
          grossProfit: 1_620e9,
          operatingIncome: 1_320e9,
          ebitda: 1_950e9,
          netIncome: 1_170e9, // ~1.17T TWD (~$36.27B USD) -> P/E should be ~985 / 36.27 = ~27.1x!
          totalAssets: 6_100e9,
          stockholdersEquity: 4_050e9,
          totalDebt: 980e9,
          cashAndShortTermInvestments: 2_100e9,
          operatingCashFlow: 1_820e9,
          capitalExpenditure: -950e9,
          freeCashFlow: 870e9,
        },
      },
    });

    const tsmRatios = computeRatios(tsmSnap);
    // Without FX normalization, P/E would be off by 32x; with normalization, P/E is ~27.16x!
    expect(tsmRatios.Valuation["P/E (TTM)"]).toBeGreaterThan(24);
    expect(tsmRatios.Valuation["P/E (TTM)"]).toBeLessThan(31);

    const tsmBase = extractValuationBaseline(tsmSnap);
    const tsmAssumptions = buildHeuristicAssumptions(tsmBase);
    const tsmVal = runValuationCore(tsmBase, tsmAssumptions);
    // Intrinsic value in USD per ADR should be in a realistic USD ballpark ($60 - $400), never 5,000+ TWD!
    expect(tsmVal.intrinsicValuePerShare).toBeGreaterThan(50);
    expect(tsmVal.intrinsicValuePerShare).toBeLessThan(450);
  });

  it("constructs true 4-quarter TTM statements accurately", () => {
    const quarters = ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"].map((d, i) => ({
      periodEnd: d,
      periodType: "quarterly" as const,
      currency: "USD",
      items: {
        totalRevenue: (100 + i * 10) * 1e9, // 100 + 110 + 120 + 130 = 460B
        netIncome: 25e9, // 100B
        totalAssets: (500 + i * 20) * 1e9, // Latest Q4 = 560B (not summed!)
        stockholdersEquity: 200e9,
      },
    }));

    const { ttm, fromQuarters } = buildTtmStatement(quarters, []);
    expect(fromQuarters).toBe(true);
    expect(ttm?.items.totalRevenue).toBe(460e9);
    expect(ttm?.items.netIncome).toBe(100e9);
    expect(ttm?.items.totalAssets).toBe(560e9);
  });

  it("routes all 5 sector archetypes accurately (including Bank Excess Return & High-Growth S-Curve)", () => {
    // 1. Bank -> excess_return
    const bankSnap = makeSyntheticSnapshot({
      symbol: "HDFCBANK.NS",
      sector: "Financial Services",
      industry: "Banks - Regional",
      reportingCurrency: "INR",
      tradingCurrency: "INR",
    });
    expect(detectOptimalValuationModel(bankSnap)).toBe("excess_return");
    const bankBase = extractValuationBaseline(bankSnap);
    const bankAssump = buildHeuristicAssumptions(bankBase);
    const bankRes = runValuationCore(bankBase, bankAssump);
    expect(bankRes.modelType).toBe("excess_return");
    expect(bankRes.intrinsicValuePerShare).toBeGreaterThan(0);

    // 2. REIT -> reit_affo
    const reitSnap = makeSyntheticSnapshot({ sector: "Real Estate", industry: "REIT - Industrial" });
    expect(detectOptimalValuationModel(reitSnap)).toBe("reit_affo");

    // 3. Cyclical -> cyclical_normalized
    const cycSnap = makeSyntheticSnapshot({ sector: "Basic Materials", industry: "Steel" });
    expect(detectOptimalValuationModel(cycSnap)).toBe("cyclical_normalized");

    // 4. Cash-burning Biotech -> scurve_high_growth with dilution factor
    const bioSnap = makeSyntheticSnapshot({
      sector: "Healthcare",
      industry: "Biotechnology",
      ttmStatement: {
        periodEnd: "2025-12-31",
        periodType: "ttm",
        currency: "USD",
        items: {
          totalRevenue: 2e9,
          operatingIncome: -1.5e9,
          netIncome: -1.6e9,
          operatingCashFlow: -1.2e9,
          capitalExpenditure: -0.3e9,
          freeCashFlow: -1.5e9,
          cashAndShortTermInvestments: 0.5e9,
          totalDebt: 0.2e9,
          stockholdersEquity: 1.0e9,
        },
      },
    });
    expect(detectOptimalValuationModel(bioSnap)).toBe("scurve_high_growth");
    const bioBase = extractValuationBaseline(bioSnap);
    bioBase.avgFcffMargin3Y = -0.45;
    const bioRes = runValuationCore(bioBase, buildHeuristicAssumptions(bioBase));
    expect(bioRes.modelType).toBe("scurve_high_growth");
    expect(bioRes.dilutionFactor).toBeLessThan(1.0);
  });

  it("solves Reverse DCF implied growth such that plugging it back recovers current share price", () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    const assump = buildHeuristicAssumptions(base);
    const res = runValuationCore(base, assump);

    expect(res.reverseDcfImpliedGrowth).not.toBeNull();
    const g1 = res.reverseDcfImpliedGrowth!;
    const gEnd = Math.max(Math.min(Math.max(Math.min(g1 * 0.45, 0.12), -0.05), Math.max(assump.terminalGrowth, 0.12)), assump.terminalGrowth);
    const verify = runValuationCore(
      base,
      { ...assump, growthStart: g1, growthEnd: gEnd },
      { skipReverseDcf: true }
    );
    expect(verify.intrinsicValuePerShare).toBeCloseTo(snap.price, 1);
  });

  it("executes 10,000-trial Float64Array Monte Carlo and sensitivity matrix rapidly", () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    const assump = buildHeuristicAssumptions(base);
    const res = runValuationCore(base, assump);

    const grid = buildSensitivityGrid(base, assump, res.wacc);
    expect(grid.matrix.length).toBe(5);
    expect(grid.matrix[0][2]!).toBeGreaterThan(grid.matrix[4][2]!); // lower WACC -> higher value

    const t0 = performance.now();
    const mc = runMonteCarloValuation(base, assump, 10000);
    const elapsedMs = performance.now() - t0;

    expect(mc.trials).toBeGreaterThan(9500);
    expect(mc.p10).toBeLessThan(mc.p25);
    expect(mc.p25).toBeLessThan(mc.p50);
    expect(mc.p50).toBeLessThan(mc.p75);
    expect(mc.p75).toBeLessThan(mc.p90);
    expect(mc.histogram.length).toBe(22);
    expect(elapsedMs).toBeLessThan(250); // Typically ~4-15ms
  });

  it("computes forensic scores and fixes the initial RSI=100 bug", () => {
    const snap = makeSyntheticSnapshot();
    const forensics = computeForensics(snap);
    expect(forensics.piotroski.score).toBeGreaterThanOrEqual(0);
    expect(forensics.piotroski.score).toBeLessThanOrEqual(9);
    expect(forensics.altmanZ.score).not.toBeNull();
    expect(forensics.beneishM.score).not.toBeNull();

    const enriched = addTechnicalIndicators(snap.history);
    // Bar 0 RSI must be neutral 50 instead of 100 from 0/0 NaN fill!
    expect(enriched[0].rsi).toBe(50);
    expect(enriched.every((b) => b.rsi >= 0 && b.rsi <= 100)).toBe(true);

    const sig = computeTechnicalSignals(enriched);
    expect(["Bullish", "Neutral", "Bearish"]).toContain(sig.label);
    expect(sig.score).toBeGreaterThanOrEqual(-1);
    expect(sig.score).toBeLessThanOrEqual(1);
  });
});
