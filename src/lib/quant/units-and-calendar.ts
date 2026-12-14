import { currencySymbol, type FinancialLineItems, type FinancialPeriod, type UnitScaleMode } from "@/lib/domain/schemas";
import { fallbackCrossFxRate } from "./wacc-country";

export interface ScaledFormatOptions {
  mode?: UnitScaleMode;
  nativeCurrency: string;
  fxRateToUsd?: number;
  fxRateToInr?: number;
  decimals?: number;
}

const FLOW_LINE_KEYS: (keyof FinancialLineItems)[] = [
  "totalRevenue",
  "costOfRevenue",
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
  "operatingLeaseCost",
  "exceptionalItems",
  "operatingCashFlow",
  "capitalExpenditure",
  "freeCashFlow",
  "stockBasedCompensation",
  "dividendsPaid",
];

/**
 * Formats Indian Rupee amounts into institutional Indian units (`₹ Lakh Cr`, `₹ Cr`, `₹ Lakhs`)
 * using `en-IN` digit grouping (`1,23,456.78 Cr`).
 */
export function formatInrCroresLakhs(amountInr: number, decimals = 2): string {
  if (!Number.isFinite(amountInr)) return "—";
  const sign = amountInr < 0 ? "-" : "";
  const abs = Math.abs(amountInr);

  if (abs >= 1e12) {
    // 1 Lakh Crore = 10^12 INR
    return `${sign}₹${(abs / 1e12).toLocaleString("en-IN", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })} L Cr`;
  }
  if (abs >= 1e7) {
    // 1 Crore = 10^7 INR
    return `${sign}₹${(abs / 1e7).toLocaleString("en-IN", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })} Cr`;
  }
  if (abs >= 1e5) {
    // 1 Lakh = 10^5 INR
    return `${sign}₹${(abs / 1e5).toLocaleString("en-IN", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })} L`;
  }
  return `${sign}₹${abs.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/**
 * Formats USD or international currency figures into institutional Western units (`$T`, `$B`, `$M`, `$K`).
 */
export function formatWesternUnits(amount: number, sym = "$", decimals = 2): string {
  if (!Number.isFinite(amount)) return "—";
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);

  const tiers: [string, number][] = [
    ["T", 1e12],
    ["B", 1e9],
    ["M", 1e6],
    ["K", 1e3],
  ];
  for (const [suffix, divisor] of tiers) {
    if (abs >= divisor) {
      return `${sign}${sym}${(abs / divisor).toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}${suffix}`;
    }
  }
  return `${sign}${sym}${abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/**
 * Institutional US ($M / $B) <-> India (₹ Cr / Lakhs) Unit Scaling Formatter.
 * - `AUTO`: INR uses `₹ Cr / L Cr / Lakhs`; USD & global currencies use `$M / $B / $T`.
 * - `USD_M_B`: Converts any non-USD value into USD at spot/fallback FX and formats as `$M / $B`.
 * - `INR_CR_LAKH`: Converts any non-INR value into INR at spot/fallback FX and formats as `₹ Cr / Lakhs`.
 */
export function formatInstitutionalMoney(
  value: number | null | undefined,
  opts: ScaledFormatOptions
): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const mode = opts.mode ?? "AUTO";
  const cur = (opts.nativeCurrency || "USD").toUpperCase();
  const dec = opts.decimals ?? 2;

  if (mode === "INR_CR_LAKH") {
    const fxToInr = cur === "INR" ? 1 : (opts.fxRateToInr ?? fallbackCrossFxRate(cur, "INR"));
    return formatInrCroresLakhs(value * fxToInr, dec);
  }

  if (mode === "USD_M_B") {
    const fxToUsd = cur === "USD" ? 1 : (opts.fxRateToUsd ?? fallbackCrossFxRate(cur, "USD"));
    return formatWesternUnits(value * fxToUsd, "$", dec);
  }

  // AUTO mode
  if (cur === "INR") {
    return formatInrCroresLakhs(value, dec);
  }
  return formatWesternUnits(value, currencySymbol(cur), dec);
}

/**
 * Returns the exact divisor and unit label used inside our Wall Street `.xlsx` workbook
 * (`$ in Millions` -> 1e6; `₹ in Crores` -> 1e7).
 */
export function getExcelUnitScale(currency: string, mode: UnitScaleMode = "AUTO"): {
  targetCurrency: string;
  divisor: number;
  unitHeaderLabel: string;
  fxMultiplier: number;
} {
  const cur = (currency || "USD").toUpperCase();
  if (mode === "INR_CR_LAKH" || (mode === "AUTO" && cur === "INR")) {
    return {
      targetCurrency: "INR",
      divisor: 1e7,
      unitHeaderLabel: "₹ in Crores",
      fxMultiplier: cur === "INR" ? 1 : fallbackCrossFxRate(cur, "INR"),
    };
  }
  if (mode === "USD_M_B") {
    return {
      targetCurrency: "USD",
      divisor: 1e6,
      unitHeaderLabel: "$ in Millions",
      fxMultiplier: cur === "USD" ? 1 : fallbackCrossFxRate(cur, "USD"),
    };
  }
  return {
    targetCurrency: cur,
    divisor: 1e6,
    unitHeaderLabel: `${cur} in Millions`,
    fxMultiplier: 1,
  };
}

/**
 * Detects a company's fiscal year-end month (1 = Jan .. 12 = Dec) from its annual statement period-end dates.
 * (e.g. India `TCS.NS` -> 3 [March 31]; `AAPL` -> 9 [Sept]; `MSFT` -> 6 [June]; `GOOGL` -> 12 [Dec]).
 */
export function detectFiscalYearEndMonth(annualStatements: FinancialPeriod[], country?: string): number {
  if (annualStatements.length > 0) {
    const latest = annualStatements[annualStatements.length - 1].periodEnd;
    const month = Number.parseInt(latest.slice(5, 7), 10);
    if (month >= 1 && month <= 12) return month;
  }
  return country?.toUpperCase() === "IN" || country?.toUpperCase() === "JP" ? 3 : 12;
}

/**
 * Calendarizes a company's annual & quarterly statements to a standard Dec 31 Calendar Year (`CY`)
 * so Indian Apr–Mar issuers (`m = 3`) and off-cycle US issuers (`AAPL m = 9`, `NVDA m = 1`, `MSFT m = 6`)
 * compare apples-to-apples against Dec 31 peers!
 *
 * Formula when fiscal year ends in month `m`:
 *   CY_Y = (m / 12) * FY_Y + ((12 - m) / 12) * FY_{Y+1}
 */
export function calendarizeToCalendarYears(params: {
  annualStatements: FinancialPeriod[];
  quarterlyStatements: FinancialPeriod[];
  analystForwardGrowth?: number | null;
}): FinancialPeriod[] {
  const { annualStatements, quarterlyStatements, analystForwardGrowth } = params;
  const sortedA = [...annualStatements].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  if (sortedA.length === 0) return [];

  const fyMonth = detectFiscalYearEndMonth(sortedA);
  // Already Dec 31 fiscal calendar (month 12)
  if (fyMonth === 12) {
    return sortedA.map((p) => ({ ...p, calendarizationBasis: "reported" }));
  }

  // Group discrete quarters by calendar year when all 4 calendar quarters exist
  const quartersByCy = new Map<number, FinancialPeriod[]>();
  for (const q of quarterlyStatements) {
    const yr = Number.parseInt(q.periodEnd.slice(0, 4), 10);
    if (!Number.isFinite(yr)) continue;
    const bucket = quartersByCy.get(yr) ?? [];
    bucket.push(q);
    quartersByCy.set(yr, bucket);
  }

  const wCurrent = fyMonth / 12;
  const wNext = (12 - fyMonth) / 12;
  const out: FinancialPeriod[] = [];

  for (let i = 0; i < sortedA.length; i++) {
    const fyCurr = sortedA[i];
    const cyYear = Number.parseInt(fyCurr.periodEnd.slice(0, 4), 10);
    const cyQuarters = quartersByCy.get(cyYear);

    // 1. Exact 4-quarter calendar sum if available
    if (cyQuarters && cyQuarters.length === 4) {
      const sortedQ = [...cyQuarters].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
      const decQ = sortedQ[3];
      const items: FinancialLineItems = { ...decQ.items };
      for (const k of FLOW_LINE_KEYS) {
        const vals = sortedQ.map((q) => q.items[k]).filter((v): v is number => typeof v === "number");
        items[k] = vals.length === 4 ? vals.reduce((a, b) => a + b, 0) : fyCurr.items[k] ?? null;
      }
      out.push({
        periodEnd: `${cyYear}-12-31`,
        periodType: "annual",
        currency: fyCurr.currency,
        items,
        calendarizationBasis: "exact_quarters",
      });
      continue;
    }

    // 2. Time-weighted FY blend: (m/12)*FY_Y + ((12-m)/12)*FY_{Y+1}
    const fyNext = sortedA[i + 1];
    if (fyNext) {
      const items: FinancialLineItems = { ...fyNext.items };
      for (const k of FLOW_LINE_KEYS) {
        const vCurr = fyCurr.items[k];
        const vNext = fyNext.items[k];
        if (typeof vCurr === "number" && typeof vNext === "number") {
          items[k] = wCurrent * vCurr + wNext * vNext;
        } else {
          items[k] = vNext ?? vCurr ?? null;
        }
      }
      out.push({
        periodEnd: `${cyYear}-12-31`,
        periodType: "annual",
        currency: fyCurr.currency,
        items,
        calendarizationBasis: "fy_weighted",
      });
    } else {
      // 3. Most recent FY without filed FY_{Y+1}: extrapolate forward portion using consensus growth or 5%
      const g = analystForwardGrowth != null && Number.isFinite(analystForwardGrowth) ? analystForwardGrowth : 0.06;
      const items: FinancialLineItems = { ...fyCurr.items };
      for (const k of FLOW_LINE_KEYS) {
        const vCurr = fyCurr.items[k];
        if (typeof vCurr === "number") {
          const vNextProj = vCurr * (1 + g);
          items[k] = wCurrent * vCurr + wNext * vNextProj;
        }
      }
      out.push({
        periodEnd: `${cyYear}-12-31`,
        periodType: "annual",
        currency: fyCurr.currency,
        items,
        calendarizationBasis: "ltm_runrate",
      });
    }
  }

  return out;
}
