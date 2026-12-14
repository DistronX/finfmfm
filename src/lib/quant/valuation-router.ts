import type {
  CompanySnapshot,
  FinancialLineItems,
  FinancialPeriod,
  ProjectionYearRow,
  ValuationAssumptions,
  ValuationModelType,
  ValuationResult,
} from "@/lib/domain/schemas";
import { normalizeAccountingMetrics } from "./accounting-normalizer";
import { buildBottomUpFcffSchedule, extractWorkingCapitalBaseline, type WorkingCapitalBaseline } from "./driver-schedule";
import { computeFullEquityBridge, computeTreasuryStockDilution } from "./equity-bridge-tsm";
import {
  type PeerBetaSample,
  computeBottomUpHamadaBeta,
  computeSovereignMacroProfile,
  syntheticCorporateSpreadFromCoverage,
} from "./hamada-wacc";
import { computeDualTerminalValue, computeStubFraction } from "./terminal-and-stub";
import { toReportingCurrency, toTradingCurrency } from "./ttm-fx";
import { detectFiscalYearEndMonth } from "./units-and-calendar";

export interface CompanyValuationBaseline {
  symbol: string;
  name: string;
  country: string;
  sector: string | null;
  industry: string | null;
  reportingCurrency: string;
  tradingCurrency: string;
  fxRateReportingToTrading: number;
  adrRatio: number;
  priceTrading: number;
  tradedShares: number;
  marketCapReporting: number;
  revenueReporting: number | null;
  ebitdaReporting: number | null;
  bookValueReporting: number | null;
  currentRoe: number | null;
  revenueGrowthHistory: Record<string, number>;
  fcffMarginHistory: Record<string, number>;
  avgFcffMargin3Y: number | null;
  medianOperatingMarginCycle: number | null;
  affoMarginCurrent: number | null;
  sbcToRevenue: number;
  debtReporting: number;
  operatingLeaseLiabilityReporting: number;
  preferredStockReporting: number;
  minorityInterestReporting: number;
  nonOperatingInvestmentsReporting: number;
  cashReporting: number;
  netDebtReporting: number;
  reportedDilutedOverhangOrdinary: number;
  beta: number | null;
  effectiveTaxRate: number | null;
  impliedCostOfDebt: number | null;
  interestCoverage: number | null;
  fiscalYearEndMonth: number;
  latestPeriodEnd: string;
  wcBaseline: WorkingCapitalBaseline;
  primaryItems: FinancialLineItems;
  historicalAnnuals: FinancialPeriod[];
  peerBetas: PeerBetaSample[];
  recommendedModel: ValuationModelType;
  snapshotContext?: CompanySnapshot;
}

export const MODEL_LABELS: Record<ValuationModelType, string> = {
  fcff_2stage: "2-Stage FCFF DCF",
  excess_return: "Bank / Financial Excess Return Model",
  reit_affo: "REIT AFFO Cash Flow Model",
  scurve_high_growth: "10-Yr High-Growth S-Curve & Dilution DCF",
  cyclical_normalized: "Through-the-Cycle Normalized Margin DCF",
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.min(Math.max(val, lo), hi);
}

export function detectOptimalValuationModel(snapshot: CompanySnapshot): ValuationModelType {
  const sec = (snapshot.sector || "").toLowerCase();
  const ind = (snapshot.industry || "").toLowerCase();

  if (
    sec.includes("financial") ||
    ind.includes("bank") ||
    ind.includes("insurance") ||
    ind.includes("capital markets") ||
    ind.includes("credit services")
  ) {
    return "excess_return";
  }

  if (sec.includes("real estate") || ind.includes("reit")) {
    return "reit_affo";
  }

  if (
    sec.includes("energy") ||
    sec.includes("basic materials") ||
    ind.includes("metals") ||
    ind.includes("mining") ||
    ind.includes("steel") ||
    ind.includes("oil & gas") ||
    ind.includes("chemicals") ||
    ind.includes("marine shipping")
  ) {
    return "cyclical_normalized";
  }

  const primary = snapshot.ttmStatement ?? snapshot.annualStatements[snapshot.annualStatements.length - 1];
  const rev = primary?.items.totalRevenue ?? 0;
  const ocf = primary?.items.operatingCashFlow ?? 0;
  const ebit = primary?.items.operatingIncome ?? 0;

  if (ind.includes("biotechnology") || (rev > 0 && ocf < 0 && ebit < 0)) {
    return "scurve_high_growth";
  }

  return "fcff_2stage";
}

/**
 * Extracts normalized company facts in reportingCurrency for all 5 valuation models + v2.5 institutional drivers.
 */
export function extractValuationBaseline(
  snapshot: CompanySnapshot,
  liveUs10Y?: number | null,
  peerBetas: PeerBetaSample[] = []
): CompanyValuationBaseline {
  const sortedAnnual = [...snapshot.annualStatements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const primary = snapshot.ttmStatement ?? sortedAnnual[sortedAnnual.length - 1] ?? null;
  const it: FinancialLineItems = primary?.items ?? {};

  const fx = snapshot.fxRateReportingToTrading || 1;
  const tradedShares = snapshot.tradedSharesOutstanding ?? 1;
  const mcapTrading = snapshot.marketCapTrading ?? snapshot.price * tradedShares;
  const mcapReporting = toReportingCurrency(mcapTrading, fx) ?? mcapTrading;

  const pretax = it.pretaxIncome ?? null;
  const tax = it.taxProvision ?? null;
  const rawTax = pretax && pretax > 0 && tax != null ? tax / pretax : null;
  const effTax = rawTax != null && rawTax >= 0 && rawTax <= 0.45 ? rawTax : null;
  const macro = computeSovereignMacroProfile(snapshot.reportingCurrency, liveUs10Y);
  const t = effTax ?? 0.25;

  const revenueGrowthHistory: Record<string, number> = {};
  const fcffMarginHistory: Record<string, number> = {};
  const opMargins: number[] = [];

  for (let i = 0; i < sortedAnnual.length; i++) {
    const p = sortedAnnual[i];
    const dateKey = p.periodEnd.slice(0, 10);
    const rev = p.items.totalRevenue ?? p.items.netInterestIncome ?? null;

    if (i > 0) {
      const prevRev = sortedAnnual[i - 1].items.totalRevenue ?? sortedAnnual[i - 1].items.netInterestIncome ?? null;
      if (rev != null && prevRev != null && prevRev > 0) {
        revenueGrowthHistory[dateKey] = Number((rev / prevRev - 1).toFixed(4));
      }
    }

    if (rev && rev > 0) {
      if (p.items.operatingIncome != null) {
        opMargins.push(p.items.operatingIncome / rev);
      }
      if (p.items.operatingCashFlow != null && p.items.capitalExpenditure != null) {
        const intr = Math.abs(p.items.interestExpense ?? 0);
        const capexSigned =
          p.items.capitalExpenditure <= 0 ? p.items.capitalExpenditure : -Math.abs(p.items.capitalExpenditure);
        const fcff = p.items.operatingCashFlow + intr * (1 - t) + capexSigned;
        fcffMarginHistory[dateKey] = Number((fcff / rev).toFixed(4));
      }
    }
  }

  const marginValues = Object.values(fcffMarginHistory);
  const tail3 = marginValues.slice(-3);
  const avgFcffMargin3Y = tail3.length > 0 ? tail3.reduce((a, b) => a + b, 0) / tail3.length : null;
  const medianOperatingMarginCycle = median(opMargins);

  const revenueReporting = it.totalRevenue ?? it.netInterestIncome ?? null;
  const da = Math.abs(it.depreciationAmortization ?? (revenueReporting ? revenueReporting * 0.035 : 0));
  const ebitdaReporting =
    it.ebitda ?? (it.operatingIncome != null ? it.operatingIncome + da : null);

  const bookValueReporting = it.stockholdersEquity ?? null;
  const currentRoe =
    bookValueReporting && bookValueReporting > 0 && it.netIncome != null
      ? it.netIncome / bookValueReporting
      : null;

  let affoMarginCurrent: number | null = null;
  if (revenueReporting && revenueReporting > 0 && it.netIncome != null) {
    const maintCapex = it.capitalExpenditure ? Math.abs(it.capitalExpenditure) * 0.25 : revenueReporting * 0.04;
    const affo = it.netIncome + Math.max(0, da) - maintCapex;
    affoMarginCurrent = affo / revenueReporting;
  }

  const sbcToRevenue =
    revenueReporting && revenueReporting > 0 && it.stockBasedCompensation
      ? Math.abs(it.stockBasedCompensation) / revenueReporting
      : 0;

  const debtReporting = it.totalDebt ?? 0;
  const cashReporting = it.cashAndShortTermInvestments ?? 0;
  const interest = it.interestExpense != null ? Math.abs(it.interestExpense) : null;
  const interestCoverage =
    interest && interest > 0 && it.operatingIncome != null ? it.operatingIncome / interest : null;

  const basicOrd = it.ordinarySharesNumber ?? tradedShares * (snapshot.adrRatio || 1);
  const dilutedOrd = it.dilutedSharesNumber ?? basicOrd;
  const reportedDilutedOverhangOrdinary = Math.max(0, dilutedOrd - basicOrd);

  const fyMonth = snapshot.fiscalYearEndMonth ?? detectFiscalYearEndMonth(sortedAnnual, snapshot.country);
  const latestPeriodEnd =
    primary?.periodEnd ?? sortedAnnual[sortedAnnual.length - 1]?.periodEnd ?? `${new Date().getUTCFullYear()}-12-31`;

  return {
    symbol: snapshot.symbol,
    name: snapshot.name,
    country: snapshot.country,
    sector: snapshot.sector,
    industry: snapshot.industry,
    reportingCurrency: snapshot.reportingCurrency,
    tradingCurrency: snapshot.tradingCurrency,
    fxRateReportingToTrading: fx,
    adrRatio: snapshot.adrRatio || 1,
    priceTrading: snapshot.price,
    tradedShares,
    marketCapReporting: mcapReporting,
    revenueReporting,
    ebitdaReporting,
    bookValueReporting,
    currentRoe,
    revenueGrowthHistory,
    fcffMarginHistory,
    avgFcffMargin3Y,
    medianOperatingMarginCycle,
    affoMarginCurrent,
    sbcToRevenue,
    debtReporting,
    operatingLeaseLiabilityReporting: it.operatingLeaseLiability ?? 0,
    preferredStockReporting: it.preferredStock ?? 0,
    minorityInterestReporting: it.minorityInterest ?? 0,
    nonOperatingInvestmentsReporting: it.nonOperatingInvestments ?? 0,
    cashReporting,
    netDebtReporting: debtReporting - cashReporting,
    reportedDilutedOverhangOrdinary,
    beta: snapshot.beta,
    effectiveTaxRate: effTax,
    impliedCostOfDebt:
      interest != null && debtReporting > 0
        ? interest / debtReporting
        : macro.nominal10YYield + syntheticCorporateSpreadFromCoverage(interestCoverage),
    interestCoverage,
    fiscalYearEndMonth: fyMonth,
    latestPeriodEnd,
    wcBaseline: extractWorkingCapitalBaseline(it),
    primaryItems: it,
    historicalAnnuals: sortedAnnual,
    peerBetas,
    recommendedModel: detectOptimalValuationModel(snapshot),
    snapshotContext: snapshot,
  };
}

export function buildHeuristicAssumptions(
  base: CompanyValuationBaseline,
  overrideModel?: ValuationModelType,
  liveUs10Y?: number | null,
  liveIndia10Y?: number | null
): ValuationAssumptions {
  const modelType = overrideModel ?? base.recommendedModel;
  const macro = computeSovereignMacroProfile(base.reportingCurrency, liveUs10Y, liveIndia10Y);
  const rf = macro.cleanRiskFreeRate;
  const erp = macro.totalEquityRiskPremium;

  const histGrowths = Object.values(base.revenueGrowthHistory);
  const gMed = median(histGrowths) ?? 0.06;
  const gStart = clamp(gMed, -0.05, 0.35);
  const tg = Number(Math.min(rf * 0.65, 0.045).toFixed(4));
  const beta = base.beta && base.beta > 0.3 && base.beta < 3.0 ? Number(base.beta.toFixed(2)) : 1.0;

  const synthSpread = syntheticCorporateSpreadFromCoverage(base.interestCoverage);
  const kdBenchmark = macro.nominal10YYield + synthSpread;
  const kd = base.impliedCostOfDebt
    ? clamp(base.impliedCostOfDebt * 0.5 + kdBenchmark * 0.5, rf, rf + 0.09)
    : kdBenchmark;

  const taxRate = Number((base.effectiveTaxRate ?? (base.reportingCurrency === "INR" ? 0.252 : 0.21)).toFixed(4));

  let years = 5;
  let targetMargin = 0.15;
  let rationaleSource = `Heuristic (${MODEL_LABELS[modelType]}): ${macro.country} (${base.reportingCurrency}) default-spread-adjusted Rf ${(rf * 100).toFixed(2)}% & ERP ${(erp * 100).toFixed(2)}%.`;

  if (modelType === "excess_return") {
    const roe = base.currentRoe ?? 0.13;
    targetMargin = Number(clamp(roe, 0.06, 0.28).toFixed(4));
    rationaleSource = `Excess Return Heuristic: projects Book Value compounding & ROE fading toward ${(targetMargin * 100).toFixed(1)}% vs Ke.`;
  } else if (modelType === "reit_affo") {
    const affo = base.affoMarginCurrent ?? base.avgFcffMargin3Y ?? 0.35;
    targetMargin = Number(clamp(affo, 0.1, 0.65).toFixed(4));
    rationaleSource = `REIT AFFO Heuristic: values Adjusted Funds From Operations (adding back real-estate D&A).`;
  } else if (modelType === "scurve_high_growth") {
    years = 10;
    targetMargin = 0.18;
    rationaleSource = `High-Growth S-Curve Heuristic: 10-year logistic margin ramp to 18% with cash-burn equity dilution adjustment.`;
  } else if (modelType === "cyclical_normalized") {
    const normOp = base.medianOperatingMarginCycle ?? 0.12;
    const normFcff = clamp(normOp * (1 - taxRate) * 0.85, 0.04, 0.3);
    targetMargin = Number(normFcff.toFixed(4));
    rationaleSource = `Cyclical Normalized Heuristic: anchors target FCFF margin to multi-year cycle median (${(targetMargin * 100).toFixed(1)}%).`;
  } else {
    const m = base.avgFcffMargin3Y != null ? clamp(base.avgFcffMargin3Y, 0.02, 0.48) : 0.12;
    targetMargin = Number(m.toFixed(4));
  }

  // Default Exit EV/EBITDA benchmark derived from current EV/EBITDA clamped to [7x, 26x]
  const currentEv = base.marketCapReporting + base.debtReporting - base.cashReporting;
  const currentEvEbitda =
    base.ebitdaReporting && base.ebitdaReporting > 0 ? currentEv / base.ebitdaReporting : 14.0;
  const exitEvEbitdaMultiple = Number(clamp(currentEvEbitda * 0.9, 7.0, 26.0).toFixed(1));

  return {
    modelType,
    years,
    growthStart: Number(gStart.toFixed(4)),
    growthEnd: Number(Math.max(Math.min(gStart, 0.065), tg).toFixed(4)),
    targetMargin,
    riskFreeRate: Number(rf.toFixed(4)),
    equityRiskPremium: Number(erp.toFixed(4)),
    beta,
    costOfDebt: Number(kd.toFixed(4)),
    taxRate,
    terminalGrowth: tg,
    subtractSbc: base.sbcToRevenue > 0.06,
    useDriverSchedule: false,
    ebitdaMarginStart: Number(base.wcBaseline.ebitdaMargin0.toFixed(4)),
    ebitdaMarginTarget: Number(clamp(base.wcBaseline.ebitdaMargin0 + 0.015, 0.06, 0.65).toFixed(4)),
    daPctOfRevenue: Number(base.wcBaseline.daPct0.toFixed(4)),
    capexPctOfRevenue: Number(base.wcBaseline.capexPct0.toFixed(4)),
    dsoDays: base.wcBaseline.dso0,
    dioDays: base.wcBaseline.dio0,
    dpoDays: base.wcBaseline.dpo0,
    accountingBasis: "LEASE_CAPITALIZED",
    capitalizeRd: false,
    rdAmortizationYears: (base.sector || "").toLowerCase().includes("health") ? 8 : 4,
    stripExceptionalItems: true,
    useBottomUpHamadaBeta: false,
    useStubPeriod: false,
    terminalMethod: "PERPETUITY",
    exitEvEbitdaMultiple,
    rationale: {
      _source: rationaleSource,
    },
  };
}

export function computeCostOfEquity(a: ValuationAssumptions, effectiveBeta?: number): number {
  const b = effectiveBeta ?? a.beta;
  return a.riskFreeRate + b * a.equityRiskPremium;
}

export function computeWacc(
  a: ValuationAssumptions,
  marketCapReporting: number | null,
  debtReporting: number,
  effectiveBeta?: number
): { wacc: number; equityWeight: number; costOfEquity: number } {
  const ke = computeCostOfEquity(a, effectiveBeta);
  if (a.modelType === "excess_return") {
    return { wacc: ke, equityWeight: 1.0, costOfEquity: ke };
  }
  const e = Math.max(0, marketCapReporting ?? 0);
  const d = Math.max(0, debtReporting);
  const total = e + d;
  const we = total > 0 ? e / total : 1.0;
  const wacc = we * ke + (1 - we) * a.costOfDebt * (1 - a.taxRate);
  return { wacc, equityWeight: we, costOfEquity: ke };
}

function linspace(start: number, end: number, count: number): number[] {
  if (count <= 1) return [end];
  const step = (end - start) / (count - 1);
  return Array.from({ length: count }, (_, i) => start + step * i);
}

/**
 * Institutional Valuation Engine executing all 5 sector models + v2.5 upgrades:
 *   - US GAAP ASC 842 vs Ind AS 116 lease normalization, R&D capitalization, SBC & exceptionals
 *   - Bottom-Up Peer Hamada Beta unlevering/relevering
 *   - Granular 5-10Y bottom-up DSO/DIO/DPO working-capital schedule (plus fast fade mode)
 *   - Stub-period mid-year discounting
 *   - Dual Terminal Value (Gordon Growth + Exit EV/EBITDA Multiple cross-check)
 *   - Full EV-to-Equity bridge (Preferred Stock, Minority Interest, Leases) + Treasury Stock Method dilution
 */
export function runValuationCore(
  base: CompanyValuationBaseline,
  assumptions: ValuationAssumptions,
  options?: { waccOverride?: number; skipReverseDcf?: boolean }
): ValuationResult {
  const modelType = assumptions.modelType ?? base.recommendedModel;
  const warnings: string[] = [];

  if (!base.tradedShares || base.tradedShares <= 0) {
    throw new Error("Traded share count unavailable — valuation cannot be computed.");
  }

  if (base.reportingCurrency !== base.tradingCurrency) {
    warnings.push(
      `Cross-currency valuation: Cash flows projected in ${base.reportingCurrency} and converted to ${base.tradingCurrency} at FX ${base.fxRateReportingToTrading.toFixed(4)} (ADR ratio ${base.adrRatio}:1).`
    );
  }

  // 1. Accounting Normalization (Leases, R&D Cap, Exceptionals, SBC)
  const normResult = base.snapshotContext
    ? normalizeAccountingMetrics(base.snapshotContext, base.primaryItems, base.historicalAnnuals, {
        targetLeaseBasis: assumptions.accountingBasis ?? "LEASE_CAPITALIZED",
        expenseSbc: assumptions.subtractSbc,
        capitalizeRd: assumptions.capitalizeRd ?? false,
        rdAmortizationYears: assumptions.rdAmortizationYears ?? 4,
        stripExceptionalItems: assumptions.stripExceptionalItems ?? true,
        pretaxCostOfDebt: assumptions.costOfDebt,
      })
    : null;

  const adjustedDebtReporting = Math.max(
    0,
    base.debtReporting + (normResult?.ledger.leaseDebtAdjustment ?? 0)
  );

  // 2. Bottom-Up Hamada Beta computation
  const currentDe =
    base.marketCapReporting > 0 ? adjustedDebtReporting / base.marketCapReporting : 0.2;
  const targetDe = assumptions.targetDebtToEquityOverride ?? currentDe;
  const hamada = computeBottomUpHamadaBeta({
    peers: base.peerBetas,
    targetDebtToEquity: targetDe,
    targetTaxRate: assumptions.taxRate,
    rawRegressionBeta: base.beta,
  });

  const activeBeta = assumptions.useBottomUpHamadaBeta ? hamada.releveredBeta : assumptions.beta;

  // 3. WACC & Stub Fraction
  const { wacc: rawWacc, equityWeight, costOfEquity } = computeWacc(
    { ...assumptions, modelType },
    base.marketCapReporting,
    adjustedDebtReporting,
    activeBeta
  );
  const r = options?.waccOverride ?? rawWacc;

  const terminalMethod = assumptions.terminalMethod ?? "PERPETUITY";
  if (terminalMethod !== "EXIT_MULTIPLE" && r <= assumptions.terminalGrowth) {
    throw new Error(
      `Discount rate (${(r * 100).toFixed(2)}%) must exceed terminal growth (${(assumptions.terminalGrowth * 100).toFixed(2)}%).`
    );
  }

  const stubInfo = computeStubFraction({
    valuationDate: assumptions.valuationDate,
    latestAnnualPeriodEnd: base.latestPeriodEnd,
    fiscalYearEndMonth: base.fiscalYearEndMonth,
  });
  const useStub = assumptions.useStubPeriod ?? false;
  const alpha = useStub ? stubInfo.stubFraction : 1.0;

  const n = assumptions.years || (modelType === "scurve_high_growth" ? 10 : 5);
  let projection: ProjectionYearRow[] = [];

  let pvExplicit = 0;
  let terminalValue = 0;
  let pvTerminal = 0;
  let enterpriseValueReporting = 0;
  let equityValueReporting = 0;
  let sbcPenaltyReporting = 0;
  let dilutionFactor = 1.0;
  let dualTerminal: ValuationResult["dualTerminal"];
  let equityBridge: ValuationResult["equityBridge"];
  let tsmDilution: ValuationResult["tsmDilution"];

  if (modelType === "excess_return") {
    // ─── Model 2: Bank / Financial Excess Return Model ───
    const growths = linspace(assumptions.growthStart, assumptions.growthEnd, n);
    const startBv =
      base.bookValueReporting && base.bookValueReporting > 0
        ? base.bookValueReporting
        : base.marketCapReporting * 0.6;
    const startRoe = clamp(base.currentRoe ?? assumptions.targetMargin, -0.05, 0.35);
    const roes = linspace(startRoe, assumptions.targetMargin, n + 1).slice(1);
    const payoutRatio = 0.35;

    let bv = startBv;
    for (let i = 0; i < n; i++) {
      const roe = roes[i];
      const netInc = bv * roe;
      const fullExcess = (roe - costOfEquity) * bv;
      const excessReturn = i === 0 && useStub ? fullExcess * alpha : fullExcess;
      const exp = useStub ? (i === 0 ? alpha : alpha + i) : i + 1;
      const df = 1 / Math.pow(1 + r, exp);
      const pv = excessReturn * df;
      pvExplicit += pv;
      bv = bv + netInc * (1 - payoutRatio);

      projection.push({
        year: i + 1,
        driverGrowth: growths[i],
        revenueOrBook: bv,
        marginOrRoe: roe,
        cashFlow: excessReturn,
        discountFactor: df,
        presentValue: pv,
        discountExponent: exp,
      });
    }

    const terminalExcess = (assumptions.targetMargin - costOfEquity) * bv;
    terminalValue =
      (terminalExcess * (1 + assumptions.terminalGrowth)) / Math.max(0.0025, r - assumptions.terminalGrowth);
    const tvExp = useStub ? alpha + (n - 1) : n;
    pvTerminal = terminalValue / Math.pow(1 + r, tvExp);
    enterpriseValueReporting = startBv + pvExplicit + pvTerminal;

    const tsm = computeTreasuryStockDilution({
      basicTradedShares: base.tradedShares,
      adrRatio: base.adrRatio,
      referenceSharePriceTrading: base.priceTrading,
      reportedDilutedOverhangOrdinary: base.reportedDilutedOverhangOrdinary,
      optionTranches: assumptions.tsmOptionTranches,
      unvestedRsusOrdinary: assumptions.tsmUnvestedRsus,
      fxRateReportingToTrading: base.fxRateReportingToTrading,
    });
    tsmDilution = tsm.dilution;

    equityValueReporting = enterpriseValueReporting - base.preferredStockReporting - base.minorityInterestReporting;
    equityBridge = {
      enterpriseValueReporting,
      reportedDebtReporting: 0,
      capitalizedLeaseLiabilityReporting: 0,
      totalDebtInclLeasesReporting: 0,
      preferredStockReporting: base.preferredStockReporting,
      minorityInterestReporting: base.minorityInterestReporting,
      cashAndMarketableReporting: 0,
      nonOperatingInvestmentsReporting: 0,
      convertibleDebtAddedBackReporting: 0,
      impliedEquityValueReporting: equityValueReporting,
    };
  } else {
    // ─── Models 1, 3, 4, 5: Revenue-Driven Cash-Flow Models (Bottom-Up Schedule OR Top-Down Fade) ───
    const baseRev = base.revenueReporting;
    if (!baseRev || baseRev <= 0) {
      throw new Error("Revenue unavailable or non-positive — cash-flow DCF cannot be run.");
    }

    let terminalYearFullFcff = 0;
    let terminalYearEbitda = 0;

    if (assumptions.useDriverSchedule) {
      const wcNorm = normResult ? extractWorkingCapitalBaseline(normResult.normalizedItems) : base.wcBaseline;
      const sched = buildBottomUpFcffSchedule({
        years: n,
        wcBase: wcNorm,
        growthStart: assumptions.growthStart,
        growthEnd: assumptions.growthEnd,
        ebitdaMarginStart: assumptions.ebitdaMarginStart ?? wcNorm.ebitdaMargin0,
        ebitdaMarginTarget:
          assumptions.ebitdaMarginTarget ??
          Math.max(assumptions.targetMargin + (assumptions.daPctOfRevenue ?? wcNorm.daPct0), 0.08),
        daPctOfRevenue: assumptions.daPctOfRevenue ?? wcNorm.daPct0,
        capexPctOfRevenue: assumptions.capexPctOfRevenue ?? wcNorm.capexPct0,
        effectiveTaxRate: assumptions.taxRate,
        dsoDays: assumptions.dsoDays ?? wcNorm.dso0,
        dioDays: assumptions.dioDays ?? wcNorm.dio0,
        dpoDays: assumptions.dpoDays ?? wcNorm.dpo0,
        expenseSbc: assumptions.subtractSbc,
        wacc: r,
        stubFraction: alpha,
        useStubPeriod: useStub,
        overrides: assumptions.driverOverrides,
      });
      projection = sched.rows;
      pvExplicit = sched.pvExplicit;
      terminalYearFullFcff = sched.terminalYearFullFcff;
      terminalYearEbitda = sched.terminalYearEbitda;
    } else {
      const growths = linspace(assumptions.growthStart, assumptions.growthEnd, n);
      let startMargin = assumptions.targetMargin;
      if (modelType === "reit_affo") {
        startMargin = base.affoMarginCurrent ?? base.avgFcffMargin3Y ?? assumptions.targetMargin;
      } else if (modelType === "cyclical_normalized") {
        startMargin =
          base.avgFcffMargin3Y != null
            ? base.avgFcffMargin3Y * 0.5 + assumptions.targetMargin * 0.5
            : assumptions.targetMargin;
      } else if (modelType === "scurve_high_growth") {
        startMargin = base.avgFcffMargin3Y ?? -0.08;
      } else {
        startMargin = base.avgFcffMargin3Y != null ? base.avgFcffMargin3Y : assumptions.targetMargin;
      }

      const margins: number[] = [];
      for (let i = 1; i <= n; i++) {
        if (modelType === "scurve_high_growth") {
          const progress = 1 / (1 + Math.exp(-0.9 * (i - n / 2)));
          const normStart = 1 / (1 + Math.exp(-0.9 * (0 - n / 2)));
          const normEnd = 1 / (1 + Math.exp(-0.9 * (n - n / 2)));
          const sWeight = (progress - normStart) / (normEnd - normStart);
          margins.push(startMargin + (assumptions.targetMargin - startMargin) * sWeight);
        } else {
          margins.push(startMargin + ((assumptions.targetMargin - startMargin) * i) / n);
        }
      }

      let rev = baseRev;
      let cumulativeBurn = 0;
      const daPct = assumptions.daPctOfRevenue ?? base.wcBaseline.daPct0;
      const capexPct = assumptions.capexPctOfRevenue ?? base.wcBaseline.capexPct0;

      for (let i = 0; i < n; i++) {
        rev *= 1 + growths[i];
        const sbcDrag = assumptions.subtractSbc ? base.sbcToRevenue * Math.max(0.4, 1 - i * 0.08) : 0;
        const effectiveMargin = margins[i] - sbcDrag;
        const fullFcf = rev * effectiveMargin;
        const fcf = i === 0 && useStub ? fullFcf * alpha : fullFcf;
        const exp = useStub ? (i === 0 ? alpha / 2 : alpha + (i + 1 - 1.5)) : i + 0.5;
        const df = 1 / Math.pow(1 + r, exp);

        if (assumptions.subtractSbc) {
          sbcPenaltyReporting += rev * sbcDrag * df;
        }
        if (fullFcf < 0) {
          cumulativeBurn += Math.abs(fullFcf);
        }

        const pv = fcf * df;
        pvExplicit += pv;

        // Populate diagnostic operating columns so UI & Excel always have complete line-item visibility
        const impliedNopat = fullFcf + rev * capexPct - rev * daPct;
        const impliedEbit = impliedNopat / Math.max(0.5, 1 - assumptions.taxRate);
        const impliedEbitda = impliedEbit + rev * daPct;

        terminalYearFullFcff = fullFcf;
        terminalYearEbitda = impliedEbitda;

        projection.push({
          year: i + 1,
          driverGrowth: growths[i],
          revenueOrBook: rev,
          marginOrRoe: effectiveMargin,
          cashFlow: fcf,
          discountFactor: df,
          presentValue: pv,
          ebitda: impliedEbitda,
          da: rev * daPct,
          ebit: impliedEbit,
          taxes: Math.max(0, impliedEbit - impliedNopat),
          nopat: impliedNopat,
          capex: rev * capexPct,
          dso: base.wcBaseline.dso0,
          dio: base.wcBaseline.dio0,
          dpo: base.wcBaseline.dpo0,
          changeInNwc: 0,
          discountExponent: exp,
        });
      }

      if (modelType === "scurve_high_growth" && cumulativeBurn > base.cashReporting * 0.7) {
        const capitalShortfall = cumulativeBurn - base.cashReporting * 0.7;
        if (base.marketCapReporting > 0) {
          dilutionFactor = 1 / (1 + capitalShortfall / base.marketCapReporting);
          warnings.push(
            `Projected cash burn requires ~${((1 - dilutionFactor) * 100).toFixed(1)}% estimated equity dilution.`
          );
        }
      }
    }

    // 4. Dual Terminal Value (Perpetuity Growth + Exit EV/EBITDA Cross-Check)
    const tvDiscountExponent = useStub ? alpha + (n - 1) : n - 0.5;
    const exitMult =
      assumptions.exitEvEbitdaMultiple ??
      (base.ebitdaReporting && base.ebitdaReporting > 0
        ? clamp((base.marketCapReporting + adjustedDebtReporting - base.cashReporting) / base.ebitdaReporting, 7, 26)
        : 14);

    const dualTvRes = computeDualTerminalValue({
      terminalYearFcff: terminalYearFullFcff,
      terminalYearEbitda,
      wacc: r,
      terminalGrowth: assumptions.terminalGrowth,
      exitEvEbitdaMultiple: exitMult,
      method: terminalMethod,
      terminalDiscountExponent: tvDiscountExponent,
    });
    dualTerminal = dualTvRes.breakdown;
    warnings.push(...dualTvRes.warnings);

    terminalValue = dualTerminal.selectedTvReporting;
    pvTerminal = dualTerminal.selectedPvTvReporting;
    enterpriseValueReporting = pvExplicit + pvTerminal;

    // 5. Treasury Stock Method (TSM) Dilution & Full EV -> Equity Bridge
    const hasCustomTsm =
      (assumptions.tsmOptionTranches && assumptions.tsmOptionTranches.length > 0) ||
      (assumptions.tsmUnvestedRsus != null && assumptions.tsmUnvestedRsus > 0) ||
      (assumptions.tsmConvertibleDebtPrincipal != null && assumptions.tsmConvertibleDebtPrincipal > 0);

    const tsm = computeTreasuryStockDilution({
      basicTradedShares: base.tradedShares,
      adrRatio: base.adrRatio,
      referenceSharePriceTrading: base.priceTrading,
      // Keep exact basic share parity when no TSM inputs are active; include XBRL overhang when TSM or driver schedule is enabled
      reportedDilutedOverhangOrdinary:
        hasCustomTsm || assumptions.useDriverSchedule ? base.reportedDilutedOverhangOrdinary : 0,
      optionTranches: assumptions.tsmOptionTranches,
      unvestedRsusOrdinary: assumptions.tsmUnvestedRsus,
      convertibleDebtPrincipalReporting: assumptions.tsmConvertibleDebtPrincipal,
      convertibleStrikeTrading: assumptions.tsmConvertibleStrike,
      fxRateReportingToTrading: base.fxRateReportingToTrading,
    });
    tsmDilution = tsm.dilution;

    equityBridge = computeFullEquityBridge({
      enterpriseValueReporting,
      reportedDebtReporting: base.debtReporting,
      leaseDebtAdjustmentReporting: normResult?.ledger.leaseDebtAdjustment ?? 0,
      preferredStockReporting: base.preferredStockReporting,
      minorityInterestReporting: base.minorityInterestReporting,
      cashAndMarketableReporting: base.cashReporting,
      nonOperatingInvestmentsReporting: base.nonOperatingInvestmentsReporting,
      convertibleDebtAddBackReporting: tsm.convertibleDebtAddBackReporting,
    });

    equityValueReporting = equityBridge.impliedEquityValueReporting * dilutionFactor;
  }

  const effectiveTradedShares = tsmDilution?.dilutedTradedShares ?? base.tradedShares;
  const equityValueTrading =
    toTradingCurrency(equityValueReporting, base.fxRateReportingToTrading) ?? equityValueReporting;
  const intrinsicValuePerShare = equityValueTrading / effectiveTradedShares;
  const upside = base.priceTrading > 0 ? intrinsicValuePerShare / base.priceTrading - 1 : 0;
  const tvShareOfEv = enterpriseValueReporting > 0 ? pvTerminal / enterpriseValueReporting : null;
  const verdict = upside > 0.15 ? "Undervalued" : upside < -0.15 ? "Overvalued" : "Fairly Valued";

  let reverseDcfImpliedGrowth: number | null = null;
  if (!options?.skipReverseDcf && base.priceTrading > 0) {
    reverseDcfImpliedGrowth = solveReverseDcfGrowth(base, { ...assumptions, modelType }, r);
  }

  return {
    modelType,
    modelLabel: MODEL_LABELS[modelType],
    reportingCurrency: base.reportingCurrency,
    tradingCurrency: base.tradingCurrency,
    fxRateReportingToTrading: base.fxRateReportingToTrading,
    adrRatio: base.adrRatio,
    wacc: r,
    costOfEquity,
    equityWeight,
    stubFraction: alpha,
    projection,
    pvExplicitCashFlowsReporting: pvExplicit,
    terminalValueReporting: terminalValue,
    pvTerminalReporting: pvTerminal,
    enterpriseValueReporting,
    netDebtReporting: adjustedDebtReporting - base.cashReporting,
    sbcPenaltyReporting,
    dilutionFactor,
    equityValueReporting,
    equityValueTrading,
    intrinsicValuePerShare,
    currentPrice: base.priceTrading,
    upside,
    tvShareOfEv,
    verdict,
    reverseDcfImpliedGrowth,
    assumptions: { ...assumptions, modelType, beta: activeBeta },
    warnings,
    hamada,
    dualTerminal,
    equityBridge,
    tsmDilution,
    accountingLedger: normResult?.ledger,
  };
}

export function solveReverseDcfGrowth(
  base: CompanyValuationBaseline,
  assumptions: ValuationAssumptions,
  waccOverride?: number
): number | null {
  if (assumptions.modelType === "excess_return") {
    let lo = 0.01;
    let hi = 0.45;
    try {
      const fLo =
        runValuationCore(base, { ...assumptions, targetMargin: lo }, { waccOverride, skipReverseDcf: true })
          .intrinsicValuePerShare - base.priceTrading;
      const fHi =
        runValuationCore(base, { ...assumptions, targetMargin: hi }, { waccOverride, skipReverseDcf: true })
          .intrinsicValuePerShare - base.priceTrading;
      if (fLo * fHi > 0) return null;
      let curLo = fLo;
      for (let iter = 0; iter < 26; iter++) {
        const mid = (lo + hi) / 2;
        const fMid =
          runValuationCore(base, { ...assumptions, targetMargin: mid }, { waccOverride, skipReverseDcf: true })
            .intrinsicValuePerShare - base.priceTrading;
        if (Math.abs(fMid) < 1e-3) return Number(mid.toFixed(4));
        if (curLo * fMid <= 0) {
          hi = mid;
        } else {
          lo = mid;
          curLo = fMid;
        }
      }
      return Number(((lo + hi) / 2).toFixed(4));
    } catch {
      return null;
    }
  }

  let lo = -0.35;
  let hi = 0.95;
  try {
    const evalAt = (g1: number) => {
      const gEnd = clamp(Math.min(g1 * 0.45, 0.12), -0.05, Math.max(assumptions.terminalGrowth, 0.12));
      return (
        runValuationCore(
          base,
          { ...assumptions, growthStart: g1, growthEnd: Math.max(gEnd, assumptions.terminalGrowth) },
          { waccOverride, skipReverseDcf: true }
        ).intrinsicValuePerShare - base.priceTrading
      );
    };

    let fLo = evalAt(lo);
    const fHi = evalAt(hi);
    if (fLo * fHi > 0) return null;

    for (let iter = 0; iter < 28; iter++) {
      const mid = (lo + hi) / 2;
      const fMid = evalAt(mid);
      if (Math.abs(fMid) < 1e-3) return Number(mid.toFixed(4));
      if (fLo * fMid <= 0) {
        hi = mid;
      } else {
        lo = mid;
        fLo = fMid;
      }
    }
    return Number(((lo + hi) / 2).toFixed(4));
  } catch {
    return null;
  }
}

export interface SensitivityGrid {
  waccValues: number[];
  terminalGrowthValues: number[];
  matrix: (number | null)[][];
}

export interface ExitMultipleSensitivityGrid {
  waccValues: number[];
  exitMultipleValues: number[];
  matrix: (number | null)[][];
}

export function buildSensitivityGrid(
  base: CompanyValuationBaseline,
  assumptions: ValuationAssumptions,
  centerWacc: number,
  waccStep = 0.01,
  gStep = 0.005,
  size = 5
): SensitivityGrid {
  const half = Math.floor(size / 2);
  const waccValues = Array.from({ length: size }, (_, i) => Number((centerWacc + (i - half) * waccStep).toFixed(4)));
  const terminalGrowthValues = Array.from({ length: size }, (_, j) =>
    Number((assumptions.terminalGrowth + (j - half) * gStep).toFixed(4))
  );

  const matrix: (number | null)[][] = waccValues.map((w) =>
    terminalGrowthValues.map((g) => {
      if (w <= g + 0.002) return null;
      try {
        return runValuationCore(
          base,
          { ...assumptions, terminalMethod: "PERPETUITY", terminalGrowth: g },
          { waccOverride: w, skipReverseDcf: true }
        ).intrinsicValuePerShare;
      } catch {
        return null;
      }
    })
  );

  return { waccValues, terminalGrowthValues, matrix };
}

/**
 * Second Institutional 5x5 Sensitivity Heatmap: `WACC × Exit EV/EBITDA Multiple`.
 */
export function buildExitMultipleSensitivityGrid(
  base: CompanyValuationBaseline,
  assumptions: ValuationAssumptions,
  centerWacc: number,
  waccStep = 0.01,
  multStep = 1.5,
  size = 5
): ExitMultipleSensitivityGrid {
  const half = Math.floor(size / 2);
  const centerMult = assumptions.exitEvEbitdaMultiple ?? 14.0;
  const waccValues = Array.from({ length: size }, (_, i) => Number((centerWacc + (i - half) * waccStep).toFixed(4)));
  const exitMultipleValues = Array.from({ length: size }, (_, j) =>
    Number(Math.max(2, centerMult + (j - half) * multStep).toFixed(1))
  );

  const matrix: (number | null)[][] = waccValues.map((w) =>
    exitMultipleValues.map((m) => {
      try {
        const res = runValuationCore(
          base,
          { ...assumptions, terminalMethod: "EXIT_MULTIPLE", exitEvEbitdaMultiple: m },
          { waccOverride: w, skipReverseDcf: true }
        );
        if (res.dualTerminal?.exitMultipleTvReporting == null) return null;
        return res.intrinsicValuePerShare;
      } catch {
        return null;
      }
    })
  );

  return { waccValues, exitMultipleValues, matrix };
}
