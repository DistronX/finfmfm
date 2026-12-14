import type { FinancialLineItems, FinancialPeriod } from "@/lib/domain/schemas";

const FLOW_KEYS: (keyof FinancialLineItems)[] = [
  "totalRevenue",
  "grossProfit",
  "operatingIncome",
  "ebitda",
  "netIncome",
  "pretaxIncome",
  "taxProvision",
  "interestExpense",
  "researchAndDevelopment",
  "sellingGeneralAdmin",
  "depreciationAmortization",
  "netInterestIncome",
  "operatingCashFlow",
  "capitalExpenditure",
  "freeCashFlow",
  "stockBasedCompensation",
  "dividendsPaid",
];

const BALANCE_KEYS: (keyof FinancialLineItems)[] = [
  "totalAssets",
  "totalLiabilities",
  "stockholdersEquity",
  "tangibleBookValue",
  "totalDebt",
  "cashAndShortTermInvestments",
  "currentAssets",
  "currentLiabilities",
  "inventory",
  "accountsReceivable",
  "propertyPlantEquipmentGross",
  "propertyPlantEquipmentNet",
  "ordinarySharesNumber",
  "retainedEarnings",
];

/**
 * Constructs a true Trailing Twelve Months (TTM) statement from the latest 4 discrete quarterly
 * periods (flow items summed over 4 quarters, balance sheet items taken from the newest quarter).
 * Falls back cleanly to the newest annual statement if <4 quarters exist.
 */
export function buildTtmStatement(
  quarterly: FinancialPeriod[],
  annual: FinancialPeriod[]
): { ttm: FinancialPeriod | null; fromQuarters: boolean } {
  const sortedQ = [...quarterly].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  if (sortedQ.length >= 4) {
    const last4 = sortedQ.slice(-4);
    const newestQ = last4[last4.length - 1];
    const items: FinancialLineItems = {};

    for (const key of FLOW_KEYS) {
      let sum = 0;
      let count = 0;
      for (const q of last4) {
        const v = q.items[key];
        if (typeof v === "number" && Number.isFinite(v)) {
          sum += v;
          count += 1;
        }
      }
      // Require all 4 quarters for primary flow metrics, or >=3 scaled if minor item missing 1 quarter
      if (count === 4) {
        items[key] = sum;
      } else if (count === 3 && key !== "totalRevenue" && key !== "netIncome") {
        items[key] = (sum / 3) * 4;
      } else {
        items[key] = null;
      }
    }

    // Derive FCF if OCF and CapEx are present
    if (items.freeCashFlow == null && items.operatingCashFlow != null && items.capitalExpenditure != null) {
      const capexSigned = items.capitalExpenditure <= 0 ? items.capitalExpenditure : -Math.abs(items.capitalExpenditure);
      items.freeCashFlow = items.operatingCashFlow + capexSigned;
    }

    const sortedA = [...annual].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
    const latestAnnual = sortedA[sortedA.length - 1];

    for (const key of BALANCE_KEYS) {
      const qVal = newestQ.items[key];
      if (typeof qVal === "number" && Number.isFinite(qVal)) {
        items[key] = qVal;
      } else if (latestAnnual && typeof latestAnnual.items[key] === "number") {
        items[key] = latestAnnual.items[key];
      } else {
        items[key] = null;
      }
    }

    // Only accept quarterly TTM if revenue or netInterestIncome is valid
    if (items.totalRevenue != null || items.netInterestIncome != null) {
      return {
        ttm: {
          periodEnd: newestQ.periodEnd,
          periodType: "ttm",
          currency: newestQ.currency,
          items,
        },
        fromQuarters: true,
      };
    }
  }

  const sortedA = [...annual].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  if (sortedA.length > 0) {
    const newestA = sortedA[sortedA.length - 1];
    const items = { ...newestA.items };
    if (items.freeCashFlow == null && items.operatingCashFlow != null && items.capitalExpenditure != null) {
      const capexSigned = items.capitalExpenditure <= 0 ? items.capitalExpenditure : -Math.abs(items.capitalExpenditure);
      items.freeCashFlow = items.operatingCashFlow + capexSigned;
    }
    return {
      ttm: {
        periodEnd: newestA.periodEnd,
        periodType: "ttm",
        currency: newestA.currency,
        items,
      },
      fromQuarters: false,
    };
  }

  return { ttm: null, fromQuarters: false };
}

/**
 * Reconciles ADR / Cross-Listing share count mismatches.
 * For example, TSM ADR trades in USD with 1 ADR = 5 ordinary TWSE shares, while financial statements
 * report ordinary share counts (~25.9B shares vs ~5.18B ADR-equivalent units).
 * By comparing `marketCapTrading / price` (implied traded share units) against statement `ordinaryShares`,
 * we infer the ADR conversion ratio when not explicitly provided and ensure per-share valuation matches the traded ticker!
 */
export function reconcileSharesAndAdrRatio(params: {
  priceTrading: number;
  marketCapTrading: number | null;
  infoSharesOutstanding: number | null;
  statementOrdinaryShares: number | null;
  explicitAdrRatio?: number | null;
}): { tradedShares: number | null; adrRatio: number; adrAdjusted: boolean } {
  const { priceTrading, marketCapTrading, infoSharesOutstanding, statementOrdinaryShares, explicitAdrRatio } = params;

  const impliedFromMcap =
    marketCapTrading && priceTrading > 0 ? marketCapTrading / priceTrading : null;

  if (explicitAdrRatio && explicitAdrRatio > 0 && explicitAdrRatio !== 1) {
    const tradedShares =
      impliedFromMcap ??
      infoSharesOutstanding ??
      (statementOrdinaryShares ? statementOrdinaryShares / explicitAdrRatio : null);
    return { tradedShares, adrRatio: explicitAdrRatio, adrAdjusted: true };
  }

  // Detect ADR ratio automatically when statement ordinary shares diverge sharply from market-cap implied traded units
  if (impliedFromMcap && statementOrdinaryShares && impliedFromMcap > 0 && statementOrdinaryShares > 0) {
    const rawRatio = statementOrdinaryShares / impliedFromMcap;
    // Common ADR ratios: 2, 4, 5, 8, 10, 20, 0.5, etc. Check if rawRatio is >= 1.75 or <= 0.6
    if (rawRatio >= 1.75 || rawRatio <= 0.6) {
      const snapped = rawRatio >= 1 ? Math.round(rawRatio) : Number(rawRatio.toFixed(2));
      return {
        tradedShares: impliedFromMcap,
        adrRatio: snapped > 0 ? snapped : 1,
        adrAdjusted: true,
      };
    }
  }

  const tradedShares = impliedFromMcap ?? infoSharesOutstanding ?? statementOrdinaryShares ?? null;
  return { tradedShares, adrRatio: 1, adrAdjusted: false };
}

/** Converts a monetary figure from reportingCurrency into tradingCurrency. */
export function toTradingCurrency(amountReporting: number | null | undefined, fxRateReportingToTrading: number): number | null {
  if (amountReporting == null || !Number.isFinite(amountReporting)) return null;
  return amountReporting * fxRateReportingToTrading;
}

/** Converts a monetary figure from tradingCurrency into reportingCurrency. */
export function toReportingCurrency(amountTrading: number | null | undefined, fxRateReportingToTrading: number): number | null {
  if (amountTrading == null || !Number.isFinite(amountTrading) || fxRateReportingToTrading <= 0) return null;
  return amountTrading / fxRateReportingToTrading;
}
