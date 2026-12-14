import type { CompanySnapshot, PriceBar } from "@/lib/domain/schemas";

export function makeSyntheticSnapshot(overrides?: Partial<CompanySnapshot>): CompanySnapshot {
  const history: PriceBar[] = [];
  let px = 150;
  const startMs = new Date("2025-01-02T00:00:00Z").getTime();
  for (let i = 0; i < 320; i++) {
    // Deterministic gentle upward drift + sine wave
    const ret = 0.0006 + Math.sin(i * 0.17) * 0.011;
    px = px * (1 + ret);
    const date = new Date(startMs + i * 86400 * 1000).toISOString().slice(0, 10);
    history.push({
      date,
      open: px * 0.997,
      high: px * 1.012,
      low: px * 0.989,
      close: px,
      volume: 35_000_000 + (i % 10) * 1_500_000,
      dividends: i === 290 ? 0.26 : i === 200 ? 0.25 : 0,
    });
  }

  const lastClose = history[history.length - 1].close;
  const prevClose = history[history.length - 2].close;
  const shares = 14.8e9;

  const revs = [394e9, 383e9, 391e9, 416e9];
  const years = ["2022-09-30", "2023-09-30", "2024-09-30", "2025-09-30"];
  const annualStatements = years.map((periodEnd, idx) => {
    const r = revs[idx];
    return {
      periodEnd,
      periodType: "annual" as const,
      currency: "USD",
      items: {
        totalRevenue: r,
        grossProfit: r * 0.46,
        operatingIncome: r * 0.31,
        ebitda: r * 0.34,
        netIncome: r * 0.25,
        pretaxIncome: r * 0.31,
        taxProvision: r * 0.31 * 0.16,
        interestExpense: 3.5e9,
        depreciationAmortization: r * 0.03,
        totalAssets: 360e9,
        totalLiabilities: 290e9,
        stockholdersEquity: 70e9,
        retainedEarnings: 45e9,
        totalDebt: 100e9,
        cashAndShortTermInvestments: 55e9,
        currentAssets: 150e9,
        currentLiabilities: 170e9,
        inventory: 7e9,
        accountsReceivable: 32e9,
        propertyPlantEquipmentNet: 45e9,
        ordinarySharesNumber: shares,
        operatingCashFlow: r * 0.28,
        capitalExpenditure: -r * 0.03,
        freeCashFlow: r * 0.25,
        stockBasedCompensation: r * 0.028,
      },
    };
  });

  return {
    symbol: "TEST",
    cik: "0000320193",
    isin: "US000000TEST",
    name: "Test Global Tech Corp",
    exchange: "NASDAQ",
    country: "US",
    sector: "Technology",
    industry: "Consumer Electronics",
    tradingCurrency: "USD",
    reportingCurrency: "USD",
    fxRateReportingToTrading: 1.0,
    adrRatio: 1,
    price: lastClose,
    previousClose: prevClose,
    changePercent: ((lastClose / prevClose - 1) * 100),
    marketCapTrading: lastClose * shares,
    tradedSharesOutstanding: shares,
    beta: 1.2,
    forwardPE: 28.0,
    analystTargetMean: lastClose * 1.12,
    analystRevenueGrowth: 0.08,
    summary: "Designs and manufactures high-margin hardware and recurring cloud software platforms worldwide.",
    history,
    annualStatements,
    quarterlyStatements: [],
    ttmStatement: {
      ...annualStatements[annualStatements.length - 1],
      periodType: "ttm",
    },
    news: [
      {
        id: "n1",
        title: "Company beats quarterly earnings estimates and raises full-year guidance",
        summary: "Record services gross margin and accelerating enterprise AI adoption drove upside.",
        publisher: "Reuters",
        url: "https://example.com/a",
        publishedAt: "2026-12-03T14:00:00Z",
      },
      {
        id: "n2",
        title: "Regulators open preliminary antitrust inquiry into app marketplace fees",
        summary: "Regulators requested documentation on developer commission tiers.",
        publisher: "Bloomberg",
        url: "https://example.com/b",
        publishedAt: "2026-12-02T09:30:00Z",
      },
    ],
    filings: [
      {
        id: "f1",
        symbol: "TEST",
        formType: "10-K",
        filingDate: "2025-11-01",
        section: "Item 7 — MD&A",
        content: "Services revenue grew 14% year-over-year driven by paid subscriptions surpassing 1 billion accounts, expanding consolidated gross margin to 46.0%.",
        sourceUrl: "https://www.sec.gov/edgar/searchedgar/companysearch",
      },
      {
        id: "f2",
        symbol: "TEST",
        formType: "10-K",
        filingDate: "2025-11-01",
        section: "Item 1A — Risk Factors",
        content: "Global supply-chain concentration and regulatory scrutiny over digital platform fees in the EU and US could adversely affect Services operating margins.",
        sourceUrl: "https://www.sec.gov/edgar/searchedgar/companysearch",
      },
    ],
    dataHealth: {
      completenessScore: 96,
      freshnessHours: 0.2,
      ttmConstructedFromQuarters: true,
      fxNormalized: true,
      adrAdjusted: false,
      primaryProvider: "SyntheticFixture",
      fallbacksUsed: [],
      warnings: [],
    },
    fetchedAt: new Date().toISOString(),
    ...overrides,
  };
}
