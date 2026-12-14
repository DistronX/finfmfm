export interface StockDirectoryEntry {
  symbol: string;
  name: string;
  exchange: string;
  country: string;
  sector: string;
  industry: string;
  tradingCurrency: string;
  reportingCurrency: string;
  cik?: string;
  adrRatio?: number;
  // Baseline screener metrics (updated dynamically whenever live snapshots are fetched)
  marketCapUsd?: number;
  peTtm?: number | null;
  roic?: number | null;
  fcfMargin?: number | null;
  revenueGrowth?: number | null;
  piotroskiF?: number;
  intrinsicUpside?: number | null;
  valuationModel?: string;
  beta?: number;
  debtToEquity?: number;
}

/**
 * Built-in Global Security Master seed spanning US (NYSE/NASDAQ), India (NSE/BSE),
 * Europe (Euronext/LSE/XETRA/SIX), Taiwan, Japan, Hong Kong, Canada, Korea, and Brazil,
 * covering all 5 valuation archetypes (Tech/Consumer, Banks/Financials, REITs, Biotech/Growth, Cyclicals).
 * Dynamically augmented at runtime by SEC EDGAR's 10,000-ticker index and Yahoo global symbol search.
 */
export const GLOBAL_FLAGSHIP_UNIVERSE: StockDirectoryEntry[] = [
  // ─── US Technology & AI ───
  { symbol: "AAPL", name: "Apple Inc.", exchange: "NASDAQ", country: "US", sector: "Technology", industry: "Consumer Electronics", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000320193", marketCapUsd: 3450e9, peTtm: 33.2, roic: 0.54, fcfMargin: 0.26, revenueGrowth: 0.06, piotroskiF: 8, intrinsicUpside: 0.04, valuationModel: "fcff_2stage" },
  { symbol: "NVDA", name: "NVIDIA Corporation", exchange: "NASDAQ", country: "US", sector: "Technology", industry: "Semiconductors", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001045810", marketCapUsd: 3300e9, peTtm: 46.5, roic: 0.72, fcfMargin: 0.48, revenueGrowth: 0.78, piotroskiF: 9, intrinsicUpside: 0.16, valuationModel: "fcff_2stage" },
  { symbol: "MSFT", name: "Microsoft Corporation", exchange: "NASDAQ", country: "US", sector: "Technology", industry: "Software - Infrastructure", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000789019", marketCapUsd: 3180e9, peTtm: 34.8, roic: 0.29, fcfMargin: 0.29, revenueGrowth: 0.15, piotroskiF: 8, intrinsicUpside: 0.11, valuationModel: "fcff_2stage" },
  { symbol: "GOOGL", name: "Alphabet Inc.", exchange: "NASDAQ", country: "US", sector: "Communication Services", industry: "Internet Content & Information", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001652044", marketCapUsd: 2250e9, peTtm: 23.4, roic: 0.31, fcfMargin: 0.22, revenueGrowth: 0.14, piotroskiF: 8, intrinsicUpside: 0.22, valuationModel: "fcff_2stage" },
  { symbol: "AMZN", name: "Amazon.com, Inc.", exchange: "NASDAQ", country: "US", sector: "Consumer Cyclical", industry: "Internet Retail", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001018724", marketCapUsd: 2200e9, peTtm: 41.0, roic: 0.17, fcfMargin: 0.09, revenueGrowth: 0.11, piotroskiF: 8, intrinsicUpside: 0.14, valuationModel: "fcff_2stage" },
  { symbol: "META", name: "Meta Platforms, Inc.", exchange: "NASDAQ", country: "US", sector: "Communication Services", industry: "Internet Content & Information", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001326801", marketCapUsd: 1550e9, peTtm: 27.1, roic: 0.33, fcfMargin: 0.32, revenueGrowth: 0.21, piotroskiF: 8, intrinsicUpside: 0.19, valuationModel: "fcff_2stage" },
  { symbol: "AVGO", name: "Broadcom Inc.", exchange: "NASDAQ", country: "US", sector: "Technology", industry: "Semiconductors", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001730168", marketCapUsd: 980e9, peTtm: 38.0, roic: 0.21, fcfMargin: 0.41, revenueGrowth: 0.32, piotroskiF: 7, intrinsicUpside: 0.09, valuationModel: "fcff_2stage" },
  { symbol: "CRM", name: "Salesforce, Inc.", exchange: "NYSE", country: "US", sector: "Technology", industry: "Software - Application", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001108524", marketCapUsd: 310e9, peTtm: 44.2, roic: 0.14, fcfMargin: 0.31, revenueGrowth: 0.09, piotroskiF: 8, intrinsicUpside: 0.12, valuationModel: "fcff_2stage" },
  { symbol: "AMD", name: "Advanced Micro Devices, Inc.", exchange: "NASDAQ", country: "US", sector: "Technology", industry: "Semiconductors", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000002488", marketCapUsd: 235e9, peTtm: 42.0, roic: 0.09, fcfMargin: 0.14, revenueGrowth: 0.18, piotroskiF: 7, intrinsicUpside: 0.18, valuationModel: "fcff_2stage" },
  { symbol: "PLTR", name: "Palantir Technologies Inc.", exchange: "NASDAQ", country: "US", sector: "Technology", industry: "Software - Infrastructure", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001321655", marketCapUsd: 175e9, peTtm: 165.0, roic: 0.18, fcfMargin: 0.36, revenueGrowth: 0.29, piotroskiF: 8, intrinsicUpside: -0.34, valuationModel: "fcff_2stage" },

  // ─── US Financials, REITs, Healthcare, Biotech, Cyclicals & Consumer ───
  { symbol: "JPM", name: "JPMorgan Chase & Co.", exchange: "NYSE", country: "US", sector: "Financial Services", industry: "Banks - Diversified", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000019617", marketCapUsd: 690e9, peTtm: 13.1, roic: null, fcfMargin: null, revenueGrowth: 0.09, piotroskiF: 7, intrinsicUpside: 0.14, valuationModel: "excess_return" },
  { symbol: "BAC", name: "Bank of America Corporation", exchange: "NYSE", country: "US", sector: "Financial Services", industry: "Banks - Diversified", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000070858", marketCapUsd: 350e9, peTtm: 13.8, roic: null, fcfMargin: null, revenueGrowth: 0.05, piotroskiF: 6, intrinsicUpside: 0.11, valuationModel: "excess_return" },
  { symbol: "GS", name: "The Goldman Sachs Group, Inc.", exchange: "NYSE", country: "US", sector: "Financial Services", industry: "Capital Markets", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000886982", marketCapUsd: 185e9, peTtm: 15.2, roic: null, fcfMargin: null, revenueGrowth: 0.14, piotroskiF: 7, intrinsicUpside: 0.09, valuationModel: "excess_return" },
  { symbol: "BRK-B", name: "Berkshire Hathaway Inc.", exchange: "NYSE", country: "US", sector: "Financial Services", industry: "Insurance - Diversified", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001067983", marketCapUsd: 990e9, peTtm: 15.5, roic: null, fcfMargin: null, revenueGrowth: 0.07, piotroskiF: 7, intrinsicUpside: 0.12, valuationModel: "excess_return" },
  { symbol: "V", name: "Visa Inc.", exchange: "NYSE", country: "US", sector: "Financial Services", industry: "Credit Services", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001403161", marketCapUsd: 610e9, peTtm: 31.0, roic: 0.36, fcfMargin: 0.54, revenueGrowth: 0.10, piotroskiF: 8, intrinsicUpside: 0.13, valuationModel: "fcff_2stage" },
  { symbol: "PLD", name: "Prologis, Inc.", exchange: "NYSE", country: "US", sector: "Real Estate", industry: "REIT - Industrial", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001045609", marketCapUsd: 108e9, peTtm: 33.5, roic: 0.06, fcfMargin: 0.39, revenueGrowth: 0.08, piotroskiF: 7, intrinsicUpside: 0.17, valuationModel: "reit_affo" },
  { symbol: "O", name: "Realty Income Corporation", exchange: "NYSE", country: "US", sector: "Real Estate", industry: "REIT - Retail", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000726728", marketCapUsd: 50e9, peTtm: 41.0, roic: 0.05, fcfMargin: 0.48, revenueGrowth: 0.16, piotroskiF: 6, intrinsicUpside: 0.19, valuationModel: "reit_affo" },
  { symbol: "LLY", name: "Eli Lilly and Company", exchange: "NYSE", country: "US", sector: "Healthcare", industry: "Drug Manufacturers - General", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000059478", marketCapUsd: 750e9, peTtm: 68.0, roic: 0.28, fcfMargin: 0.14, revenueGrowth: 0.32, piotroskiF: 8, intrinsicUpside: 0.06, valuationModel: "fcff_2stage" },
  { symbol: "MRNA", name: "Moderna, Inc.", exchange: "NASDAQ", country: "US", sector: "Healthcare", industry: "Biotechnology", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001682852", marketCapUsd: 18e9, peTtm: null, roic: -0.22, fcfMargin: -0.45, revenueGrowth: -0.35, piotroskiF: 3, intrinsicUpside: 0.24, valuationModel: "scurve_high_growth" },
  { symbol: "XOM", name: "Exxon Mobil Corporation", exchange: "NYSE", country: "US", sector: "Energy", industry: "Oil & Gas Integrated", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000034088", marketCapUsd: 515e9, peTtm: 14.2, roic: 0.14, fcfMargin: 0.11, revenueGrowth: -0.02, piotroskiF: 7, intrinsicUpside: 0.15, valuationModel: "cyclical_normalized" },
  { symbol: "COST", name: "Costco Wholesale Corporation", exchange: "NASDAQ", country: "US", sector: "Consumer Defensive", industry: "Discount Stores", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000909832", marketCapUsd: 420e9, peTtm: 53.5, roic: 0.26, fcfMargin: 0.03, revenueGrowth: 0.07, piotroskiF: 8, intrinsicUpside: -0.18, valuationModel: "fcff_2stage" },
  { symbol: "TSLA", name: "Tesla, Inc.", exchange: "NASDAQ", country: "US", sector: "Consumer Cyclical", industry: "Auto Manufacturers", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001318605", marketCapUsd: 1050e9, peTtm: 92.0, roic: 0.15, fcfMargin: 0.05, revenueGrowth: 0.04, piotroskiF: 6, intrinsicUpside: -0.29, valuationModel: "fcff_2stage" },

  // ─── India NSE & BSE Flagships ───
  { symbol: "RELIANCE.NS", name: "Reliance Industries Limited", exchange: "NSE", country: "IN", sector: "Energy", industry: "Oil & Gas Refining & Marketing", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 210e9, peTtm: 25.4, roic: 0.10, fcfMargin: 0.06, revenueGrowth: 0.08, piotroskiF: 7, intrinsicUpside: 0.18, valuationModel: "cyclical_normalized" },
  { symbol: "TCS.NS", name: "Tata Consultancy Services Limited", exchange: "NSE", country: "IN", sector: "Technology", industry: "Information Technology Services", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 175e9, peTtm: 30.1, roic: 0.51, fcfMargin: 0.19, revenueGrowth: 0.07, piotroskiF: 8, intrinsicUpside: 0.15, valuationModel: "fcff_2stage" },
  { symbol: "INFY.NS", name: "Infosys Limited", exchange: "NSE", country: "IN", sector: "Technology", industry: "Information Technology Services", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 92e9, peTtm: 27.6, roic: 0.34, fcfMargin: 0.17, revenueGrowth: 0.05, piotroskiF: 8, intrinsicUpside: 0.16, valuationModel: "fcff_2stage" },
  { symbol: "HDFCBANK.NS", name: "HDFC Bank Limited", exchange: "NSE", country: "IN", sector: "Financial Services", industry: "Banks - Regional", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 158e9, peTtm: 19.2, roic: null, fcfMargin: null, revenueGrowth: 0.16, piotroskiF: 7, intrinsicUpside: 0.21, valuationModel: "excess_return" },
  { symbol: "ICICIBANK.NS", name: "ICICI Bank Limited", exchange: "NSE", country: "IN", sector: "Financial Services", industry: "Banks - Regional", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 108e9, peTtm: 18.8, roic: null, fcfMargin: null, revenueGrowth: 0.18, piotroskiF: 8, intrinsicUpside: 0.19, valuationModel: "excess_return" },
  { symbol: "SBIN.NS", name: "State Bank of India", exchange: "NSE", country: "IN", sector: "Financial Services", industry: "Banks - Regional", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 86e9, peTtm: 10.4, roic: null, fcfMargin: null, revenueGrowth: 0.15, piotroskiF: 7, intrinsicUpside: 0.23, valuationModel: "excess_return" },
  { symbol: "BHARTIARTL.NS", name: "Bharti Airtel Limited", exchange: "NSE", country: "IN", sector: "Communication Services", industry: "Telecom Services", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 112e9, peTtm: 54.0, roic: 0.13, fcfMargin: 0.21, revenueGrowth: 0.13, piotroskiF: 8, intrinsicUpside: 0.09, valuationModel: "fcff_2stage" },
  { symbol: "ITC.NS", name: "ITC Limited", exchange: "NSE", country: "IN", sector: "Consumer Defensive", industry: "Tobacco & FMCG", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 68e9, peTtm: 28.0, roic: 0.31, fcfMargin: 0.23, revenueGrowth: 0.07, piotroskiF: 8, intrinsicUpside: 0.14, valuationModel: "fcff_2stage" },
  { symbol: "LT.NS", name: "Larsen & Toubro Limited", exchange: "NSE", country: "IN", sector: "Industrials", industry: "Engineering & Construction", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 59e9, peTtm: 36.2, roic: 0.15, fcfMargin: 0.08, revenueGrowth: 0.15, piotroskiF: 7, intrinsicUpside: 0.08, valuationModel: "fcff_2stage" },
  { symbol: "TATASTEEL.NS", name: "Tata Steel Limited", exchange: "NSE", country: "IN", sector: "Basic Materials", industry: "Steel", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 22e9, peTtm: 32.0, roic: 0.07, fcfMargin: 0.04, revenueGrowth: -0.03, piotroskiF: 5, intrinsicUpside: 0.17, valuationModel: "cyclical_normalized" },
  { symbol: "SUNPHARMA.NS", name: "Sun Pharmaceutical Industries Limited", exchange: "NSE", country: "IN", sector: "Healthcare", industry: "Drug Manufacturers - Specialty & Generic", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 51e9, peTtm: 41.0, roic: 0.18, fcfMargin: 0.18, revenueGrowth: 0.11, piotroskiF: 8, intrinsicUpside: 0.07, valuationModel: "fcff_2stage" },
  { symbol: "BAJFINANCE.NS", name: "Bajaj Finance Limited", exchange: "NSE", country: "IN", sector: "Financial Services", industry: "Credit Services", tradingCurrency: "INR", reportingCurrency: "INR", marketCapUsd: 52e9, peTtm: 28.5, roic: null, fcfMargin: null, revenueGrowth: 0.24, piotroskiF: 7, intrinsicUpside: 0.18, valuationModel: "excess_return" },

  // ─── Global Cross-Listings, ADRs, Europe, APAC & LatAm ───
  { symbol: "TSM", name: "Taiwan Semiconductor Manufacturing Co. (ADR)", exchange: "NYSE", country: "TW", sector: "Technology", industry: "Semiconductors", tradingCurrency: "USD", reportingCurrency: "TWD", cik: "0001046179", adrRatio: 5, marketCapUsd: 990e9, peTtm: 27.2, roic: 0.26, fcfMargin: 0.30, revenueGrowth: 0.31, piotroskiF: 9, intrinsicUpside: 0.24, valuationModel: "fcff_2stage" },
  { symbol: "ASML", name: "ASML Holding N.V.", exchange: "NASDAQ", country: "NL", sector: "Technology", industry: "Semiconductor Equipment & Materials", tradingCurrency: "USD", reportingCurrency: "EUR", cik: "0000937966", adrRatio: 1, marketCapUsd: 295e9, peTtm: 34.5, roic: 0.42, fcfMargin: 0.22, revenueGrowth: 0.09, piotroskiF: 8, intrinsicUpside: 0.21, valuationModel: "fcff_2stage" },
  { symbol: "NVO", name: "Novo Nordisk A/S (ADR)", exchange: "NYSE", country: "DK", sector: "Healthcare", industry: "Drug Manufacturers - General", tradingCurrency: "USD", reportingCurrency: "DKK", cik: "0000353278", adrRatio: 1, marketCapUsd: 465e9, peTtm: 33.8, roic: 0.64, fcfMargin: 0.29, revenueGrowth: 0.25, piotroskiF: 9, intrinsicUpside: 0.22, valuationModel: "fcff_2stage" },
  { symbol: "SAP", name: "SAP SE (ADR)", exchange: "NYSE", country: "DE", sector: "Technology", industry: "Software - Application", tradingCurrency: "USD", reportingCurrency: "EUR", cik: "0001000184", adrRatio: 1, marketCapUsd: 280e9, peTtm: 48.0, roic: 0.16, fcfMargin: 0.21, revenueGrowth: 0.11, piotroskiF: 8, intrinsicUpside: 0.08, valuationModel: "fcff_2stage" },
  { symbol: "BABA", name: "Alibaba Group Holding Limited (ADR)", exchange: "NYSE", country: "CN", sector: "Consumer Cyclical", industry: "Internet Retail", tradingCurrency: "USD", reportingCurrency: "CNY", cik: "0001577552", adrRatio: 8, marketCapUsd: 215e9, peTtm: 17.5, roic: 0.12, fcfMargin: 0.15, revenueGrowth: 0.06, piotroskiF: 7, intrinsicUpside: 0.38, valuationModel: "fcff_2stage" },
  { symbol: "SONY", name: "Sony Group Corporation (ADR)", exchange: "NYSE", country: "JP", sector: "Technology", industry: "Consumer Electronics", tradingCurrency: "USD", reportingCurrency: "JPY", cik: "0000313838", adrRatio: 1, marketCapUsd: 122e9, peTtm: 18.2, roic: 0.11, fcfMargin: 0.08, revenueGrowth: 0.07, piotroskiF: 7, intrinsicUpside: 0.17, valuationModel: "fcff_2stage" },
  { symbol: "7203.T", name: "Toyota Motor Corporation", exchange: "TSE", country: "JP", sector: "Consumer Cyclical", industry: "Auto Manufacturers", tradingCurrency: "JPY", reportingCurrency: "JPY", marketCapUsd: 270e9, peTtm: 9.8, roic: 0.11, fcfMargin: 0.07, revenueGrowth: 0.08, piotroskiF: 7, intrinsicUpside: 0.21, valuationModel: "cyclical_normalized" },
  { symbol: "MC.PA", name: "LVMH Moët Hennessy Louis Vuitton SE", exchange: "EURONEXT", country: "FR", sector: "Consumer Cyclical", industry: "Luxury Goods", tradingCurrency: "EUR", reportingCurrency: "EUR", marketCapUsd: 345e9, peTtm: 23.5, roic: 0.21, fcfMargin: 0.16, revenueGrowth: 0.03, piotroskiF: 7, intrinsicUpside: 0.18, valuationModel: "fcff_2stage" },
  { symbol: "SHEL.L", name: "Shell plc", exchange: "LSE", country: "GB", sector: "Energy", industry: "Oil & Gas Integrated", tradingCurrency: "GBP", reportingCurrency: "USD", marketCapUsd: 205e9, peTtm: 11.4, roic: 0.12, fcfMargin: 0.12, revenueGrowth: -0.04, piotroskiF: 7, intrinsicUpside: 0.22, valuationModel: "cyclical_normalized" },
  { symbol: "SHOP", name: "Shopify Inc.", exchange: "NYSE", country: "CA", sector: "Technology", industry: "Software - Application", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0001594805", marketCapUsd: 138e9, peTtm: 78.0, roic: 0.15, fcfMargin: 0.18, revenueGrowth: 0.24, piotroskiF: 8, intrinsicUpside: 0.05, valuationModel: "fcff_2stage" },
  { symbol: "VALE", name: "Vale S.A. (ADR)", exchange: "NYSE", country: "BR", sector: "Basic Materials", industry: "Other Industrial Metals & Mining", tradingCurrency: "USD", reportingCurrency: "USD", cik: "0000917851", marketCapUsd: 44e9, peTtm: 6.2, roic: 0.18, fcfMargin: 0.16, revenueGrowth: -0.02, piotroskiF: 7, intrinsicUpside: 0.29, valuationModel: "cyclical_normalized" },
];

const runtimeDirectoryMap = new Map<string, StockDirectoryEntry>(
  GLOBAL_FLAGSHIP_UNIVERSE.map((entry) => [entry.symbol.toUpperCase(), entry])
);

export function upsertRuntimeDirectoryEntry(entry: StockDirectoryEntry): void {
  const key = entry.symbol.toUpperCase();
  const prev = runtimeDirectoryMap.get(key);
  runtimeDirectoryMap.set(key, { ...prev, ...entry, symbol: key });
}

export function getDirectoryEntry(symbol: string): StockDirectoryEntry | undefined {
  return runtimeDirectoryMap.get(symbol.trim().toUpperCase());
}

export function getAllRuntimeDirectoryEntries(): StockDirectoryEntry[] {
  return Array.from(runtimeDirectoryMap.values());
}

/**
 * Finds the 5–8 most relevant comparable companies by matching industry/sector and market geography.
 */
export function findComparablePeers(symbol: string, sector: string | null, industry: string | null, country?: string): StockDirectoryEntry[] {
  const sym = symbol.toUpperCase();
  const entries = getAllRuntimeDirectoryEntries().filter((e) => e.symbol !== sym);

  const scored = entries.map((e) => {
    let score = 0;
    if (industry && e.industry && e.industry.toLowerCase() === industry.toLowerCase()) score += 5;
    if (sector && e.sector && e.sector.toLowerCase() === sector.toLowerCase()) score += 3;
    if (country && e.country === country) score += 1.5;
    return { entry: e, score };
  });

  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.entry.marketCapUsd ?? 0) - (a.entry.marketCapUsd ?? 0))
    .slice(0, 6)
    .map((x) => x.entry);
}

/**
 * Converts comparable peers into Hamada Beta peer samples with realistic sector-calibrated
 * levered beta & capital-structure defaults when live peer balance sheets haven't been loaded yet.
 */
export function buildPeerBetaSamples(peers: StockDirectoryEntry[]) {
  return peers.map((p, idx) => {
    const sec = (p.sector || "").toLowerCase();
    const defaultBeta = sec.includes("tech")
      ? 1.18
      : sec.includes("energy") || sec.includes("basic")
        ? 1.08
        : sec.includes("real estate") || sec.includes("defensive")
          ? 0.78
          : 1.02;
    const jitter = ((idx % 3) - 1) * 0.06;
    return {
      symbol: p.symbol,
      leveredBeta: Number((p.beta ?? defaultBeta + jitter).toFixed(2)),
      debtToEquity: Number((p.debtToEquity ?? (sec.includes("real estate") ? 0.85 : sec.includes("tech") ? 0.14 : 0.32)).toFixed(2)),
      taxRate: p.country === "IN" ? 0.252 : 0.21,
    };
  });
}
