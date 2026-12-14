import { z } from "zod";

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  INR: "₹",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  CNY: "¥",
  HKD: "HK$",
  CAD: "CA$",
  AUD: "A$",
  CHF: "CHF ",
  KRW: "₩",
  TWD: "NT$",
  BRL: "R$",
  SGD: "S$",
};

export function currencySymbol(code: string): string {
  return CURRENCY_SYMBOLS[code?.toUpperCase()] ?? `${code} `;
}

export const UnitScaleModeSchema = z.enum(["AUTO", "USD_M_B", "INR_CR_LAKH"]);
export type UnitScaleMode = z.infer<typeof UnitScaleModeSchema>;

export const CellAuditEntrySchema = z.object({
  provider: z.string(),
  tagOrLine: z.string(),
  formType: z.string(),
  filingDate: z.string(),
  periodStart: z.string().optional(),
  periodEnd: z.string(),
  accessionNumber: z.string().optional(),
  sourceUrl: z.string().nullable().optional(),
  rawReportedValue: z.number(),
  reportedUnit: z.string(),
});
export type CellAuditEntry = z.infer<typeof CellAuditEntrySchema>;

export const PriceBarSchema = z.object({
  date: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volume: z.number(),
  dividends: z.number().optional().default(0),
});
export type PriceBar = z.infer<typeof PriceBarSchema>;

export const FinancialLineItemsSchema = z.object({
  // Income Statement
  totalRevenue: z.number().nullable().optional(),
  costOfRevenue: z.number().nullable().optional(),
  grossProfit: z.number().nullable().optional(),
  operatingIncome: z.number().nullable().optional(),
  ebitda: z.number().nullable().optional(),
  netIncome: z.number().nullable().optional(),
  pretaxIncome: z.number().nullable().optional(),
  taxProvision: z.number().nullable().optional(),
  interestExpense: z.number().nullable().optional(),
  researchAndDevelopment: z.number().nullable().optional(),
  sellingGeneralAdmin: z.number().nullable().optional(),
  depreciationAmortization: z.number().nullable().optional(),
  netInterestIncome: z.number().nullable().optional(),
  operatingLeaseCost: z.number().nullable().optional(),
  exceptionalItems: z.number().nullable().optional(),
  // Balance Sheet
  totalAssets: z.number().nullable().optional(),
  totalLiabilities: z.number().nullable().optional(),
  stockholdersEquity: z.number().nullable().optional(),
  tangibleBookValue: z.number().nullable().optional(),
  totalDebt: z.number().nullable().optional(),
  operatingLeaseLiability: z.number().nullable().optional(),
  preferredStock: z.number().nullable().optional(),
  minorityInterest: z.number().nullable().optional(),
  nonOperatingInvestments: z.number().nullable().optional(),
  cashAndShortTermInvestments: z.number().nullable().optional(),
  currentAssets: z.number().nullable().optional(),
  currentLiabilities: z.number().nullable().optional(),
  inventory: z.number().nullable().optional(),
  accountsReceivable: z.number().nullable().optional(),
  accountsPayable: z.number().nullable().optional(),
  propertyPlantEquipmentGross: z.number().nullable().optional(),
  propertyPlantEquipmentNet: z.number().nullable().optional(),
  ordinarySharesNumber: z.number().nullable().optional(),
  dilutedSharesNumber: z.number().nullable().optional(),
  retainedEarnings: z.number().nullable().optional(),
  // Cash Flow
  operatingCashFlow: z.number().nullable().optional(),
  capitalExpenditure: z.number().nullable().optional(), // negative = cash outflow
  freeCashFlow: z.number().nullable().optional(),
  stockBasedCompensation: z.number().nullable().optional(),
  dividendsPaid: z.number().nullable().optional(),
});
export type FinancialLineItems = z.infer<typeof FinancialLineItemsSchema>;

export const FinancialPeriodSchema = z.object({
  periodEnd: z.string(),
  periodType: z.enum(["annual", "quarterly", "ttm"]),
  currency: z.string(),
  items: FinancialLineItemsSchema,
  provenance: z.record(z.string(), CellAuditEntrySchema).optional(),
  calendarizationBasis: z.enum(["reported", "exact_quarters", "fy_weighted", "ltm_runrate"]).optional(),
});
export type FinancialPeriod = z.infer<typeof FinancialPeriodSchema>;

export const NewsItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  publisher: z.string(),
  url: z.string().nullable(),
  publishedAt: z.string().nullable(),
});
export type NewsItem = z.infer<typeof NewsItemSchema>;

export const FilingChunkSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  formType: z.string(),
  filingDate: z.string(),
  section: z.string(),
  content: z.string(),
  sourceUrl: z.string().nullable().optional(),
});
export type FilingChunk = z.infer<typeof FilingChunkSchema>;

export const DataHealthReportSchema = z.object({
  completenessScore: z.number().min(0).max(100),
  freshnessHours: z.number().nullable(),
  ttmConstructedFromQuarters: z.boolean(),
  fxNormalized: z.boolean(),
  adrAdjusted: z.boolean(),
  primaryProvider: z.string(),
  fallbacksUsed: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type DataHealthReport = z.infer<typeof DataHealthReportSchema>;

export const CompanySnapshotSchema = z.object({
  symbol: z.string(),
  cik: z.string().nullable().optional(),
  isin: z.string().nullable().optional(),
  name: z.string(),
  exchange: z.string(),
  country: z.string(),
  sector: z.string().nullable(),
  industry: z.string().nullable(),
  accountingStandard: z.enum(["US_GAAP", "IND_AS", "IFRS"]).optional(),
  fiscalYearEndMonth: z.number().int().min(1).max(12).optional(),
  tradingCurrency: z.string(),
  reportingCurrency: z.string(),
  fxRateReportingToTrading: z.number().positive(),
  adrRatio: z.number().positive(),
  price: z.number(),
  previousClose: z.number(),
  changePercent: z.number(),
  marketCapTrading: z.number().nullable(),
  tradedSharesOutstanding: z.number().nullable(),
  beta: z.number().nullable(),
  forwardPE: z.number().nullable(),
  trailingPEInfo: z.number().nullable().optional(),
  priceToBookInfo: z.number().nullable().optional(),
  dividendYieldInfo: z.number().nullable().optional(),
  analystTargetMean: z.number().nullable(),
  analystRevenueGrowth: z.number().nullable(),
  summary: z.string(),
  history: z.array(PriceBarSchema),
  annualStatements: z.array(FinancialPeriodSchema),
  quarterlyStatements: z.array(FinancialPeriodSchema),
  ttmStatement: FinancialPeriodSchema.nullable(),
  news: z.array(NewsItemSchema),
  filings: z.array(FilingChunkSchema),
  dataHealth: DataHealthReportSchema,
  fetchedAt: z.string(),
});
export type CompanySnapshot = z.infer<typeof CompanySnapshotSchema>;

export const ValuationModelTypeSchema = z.enum([
  "fcff_2stage",
  "excess_return",
  "reit_affo",
  "scurve_high_growth",
  "cyclical_normalized",
]);
export type ValuationModelType = z.infer<typeof ValuationModelTypeSchema>;

export const DriverYearOverrideSchema = z.object({
  year: z.number().int().min(1).max(15),
  revenueGrowth: z.number().optional(),
  ebitdaMargin: z.number().optional(),
  daPct: z.number().optional(),
  taxRate: z.number().optional(),
  capexPct: z.number().optional(),
  dso: z.number().optional(),
  dio: z.number().optional(),
  dpo: z.number().optional(),
});
export type DriverYearOverride = z.infer<typeof DriverYearOverrideSchema>;

export const OptionTrancheSchema = z.object({
  count: z.number().nonnegative(),
  strike: z.number().nonnegative(),
});
export type OptionTranche = z.infer<typeof OptionTrancheSchema>;

export const ValuationAssumptionsSchema = z.object({
  modelType: ValuationModelTypeSchema.optional(),
  years: z.number().int().min(3).max(15).default(5),
  growthStart: z.number().min(-0.4).max(1.0),
  growthEnd: z.number().min(-0.1).max(0.3),
  targetMargin: z.number().min(-0.3).max(0.75),
  riskFreeRate: z.number().min(0).max(0.25),
  equityRiskPremium: z.number().min(0.02).max(0.2),
  beta: z.number().min(0.2).max(3.5),
  costOfDebt: z.number().min(0).max(0.3),
  taxRate: z.number().min(0).max(0.5),
  terminalGrowth: z.number().min(-0.02).max(0.08),
  subtractSbc: z.boolean().default(false),
  // ─── v2.5 Bulge-Bracket Institutional Extensions (all optional for full backward compatibility) ───
  useDriverSchedule: z.boolean().optional(),
  ebitdaMarginStart: z.number().min(-0.5).max(0.85).optional(),
  ebitdaMarginTarget: z.number().min(-0.3).max(0.85).optional(),
  daPctOfRevenue: z.number().min(0).max(0.35).optional(),
  capexPctOfRevenue: z.number().min(0).max(0.5).optional(),
  dsoDays: z.number().min(0).max(240).optional(),
  dioDays: z.number().min(0).max(300).optional(),
  dpoDays: z.number().min(0).max(240).optional(),
  driverOverrides: z.array(DriverYearOverrideSchema).optional(),
  accountingBasis: z.enum(["LEASE_CAPITALIZED", "ASC842_CASH_RENT"]).optional(),
  capitalizeRd: z.boolean().optional(),
  rdAmortizationYears: z.number().int().min(2).max(12).optional(),
  stripExceptionalItems: z.boolean().optional(),
  useBottomUpHamadaBeta: z.boolean().optional(),
  targetDebtToEquityOverride: z.number().min(0).max(5).optional(),
  useStubPeriod: z.boolean().optional(),
  valuationDate: z.string().optional(),
  nextFiscalYearEnd: z.string().optional(),
  terminalMethod: z.enum(["PERPETUITY", "EXIT_MULTIPLE", "BLEND_50_50"]).optional(),
  exitEvEbitdaMultiple: z.number().min(1).max(60).optional(),
  tsmOptionTranches: z.array(OptionTrancheSchema).optional(),
  tsmUnvestedRsus: z.number().nonnegative().optional(),
  tsmConvertibleDebtPrincipal: z.number().nonnegative().optional(),
  tsmConvertibleStrike: z.number().positive().optional(),
  rationale: z.record(z.string(), z.string()).default({}),
});
export type ValuationAssumptions = z.infer<typeof ValuationAssumptionsSchema>;

export interface ProjectionYearRow {
  year: number;
  driverGrowth: number;
  revenueOrBook: number;
  marginOrRoe: number;
  cashFlow: number;
  discountFactor: number;
  presentValue: number;
  // Granular operating & working-capital breakdown (populated in v2.5)
  ebitda?: number;
  da?: number;
  ebit?: number;
  taxes?: number;
  nopat?: number;
  capex?: number;
  dso?: number;
  dio?: number;
  dpo?: number;
  nwc?: number;
  changeInNwc?: number;
  nolPoolRemaining?: number;
  discountExponent?: number;
}

export interface HamadaBetaBreakdown {
  peerSymbolsUsed: string[];
  peerMedianUnleveredBeta: number;
  targetDebtToEquity: number;
  targetTaxRate: number;
  releveredBeta: number;
  rawRegressionBeta: number;
}

export interface DualTerminalBreakdown {
  activeMethod: "PERPETUITY" | "EXIT_MULTIPLE" | "BLEND_50_50";
  perpetuityTvReporting: number;
  pvPerpetuityTvReporting: number;
  impliedExitMultipleFromPerpetuity: number | null;
  exitMultipleUsed: number;
  exitMultipleTvReporting: number | null;
  pvExitMultipleTvReporting: number | null;
  impliedPerpetualGrowthFromMultiple: number | null;
  selectedTvReporting: number;
  selectedPvTvReporting: number;
}

export interface EquityBridgeBreakdown {
  enterpriseValueReporting: number;
  reportedDebtReporting: number;
  capitalizedLeaseLiabilityReporting: number;
  totalDebtInclLeasesReporting: number;
  preferredStockReporting: number;
  minorityInterestReporting: number;
  cashAndMarketableReporting: number;
  nonOperatingInvestmentsReporting: number;
  convertibleDebtAddedBackReporting: number;
  impliedEquityValueReporting: number;
}

export interface TsmDilutionBreakdown {
  basicOrdinaryShares: number;
  netInTheMoneyOptionShares: number;
  unvestedRsuShares: number;
  ifConvertedDebtShares: number;
  dilutedOrdinaryShares: number;
  adrRatio: number;
  dilutedTradedShares: number;
  dilutionPct: number;
}

export interface AccountingNormalizationLedger {
  sourceStandard: "US_GAAP" | "IND_AS" | "IFRS";
  targetLeaseBasis: "LEASE_CAPITALIZED" | "ASC842_CASH_RENT";
  leaseEbitdaAdjustment: number;
  leaseInterestImputed: number;
  leaseDebtAdjustment: number;
  rdCapitalizedAsset: number;
  rdAmortizationAnnual: number;
  rdEbitAdjustment: number;
  exceptionalItemsStripped: number;
  sbcExpenseDeducted: number;
  notes: string[];
}

export interface ValuationResult {
  modelType: ValuationModelType;
  modelLabel: string;
  reportingCurrency: string;
  tradingCurrency: string;
  fxRateReportingToTrading: number;
  adrRatio: number;
  wacc: number;
  costOfEquity: number;
  equityWeight: number;
  stubFraction: number;
  projection: ProjectionYearRow[];
  pvExplicitCashFlowsReporting: number;
  terminalValueReporting: number;
  pvTerminalReporting: number;
  enterpriseValueReporting: number;
  netDebtReporting: number;
  sbcPenaltyReporting: number;
  dilutionFactor: number;
  equityValueReporting: number;
  equityValueTrading: number;
  intrinsicValuePerShare: number;
  currentPrice: number;
  upside: number;
  tvShareOfEv: number | null;
  verdict: "Undervalued" | "Fairly Valued" | "Overvalued";
  reverseDcfImpliedGrowth: number | null;
  assumptions: ValuationAssumptions;
  warnings: string[];
  // Institutional v2.5 breakdowns
  hamada?: HamadaBetaBreakdown | null;
  dualTerminal?: DualTerminalBreakdown;
  equityBridge?: EquityBridgeBreakdown;
  tsmDilution?: TsmDilutionBreakdown;
  accountingLedger?: AccountingNormalizationLedger;
}

export interface MonteCarloResult {
  trials: number;
  mean: number;
  stdDev: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  probabilityUpside15Pct: number;
  probabilityAboveCurrentPrice: number;
  histogram: { binStart: number; binEnd: number; count: number }[];
}
