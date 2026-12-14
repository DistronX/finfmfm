import type {
  DriverYearOverride,
  FinancialLineItems,
  ProjectionYearRow,
} from "@/lib/domain/schemas";

export interface WorkingCapitalBaseline {
  revenue0: number;
  cogs0: number;
  grossMargin0: number;
  ebitdaMargin0: number;
  daPct0: number;
  capexPct0: number;
  dso0: number;
  dio0: number;
  dpo0: number;
  ar0: number;
  inv0: number;
  ap0: number;
  nwc0: number;
  sbcPct0: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

/**
 * Extracts historical working-capital efficiency days (DSO, DIO, DPO) and operating percentages
 * from normalized TTM / latest annual statements.
 */
export function extractWorkingCapitalBaseline(items: FinancialLineItems): WorkingCapitalBaseline {
  const rev = Math.max(1, items.totalRevenue ?? items.netInterestIncome ?? 1);
  const gross = items.grossProfit ?? rev * 0.42;
  const cogs = Math.max(1, items.costOfRevenue ?? Math.max(rev - gross, rev * 0.25));
  const grossMargin0 = clamp(1 - cogs / rev, 0.05, 0.92);

  const ebit = items.operatingIncome ?? rev * 0.15;
  const da = Math.abs(items.depreciationAmortization ?? rev * 0.035);
  const ebitda = items.ebitda ?? ebit + da;
  const ebitdaMargin0 = clamp(ebitda / rev, -0.35, 0.78);
  const daPct0 = clamp(da / rev, 0.005, 0.22);

  const capexAbs = items.capitalExpenditure != null ? Math.abs(items.capitalExpenditure) : rev * 0.045;
  const capexPct0 = clamp(capexAbs / rev, 0.005, 0.35);

  const ar0 = Math.max(0, items.accountsReceivable ?? rev * (42 / 365));
  const inv0 = Math.max(0, items.inventory ?? 0);
  const ap0 = Math.max(0, items.accountsPayable ?? cogs * (38 / 365));

  const dso0 = clamp((ar0 / rev) * 365, 0, 180);
  const dio0 = clamp((inv0 / cogs) * 365, 0, 220);
  const dpo0 = clamp((ap0 / cogs) * 365, 0, 180);
  const nwc0 = ar0 + inv0 - ap0;

  const sbcPct0 =
    items.stockBasedCompensation != null ? clamp(Math.abs(items.stockBasedCompensation) / rev, 0, 0.25) : 0;

  return {
    revenue0: rev,
    cogs0: cogs,
    grossMargin0,
    ebitdaMargin0,
    daPct0,
    capexPct0,
    dso0: Number(dso0.toFixed(1)),
    dio0: Number(dio0.toFixed(1)),
    dpo0: Number(dpo0.toFixed(1)),
    ar0,
    inv0,
    ap0,
    nwc0,
    sbcPct0,
  };
}

export interface BottomUpScheduleParams {
  years: number; // 5 to 10
  wcBase: WorkingCapitalBaseline;
  growthStart: number;
  growthEnd: number;
  ebitdaMarginStart: number;
  ebitdaMarginTarget: number;
  daPctOfRevenue: number;
  capexPctOfRevenue: number;
  effectiveTaxRate: number;
  dsoDays: number;
  dioDays: number;
  dpoDays: number;
  expenseSbc: boolean;
  wacc: number;
  stubFraction: number; // 1.0 = full year, (0..1) = partial Year-1 stub
  useStubPeriod: boolean;
  overrides?: DriverYearOverride[];
  initialNolBalance?: number;
}

/**
 * Generates a complete 5-to-10-year bottom-up institutional FCFF schedule:
 *   Revenue -> EBITDA -> D&A -> EBIT -> NOL-aware Taxes -> NOPAT -> CapEx -> DSO/DIO/DPO ΔNWC -> FCFF
 * with exact stub-period mid-year discount exponents.
 */
export function buildBottomUpFcffSchedule(params: BottomUpScheduleParams): {
  rows: ProjectionYearRow[];
  pvExplicit: number;
  terminalYearEbitda: number;
  terminalYearFullFcff: number;
} {
  const n = Math.max(3, Math.min(15, params.years));
  const overrideByYear = new Map<number, DriverYearOverride>(
    (params.overrides ?? []).map((o) => [o.year, o])
  );

  const alpha = params.useStubPeriod ? clamp(params.stubFraction, 0.05, 1.0) : 1.0;

  let prevRev = params.wcBase.revenue0;
  let prevNwc = params.wcBase.nwc0;
  let nolPool = Math.max(0, params.initialNolBalance ?? 0);
  let pvExplicit = 0;

  const rows: ProjectionYearRow[] = [];
  let lastFullYearFcff = 0;
  let lastFullYearEbitda = 0;

  for (let i = 0; i < n; i++) {
    const yearNum = i + 1;
    const ov = overrideByYear.get(yearNum);
    const fadeFrac = n > 1 ? i / (n - 1) : 1;
    const rampFrac = (i + 1) / n;

    const g =
      ov?.revenueGrowth ??
      (params.growthStart + (params.growthEnd - params.growthStart) * fadeFrac);
    const ebitdaMargin =
      ov?.ebitdaMargin ??
      (params.ebitdaMarginStart + (params.ebitdaMarginTarget - params.ebitdaMarginStart) * rampFrac);
    const daPct = ov?.daPct ?? params.daPctOfRevenue;
    const taxRate = ov?.taxRate ?? params.effectiveTaxRate;
    const capexPct = ov?.capexPct ?? params.capexPctOfRevenue;
    const dso = ov?.dso ?? params.dsoDays;
    const dio = ov?.dio ?? params.dioDays;
    const dpo = ov?.dpo ?? params.dpoDays;

    const rev = prevRev * (1 + g);
    const ebitda = rev * ebitdaMargin;
    const da = rev * daPct;
    const ebit = ebitda - da;

    // NOL Tax-Loss Carryforward shield: negative EBIT accumulates into NOL pool instead of fake cash tax refund!
    let taxes = 0;
    if (ebit < 0) {
      nolPool += Math.abs(ebit);
      taxes = 0;
    } else {
      const nolUsed = Math.min(nolPool, ebit);
      nolPool -= nolUsed;
      const taxableEbit = ebit - nolUsed;
      taxes = taxableEbit * taxRate;
    }
    const nopat = ebit - taxes;
    const capex = rev * capexPct;

    // Working Capital driven by DSO / DIO / DPO
    const impliedCogsRatio = clamp(1 - Math.max(params.wcBase.grossMargin0, ebitdaMargin + 0.08), 0.12, 0.88);
    const cogs = rev * impliedCogsRatio;
    const ar = (dso / 365) * rev;
    const inv = (dio / 365) * cogs;
    const ap = (dpo / 365) * cogs;
    const nwc = ar + inv - ap;
    const changeInNwc = nwc - prevNwc;

    const sbcDeduction = params.expenseSbc ? rev * params.wcBase.sbcPct0 * Math.max(0.4, 1 - i * 0.08) : 0;
    const fullYearFcff = nopat + da - capex - changeInNwc - sbcDeduction;

    // Year-1 stub cash flow scaling & stub mid-year discount exponent
    const periodCashFlow = i === 0 && params.useStubPeriod ? fullYearFcff * alpha : fullYearFcff;
    const discountExponent = params.useStubPeriod
      ? i === 0
        ? alpha / 2
        : alpha + (yearNum - 1.5)
      : i + 0.5;
    const df = 1 / Math.pow(1 + params.wacc, discountExponent);
    const pv = periodCashFlow * df;
    pvExplicit += pv;

    lastFullYearFcff = fullYearFcff;
    lastFullYearEbitda = ebitda;
    prevRev = rev;
    prevNwc = nwc;

    rows.push({
      year: yearNum,
      driverGrowth: g,
      revenueOrBook: rev,
      marginOrRoe: rev > 0 ? fullYearFcff / rev : 0,
      cashFlow: periodCashFlow,
      discountFactor: df,
      presentValue: pv,
      ebitda,
      da,
      ebit,
      taxes,
      nopat,
      capex,
      dso,
      dio,
      dpo,
      nwc,
      changeInNwc,
      nolPoolRemaining: nolPool,
      discountExponent,
    });
  }

  return {
    rows,
    pvExplicit,
    terminalYearEbitda: lastFullYearEbitda,
    terminalYearFullFcff: lastFullYearFcff,
  };
}
