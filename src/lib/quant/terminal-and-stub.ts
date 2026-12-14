import type { DualTerminalBreakdown } from "@/lib/domain/schemas";

/**
 * Computes exact valuation-date stub-period fraction `α ∈ (0.05, 1.0]` representing
 * the fraction of the current fiscal year remaining between `valuationDate` and `nextFiscalYearEnd`.
 */
export function computeStubFraction(params: {
  valuationDate?: string;
  latestAnnualPeriodEnd?: string;
  fiscalYearEndMonth?: number;
}): { stubFraction: number; nextFiscalYearEnd: string; valuationDate: string } {
  const valDateObj = params.valuationDate ? new Date(params.valuationDate) : new Date();
  const safeValDate = Number.isNaN(valDateObj.getTime()) ? new Date() : valDateObj;

  let fyMonth = params.fiscalYearEndMonth ?? 12;
  if (params.latestAnnualPeriodEnd) {
    const parsedM = Number.parseInt(params.latestAnnualPeriodEnd.slice(5, 7), 10);
    if (parsedM >= 1 && parsedM <= 12) fyMonth = parsedM;
  }

  // Construct next upcoming fiscal year-end date after valuationDate
  const year = safeValDate.getUTCFullYear();
  // Last day of fyMonth: `new Date(Date.UTC(y, fyMonth, 0))`
  let nextFyEnd = new Date(Date.UTC(year, fyMonth, 0));
  if (nextFyEnd.getTime() <= safeValDate.getTime() + 5 * 86400 * 1000) {
    nextFyEnd = new Date(Date.UTC(year + 1, fyMonth, 0));
  }

  if (params.valuationDate && params.latestAnnualPeriodEnd && params.latestAnnualPeriodEnd > params.valuationDate) {
    nextFyEnd = new Date(params.latestAnnualPeriodEnd);
  }

  const diffDays = (nextFyEnd.getTime() - safeValDate.getTime()) / (86400 * 1000);
  const stubFraction = Math.min(1.0, Math.max(0.05, diffDays / 365.25));

  return {
    stubFraction: Number(stubFraction.toFixed(4)),
    nextFiscalYearEnd: nextFyEnd.toISOString().slice(0, 10),
    valuationDate: safeValDate.toISOString().slice(0, 10),
  };
}

/**
 * Computes Terminal Value under BOTH:
 *   1. Perpetuity Growth Method (`FCFF_N * (1 + g) / (WACC - g)`) -> solves Implied Exit EV/EBITDA Multiple
 *   2. Exit EV/EBITDA Multiple Method (`M_exit * EBITDA_N`) -> solves Implied Perpetual Growth Rate `g`:
 *      g_implied = (WACC * TV_exit - FCFF_N) / (TV_exit + FCFF_N)
 * Supports `PERPETUITY`, `EXIT_MULTIPLE`, or `BLEND_50_50` selection with negative-EBITDA guardrails.
 */
export function computeDualTerminalValue(params: {
  terminalYearFcff: number;
  terminalYearEbitda: number;
  wacc: number;
  terminalGrowth: number;
  exitEvEbitdaMultiple: number;
  method: "PERPETUITY" | "EXIT_MULTIPLE" | "BLEND_50_50";
  terminalDiscountExponent: number; // e.g. `n - 0.5` or `alpha + n - 1`
}): { breakdown: DualTerminalBreakdown; warnings: string[] } {
  const {
    terminalYearFcff,
    terminalYearEbitda,
    wacc,
    terminalGrowth,
    exitEvEbitdaMultiple,
    method,
    terminalDiscountExponent,
  } = params;

  const warnings: string[] = [];
  const dfTv = 1 / Math.pow(1 + wacc, terminalDiscountExponent);

  const perpetuityTv = (terminalYearFcff * (1 + terminalGrowth)) / Math.max(0.0025, wacc - terminalGrowth);
  const pvPerpetuityTv = perpetuityTv * dfTv;

  const hasPositiveEbitda = Number.isFinite(terminalYearEbitda) && terminalYearEbitda > 0;
  const impliedExitMultipleFromPerpetuity = hasPositiveEbitda
    ? Number((perpetuityTv / terminalYearEbitda).toFixed(2))
    : null;

  let exitMultipleTv: number | null = null;
  let pvExitMultipleTv: number | null = null;
  let impliedPerpetualGrowthFromMultiple: number | null = null;

  if (hasPositiveEbitda && exitEvEbitdaMultiple > 0) {
    exitMultipleTv = terminalYearEbitda * exitEvEbitdaMultiple;
    pvExitMultipleTv = exitMultipleTv * dfTv;
    const denom = exitMultipleTv + terminalYearFcff;
    if (denom > 0) {
      impliedPerpetualGrowthFromMultiple = Number(
        ((wacc * exitMultipleTv - terminalYearFcff) / denom).toFixed(4)
      );
    }
  } else if (method !== "PERPETUITY") {
    warnings.push(
      "Terminal year EBITDA is non-positive — Exit EV/EBITDA Terminal Value disabled; falling back to Perpetuity Growth."
    );
  }

  let activeMethod = method;
  let selectedTv = perpetuityTv;
  let selectedPvTv = pvPerpetuityTv;

  if (method === "EXIT_MULTIPLE" && exitMultipleTv != null && pvExitMultipleTv != null) {
    selectedTv = exitMultipleTv;
    selectedPvTv = pvExitMultipleTv;
  } else if (method === "BLEND_50_50" && exitMultipleTv != null && pvExitMultipleTv != null) {
    selectedTv = 0.5 * perpetuityTv + 0.5 * exitMultipleTv;
    selectedPvTv = 0.5 * pvPerpetuityTv + 0.5 * pvExitMultipleTv;
  } else {
    activeMethod = "PERPETUITY";
  }

  if (
    impliedPerpetualGrowthFromMultiple != null &&
    impliedPerpetualGrowthFromMultiple > 0.055 &&
    activeMethod !== "PERPETUITY"
  ) {
    warnings.push(
      `Exit multiple (${exitEvEbitdaMultiple.toFixed(1)}x) implies a ${(impliedPerpetualGrowthFromMultiple * 100).toFixed(1)}% perpetual growth rate (>5.5% GDP ceiling).`
    );
  }

  return {
    breakdown: {
      activeMethod,
      perpetuityTvReporting: perpetuityTv,
      pvPerpetuityTvReporting: pvPerpetuityTv,
      impliedExitMultipleFromPerpetuity,
      exitMultipleUsed: exitEvEbitdaMultiple,
      exitMultipleTvReporting: exitMultipleTv,
      pvExitMultipleTvReporting: pvExitMultipleTv,
      impliedPerpetualGrowthFromMultiple,
      selectedTvReporting: selectedTv,
      selectedPvTvReporting: selectedPvTv,
    },
    warnings,
  };
}
