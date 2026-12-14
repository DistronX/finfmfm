import ExcelJS from "exceljs";
import type {
  CompanySnapshot,
  UnitScaleMode,
  ValuationAssumptions,
} from "@/lib/domain/schemas";
import type { StockDirectoryEntry } from "@/lib/providers/universe-seed";
import { buildPeerBetaSamples } from "@/lib/providers/universe-seed";
import {
  type CompanyValuationBaseline,
  computeSovereignMacroProfile,
  getExcelUnitScale,
  runValuationCore,
} from "@/lib/quant";

// ─── Wall Street Institutional Color Palette ───
const FONT_BLUE_INPUT: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, color: { argb: "FF0000FF" } };
const FONT_BLACK_FORMULA: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, color: { argb: "FF000000" } };
const FONT_BLACK_BOLD: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, bold: true, color: { argb: "FF000000" } };
const FONT_GREEN_LINK: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, color: { argb: "FF008000" } };
const FONT_GREEN_BOLD: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, bold: true, color: { argb: "FF008000" } };
const FONT_HEADER_WHITE: Partial<ExcelJS.Font> = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
const FONT_SECTION: Partial<ExcelJS.Font> = { name: "Calibri", size: 11, bold: true, color: { argb: "FF0F172A" } };

const FILL_HEADER_NAVY: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF101318" } };
const FILL_SECTION_MINT: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDFF2E3" } };
const FILL_INPUT_TINT: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEF4FF" } };
const FILL_TOTAL_ROW: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };

const NUM_MONEY = '#,##0.0;(#,##0.0);"-"';
const NUM_PRICE = '#,##0.00;(#,##0.00);"-"';
const NUM_PCT = "0.0%";
const NUM_PCT2 = "0.00%";
const NUM_MULT = '0.0"x"';
const NUM_DEC2 = "0.00";
const NUM_DAYS = '0.0"d"';

function colLetter(colIdx1Based: number): string {
  let n = colIdx1Based;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function setInputCell(
  cell: ExcelJS.Cell,
  val: number | string,
  numFmt?: string,
  shaded = true,
  noteText?: string
) {
  cell.value = val;
  cell.font = FONT_BLUE_INPUT;
  if (numFmt) cell.numFmt = numFmt;
  if (shaded) cell.fill = FILL_INPUT_TINT;
  if (noteText) {
    cell.note = noteText;
  }
}

function setFormulaCell(
  cell: ExcelJS.Cell,
  formula: string,
  result: number | string | undefined,
  opts?: { numFmt?: string; isCrossSheet?: boolean; bold?: boolean; totalFill?: boolean }
) {
  cell.value = result !== undefined ? { formula, result } : { formula };
  if (opts?.isCrossSheet) {
    cell.font = opts?.bold ? FONT_GREEN_BOLD : FONT_GREEN_LINK;
  } else {
    cell.font = opts?.bold ? FONT_BLACK_BOLD : FONT_BLACK_FORMULA;
  }
  if (opts?.numFmt) cell.numFmt = opts.numFmt;
  if (opts?.totalFill) cell.fill = FILL_TOTAL_ROW;
}

function styleBanner(sheet: ExcelJS.Worksheet, title: string, subtitle: string, maxCol = 8) {
  sheet.views = [{ showGridLines: true, state: "frozen", ySplit: 3, xSplit: 2 }];
  sheet.mergeCells(1, 1, 1, maxCol);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { name: "Calibri", size: 13, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.fill = FILL_HEADER_NAVY;

  sheet.mergeCells(2, 1, 2, maxCol);
  const subCell = sheet.getCell(2, 1);
  subCell.value = subtitle;
  subCell.font = { name: "Calibri", size: 9, italic: true, color: { argb: "FF334155" } };
  subCell.fill = FILL_SECTION_MINT;
}

export interface BuildExcelWorkbookParams {
  snapshot: CompanySnapshot;
  baseline: CompanyValuationBaseline;
  assumptions: ValuationAssumptions;
  peers: StockDirectoryEntry[];
  unitMode?: UnitScaleMode;
}

/**
 * Builds a 5-worksheet bulge-bracket Wall Street valuation `.xlsx` model where 100% of calculated
 * outputs are live dynamic Excel formulas following Blue (Input) / Black (Formula) / Green (Cross-Sheet)
 * conventions, complete with cell-level SEC EDGAR XBRL / exchange filing audit notes.
 */
export async function buildWallStreetExcelWorkbook(
  params: BuildExcelWorkbookParams
): Promise<Buffer> {
  const { snapshot, baseline, assumptions, peers, unitMode = "AUTO" } = params;

  // Run deterministic schedule mode so we have exact initial cached results alongside every live Excel formula
  const driverAssumptions: ValuationAssumptions = {
    ...assumptions,
    useDriverSchedule: baseline.recommendedModel !== "excess_return" ? true : false,
  };
  const val = runValuationCore(baseline, driverAssumptions);
  const scale = getExcelUnitScale(snapshot.reportingCurrency, unitMode);
  const sFactor = scale.fxMultiplier / scale.divisor; // converts base reportingCurrency -> scaled sheet units ($M or ₹ Cr)
  // Effective FX from scaled sheet currency -> tradingCurrency per share:
  // Since shares are also scaled by `scale.divisor`, `(Equity_scaled * effectiveFxToTrading) / Shares_scaled` === `Price in tradingCurrency`!
  const effectiveFxSheetToTrading = snapshot.fxRateReportingToTrading / scale.fxMultiplier;

  const macro = computeSovereignMacroProfile(snapshot.reportingCurrency);
  const wb = new ExcelJS.Workbook();
  wb.creator = "FinSight AI Institutional Workstation";
  wb.created = new Date();

  const wsAssump = wb.addWorksheet("Assumptions & WACC");
  const wsHist = wb.addWorksheet("Normalized Historicals");
  const wsDcf = wb.addWorksheet("DCF & Equity Bridge");
  const wsComps = wb.addWorksheet("Peer Comps & Beta");
  const wsSens = wb.addWorksheet("Sensitivity & Scenarios");

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 1: ASSUMPTIONS & WACC
  // ═══════════════════════════════════════════════════════════════════════════
  styleBanner(
    wsAssump,
    `FinSight AI — ${snapshot.name} (${snapshot.symbol}) · WACC & Valuation Control Panel`,
    `Units: ${scale.unitHeaderLabel} (Share counts in matching ${scale.divisor === 1e7 ? "Crores" : "Millions"}) · Color Legend: Blue = Hardcoded Input | Black = Formula | Green = Cross-Sheet Link`,
    5
  );
  wsAssump.getColumn(1).width = 4;
  wsAssump.getColumn(2).width = 44;
  wsAssump.getColumn(3).width = 20;
  wsAssump.getColumn(4).width = 38;

  const addAssumpSection = (row: number, label: string) => {
    wsAssump.getCell(row, 2).value = label;
    wsAssump.getCell(row, 2).font = FONT_SECTION;
    wsAssump.getCell(row, 2).fill = FILL_SECTION_MINT;
    wsAssump.getCell(row, 3).fill = FILL_SECTION_MINT;
    wsAssump.getCell(row, 4).fill = FILL_SECTION_MINT;
  };

  addAssumpSection(4, "1. Valuation Timing & Stub-Period Convention");
  wsAssump.getCell(5, 2).value = "Valuation Date";
  setInputCell(wsAssump.getCell(5, 3), new Date().toISOString().slice(0, 10));
  wsAssump.getCell(6, 2).value = "Stub-Period Year-1 Fraction (α: 1.00 = Full Year)";
  setInputCell(wsAssump.getCell(6, 3), val.stubFraction, NUM_DEC2);

  addAssumpSection(7, "2. CAPM Cost of Equity, Sovereign Spread & Hamada Beta");
  wsAssump.getCell(8, 2).value = `Nominal 10Y Sovereign Bond Yield (${snapshot.reportingCurrency})`;
  setInputCell(wsAssump.getCell(8, 3), macro.nominal10YYield, NUM_PCT2);
  wsAssump.getCell(9, 2).value = "Less: Sovereign Default Spread";
  setInputCell(
    wsAssump.getCell(9, 3),
    Math.max(0, macro.nominal10YYield - driverAssumptions.riskFreeRate),
    NUM_PCT2
  );
  wsAssump.getCell(10, 2).value = "Clean Default-Free Risk-Free Rate (Rf)";
  setFormulaCell(wsAssump.getCell(10, 3), "MAX(0.005,C8-C9)", driverAssumptions.riskFreeRate, {
    numFmt: NUM_PCT2,
    bold: true,
  });

  wsAssump.getCell(11, 2).value = "Total Equity Risk Premium (Mature ERP + CRP)";
  setInputCell(wsAssump.getCell(11, 3), driverAssumptions.equityRiskPremium, NUM_PCT2);
  wsAssump.getCell(12, 2).value = "Observed Regression Beta";
  setInputCell(wsAssump.getCell(12, 3), baseline.beta ?? driverAssumptions.beta, NUM_DEC2);
  wsAssump.getCell(13, 2).value = "Bottom-Up Peer Relevered Hamada Beta";
  setFormulaCell(
    wsAssump.getCell(13, 3),
    "'Peer Comps & Beta'!F15",
    val.hamada?.releveredBeta ?? driverAssumptions.beta,
    { numFmt: NUM_DEC2, isCrossSheet: true }
  );
  wsAssump.getCell(14, 2).value = "Use Bottom-Up Hamada Beta? (1 = Yes, 0 = Regression)";
  setInputCell(wsAssump.getCell(14, 3), driverAssumptions.useBottomUpHamadaBeta ? 1 : 0, "0");
  wsAssump.getCell(15, 2).value = "Active Equity Beta (β)";
  setFormulaCell(wsAssump.getCell(15, 3), "IF(C14=1,C13,C12)", val.assumptions.beta, {
    numFmt: NUM_DEC2,
    bold: true,
  });
  wsAssump.getCell(16, 2).value = "Cost of Equity (Ke = Rf + β × ERP)";
  setFormulaCell(wsAssump.getCell(16, 3), "C10+C15*C11", val.costOfEquity, {
    numFmt: NUM_PCT2,
    bold: true,
    totalFill: true,
  });

  addAssumpSection(17, "3. Cost of Debt & Weighted Average Cost of Capital (WACC)");
  wsAssump.getCell(18, 2).value = "Marginal / Effective Tax Rate (τ)";
  setInputCell(wsAssump.getCell(18, 3), driverAssumptions.taxRate, NUM_PCT);
  wsAssump.getCell(19, 2).value = "Pre-Tax Cost of Debt (Kd)";
  setInputCell(wsAssump.getCell(19, 3), driverAssumptions.costOfDebt, NUM_PCT2);
  wsAssump.getCell(20, 2).value = "After-Tax Cost of Debt (Kd × (1 - τ))";
  setFormulaCell(
    wsAssump.getCell(20, 3),
    "C19*(1-C18)",
    driverAssumptions.costOfDebt * (1 - driverAssumptions.taxRate),
    { numFmt: NUM_PCT2 }
  );
  wsAssump.getCell(21, 2).value = `Market Value of Equity (${scale.unitHeaderLabel})`;
  setInputCell(wsAssump.getCell(21, 3), baseline.marketCapReporting * sFactor, NUM_MONEY);
  wsAssump.getCell(22, 2).value = `Total Debt incl. Lease Liabilities (${scale.unitHeaderLabel})`;
  setInputCell(
    wsAssump.getCell(22, 3),
    (val.equityBridge?.totalDebtInclLeasesReporting ?? baseline.debtReporting) * sFactor,
    NUM_MONEY
  );
  wsAssump.getCell(23, 2).value = "Equity Capital Weight (E / (D + E))";
  setFormulaCell(wsAssump.getCell(23, 3), "IF((C21+C22)>0,C21/(C21+C22),1)", val.equityWeight, {
    numFmt: NUM_PCT,
  });
  wsAssump.getCell(24, 2).value = "Weighted Average Cost of Capital (WACC)";
  setFormulaCell(wsAssump.getCell(24, 3), "C23*C16+(1-C23)*C20", val.wacc, {
    numFmt: NUM_PCT2,
    bold: true,
    totalFill: true,
  });

  addAssumpSection(25, "4. Terminal Value & Treasury Stock Method (TSM) Dilution Inputs");
  wsAssump.getCell(26, 2).value = "Perpetuity Terminal Growth Rate (g∞)";
  setInputCell(wsAssump.getCell(26, 3), driverAssumptions.terminalGrowth, NUM_PCT2);
  wsAssump.getCell(27, 2).value = "Terminal Exit EV / EBITDA Multiple";
  setInputCell(wsAssump.getCell(27, 3), val.dualTerminal?.exitMultipleUsed ?? 14.0, NUM_MULT);
  wsAssump.getCell(28, 2).value = "Perpetuity Weight (100% = Gordon, 0% = Exit Mult, 50% = Blend)";
  const tvWeight =
    driverAssumptions.terminalMethod === "EXIT_MULTIPLE"
      ? 0
      : driverAssumptions.terminalMethod === "BLEND_50_50"
        ? 0.5
        : 1.0;
  setInputCell(wsAssump.getCell(28, 3), tvWeight, NUM_PCT);

  const shareDivisor = scale.divisor;
  const adr = baseline.adrRatio || 1;
  const basicTradedScaled = baseline.tradedShares / shareDivisor;
  const optionTradedScaled = ((val.tsmDilution?.netInTheMoneyOptionShares ?? 0) / adr) / shareDivisor;
  const rsuAndConvTradedScaled =
    (((val.tsmDilution?.unvestedRsuShares ?? 0) + (val.tsmDilution?.ifConvertedDebtShares ?? 0)) / adr) /
    shareDivisor;

  wsAssump.getCell(29, 2).value = `Basic Traded Shares / ADRs (${shareDivisor === 1e7 ? "Crores" : "Millions"})`;
  setInputCell(wsAssump.getCell(29, 3), basicTradedScaled, NUM_MONEY);
  wsAssump.getCell(30, 2).value = "TSM Net In-the-Money Option Overhang";
  setInputCell(wsAssump.getCell(30, 3), optionTradedScaled, NUM_MONEY);
  wsAssump.getCell(31, 2).value = "TSM Unvested RSUs & If-Converted Convertible Shares";
  setInputCell(wsAssump.getCell(31, 3), rsuAndConvTradedScaled, NUM_MONEY);
  wsAssump.getCell(32, 2).value = "Total TSM Diluted Traded Shares";
  setFormulaCell(
    wsAssump.getCell(32, 3),
    "SUM(C29:C31)",
    basicTradedScaled + optionTradedScaled + rsuAndConvTradedScaled,
    { numFmt: NUM_MONEY, bold: true, totalFill: true }
  );
  wsAssump.getCell(33, 2).value = `Current Spot Share Price (${snapshot.tradingCurrency})`;
  setInputCell(wsAssump.getCell(33, 3), snapshot.price, NUM_PRICE);
  wsAssump.getCell(34, 2).value = `FX Conversion (${scale.targetCurrency} → ${snapshot.tradingCurrency})`;
  setInputCell(wsAssump.getCell(34, 3), effectiveFxSheetToTrading, "0.0000");

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 2: NORMALIZED HISTORICALS (WITH CELL-LEVEL SEC/EXCHANGE AUDIT NOTES)
  // ═══════════════════════════════════════════════════════════════════════════
  const histPeriods = [...snapshot.annualStatements]
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))
    .slice(-4);
  if (histPeriods.length === 0 && snapshot.ttmStatement) {
    histPeriods.push(snapshot.ttmStatement);
  }
  const numHist = Math.max(1, histPeriods.length);
  const lastHistCol = colLetter(2 + numHist);

  styleBanner(
    wsHist,
    `${snapshot.name} (${snapshot.symbol}) — Normalized Historical Financials & Audit Provenance`,
    `Units: ${scale.unitHeaderLabel} · Hover/Inspect Cell Notes for SEC EDGAR XBRL Tag, Filing Date & Accession URL`,
    2 + numHist
  );
  wsHist.getColumn(1).width = 4;
  wsHist.getColumn(2).width = 44;

  const histLabels = [
    [4, "Fiscal Period End"],
    [5, "Reported Revenue"],
    [6, "Cost of Goods Sold (COGS)"],
    [7, "Gross Profit"],
    [8, "Gross Margin %"],
    [9, "Reported EBITDA"],
    [10, "ASC 842 / Ind AS 116 Lease EBITDA Adjustment"],
    [11, "Exceptional / Non-Recurring Items Stripped"],
    [12, "R&D Capitalization Reclassification"],
    [13, "Normalized Adjusted EBITDA"],
    [14, "Normalized EBITDA Margin %"],
    [15, "Depreciation & Amortization (incl. ROU/R&D Amort)"],
    [16, "Normalized EBIT (Operating Income)"],
    [17, "Accounts Receivable"],
    [18, "Inventory"],
    [19, "Accounts Payable"],
    [20, "Operating Net Working Capital (NWC)"],
    [21, "Days Sales Outstanding (DSO)"],
    [22, "Days Inventory Outstanding (DIO)"],
    [23, "Days Payable Outstanding (DPO)"],
    [24, "Cash Conversion Cycle (CCC = DSO + DIO - DPO)"],
    [25, "Return on Capital Employed (ROCE %)"],
  ] as const;

  for (const [rIdx, lbl] of histLabels) {
    const c = wsHist.getCell(rIdx, 2);
    c.value = lbl;
    if ([4, 7, 13, 16, 20, 24, 25].includes(rIdx)) c.font = FONT_BLACK_BOLD;
  }

  histPeriods.forEach((p, idx) => {
    const colIdx = 3 + idx;
    const col = colLetter(colIdx);
    wsHist.getColumn(colIdx).width = 18;

    const hdr = wsHist.getCell(4, colIdx);
    hdr.value = p.periodEnd.slice(0, 10);
    hdr.font = FONT_HEADER_WHITE;
    hdr.fill = FILL_HEADER_NAVY;

    const auditNote = (field: string) => {
      const a = p.provenance?.[field];
      if (!a) return undefined;
      return `Source: ${a.provider}\nTag: ${a.tagOrLine}\nForm: ${a.formType} (${a.filingDate})\nRaw: ${a.rawReportedValue.toLocaleString()} ${a.reportedUnit}${a.accessionNumber ? `\nAccn: ${a.accessionNumber}` : ""}${a.sourceUrl ? `\nURL: ${a.sourceUrl}` : ""}`;
    };

    const rev = (p.items.totalRevenue ?? p.items.netInterestIncome ?? baseline.revenueReporting ?? 0) * sFactor;
    const grossRaw = (p.items.grossProfit ?? rev / sFactor * 0.42) * sFactor;
    const cogs = p.items.costOfRevenue != null ? p.items.costOfRevenue * sFactor : Math.max(0, rev - grossRaw);
    const da = Math.abs(p.items.depreciationAmortization ?? (rev / sFactor) * 0.035) * sFactor;
    const ebitRaw = (p.items.operatingIncome ?? (rev / sFactor) * 0.15) * sFactor;
    const ebitdaRaw = p.items.ebitda != null ? p.items.ebitda * sFactor : ebitRaw + da;

    const isLatest = idx === histPeriods.length - 1;
    const leaseAdj = isLatest ? (val.accountingLedger?.leaseEbitdaAdjustment ?? 0) * sFactor : 0;
    const excAdj = isLatest ? (val.accountingLedger?.exceptionalItemsStripped ?? 0) * sFactor : 0;
    const rdCap = isLatest && driverAssumptions.capitalizeRd ? (p.items.researchAndDevelopment ?? 0) * sFactor : 0;

    const ar = (p.items.accountsReceivable ?? (rev / sFactor) * (40 / 365)) * sFactor;
    const inv = (p.items.inventory ?? 0) * sFactor;
    const ap = (p.items.accountsPayable ?? (cogs / Math.max(sFactor, 1e-12)) * (36 / 365)) * sFactor;

    setInputCell(wsHist.getCell(5, colIdx), rev, NUM_MONEY, false, auditNote("totalRevenue"));
    setInputCell(wsHist.getCell(6, colIdx), cogs, NUM_MONEY, false, auditNote("costOfRevenue"));
    setFormulaCell(wsHist.getCell(7, colIdx), `${col}5-${col}6`, rev - cogs, { numFmt: NUM_MONEY, bold: true });
    setFormulaCell(wsHist.getCell(8, colIdx), `IFERROR(${col}7/${col}5,0)`, rev > 0 ? (rev - cogs) / rev : 0, {
      numFmt: NUM_PCT,
    });
    setInputCell(wsHist.getCell(9, colIdx), ebitdaRaw, NUM_MONEY, false, auditNote("ebitda"));
    setInputCell(wsHist.getCell(10, colIdx), leaseAdj, NUM_MONEY, true);
    setInputCell(wsHist.getCell(11, colIdx), excAdj, NUM_MONEY, true);
    setInputCell(wsHist.getCell(12, colIdx), rdCap, NUM_MONEY, true);

    const adjEbitda = ebitdaRaw + leaseAdj + excAdj + rdCap;
    setFormulaCell(wsHist.getCell(13, colIdx), `SUM(${col}9:${col}12)`, adjEbitda, {
      numFmt: NUM_MONEY,
      bold: true,
      totalFill: true,
    });
    setFormulaCell(wsHist.getCell(14, colIdx), `IFERROR(${col}13/${col}5,0)`, rev > 0 ? adjEbitda / rev : 0, {
      numFmt: NUM_PCT,
    });
    setInputCell(wsHist.getCell(15, colIdx), da, NUM_MONEY, false, auditNote("depreciationAmortization"));
    setFormulaCell(wsHist.getCell(16, colIdx), `${col}13-${col}15`, adjEbitda - da, {
      numFmt: NUM_MONEY,
      bold: true,
    });

    setInputCell(wsHist.getCell(17, colIdx), ar, NUM_MONEY, false, auditNote("accountsReceivable"));
    setInputCell(wsHist.getCell(18, colIdx), inv, NUM_MONEY, false, auditNote("inventory"));
    setInputCell(wsHist.getCell(19, colIdx), ap, NUM_MONEY, false, auditNote("accountsPayable"));

    const nwc = ar + inv - ap;
    setFormulaCell(wsHist.getCell(20, colIdx), `${col}17+${col}18-${col}19`, nwc, {
      numFmt: NUM_MONEY,
      bold: true,
      totalFill: true,
    });
    setFormulaCell(wsHist.getCell(21, colIdx), `IFERROR((${col}17/${col}5)*365,0)`, rev > 0 ? (ar / rev) * 365 : 0, {
      numFmt: NUM_DAYS,
    });
    setFormulaCell(wsHist.getCell(22, colIdx), `IFERROR((${col}18/${col}6)*365,0)`, cogs > 0 ? (inv / cogs) * 365 : 0, {
      numFmt: NUM_DAYS,
    });
    setFormulaCell(wsHist.getCell(23, colIdx), `IFERROR((${col}19/${col}6)*365,0)`, cogs > 0 ? (ap / cogs) * 365 : 0, {
      numFmt: NUM_DAYS,
    });
    const dsoVal = rev > 0 ? (ar / rev) * 365 : 0;
    const dioVal = cogs > 0 ? (inv / cogs) * 365 : 0;
    const dpoVal = cogs > 0 ? (ap / cogs) * 365 : 0;
    setFormulaCell(
      wsHist.getCell(24, colIdx),
      `${col}21+${col}22-${col}23`,
      dsoVal + dioVal - dpoVal,
      { numFmt: NUM_DAYS, bold: true, totalFill: true }
    );
    const capEmp = Math.max(1, ((p.items.totalAssets ?? 0) - (p.items.currentLiabilities ?? 0)) * sFactor);
    setFormulaCell(
      wsHist.getCell(25, colIdx),
      `IFERROR(${col}16/('Assumptions & WACC'!$C$21+'Assumptions & WACC'!$C$22),0)`,
      (adjEbitda - da) / capEmp,
      { numFmt: NUM_PCT, isCrossSheet: true, bold: true }
    );
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 3: DCF & EQUITY BRIDGE (5–10Y DRIVER SCHEDULE + DUAL TV + TSM BRIDGE)
  // ═══════════════════════════════════════════════════════════════════════════
  const projRows = val.projection;
  const nYears = projRows.length;
  const lastProjColIdx = 3 + nYears; // Col C (3) = Base LTM, Cols D.. = Yr 1..N
  const lastProjCol = colLetter(lastProjColIdx);

  styleBanner(
    wsDcf,
    `${snapshot.name} (${snapshot.symbol}) — ${nYears}-Year Driver-Based DCF, Dual Terminal Value & TSM Equity Bridge`,
    `Units: ${scale.unitHeaderLabel} · Zero Hardcoded Outputs: Edit any Blue Driver Cell in Rows 5–13 to recalculate Enterprise & Per-Share Value`,
    lastProjColIdx
  );
  wsDcf.getColumn(1).width = 4;
  wsDcf.getColumn(2).width = 44;
  wsDcf.getColumn(3).width = 16;

  const dcfRowTitles: [number, string, boolean?][] = [
    [4, "Projection Period", true],
    [5, "Revenue Growth % (Input)"],
    [6, "Normalized EBITDA Margin % (Input)"],
    [7, "D&A % of Revenue (Input)"],
    [8, "Effective Tax Rate % (Input)"],
    [9, "CapEx % of Revenue (Input)"],
    [10, "Days Sales Outstanding — DSO (Input)"],
    [11, "Days Inventory Outstanding — DIO (Input)"],
    [12, "Days Payable Outstanding — DPO (Input)"],
    [13, "SBC Cash-Equivalent % of Revenue (Input)"],
    [15, "Projected Revenue", true],
    [16, "Implied Cost of Revenue (COGS)"],
    [17, "Normalized EBITDA", true],
    [18, "Less: Depreciation & Amortization"],
    [19, "Normalized EBIT (Operating Profit)", true],
    [20, "Less: Cash Taxes (NOL-Floored at 0)"],
    [21, "NOPAT (Net Operating Profit After Tax)", true],
    [22, "Accounts Receivable (from DSO)"],
    [23, "Inventory (from DIO)"],
    [24, "Accounts Payable (from DPO)"],
    [25, "Operating Net Working Capital (NWC)", true],
    [26, "Change in NWC (ΔNWC Cash Outflow)"],
    [27, "Capital Expenditures (CapEx)"],
    [28, "Stock-Based Compensation Expense"],
    [29, "Full-Year Unlevered Free Cash Flow (FCFF)", true],
    [30, "Stub-Adjusted Period FCFF", true],
    [31, "Mid-Year Stub Discount Exponent (t)"],
    [32, "Present Value Discount Factor"],
    [33, "Present Value of Explicit FCFF", true],
  ];

  for (const [rIdx, title, bold] of dcfRowTitles) {
    const c = wsDcf.getCell(rIdx, 2);
    c.value = title;
    if (bold) c.font = FONT_BLACK_BOLD;
  }

  // Column C (colIdx = 3): Base LTM / FY0 linked in Green from 'Normalized Historicals'
  wsDcf.getCell(4, 3).value = "Base LTM";
  wsDcf.getCell(4, 3).font = FONT_HEADER_WHITE;
  wsDcf.getCell(4, 3).fill = FILL_HEADER_NAVY;

  const baseRevScaled = (baseline.revenueReporting ?? 0) * sFactor;
  setFormulaCell(wsDcf.getCell(15, 3), `'Normalized Historicals'!${lastHistCol}5`, baseRevScaled, {
    numFmt: NUM_MONEY,
    isCrossSheet: true,
    bold: true,
  });
  setFormulaCell(
    wsDcf.getCell(25, 3),
    `'Normalized Historicals'!${lastHistCol}20`,
    baseline.wcBaseline.nwc0 * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true, bold: true }
  );

  // Columns D.. (Yr 1 .. Yr N)
  projRows.forEach((pr, idx) => {
    const colIdx = 4 + idx;
    const col = colLetter(colIdx);
    const prevCol = colLetter(colIdx - 1);
    wsDcf.getColumn(colIdx).width = 16;

    const hdr = wsDcf.getCell(4, colIdx);
    hdr.value = `Year ${pr.year}`;
    hdr.font = FONT_HEADER_WHITE;
    hdr.fill = FILL_HEADER_NAVY;

    const ebitdaM =
      pr.ebitda != null && pr.revenueOrBook > 0
        ? pr.ebitda / pr.revenueOrBook
        : driverAssumptions.ebitdaMarginTarget ?? 0.22;
    const daPct =
      pr.da != null && pr.revenueOrBook > 0
        ? pr.da / pr.revenueOrBook
        : driverAssumptions.daPctOfRevenue ?? 0.035;
    const capexPct =
      pr.capex != null && pr.revenueOrBook > 0
        ? pr.capex / pr.revenueOrBook
        : driverAssumptions.capexPctOfRevenue ?? 0.045;
    const sbcPct = driverAssumptions.subtractSbc
      ? baseline.sbcToRevenue * Math.max(0.4, 1 - idx * 0.08)
      : 0;

    // Blue editable drivers
    setInputCell(wsDcf.getCell(5, colIdx), pr.driverGrowth, NUM_PCT);
    setInputCell(wsDcf.getCell(6, colIdx), ebitdaM, NUM_PCT);
    setInputCell(wsDcf.getCell(7, colIdx), daPct, NUM_PCT);
    setInputCell(wsDcf.getCell(8, colIdx), driverAssumptions.taxRate, NUM_PCT);
    setInputCell(wsDcf.getCell(9, colIdx), capexPct, NUM_PCT);
    setInputCell(wsDcf.getCell(10, colIdx), pr.dso ?? baseline.wcBaseline.dso0, NUM_DAYS);
    setInputCell(wsDcf.getCell(11, colIdx), pr.dio ?? baseline.wcBaseline.dio0, NUM_DAYS);
    setInputCell(wsDcf.getCell(12, colIdx), pr.dpo ?? baseline.wcBaseline.dpo0, NUM_DAYS);
    setInputCell(wsDcf.getCell(13, colIdx), sbcPct, NUM_PCT);

    // Black / Green dynamic operating formulas
    const revS = pr.revenueOrBook * sFactor;
    const cogsS = revS * Math.max(0.15, 1 - (ebitdaM + 0.08));
    const ebitdaS = revS * ebitdaM;
    const daS = revS * daPct;
    const ebitS = ebitdaS - daS;
    const taxS = Math.max(0, ebitS * driverAssumptions.taxRate);
    const nopatS = ebitS - taxS;
    const dsoV = pr.dso ?? baseline.wcBaseline.dso0;
    const dioV = pr.dio ?? baseline.wcBaseline.dio0;
    const dpoV = pr.dpo ?? baseline.wcBaseline.dpo0;
    const arS = (dsoV / 365) * revS;
    const invS = (dioV / 365) * cogsS;
    const apS = (dpoV / 365) * cogsS;
    const nwcS = arS + invS - apS;
    const capexS = revS * capexPct;
    const sbcS = revS * sbcPct;

    setFormulaCell(wsDcf.getCell(15, colIdx), `${prevCol}15*(1+${col}5)`, revS, {
      numFmt: NUM_MONEY,
      bold: true,
    });
    setFormulaCell(wsDcf.getCell(16, colIdx), `${col}15*MAX(0.15,1-(${col}6+0.08))`, cogsS, {
      numFmt: NUM_MONEY,
    });
    setFormulaCell(wsDcf.getCell(17, colIdx), `${col}15*${col}6`, ebitdaS, { numFmt: NUM_MONEY, bold: true });
    setFormulaCell(wsDcf.getCell(18, colIdx), `${col}15*${col}7`, daS, { numFmt: NUM_MONEY });
    setFormulaCell(wsDcf.getCell(19, colIdx), `${col}17-${col}18`, ebitS, { numFmt: NUM_MONEY, bold: true });
    setFormulaCell(wsDcf.getCell(20, colIdx), `MAX(0,${col}19*${col}8)`, taxS, { numFmt: NUM_MONEY });
    setFormulaCell(wsDcf.getCell(21, colIdx), `${col}19-${col}20`, nopatS, { numFmt: NUM_MONEY, bold: true });
    setFormulaCell(wsDcf.getCell(22, colIdx), `(${col}10/365)*${col}15`, arS, { numFmt: NUM_MONEY });
    setFormulaCell(wsDcf.getCell(23, colIdx), `(${col}11/365)*${col}16`, invS, { numFmt: NUM_MONEY });
    setFormulaCell(wsDcf.getCell(24, colIdx), `(${col}12/365)*${col}16`, apS, { numFmt: NUM_MONEY });
    setFormulaCell(wsDcf.getCell(25, colIdx), `${col}22+${col}23-${col}24`, nwcS, {
      numFmt: NUM_MONEY,
      bold: true,
    });
    setFormulaCell(wsDcf.getCell(26, colIdx), `${col}25-${prevCol}25`, (pr.changeInNwc ?? 0) * sFactor, {
      numFmt: NUM_MONEY,
    });
    setFormulaCell(wsDcf.getCell(27, colIdx), `${col}15*${col}9`, capexS, { numFmt: NUM_MONEY });
    setFormulaCell(wsDcf.getCell(28, colIdx), `${col}15*${col}13`, sbcS, { numFmt: NUM_MONEY });

    const fullFcffS = (pr.cashFlow / (idx === 0 ? val.stubFraction : 1)) * sFactor;
    setFormulaCell(
      wsDcf.getCell(29, colIdx),
      `${col}21+${col}18-${col}27-${col}26-${col}28`,
      fullFcffS,
      { numFmt: NUM_MONEY, bold: true }
    );

    if (idx === 0) {
      setFormulaCell(wsDcf.getCell(30, colIdx), `${col}29*'Assumptions & WACC'!$C$6`, pr.cashFlow * sFactor, {
        numFmt: NUM_MONEY,
        isCrossSheet: true,
        bold: true,
      });
      setFormulaCell(wsDcf.getCell(31, colIdx), `'Assumptions & WACC'!$C$6/2`, pr.discountExponent ?? 0.5, {
        numFmt: NUM_DEC2,
        isCrossSheet: true,
      });
    } else {
      setFormulaCell(wsDcf.getCell(30, colIdx), `${col}29`, pr.cashFlow * sFactor, {
        numFmt: NUM_MONEY,
        bold: true,
      });
      setFormulaCell(
        wsDcf.getCell(31, colIdx),
        `IF('Assumptions & WACC'!$C$6<1,'Assumptions & WACC'!$C$6+${pr.year - 1.5},${pr.year - 0.5})`,
        pr.discountExponent ?? pr.year - 0.5,
        { numFmt: NUM_DEC2, isCrossSheet: true }
      );
    }

    setFormulaCell(
      wsDcf.getCell(32, colIdx),
      `1/((1+'Assumptions & WACC'!$C$24)^${col}31)`,
      pr.discountFactor,
      { numFmt: "0.000", isCrossSheet: true }
    );
    setFormulaCell(wsDcf.getCell(33, colIdx), `${col}30*${col}32`, pr.presentValue * sFactor, {
      numFmt: NUM_MONEY,
      bold: true,
      totalFill: true,
    });
  });

  // Dual Terminal Value & Full EV-to-Equity TSM Bridge Block (Rows 35–55)
  wsDcf.getCell(35, 2).value = "Dual Terminal Value Cross-Check & Full EV-to-Equity Bridge";
  wsDcf.getCell(35, 2).font = FONT_SECTION;
  wsDcf.getCell(35, 2).fill = FILL_SECTION_MINT;
  wsDcf.getCell(35, 3).fill = FILL_SECTION_MINT;

  const bridgeRows: [number, string][] = [
    [36, "Sum of PV of Explicit FCFF"],
    [37, "Terminal Discount Exponent (t_TV)"],
    [38, "Method A: Perpetuity Growth Terminal Value (TV_GGM)"],
    [39, "PV of Perpetuity Terminal Value"],
    [40, "Implied Exit EV/EBITDA Multiple (from Perpetuity)"],
    [41, "Method B: Exit EV/EBITDA Multiple Terminal Value (TV_Exit)"],
    [42, "PV of Exit Multiple Terminal Value"],
    [43, "Implied Perpetual Growth Rate g∞ (from Exit Multiple)"],
    [44, "Selected / Blended PV of Terminal Value"],
    [45, `Implied Enterprise Value (${scale.unitHeaderLabel})`],
    [46, "Less: Total Debt (incl. Normalized Lease Liabilities)"],
    [47, "Less: Preferred Stock / Preference Capital"],
    [48, "Less: Minority / Non-Controlling Interest (NCI)"],
    [49, "Plus: Cash & Marketable Securities"],
    [50, "Plus: Non-Operating Investments & Associates"],
    [51, `Implied Equity Value (${scale.unitHeaderLabel})`],
    [52, `Implied Equity Value (${snapshot.tradingCurrency} Scaled)`],
    [53, "TSM Diluted Traded Shares / ADRs"],
    [54, `Intrinsic Fair Value per Diluted Share (${snapshot.tradingCurrency})`],
    [55, `Current Market Price (${snapshot.tradingCurrency})`],
    [56, "Implied Upside / (Downside) %"],
  ];
  for (const [rIdx, lbl] of bridgeRows) {
    wsDcf.getCell(rIdx, 2).value = lbl;
    if ([36, 44, 45, 51, 54, 56].includes(rIdx)) wsDcf.getCell(rIdx, 2).font = FONT_BLACK_BOLD;
  }

  const pvExpS = val.pvExplicitCashFlowsReporting * sFactor;
  const dt = val.dualTerminal;
  const tvExpVal = driverAssumptions.useStubPeriod ? val.stubFraction + nYears - 1 : nYears - 0.5;

  setFormulaCell(wsDcf.getCell(36, 3), `SUM(D33:${lastProjCol}33)`, pvExpS, {
    numFmt: NUM_MONEY,
    bold: true,
  });
  setFormulaCell(
    wsDcf.getCell(37, 3),
    `IF('Assumptions & WACC'!$C$6<1,'Assumptions & WACC'!$C$6+${nYears - 1},${nYears - 0.5})`,
    tvExpVal,
    { numFmt: NUM_DEC2, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(38, 3),
    `IF('Assumptions & WACC'!$C$24<='Assumptions & WACC'!$C$26,0,(${lastProjCol}29*(1+'Assumptions & WACC'!$C$26))/('Assumptions & WACC'!$C$24-'Assumptions & WACC'!$C$26))`,
    (dt?.perpetuityTvReporting ?? val.terminalValueReporting) * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(39, 3),
    `C38/((1+'Assumptions & WACC'!$C$24)^C37)`,
    (dt?.pvPerpetuityTvReporting ?? val.pvTerminalReporting) * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(40, 3),
    `IFERROR(C38/${lastProjCol}17,0)`,
    dt?.impliedExitMultipleFromPerpetuity ?? 0,
    { numFmt: NUM_MULT }
  );
  setFormulaCell(
    wsDcf.getCell(41, 3),
    `MAX(0,${lastProjCol}17*'Assumptions & WACC'!$C$27)`,
    (dt?.exitMultipleTvReporting ?? 0) * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(42, 3),
    `C41/((1+'Assumptions & WACC'!$C$24)^C37)`,
    (dt?.pvExitMultipleTvReporting ?? 0) * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(43, 3),
    `IFERROR(('Assumptions & WACC'!$C$24*C41-${lastProjCol}29)/(C41+${lastProjCol}29),0)`,
    dt?.impliedPerpetualGrowthFromMultiple ?? 0,
    { numFmt: NUM_PCT2, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(44, 3),
    `'Assumptions & WACC'!$C$28*C39+(1-'Assumptions & WACC'!$C$28)*C42`,
    val.pvTerminalReporting * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true, bold: true }
  );
  setFormulaCell(wsDcf.getCell(45, 3), `C36+C44`, val.enterpriseValueReporting * sFactor, {
    numFmt: NUM_MONEY,
    bold: true,
    totalFill: true,
  });

  const eb = val.equityBridge;
  setFormulaCell(
    wsDcf.getCell(46, 3),
    `'Assumptions & WACC'!C22`,
    (eb?.totalDebtInclLeasesReporting ?? baseline.debtReporting) * sFactor,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setInputCell(wsDcf.getCell(47, 3), (eb?.preferredStockReporting ?? 0) * sFactor, NUM_MONEY);
  setInputCell(wsDcf.getCell(48, 3), (eb?.minorityInterestReporting ?? 0) * sFactor, NUM_MONEY);
  setInputCell(wsDcf.getCell(49, 3), (eb?.cashAndMarketableReporting ?? baseline.cashReporting) * sFactor, NUM_MONEY);
  setInputCell(wsDcf.getCell(50, 3), (eb?.nonOperatingInvestmentsReporting ?? 0) * sFactor, NUM_MONEY);

  setFormulaCell(wsDcf.getCell(51, 3), `C45-C46-C47-C48+C49+C50`, val.equityValueReporting * sFactor, {
    numFmt: NUM_MONEY,
    bold: true,
    totalFill: true,
  });
  setFormulaCell(
    wsDcf.getCell(52, 3),
    `C51*'Assumptions & WACC'!$C$34`,
    val.equityValueReporting * sFactor * effectiveFxSheetToTrading,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setFormulaCell(
    wsDcf.getCell(53, 3),
    `'Assumptions & WACC'!C32`,
    basicTradedScaled + optionTradedScaled + rsuAndConvTradedScaled,
    { numFmt: NUM_MONEY, isCrossSheet: true }
  );
  setFormulaCell(wsDcf.getCell(54, 3), `IFERROR(C52/C53,0)`, val.intrinsicValuePerShare, {
    numFmt: NUM_PRICE,
    bold: true,
    totalFill: true,
  });
  setFormulaCell(wsDcf.getCell(55, 3), `'Assumptions & WACC'!C33`, snapshot.price, {
    numFmt: NUM_PRICE,
    isCrossSheet: true,
  });
  setFormulaCell(wsDcf.getCell(56, 3), `IFERROR(C54/C55-1,0)`, val.upside, {
    numFmt: NUM_PCT,
    bold: true,
    totalFill: true,
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 4: PEER COMPS & BOTTOM-UP HAMADA BETA
  // ═══════════════════════════════════════════════════════════════════════════
  styleBanner(
    wsComps,
    `${snapshot.name} (${snapshot.symbol}) — Calendarized Peer Comps & Bottom-Up Hamada Beta`,
    `Hamada Unlevering Formula: β_U = β_L / [1 + (1 - τ) × (D/E)] · Target Relevered Beta links directly to 'Assumptions & WACC'!C13`,
    8
  );
  const compHeaders = [
    "Symbol",
    "Comparable Company",
    "Levered Beta (β_L)",
    "Debt / Equity (D/E)",
    "Effective Tax (τ)",
    "Unlevered Beta (β_U)",
    "Calendarized P/E",
    "ROIC %",
  ];
  compHeaders.forEach((h, i) => {
    const colIdx = 1 + i;
    wsComps.getColumn(colIdx).width = i === 1 ? 32 : 17;
    const c = wsComps.getCell(4, colIdx);
    c.value = h;
    c.font = FONT_HEADER_WHITE;
    c.fill = FILL_HEADER_NAVY;
  });

  const peerList = peers.length > 0 ? peers.slice(0, 6) : [
    { symbol: "PEER1", name: "Sector Comparable A", exchange: "GLOBAL", country: snapshot.country, sector: snapshot.sector || "Equities", industry: snapshot.industry || "General", tradingCurrency: snapshot.tradingCurrency, reportingCurrency: snapshot.reportingCurrency, peTtm: 24.0, roic: 0.22 },
  ];
  const betaSamples = buildPeerBetaSamples(peerList);

  peerList.forEach((p, idx) => {
    const rIdx = 5 + idx;
    const bs = betaSamples[idx];
    wsComps.getCell(rIdx, 1).value = p.symbol;
    wsComps.getCell(rIdx, 1).font = FONT_BLACK_BOLD;
    wsComps.getCell(rIdx, 2).value = p.name;
    setInputCell(wsComps.getCell(rIdx, 3), bs.leveredBeta, NUM_DEC2);
    setInputCell(wsComps.getCell(rIdx, 4), bs.debtToEquity, NUM_DEC2);
    setInputCell(wsComps.getCell(rIdx, 5), bs.taxRate, NUM_PCT);

    const betaU = bs.leveredBeta / (1 + (1 - bs.taxRate) * bs.debtToEquity);
    setFormulaCell(wsComps.getCell(rIdx, 6), `C${rIdx}/(1+(1-E${rIdx})*D${rIdx})`, betaU, {
      numFmt: NUM_DEC2,
      bold: true,
    });
    setInputCell(wsComps.getCell(rIdx, 7), p.peTtm ?? 22.0, NUM_MULT, false);
    setInputCell(wsComps.getCell(rIdx, 8), p.roic ?? 0.18, NUM_PCT, false);
  });

  const lastPeerRow = 4 + peerList.length;
  wsComps.getCell(12, 2).value = "Peer Median Multiples & Unlevered Beta (β_U,median)";
  wsComps.getCell(12, 2).font = FONT_BLACK_BOLD;
  setFormulaCell(
    wsComps.getCell(12, 6),
    `MEDIAN(F5:F${lastPeerRow})`,
    val.hamada?.peerMedianUnleveredBeta ?? 0.9,
    { numFmt: NUM_DEC2, bold: true, totalFill: true }
  );
  setFormulaCell(wsComps.getCell(12, 7), `MEDIAN(G5:G${lastPeerRow})`, 24.0, {
    numFmt: NUM_MULT,
    bold: true,
    totalFill: true,
  });
  setFormulaCell(wsComps.getCell(12, 8), `MEDIAN(H5:H${lastPeerRow})`, 0.2, {
    numFmt: NUM_PCT,
    bold: true,
    totalFill: true,
  });

  wsComps.getCell(13, 2).value = `${snapshot.symbol} Target Debt / Equity (D/E)`;
  setFormulaCell(
    wsComps.getCell(13, 6),
    `IFERROR('Assumptions & WACC'!C22/'Assumptions & WACC'!C21,0)`,
    val.hamada?.targetDebtToEquity ?? 0.2,
    { numFmt: NUM_DEC2, isCrossSheet: true }
  );
  wsComps.getCell(14, 2).value = `${snapshot.symbol} Marginal Tax Rate (τ)`;
  setFormulaCell(wsComps.getCell(14, 6), `'Assumptions & WACC'!C18`, driverAssumptions.taxRate, {
    numFmt: NUM_PCT,
    isCrossSheet: true,
  });
  wsComps.getCell(15, 2).value = `${snapshot.symbol} Relevered Bottom-Up Hamada Beta (β_L)`;
  wsComps.getCell(15, 2).font = FONT_BLACK_BOLD;
  setFormulaCell(
    wsComps.getCell(15, 6),
    `F12*(1+(1-F14)*F13)`,
    val.hamada?.releveredBeta ?? driverAssumptions.beta,
    { numFmt: NUM_DEC2, bold: true, totalFill: true }
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 5: DUAL 5x5 LIVE-FORMULA SENSITIVITY MATRICES
  // ═══════════════════════════════════════════════════════════════════════════
  styleBanner(
    wsSens,
    `${snapshot.name} (${snapshot.symbol}) — Dual 5×5 Live-Formula Sensitivity Heatmaps (${snapshot.tradingCurrency}/share)`,
    `Grid 1: WACC × Perpetuity Growth (g∞) · Grid 2: WACC × Exit EV/EBITDA Multiple · 100% Dynamic Cross-Sheet Formulas`,
    8
  );
  wsSens.getColumn(1).width = 4;
  wsSens.getColumn(2).width = 22;
  for (let c = 3; c <= 7; c++) wsSens.getColumn(c).width = 16;

  const waccAxes = [-0.02, -0.01, 0, 0.01, 0.02].map((d) => Number(Math.max(0.035, val.wacc + d).toFixed(4)));
  const gAxes = [-0.01, -0.005, 0, 0.005, 0.01].map((d) =>
    Number(Math.max(0, driverAssumptions.terminalGrowth + d).toFixed(4))
  );
  const baseExitMult = val.dualTerminal?.exitMultipleUsed ?? 14.0;
  const multAxes = [-3.0, -1.5, 0, 1.5, 3.0].map((d) => Number(Math.max(3.0, baseExitMult + d).toFixed(1)));

  // Helper building explicit PV sum formula over `'DCF & Equity Bridge'` columns D..lastProjCol for an arbitrary WACC cell ref `wRef`
  const explicitPvSumExpr = (wRef: string) =>
    projRows
      .map((_, idx) => {
        const col = colLetter(4 + idx);
        return `('DCF & Equity Bridge'!$${col}$30/((1+${wRef})^'DCF & Equity Bridge'!$${col}$31))`;
      })
      .join("+");

  // Grid 1: WACC × Terminal Growth (Rows 4..10)
  wsSens.getCell(4, 2).value = "Grid 1: WACC \\ Term. g";
  wsSens.getCell(4, 2).font = FONT_HEADER_WHITE;
  wsSens.getCell(4, 2).fill = FILL_HEADER_NAVY;
  gAxes.forEach((gVal, j) => {
    setInputCell(wsSens.getCell(4, 3 + j), gVal, NUM_PCT2);
  });

  waccAxes.forEach((wVal, i) => {
    const rIdx = 5 + i;
    setInputCell(wsSens.getCell(rIdx, 2), wVal, NUM_PCT2);
    const wRef = `$B${rIdx}`;

    gAxes.forEach((gVal, j) => {
      const cIdx = 3 + j;
      const gRef = `${colLetter(cIdx)}$4`;
      const expPv = explicitPvSumExpr(wRef);
      const tvPv = `(('DCF & Equity Bridge'!$${lastProjCol}$29*(1+${gRef}))/(${wRef}-${gRef}))/((1+${wRef})^'DCF & Equity Bridge'!$C$37)`;
      const eqRep = `((${expPv})+${tvPv}-'DCF & Equity Bridge'!$C$46-'DCF & Equity Bridge'!$C$47-'DCF & Equity Bridge'!$C$48+'DCF & Equity Bridge'!$C$49+'DCF & Equity Bridge'!$C$50)`;
      const formula = `IF(${wRef}<=${gRef}+0.002,0,((${eqRep})*'Assumptions & WACC'!$C$34)/'DCF & Equity Bridge'!$C$53)`;

      setFormulaCell(wsSens.getCell(rIdx, cIdx), formula, undefined, {
        numFmt: NUM_PRICE,
        isCrossSheet: true,
        bold: i === 2 && j === 2,
        totalFill: i === 2 && j === 2,
      });
      void gVal;
    });
  });

  // Grid 2: WACC × Exit EV/EBITDA Multiple (Rows 12..18)
  wsSens.getCell(12, 2).value = "Grid 2: WACC \\ Exit Mult";
  wsSens.getCell(12, 2).font = FONT_HEADER_WHITE;
  wsSens.getCell(12, 2).fill = FILL_HEADER_NAVY;
  multAxes.forEach((mVal, j) => {
    setInputCell(wsSens.getCell(12, 3 + j), mVal, NUM_MULT);
  });

  waccAxes.forEach((wVal, i) => {
    const rIdx = 13 + i;
    setInputCell(wsSens.getCell(rIdx, 2), wVal, NUM_PCT2);
    const wRef = `$B${rIdx}`;

    multAxes.forEach((_, j) => {
      const cIdx = 3 + j;
      const mRef = `${colLetter(cIdx)}$12`;
      const expPv = explicitPvSumExpr(wRef);
      const tvPv = `MAX(0,'DCF & Equity Bridge'!$${lastProjCol}$17*${mRef})/((1+${wRef})^'DCF & Equity Bridge'!$C$37)`;
      const eqRep = `((${expPv})+${tvPv}-'DCF & Equity Bridge'!$C$46-'DCF & Equity Bridge'!$C$47-'DCF & Equity Bridge'!$C$48+'DCF & Equity Bridge'!$C$49+'DCF & Equity Bridge'!$C$50)`;
      const formula = `((${eqRep})*'Assumptions & WACC'!$C$34)/'DCF & Equity Bridge'!$C$53`;

      setFormulaCell(wsSens.getCell(rIdx, cIdx), formula, undefined, {
        numFmt: NUM_PRICE,
        isCrossSheet: true,
        bold: i === 2 && j === 2,
        totalFill: i === 2 && j === 2,
      });
    });
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
