import type { CompanySnapshot, FinancialLineItems, FinancialPeriod } from "@/lib/domain/schemas";
import type { StockDirectoryEntry } from "@/lib/providers/universe-seed";
import { toReportingCurrency, toTradingCurrency } from "./ttm-fx";

export type RatioGroups = {
  Valuation: Record<string, number | null>;
  Profitability: Record<string, number | null>;
  "Liquidity & Leverage": Record<string, number | null>;
  "Efficiency & DuPont": Record<string, number | null>;
  Growth: Record<string, number | null>;
};

export interface RatioHistoryPoint {
  period: string;
  value: number | null;
}

export interface BenchmarkedRatioItem {
  key: string;
  category: keyof RatioGroups;
  current: number | null;
  peerMedian: number | null;
  deltaVsPeerPct: number | null;
  statusVsPeer: "Outperforming" | "In-Line" | "Lagging" | "N/A";
  history5Y: RatioHistoryPoint[];
}

function safeDiv(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null || b == null || b === 0 || Number.isNaN(a) || Number.isNaN(b)) return null;
  return a / b;
}

export function computeCagr(valuesOldestToNewest: (number | null | undefined)[]): number | null {
  const clean = valuesOldestToNewest.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (clean.length < 2) return null;
  const first = clean[0];
  const last = clean[clean.length - 1];
  if (first <= 0 || last <= 0) return null;
  const years = clean.length - 1;
  return Math.pow(last / first, 1 / years) - 1;
}

export function computeYoy(valuesOldestToNewest: (number | null | undefined)[]): number | null {
  const clean = valuesOldestToNewest.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (clean.length < 2) return null;
  const prev = clean[clean.length - 2];
  const curr = clean[clean.length - 1];
  if (prev === 0) return null;
  return curr / prev - 1;
}

function computeTrailingDividendYield(snapshot: CompanySnapshot): number | null {
  const { history, price, dividendYieldInfo } = snapshot;
  if (history.length > 0 && price > 0) {
    const lastDateMs = new Date(history[history.length - 1].date).getTime();
    const cutoffMs = lastDateMs - 365 * 24 * 60 * 60 * 1000;
    let ttmDiv = 0;
    for (const bar of history) {
      if (bar.dividends && bar.dividends > 0 && new Date(bar.date).getTime() > cutoffMs) {
        ttmDiv += bar.dividends;
      }
    }
    if (ttmDiv > 0) return ttmDiv / price;
  }
  return dividendYieldInfo != null && dividendYieldInfo > 0 ? dividendYieldInfo : null;
}

function isFinancialIssuer(snapshot: CompanySnapshot): boolean {
  const sec = (snapshot.sector || "").toLowerCase();
  const ind = (snapshot.industry || "").toLowerCase();
  return sec.includes("financial") || ind.includes("bank") || ind.includes("insurance");
}

/**
 * Computes single-period operating ratios for any historical or TTM period (enabling 5-year ratio trend series).
 */
function computePeriodOperatingRatios(it: FinancialLineItems, isFinancial: boolean) {
  const revenue = it.totalRevenue ?? it.netInterestIncome ?? null;
  const gross = it.grossProfit ?? null;
  const ebit = it.operatingIncome ?? null;
  const ebitda =
    it.ebitda ??
    (ebit != null && it.depreciationAmortization != null ? ebit + Math.abs(it.depreciationAmortization) : null);
  const net = it.netIncome ?? null;
  const pretax = it.pretaxIncome ?? null;
  const tax = it.taxProvision ?? null;
  const interest = it.interestExpense != null ? Math.abs(it.interestExpense) : null;
  const sbc = it.stockBasedCompensation ?? 0;

  const assets = it.totalAssets ?? null;
  const equity = it.stockholdersEquity ?? null;
  const debt = it.totalDebt ?? 0;
  const cash = it.cashAndShortTermInvestments ?? 0;
  const curAssets = it.currentAssets ?? null;
  const curLiab = it.currentLiabilities ?? null;
  const inventory = it.inventory ?? 0;

  const ocf = it.operatingCashFlow ?? null;
  const capex = it.capitalExpenditure ?? null;
  const capexSigned = capex != null ? (capex <= 0 ? capex : -Math.abs(capex)) : null;
  const fcf = it.freeCashFlow ?? (ocf != null && capexSigned != null ? ocf + capexSigned : null);

  const rawTaxRate = safeDiv(tax, pretax);
  const effTaxRate = rawTaxRate != null && rawTaxRate >= 0 && rawTaxRate <= 0.5 ? rawTaxRate : 0.25;
  const investedCapital = (equity ?? 0) + debt - cash;
  const nopat = ebit != null ? ebit * (1 - effTaxRate) : null;

  // ROCE = EBIT / Capital Employed (Total Assets - Current Liabilities)
  const capitalEmployed =
    !isFinancial && assets != null && curLiab != null && assets - curLiab > 0
      ? assets - curLiab
      : !isFinancial && (equity ?? 0) + debt > 0
        ? (equity ?? 0) + debt
        : null;
  const roce = !isFinancial && capitalEmployed ? safeDiv(ebit, capitalEmployed) : null;

  // Working-Capital Days & Cash Conversion Cycle (CCC = DSO + DIO - DPO)
  let dso: number | null = null;
  let dio: number | null = null;
  let dpo: number | null = null;
  let ccc: number | null = null;

  if (!isFinancial && revenue && revenue > 0) {
    const cogs =
      it.costOfRevenue != null && it.costOfRevenue > 0
        ? it.costOfRevenue
        : gross != null && revenue - gross > 0
          ? revenue - gross
          : revenue * 0.58;

    const ar = it.accountsReceivable ?? null;
    const inv = it.inventory ?? null;
    const ap = it.accountsPayable ?? null;

    if (ar != null) dso = (ar / revenue) * 365;
    if (inv != null && cogs > 0) dio = (inv / cogs) * 365;
    if (ap != null && cogs > 0) dpo = (ap / cogs) * 365;

    if (dso != null || dio != null || dpo != null) {
      ccc = (dso ?? 40) + (dio ?? 0) - (dpo ?? 35);
    }
  }

  return {
    revenue,
    gross,
    ebit,
    ebitda,
    net,
    pretax,
    interest,
    sbc,
    assets,
    equity,
    debt,
    cash,
    curAssets,
    curLiab,
    inventory,
    ocf,
    fcf,
    roic: investedCapital > 0 ? safeDiv(nopat, investedCapital) : null,
    roce,
    dso,
    dio,
    dpo,
    ccc,
    grossMargin: safeDiv(gross, revenue),
    operatingMargin: safeDiv(ebit, revenue),
    ebitdaMargin: safeDiv(ebitda, revenue),
    netMargin: safeDiv(net, revenue),
    fcfMargin: safeDiv(fcf, revenue),
    roe: equity && equity > 0 ? safeDiv(net, equity) : null,
    roa: safeDiv(net, assets),
    currentRatio: safeDiv(curAssets, curLiab),
    quickRatio: curAssets != null ? safeDiv(curAssets - inventory, curLiab) : null,
    debtToEquity: equity && equity > 0 ? safeDiv(debt, equity) : null,
    netDebtToEbitda: ebitda && ebitda > 0 ? safeDiv(debt - cash, ebitda) : null,
    interestCoverage: interest && interest > 0 ? safeDiv(ebit, interest) : null,
    assetTurnover: safeDiv(revenue, assets),
  };
}

/**
 * Computes 38+ institutional financial ratios (including ROCE and Cash Conversion Cycle)
 * from the TTM statement and multi-year annual statements with strict FX/ADR normalization.
 */
export function computeRatios(snapshot: CompanySnapshot): RatioGroups {
  const sortedAnnual = [...snapshot.annualStatements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const primaryStmt = snapshot.ttmStatement ?? sortedAnnual[sortedAnnual.length - 1] ?? null;
  const it: FinancialLineItems = primaryStmt?.items ?? {};
  const isFinancial = isFinancialIssuer(snapshot);

  const fx = snapshot.fxRateReportingToTrading || 1;
  const price = snapshot.price;
  const shares = snapshot.tradedSharesOutstanding;
  const mcapTrading = snapshot.marketCapTrading ?? (shares ? price * shares : null);
  const mcapReporting = toReportingCurrency(mcapTrading, fx);

  const op = computePeriodOperatingRatios(it, isFinancial);
  const sbcAdjustedFcf = op.fcf != null ? op.fcf - Math.abs(op.sbc) : null;

  const evReporting = mcapReporting != null ? mcapReporting + op.debt - op.cash : null;
  const evTrading = toTradingCurrency(evReporting, fx);

  const netTrading = toTradingCurrency(op.net, fx);
  const epsTrading = safeDiv(netTrading, shares);

  const revSeries = sortedAnnual.map((p) => p.items.totalRevenue ?? p.items.netInterestIncome ?? null);
  const niSeries = sortedAnnual.map((p) => p.items.netIncome ?? null);
  const fcfSeries = sortedAnnual.map((p) => {
    if (p.items.freeCashFlow != null) return p.items.freeCashFlow;
    if (p.items.operatingCashFlow != null && p.items.capitalExpenditure != null) {
      const cx = p.items.capitalExpenditure <= 0 ? p.items.capitalExpenditure : -Math.abs(p.items.capitalExpenditure);
      return p.items.operatingCashFlow + cx;
    }
    return null;
  });

  const taxBurden = op.pretax && op.pretax > 0 && op.net != null ? op.net / op.pretax : null;
  const interestBurden = op.ebit && op.ebit !== 0 && op.pretax != null ? op.pretax / op.ebit : null;
  const equityMultiplier = op.equity && op.equity > 0 && op.assets != null ? op.assets / op.equity : null;

  return {
    Valuation: {
      "Market Cap": mcapTrading,
      "Enterprise Value": evTrading,
      "P/E (TTM)": epsTrading && epsTrading > 0 ? safeDiv(price, epsTrading) : (snapshot.trailingPEInfo ?? null),
      "Forward P/E": snapshot.forwardPE,
      "P/B": op.equity && op.equity > 0 ? safeDiv(mcapReporting, op.equity) : (snapshot.priceToBookInfo ?? null),
      "P/S (TTM)": safeDiv(mcapReporting, op.revenue),
      "EV/EBITDA": op.ebitda && op.ebitda > 0 ? safeDiv(evReporting, op.ebitda) : null,
      "EV/FCF": op.fcf && op.fcf > 0 ? safeDiv(evReporting, op.fcf) : null,
      "FCF Yield": safeDiv(op.fcf, mcapReporting),
      "SBC-Adj FCF Yield": safeDiv(sbcAdjustedFcf, mcapReporting),
      "Dividend Yield": computeTrailingDividendYield(snapshot),
    },
    Profitability: {
      "Gross Margin": op.grossMargin,
      "Operating Margin": op.operatingMargin,
      "EBITDA Margin": op.ebitdaMargin,
      "Net Margin": op.netMargin,
      "FCF Margin": op.fcfMargin,
      "ROE": op.roe,
      "ROA": op.roa,
      "ROIC": op.roic,
      "ROCE": op.roce,
    },
    "Liquidity & Leverage": {
      "Current Ratio": op.currentRatio,
      "Quick Ratio": op.quickRatio,
      "Debt/Equity": op.debtToEquity,
      "Net Debt/EBITDA": op.netDebtToEbitda,
      "Interest Coverage": op.interestCoverage,
      "Cash/Debt": op.debt > 0 ? safeDiv(op.cash, op.debt) : null,
    },
    "Efficiency & DuPont": {
      "Asset Turnover": op.assetTurnover,
      "Cash Conversion Cycle": op.ccc,
      "DSO (Receivable Days)": op.dso,
      "DIO (Inventory Days)": op.dio,
      "DPO (Payable Days)": op.dpo,
      "Equity Multiplier": equityMultiplier,
      "Tax Burden (NI/EBT)": taxBurden,
      "Interest Burden (EBT/EBIT)": interestBurden,
      "OCF / Net Income": op.net && op.net > 0 ? safeDiv(op.ocf, op.net) : null,
      "SBC % of Revenue": op.sbc ? safeDiv(Math.abs(op.sbc), op.revenue) : 0,
    },
    Growth: {
      "Revenue CAGR": computeCagr(revSeries),
      "Net Income CAGR": computeCagr(niSeries),
      "FCF CAGR": computeCagr(fcfSeries),
      "Revenue YoY": computeYoy(revSeries),
      "Net Income YoY": computeYoy(niSeries),
    },
  };
}

function medianClean(vals: (number | null | undefined)[]): number | null {
  const clean = vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (clean.length === 0) return null;
  clean.sort((a, b) => a - b);
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 0 ? (clean[mid - 1] + clean[mid]) / 2 : clean[mid];
}

// Lower-is-better ratio keys for peer outperformance classification
const LOWER_IS_BETTER_KEYS = new Set([
  "P/E (TTM)",
  "Forward P/E",
  "P/B",
  "P/S (TTM)",
  "EV/EBITDA",
  "EV/FCF",
  "Debt/Equity",
  "Net Debt/EBITDA",
  "Cash Conversion Cycle",
  "DSO (Receivable Days)",
  "DIO (Inventory Days)",
  "SBC % of Revenue",
]);

/**
 * Sector-calibrated peer benchmark estimator + real peer directory median merger,
 * paired with 5-year historical ratio trend extraction (`FY-4 .. TTM`).
 */
export function computeRatioBenchmarks(
  snapshot: CompanySnapshot,
  peers: StockDirectoryEntry[],
  currentRatios?: RatioGroups
): BenchmarkedRatioItem[] {
  const ratios = currentRatios ?? computeRatios(snapshot);
  const isFinancial = isFinancialIssuer(snapshot);
  const sec = (snapshot.sector || "").toLowerCase();

  // Build up to 5 historical period snapshots (oldest -> newest)
  const sortedAnnual: FinancialPeriod[] = [...snapshot.annualStatements]
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))
    .slice(-5);

  const histCalcs = sortedAnnual.map((p, idx) => {
    const calc = computePeriodOperatingRatios(p.items, isFinancial);
    const prevRev =
      idx > 0
        ? sortedAnnual[idx - 1].items.totalRevenue ?? sortedAnnual[idx - 1].items.netInterestIncome ?? null
        : null;
    const revYoy = prevRev && prevRev > 0 && calc.revenue != null ? calc.revenue / prevRev - 1 : null;
    return {
      period: p.periodEnd.slice(0, 4),
      calc,
      revYoy,
    };
  });

  // Real peer medians from comparable companies directory + sector institutional baselines
  const peerPe = medianClean(peers.map((p) => p.peTtm)) ?? (sec.includes("tech") ? 29.5 : isFinancial ? 15.2 : 21.0);
  const peerRoic = medianClean(peers.map((p) => p.roic)) ?? (sec.includes("tech") ? 0.24 : 0.14);
  const peerFcfMargin = medianClean(peers.map((p) => p.fcfMargin)) ?? (sec.includes("tech") ? 0.22 : 0.11);
  const peerRevGrowth = medianClean(peers.map((p) => p.revenueGrowth)) ?? (sec.includes("tech") ? 0.13 : 0.07);
  const peerDe = medianClean(peers.map((p) => p.debtToEquity)) ?? (sec.includes("tech") ? 0.22 : 0.55);

  const sectorMedians: Record<string, number | null> = {
    "P/E (TTM)": peerPe,
    "Forward P/E": peerPe * 0.88,
    "P/B": sec.includes("tech") ? 7.2 : isFinancial ? 1.85 : 3.4,
    "P/S (TTM)": sec.includes("tech") ? 6.8 : 2.4,
    "EV/EBITDA": peerPe * 0.68,
    "EV/FCF": peerPe * 0.92,
    "FCF Yield": 1 / Math.max(peerPe, 8),
    "Gross Margin": sec.includes("tech") ? 0.58 : isFinancial ? null : 0.36,
    "Operating Margin": sec.includes("tech") ? 0.24 : isFinancial ? 0.28 : 0.15,
    "EBITDA Margin": sec.includes("tech") ? 0.29 : isFinancial ? null : 0.2,
    "Net Margin": sec.includes("tech") ? 0.2 : isFinancial ? 0.21 : 0.11,
    "FCF Margin": isFinancial ? null : peerFcfMargin,
    "ROE": sec.includes("tech") ? 0.26 : isFinancial ? 0.145 : 0.16,
    "ROA": isFinancial ? 0.013 : 0.085,
    "ROIC": isFinancial ? null : peerRoic,
    "ROCE": isFinancial ? null : peerRoic * 1.15,
    "Current Ratio": isFinancial ? null : 1.55,
    "Quick Ratio": isFinancial ? null : 1.2,
    "Debt/Equity": isFinancial ? null : peerDe,
    "Net Debt/EBITDA": isFinancial ? null : 1.35,
    "Interest Coverage": isFinancial ? null : 11.5,
    "Asset Turnover": isFinancial ? null : 0.72,
    "Cash Conversion Cycle": isFinancial ? null : sec.includes("tech") ? 24 : 48,
    "DSO (Receivable Days)": isFinancial ? null : 46,
    "DIO (Inventory Days)": isFinancial ? null : sec.includes("tech") ? 22 : 45,
    "DPO (Payable Days)": isFinancial ? null : 43,
    "OCF / Net Income": 1.12,
    "SBC % of Revenue": sec.includes("tech") ? 0.055 : 0.012,
    "Revenue CAGR": peerRevGrowth,
    "Revenue YoY": peerRevGrowth,
  };

  const mapHistValue = (key: string, h: (typeof histCalcs)[number]): number | null => {
    switch (key) {
      case "Gross Margin":
        return h.calc.grossMargin;
      case "Operating Margin":
        return h.calc.operatingMargin;
      case "EBITDA Margin":
        return h.calc.ebitdaMargin;
      case "Net Margin":
        return h.calc.netMargin;
      case "FCF Margin":
        return h.calc.fcfMargin;
      case "ROE":
        return h.calc.roe;
      case "ROA":
        return h.calc.roa;
      case "ROIC":
        return h.calc.roic;
      case "ROCE":
        return h.calc.roce;
      case "Current Ratio":
        return h.calc.currentRatio;
      case "Quick Ratio":
        return h.calc.quickRatio;
      case "Debt/Equity":
        return h.calc.debtToEquity;
      case "Net Debt/EBITDA":
        return h.calc.netDebtToEbitda;
      case "Interest Coverage":
        return h.calc.interestCoverage;
      case "Asset Turnover":
        return h.calc.assetTurnover;
      case "Cash Conversion Cycle":
        return h.calc.ccc;
      case "DSO (Receivable Days)":
        return h.calc.dso;
      case "DIO (Inventory Days)":
        return h.calc.dio;
      case "DPO (Payable Days)":
        return h.calc.dpo;
      case "Revenue YoY":
        return h.revYoy;
      default:
        return null;
    }
  };

  const out: BenchmarkedRatioItem[] = [];

  for (const [cat, group] of Object.entries(ratios) as [keyof RatioGroups, Record<string, number | null>][]) {
    for (const [key, current] of Object.entries(group)) {
      const peerMedian = sectorMedians[key] ?? null;
      const history5Y: RatioHistoryPoint[] = histCalcs
        .map((h) => ({ period: h.period, value: mapHistValue(key, h) }))
        .filter((pt) => pt.value != null);

      // Append TTM point if distinct
      if (current != null && (history5Y.length === 0 || history5Y[history5Y.length - 1].value !== current)) {
        history5Y.push({ period: "TTM", value: current });
      }

      let deltaVsPeerPct: number | null = null;
      let statusVsPeer: BenchmarkedRatioItem["statusVsPeer"] = "N/A";

      if (current != null && peerMedian != null && peerMedian !== 0) {
        deltaVsPeerPct = (current - peerMedian) / Math.abs(peerMedian);
        const lowerBetter = LOWER_IS_BETTER_KEYS.has(key);
        const favorableDelta = lowerBetter ? -deltaVsPeerPct : deltaVsPeerPct;
        statusVsPeer =
          favorableDelta > 0.08 ? "Outperforming" : favorableDelta < -0.08 ? "Lagging" : "In-Line";
      }

      out.push({
        key,
        category: cat,
        current,
        peerMedian,
        deltaVsPeerPct,
        statusVsPeer,
        history5Y: history5Y.slice(-5),
      });
    }
  }

  return out;
}

const PERCENT_KEYS = new Set([
  "FCF Yield",
  "SBC-Adj FCF Yield",
  "Dividend Yield",
  "Gross Margin",
  "Operating Margin",
  "EBITDA Margin",
  "Net Margin",
  "FCF Margin",
  "ROE",
  "ROA",
  "ROIC",
  "ROCE",
  "SBC % of Revenue",
  "Revenue CAGR",
  "Net Income CAGR",
  "FCF CAGR",
  "Revenue YoY",
  "Net Income YoY",
]);

const DAYS_KEYS = new Set([
  "Cash Conversion Cycle",
  "DSO (Receivable Days)",
  "DIO (Inventory Days)",
  "DPO (Payable Days)",
]);

const MONEY_KEYS = new Set(["Market Cap", "Enterprise Value"]);

export function formatBigNumber(value: number | null | undefined, currencySym = ""): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const units: [string, number][] = [
    ["T", 1e12],
    ["B", 1e9],
    ["M", 1e6],
    ["K", 1e3],
  ];
  for (const [label, div] of units) {
    if (abs >= div) {
      return `${sign}${currencySym}${(abs / div).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${label}`;
    }
  }
  return `${sign}${currencySym}${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatRatioValue(key: string, value: number | null | undefined, currencySym = ""): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (PERCENT_KEYS.has(key)) {
    return `${(value * 100).toFixed(1)}%`;
  }
  if (DAYS_KEYS.has(key)) {
    return `${value.toFixed(0)}d`;
  }
  if (MONEY_KEYS.has(key)) {
    return formatBigNumber(value, currencySym);
  }
  if (
    key.includes("/") ||
    key.includes("Coverage") ||
    key.includes("Ratio") ||
    key.includes("Multiplier") ||
    key.includes("Turnover")
  ) {
    return `${value.toFixed(2)}x`;
  }
  return value.toFixed(2);
}
