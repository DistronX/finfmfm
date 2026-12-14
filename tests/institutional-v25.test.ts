import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildWallStreetExcelWorkbook } from "@/lib/export/excel-model-builder";
import { GLOBAL_FLAGSHIP_UNIVERSE, buildPeerBetaSamples } from "@/lib/providers/universe-seed";
import {
  buildExitMultipleSensitivityGrid,
  buildHeuristicAssumptions,
  calendarizeToCalendarYears,
  computeBottomUpHamadaBeta,
  computeSovereignMacroProfile,
  computeTreasuryStockDilution,
  extractValuationBaseline,
  formatInstitutionalMoney,
  normalizeAccountingMetrics,
  runValuationCore,
} from "@/lib/quant";
import { makeSyntheticSnapshot } from "./fixtures";

describe("v2.5 Bulge-Bracket Institutional Valuation & Wall Street .xlsx Upgrades", () => {
  it("1. scales USD ($M/$B) <-> INR (₹ Cr/Lakhs) and calendarizes Apr–Mar Indian FYs to Dec 31 CY", () => {
    // 25,000 Crores = 2.5e11 INR
    expect(formatInstitutionalMoney(2.5e11, { nativeCurrency: "INR", mode: "AUTO" })).toContain("Cr");
    // Force INR_CR_LAKH on USD value
    expect(formatInstitutionalMoney(1e9, { nativeCurrency: "USD", mode: "INR_CR_LAKH" })).toContain("Cr");
    // Force USD_M_B on INR value
    expect(formatInstitutionalMoney(8.5e11, { nativeCurrency: "INR", mode: "USD_M_B" })).toContain("$");

    // Indian Mar-31 fiscal years: FY24 (ended 2024-03-31) = 400B, FY25 (ended 2025-03-31) = 520B
    // CY2024 = (3/12)*400B + (9/12)*520B = 100B + 390B = 490B!
    const indiaSnap = makeSyntheticSnapshot({
      symbol: "TCS.NS",
      country: "IN",
      reportingCurrency: "INR",
      tradingCurrency: "INR",
      annualStatements: [
        {
          periodEnd: "2024-03-31",
          periodType: "annual",
          currency: "INR",
          items: { totalRevenue: 400e9, netIncome: 80e9 },
        },
        {
          periodEnd: "2025-03-31",
          periodType: "annual",
          currency: "INR",
          items: { totalRevenue: 520e9, netIncome: 100e9 },
        },
      ],
    });
    const cal = calendarizeToCalendarYears({
      annualStatements: indiaSnap.annualStatements,
      quarterlyStatements: [],
    });
    expect(cal[0].periodEnd).toBe("2024-12-31");
    expect(cal[0].calendarizationBasis).toBe("fy_weighted");
    expect(cal[0].items.totalRevenue).toBeCloseTo(490e9, -2);
  });

  it("2. reconciles US GAAP ASC 842 vs Ind AS 116 operating leases, R&D capitalization, and exceptional items", () => {
    const usSnap = makeSyntheticSnapshot({
      country: "US",
      ttmStatement: {
        periodEnd: "2025-09-30",
        periodType: "ttm",
        currency: "USD",
        items: {
          totalRevenue: 100e9,
          operatingIncome: 20e9,
          depreciationAmortization: 4e9,
          ebitda: 24e9,
          researchAndDevelopment: 12e9,
          operatingLeaseLiability: 10e9,
          operatingLeaseCost: 2.2e9,
          exceptionalItems: -1.5e9, // $1.5B one-time restructuring charge
          totalDebt: 30e9,
        },
      },
    });

    const norm = normalizeAccountingMetrics(
      usSnap,
      usSnap.ttmStatement!.items,
      usSnap.annualStatements,
      {
        targetLeaseBasis: "LEASE_CAPITALIZED",
        expenseSbc: true,
        capitalizeRd: true,
        rdAmortizationYears: 4,
        stripExceptionalItems: true,
        pretaxCostOfDebt: 0.05,
      }
    );

    // Lease cost (+2.2B) + Exceptional charge stripped (+1.5B) + R&D capitalized (+12B) lifts EBITDA above 24B
    expect(norm.ledger.leaseEbitdaAdjustment).toBeCloseTo(2.2e9, -2);
    expect(norm.ledger.exceptionalItemsStripped).toBeCloseTo(1.5e9, -2);
    expect(norm.ledger.rdCapitalizedAsset).toBeGreaterThan(20e9);
    expect(norm.normalizedItems.ebitda!).toBeGreaterThan(35e9);
  });

  it("3 & 4. runs bottom-up 8-year DSO/DIO/DPO schedule, sovereign-spread India Rf, and Bottom-Up Peer Hamada Beta", () => {
    const inMacro = computeSovereignMacroProfile("INR", 0.042, 0.068);
    // 6.80% India 10Y G-Sec minus 1.95% sovereign default spread = 4.85% default-free Rf!
    expect(inMacro.cleanRiskFreeRate).toBeCloseTo(0.0485, 4);
    expect(inMacro.totalEquityRiskPremium).toBeGreaterThan(0.065);

    const peers = GLOBAL_FLAGSHIP_UNIVERSE.filter((p) => p.sector === "Technology").slice(0, 5);
    const peerSamples = buildPeerBetaSamples(peers);
    const hamada = computeBottomUpHamadaBeta({
      peers: peerSamples,
      targetDebtToEquity: 0.5,
      targetTaxRate: 0.21,
      rawRegressionBeta: 1.2,
    });
    expect(hamada.releveredBeta).toBeGreaterThan(hamada.peerMedianUnleveredBeta);

    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap, 0.042, peerSamples);
    const assump = {
      ...buildHeuristicAssumptions(base),
      years: 8,
      useDriverSchedule: true,
      useBottomUpHamadaBeta: true,
      dsoDays: 45,
      dioDays: 30,
      dpoDays: 50,
    };

    const res = runValuationCore(base, assump);
    expect(res.projection.length).toBe(8);
    expect(res.projection[0].ebitda).toBeDefined();
    expect(res.projection[0].nwc).toBeDefined();
    expect(res.hamada?.releveredBeta).toBeCloseTo(res.assumptions.beta, 2);
  });

  it("5 & 6. computes Stub-Period discounting, Dual Terminal Value cross-check, Dual 5x5 Heatmaps, and TSM Dilution Bridge", () => {
    const tsmCheck = computeTreasuryStockDilution({
      basicTradedShares: 1000,
      adrRatio: 1,
      referenceSharePriceTrading: 200,
      optionTranches: [
        { count: 100, strike: 100 }, // in-the-money -> +50 net shares
        { count: 80, strike: 260 }, // out-of-the-money -> +0 net shares
      ],
      unvestedRsusOrdinary: 30,
      convertibleDebtPrincipalReporting: 15000,
      convertibleStrikeTrading: 150, // in-the-money -> +100 shares & +15,000 debt add-back
      fxRateReportingToTrading: 1,
    });
    expect(tsmCheck.dilution.netInTheMoneyOptionShares).toBeCloseTo(50, 4);
    expect(tsmCheck.dilution.dilutedTradedShares).toBeCloseTo(1180, 4);
    expect(tsmCheck.convertibleDebtAddBackReporting).toBe(15000);

    const snap = makeSyntheticSnapshot();
    snap.ttmStatement!.items.preferredStock = 5e9;
    snap.ttmStatement!.items.minorityInterest = 3e9;
    const base = extractValuationBaseline(snap);
    const assump = {
      ...buildHeuristicAssumptions(base),
      useStubPeriod: true,
      valuationDate: "2026-06-30",
      terminalMethod: "BLEND_50_50" as const,
      exitEvEbitdaMultiple: 16,
      tsmOptionTranches: [{ count: 0.5e9, strike: 80 }],
    };

    const res = runValuationCore(base, assump);
    expect(res.stubFraction).toBeGreaterThan(0.05);
    expect(res.stubFraction).toBeLessThan(1.0);
    expect(res.dualTerminal?.activeMethod).toBe("BLEND_50_50");
    expect(res.dualTerminal?.impliedExitMultipleFromPerpetuity).not.toBeNull();
    expect(res.dualTerminal?.impliedPerpetualGrowthFromMultiple).not.toBeNull();
    expect(res.equityBridge?.preferredStockReporting).toBe(5e9);
    expect(res.equityBridge?.minorityInterestReporting).toBe(3e9);
    expect(res.tsmDilution?.dilutedTradedShares).toBeGreaterThan(base.tradedShares);

    const exitGrid = buildExitMultipleSensitivityGrid(base, assump, res.wacc);
    expect(exitGrid.matrix.length).toBe(5);
    expect(exitGrid.matrix[0][4]!).toBeGreaterThan(exitGrid.matrix[4][0]!);
  });

  it("7. exports a 5-sheet Wall Street .xlsx workbook with 100% live formulas, Blue/Black/Green color coding, and audit notes", async () => {
    const snap = makeSyntheticSnapshot();
    // Attach cell-level SEC EDGAR XBRL provenance to latest annual statement
    const latestIdx = snap.annualStatements.length - 1;
    snap.annualStatements[latestIdx].provenance = {
      totalRevenue: {
        provider: "SEC_EDGAR_XBRL",
        tagOrLine: "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
        formType: "10-K",
        filingDate: "2025-11-01",
        periodEnd: "2025-09-30",
        accessionNumber: "0000320193-25-000106",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/320193/000032019325000106/index.htm",
        rawReportedValue: 416e9,
        reportedUnit: "USD",
      },
    };

    const peers = GLOBAL_FLAGSHIP_UNIVERSE.filter((p) => p.sector === "Technology").slice(0, 4);
    const base = extractValuationBaseline(snap, 0.042, buildPeerBetaSamples(peers));
    const assump = buildHeuristicAssumptions(base);

    const buffer = await buildWallStreetExcelWorkbook({
      snapshot: snap,
      baseline: base,
      assumptions: assump,
      peers,
      unitMode: "AUTO",
    });

    expect(buffer.byteLength).toBeGreaterThan(10_000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Assumptions & WACC",
      "Normalized Historicals",
      "DCF & Equity Bridge",
      "Peer Comps & Beta",
      "Sensitivity & Scenarios",
    ]);

    const wsAssump = wb.getWorksheet("Assumptions & WACC")!;
    // Blue hardcoded input check (Nominal 10Y Yield C8)
    expect(wsAssump.getCell("C8").font?.color?.argb).toBe("FF0000FF");
    // Green cross-sheet formula check (Bottom-Up Hamada Beta C13 -> 'Peer Comps & Beta'!F15)
    const hamadaCellVal = wsAssump.getCell("C13").value as { formula?: string };
    expect(hamadaCellVal.formula).toContain("Peer Comps & Beta");
    expect(wsAssump.getCell("C13").font?.color?.argb).toBe("FF008000");
    // Black same-sheet formula check (WACC C24)
    const waccCellVal = wsAssump.getCell("C24").value as { formula?: string };
    expect(waccCellVal.formula).toBe("C23*C16+(1-C23)*C20");
    expect(wsAssump.getCell("C24").font?.color?.argb).toBe("FF000000");

    // Audit note check on Normalized Historicals latest Revenue cell (F5)
    const wsHist = wb.getWorksheet("Normalized Historicals")!;
    expect(String(wsHist.getCell("F5").note)).toContain("SEC_EDGAR_XBRL");
    expect(String(wsHist.getCell("F5").note)).toContain("0000320193-25-000106");

    // DCF & Equity Bridge Intrinsic Fair Value per Diluted Share (C54) must be a live formula!
    const wsDcf = wb.getWorksheet("DCF & Equity Bridge")!;
    const ivCell = wsDcf.getCell("C54").value as { formula?: string; result?: number };
    expect(ivCell.formula).toBe("IFERROR(C52/C53,0)");
    expect(ivCell.result).toBeGreaterThan(0);

    // Sensitivity grids must contain live formulas, never static numbers!
    const wsSens = wb.getWorksheet("Sensitivity & Scenarios")!;
    const grid1Center = wsSens.getCell("E7").value as { formula?: string };
    const grid2Center = wsSens.getCell("E15").value as { formula?: string };
    expect(grid1Center.formula).toContain("DCF & Equity Bridge");
    expect(grid2Center.formula).toContain("DCF & Equity Bridge");
  });
});
