import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  analyzeNewsSentiment,
  suggestCitedAiValuationDrivers,
} from "@/lib/ai/sentiment-and-assumptions";
import { buildWallStreetExcelWorkbook } from "@/lib/export/excel-model-builder";
import { buildSecRegulatoryFeedItems } from "@/lib/providers/regulatory-filings";
import { GLOBAL_FLAGSHIP_UNIVERSE } from "@/lib/providers/universe-seed";
import {
  addTechnicalIndicators,
  buildHeuristicAssumptions,
  computeForensics,
  computeRatioBenchmarks,
  computeRatios,
  computeTechnicalSignals,
  extractValuationBaseline,
} from "@/lib/quant";
import { makeSyntheticSnapshot } from "./fixtures";

describe("v3.0 Pillar 4 Upgrades (Cited AI Drivers, ROCE/CCC 5Y Benchmarks, EMA/VWAP Sub-Scores, Catalyst Brief)", () => {
  it("computes ROCE, Cash Conversion Cycle (DSO + DIO - DPO), 5Y ratio trend series, and peer median benchmarks", () => {
    const snap = makeSyntheticSnapshot();
    // Attach accountsPayable & costOfRevenue so CCC is exact
    for (const st of snap.annualStatements) {
      st.items.costOfRevenue = (st.items.totalRevenue ?? 400e9) * 0.54;
      st.items.accountsPayable = st.items.costOfRevenue * (40 / 365);
    }
    snap.ttmStatement = { ...snap.annualStatements[snap.annualStatements.length - 1], periodType: "ttm" };

    const ratios = computeRatios(snap);
    expect(ratios.Profitability.ROCE).not.toBeNull();
    expect(ratios.Profitability.ROCE!).toBeGreaterThan(0.2);

    const dso = ratios["Efficiency & DuPont"]["DSO (Receivable Days)"]!;
    const dio = ratios["Efficiency & DuPont"]["DIO (Inventory Days)"]!;
    const dpo = ratios["Efficiency & DuPont"]["DPO (Payable Days)"]!;
    const ccc = ratios["Efficiency & DuPont"]["Cash Conversion Cycle"]!;
    expect(ccc).toBeCloseTo(dso + dio - dpo, 5);

    const peers = GLOBAL_FLAGSHIP_UNIVERSE.filter((p) => p.sector === "Technology").slice(0, 5);
    const benchmarks = computeRatioBenchmarks(snap, peers, ratios);
    const roicBench = benchmarks.find((b) => b.key === "ROIC")!;
    expect(roicBench.peerMedian).not.toBeNull();
    expect(roicBench.history5Y.length).toBeGreaterThanOrEqual(4);
    expect(["Outperforming", "In-Line", "Lagging"]).toContain(roicBench.statusVsPeer);

    // Banks must gracefully null out CCC and ROCE
    const bankSnap = makeSyntheticSnapshot({ sector: "Financial Services", industry: "Banks" });
    const bankRatios = computeRatios(bankSnap);
    expect(bankRatios["Efficiency & DuPont"]["Cash Conversion Cycle"]).toBeNull();
    expect(bankRatios.Profitability.ROCE).toBeNull();
  });

  it("computes EMA 20/50/200, Rolling/Anchored VWAP (with zero-volume TWAP guardrail), and Trend/Momentum/Volatility sub-scores", () => {
    const snap = makeSyntheticSnapshot();
    // Zero out volume on first 10 bars to verify zero-volume TWAP guardrail never yields NaN
    for (let i = 0; i < 10; i++) snap.history[i].volume = 0;

    const bars = addTechnicalIndicators(snap.history);
    expect(bars.every((b) => Number.isFinite(b.ema20) && Number.isFinite(b.ema50) && Number.isFinite(b.ema200))).toBe(
      true
    );
    expect(bars.every((b) => Number.isFinite(b.vwap20) && Number.isFinite(b.anchoredVwap))).toBe(true);

    const sig = computeTechnicalSignals(bars);
    expect(sig.subScores.trend.weightPct).toBe(45);
    expect(sig.subScores.momentum.weightPct).toBe(35);
    expect(sig.subScores.volatility.weightPct).toBe(20);
    expect(sig.supportLevels.length).toBeGreaterThan(0);
    expect(sig.resistanceLevels.length).toBeGreaterThan(0);
  });

  it("tags SEC 8-K & news events as Catalyst vs. Red-Flag Risk and generates a 'Why Is It Moving?' executive brief", async () => {
    const snap = makeSyntheticSnapshot();
    const secItems = buildSecRegulatoryFeedItems([
      {
        id: "8k-1",
        symbol: "TEST",
        formType: "8-K",
        filingDate: "2026-12-10",
        section: "Item 2.02 — Company beats quarterly guidance and announces $10B buyback",
        content: "Record operating margin expansion.",
        sourceUrl: "https://www.sec.gov",
      },
    ]);
    snap.news = [...secItems, ...snap.news];

    const sent = await analyzeNewsSentiment(snap, { provider: "offline" });
    expect(sent.whyItIsMoving.length).toBeGreaterThan(30);
    expect(sent.catalystCount).toBeGreaterThanOrEqual(1);
    expect(sent.redFlagCount).toBeGreaterThanOrEqual(1);
    expect(sent.regulatoryCount).toBeGreaterThanOrEqual(1);
    expect(sent.items.some((i) => i.eventCategory === "Catalyst")).toBe(true);
    expect(sent.items.some((i) => i.eventCategory === "Red-Flag Risk")).toBe(true);
  });

  it("produces RAG-cited per-driver AI DCF proposals clamped to institutional reinvestment & risk-free guardrails, plus live CCC/ROCE .xlsx formulas", async () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    const ratios = computeRatios(snap);
    const forensics = computeForensics(snap);

    const bundle = await suggestCitedAiValuationDrivers({
      snapshot: snap,
      base,
      ratios,
      forensics,
      llmConfig: { provider: "offline" },
    });

    expect(bundle.driverProposals.length).toBe(7);
    expect(bundle.driverProposals.every((p) => p.rationale.length > 15 && p.citationIds.length > 0)).toBe(true);
    expect(bundle.assumptions.terminalGrowth).toBeLessThanOrEqual(bundle.assumptions.riskFreeRate);

    // Verify CCC (Row 24) and ROCE (Row 25) live Excel formulas exist in exported workbook
    const buf = await buildWallStreetExcelWorkbook({
      snapshot: snap,
      baseline: base,
      assumptions: buildHeuristicAssumptions(base),
      peers: GLOBAL_FLAGSHIP_UNIVERSE.slice(0, 3),
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const wsHist = wb.getWorksheet("Normalized Historicals")!;
    expect((wsHist.getCell("F24").value as { formula?: string }).formula).toBe("F21+F22-F23");
    expect((wsHist.getCell("F25").value as { formula?: string }).formula).toContain("Assumptions & WACC");
  });
});
