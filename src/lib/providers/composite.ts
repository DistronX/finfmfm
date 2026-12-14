import { eq } from "drizzle-orm";
import { cacheGet, cacheSet, getDb } from "@/lib/db/cache";
import { companySnapshotsTable } from "@/lib/db/schema";
import type { CompanySnapshot, FilingChunk, FinancialPeriod } from "@/lib/domain/schemas";
import {
  buildHeuristicAssumptions,
  buildTtmStatement,
  computeForensics,
  computeRatios,
  extractValuationBaseline,
  reconcileSharesAndAdrRatio,
  runValuationCore,
} from "@/lib/quant";
import { fetchAlpacaQuote, fetchFinnhubOverlay, fetchUpstoxIndiaQuote } from "./live-quotes";
import { fetchLiveFxRate, fetchLiveUs10YYield } from "./macro-fx";
import {
  buildSecRegulatoryFeedItems,
  fetchIndiaRegulatoryAndConcallEvidence,
} from "./regulatory-filings";
import { fetchSecEdgarData, loadSecTickerDirectory } from "./sec-edgar";
import {
  type StockDirectoryEntry,
  getAllRuntimeDirectoryEntries,
  getDirectoryEntry,
  upsertRuntimeDirectoryEntry,
} from "./universe-seed";
import { fetchYahooGlobalCompany, searchYahooGlobalSymbols } from "./yahoo-global";

/**
 * Merges SEC EDGAR authoritative XBRL periods with Yahoo Finance periods so US issuers get
 * 6+ years of zero-lag official XBRL facts while retaining any missing market fields.
 */
function mergeStatements(
  secPeriods: FinancialPeriod[] | undefined,
  yahooPeriods: FinancialPeriod[],
  targetCurrency: string
): FinancialPeriod[] {
  if (!secPeriods || secPeriods.length === 0) return yahooPeriods;
  if (yahooPeriods.length === 0) return secPeriods;

  // Prefer SEC EDGAR if currencies match, backfilling missing line items from closest Yahoo period
  if (secPeriods[0].currency === targetCurrency) {
    return secPeriods.map((sp) => {
      const match = yahooPeriods.find((yp) => yp.periodEnd.slice(0, 7) === sp.periodEnd.slice(0, 7));
      if (!match) return sp;
      return {
        ...sp,
        items: {
          ...match.items,
          ...Object.fromEntries(Object.entries(sp.items).filter(([, v]) => v != null)),
        },
        provenance: {
          ...(match.provenance ?? {}),
          ...(sp.provenance ?? {}),
        },
      };
    });
  }
  return yahooPeriods;
}

function synthesizeFundamentalDisclosures(snapshotDraft: {
  symbol: string;
  name: string;
  sector: string | null;
  industry: string | null;
  reportingCurrency: string;
  summary: string;
  ttm: FinancialPeriod | null;
  existingFilings: FilingChunk[];
}): FilingChunk[] {
  const chunks = [...snapshotDraft.existingFilings];
  const it = snapshotDraft.ttm?.items;

  if (it) {
    chunks.push({
      id: `${snapshotDraft.symbol}-DISC-FIN`,
      symbol: snapshotDraft.symbol,
      formType: snapshotDraft.symbol.endsWith(".NS") || snapshotDraft.symbol.endsWith(".BO") ? "NSE/BSE Filing" : "Financial Summary",
      filingDate: snapshotDraft.ttm?.periodEnd ?? new Date().toISOString().slice(0, 10),
      section: "Normalized TTM Financial & Cash-Flow Profile",
      content: `${snapshotDraft.name} (${snapshotDraft.sector ?? "Equity"} / ${snapshotDraft.industry ?? "General"}) reported TTM Revenue of ${it.totalRevenue?.toLocaleString() ?? it.netInterestIncome?.toLocaleString() ?? "N/A"} ${snapshotDraft.reportingCurrency}, Operating Income of ${it.operatingIncome?.toLocaleString() ?? "N/A"}, Net Income of ${it.netIncome?.toLocaleString() ?? "N/A"}, Operating Cash Flow of ${it.operatingCashFlow?.toLocaleString() ?? "N/A"}, Free Cash Flow of ${it.freeCashFlow?.toLocaleString() ?? "N/A"}, Total Debt of ${it.totalDebt?.toLocaleString() ?? "0"}, and Cash & Short-Term Investments of ${it.cashAndShortTermInvestments?.toLocaleString() ?? "0"}.`,
      sourceUrl: null,
    });
  }

  if (snapshotDraft.summary) {
    chunks.push({
      id: `${snapshotDraft.symbol}-DISC-BIZ`,
      symbol: snapshotDraft.symbol,
      formType: "Issuer Profile",
      filingDate: new Date().toISOString().slice(0, 10),
      section: "Business Model & Competitive Operations",
      content: snapshotDraft.summary,
      sourceUrl: null,
    });
  }

  return chunks;
}

/**
 * Primary entry point to fetch, normalize, validate, and cache a canonical `CompanySnapshot`
 * for ANY stock worldwide across 60+ exchanges.
 */
export async function getCompanySnapshot(
  rawSymbol: string,
  period = "2y",
  forceRefresh = false
): Promise<CompanySnapshot> {
  const symbol = rawSymbol.trim().toUpperCase();
  const cacheKey = `snap:v2:${symbol}:${period}`;

  if (!forceRefresh) {
    const cached = await cacheGet<CompanySnapshot>(cacheKey);
    if (cached) return cached;

    const db = getDb();
    if (db) {
      try {
        const rows = await db
          .select()
          .from(companySnapshotsTable)
          .where(eq(companySnapshotsTable.symbol, symbol))
          .limit(1);
        if (rows[0] && rows[0].expiresAt.getTime() > Date.now()) {
          await cacheSet(cacheKey, rows[0].snapshot, 900);
          return rows[0].snapshot;
        }
      } catch {
        // Non-fatal DB read error
      }
    }
  }

  const seeded = getDirectoryEntry(symbol);
  const warnings: string[] = [];
  const fallbacksUsed: string[] = [];

  // Run Yahoo global market/history fetch + SEC EDGAR XBRL fetch + Real-time overlays in parallel
  const [yf, secData, finnhub, alpaca, upstox] = await Promise.all([
    fetchYahooGlobalCompany(symbol, period),
    fetchSecEdgarData(symbol),
    fetchFinnhubOverlay(symbol),
    fetchAlpacaQuote(symbol),
    fetchUpstoxIndiaQuote(symbol, undefined),
  ]);

  const providers: string[] = [];
  if (secData && secData.annual.length > 0) providers.push("SEC EDGAR XBRL");
  if (finnhub.quote) providers.push(finnhub.quote.provider);
  else if (alpaca) providers.push(alpaca.provider);
  else if (upstox) providers.push(upstox.provider);
  providers.push("Yahoo Global Feed");

  const actualStmtCurrency =
    (secData && secData.annual.length > 0 ? secData.currency : null) ||
    yf.reportingCurrency ||
    seeded?.reportingCurrency ||
    "USD";
  const reportingCurrency = actualStmtCurrency.toUpperCase();
  const tradingCurrency = (yf.tradingCurrency || seeded?.tradingCurrency || "USD").toUpperCase();

  const fxInfo = await fetchLiveFxRate(reportingCurrency, tradingCurrency);
  if (!fxInfo.live && reportingCurrency !== tradingCurrency) {
    fallbacksUsed.push(`Static FX fallback (${reportingCurrency}→${tradingCurrency})`);
  }

  const annualStatements = mergeStatements(secData?.annual, yf.annualStatements, reportingCurrency);
  const quarterlyStatements = mergeStatements(secData?.quarterly, yf.quarterlyStatements, reportingCurrency);

  // If neither SEC nor Yahoo statement tables populated, synthesize a TTM period from Yahoo's `financialData` module
  let { ttm, fromQuarters } = buildTtmStatement(quarterlyStatements, annualStatements);
  if (!ttm && (yf.fallbackTtmItems.totalRevenue != null || yf.fallbackTtmItems.netIncome != null)) {
    ttm = {
      periodEnd: new Date().toISOString().slice(0, 10),
      periodType: "ttm",
      currency: reportingCurrency,
      items: yf.fallbackTtmItems,
    };
    fromQuarters = false;
    fallbacksUsed.push("Summary TTM metrics (granular statement tables unavailable)");
  }

  if (!fromQuarters) {
    warnings.push("Quarterly TTM unavailable — using latest annual / summary reporting period.");
  }

  const liveOverlay = finnhub.quote ?? alpaca ?? upstox;
  const price = liveOverlay?.price ?? yf.price;
  const previousClose = liveOverlay?.previousClose ?? yf.previousClose;
  const changePercent =
    liveOverlay?.changePercent ?? (previousClose > 0 ? (price / previousClose - 1) * 100 : yf.changePercent);

  const statementShares =
    ttm?.items.ordinarySharesNumber ??
    annualStatements[annualStatements.length - 1]?.items.ordinarySharesNumber ??
    null;

  const shareRecon = reconcileSharesAndAdrRatio({
    priceTrading: price,
    marketCapTrading: yf.marketCapTrading,
    infoSharesOutstanding: yf.infoSharesOutstanding,
    statementOrdinaryShares: statementShares,
    explicitAdrRatio: seeded?.adrRatio ?? null,
  });

  const secRegNews = buildSecRegulatoryFeedItems(secData?.filings ?? []);
  const indiaReg = await fetchIndiaRegulatoryAndConcallEvidence(symbol, yf.name);

  const rawNewsPool = [
    ...secRegNews,
    ...indiaReg.regulatoryItems,
    ...(finnhub.news.length > 0 ? finnhub.news : []),
    ...yf.news,
  ];
  const seenTitles = new Set<string>();
  const mergedNews = rawNewsPool
    .filter((item) => {
      const key = item.title.toLowerCase().slice(0, 60);
      if (seenTitles.has(key)) return false;
      seenTitles.add(key);
      return true;
    })
    .slice(0, 22);

  const filings = synthesizeFundamentalDisclosures({
    symbol,
    name: yf.name,
    sector: yf.sector ?? seeded?.sector ?? null,
    industry: yf.industry ?? seeded?.industry ?? null,
    reportingCurrency,
    summary: yf.summary,
    ttm,
    existingFilings: [...(secData?.filings ?? []), ...indiaReg.chunks],
  });

  // Compute data completeness score across 10 core fundamental & market fields
  const checkFields = [
    price > 0,
    shareRecon.tradedShares != null,
    (ttm?.items.totalRevenue ?? ttm?.items.netInterestIncome) != null,
    ttm?.items.netIncome != null,
    ttm?.items.operatingCashFlow != null,
    ttm?.items.stockholdersEquity != null,
    ttm?.items.totalAssets != null,
    annualStatements.length >= 2,
    yf.history.length >= 60,
    mergedNews.length > 0 || filings.length > 0,
  ];
  const completenessScore = Math.round((checkFields.filter(Boolean).length / checkFields.length) * 100);

  const snapshot: CompanySnapshot = {
    symbol,
    cik: secData?.cik ?? seeded?.cik ?? null,
    isin: null,
    name: yf.name,
    exchange: yf.exchange,
    country: seeded?.country ?? yf.country,
    sector: yf.sector ?? seeded?.sector ?? null,
    industry: yf.industry ?? seeded?.industry ?? null,
    tradingCurrency,
    reportingCurrency,
    fxRateReportingToTrading: fxInfo.rate,
    adrRatio: shareRecon.adrRatio,
    price,
    previousClose,
    changePercent,
    marketCapTrading: yf.marketCapTrading ?? (shareRecon.tradedShares ? price * shareRecon.tradedShares : null),
    tradedSharesOutstanding: shareRecon.tradedShares,
    beta: yf.beta,
    forwardPE: yf.forwardPE,
    trailingPEInfo: yf.trailingPEInfo,
    priceToBookInfo: yf.priceToBookInfo,
    dividendYieldInfo: yf.dividendYieldInfo,
    analystTargetMean: yf.analystTargetMean,
    analystRevenueGrowth: yf.analystRevenueGrowth,
    summary: yf.summary,
    history: yf.history,
    annualStatements,
    quarterlyStatements,
    ttmStatement: ttm,
    news: mergedNews,
    filings,
    dataHealth: {
      completenessScore,
      freshnessHours: liveOverlay ? 0.01 : 0.25,
      ttmConstructedFromQuarters: fromQuarters,
      fxNormalized: true,
      adrAdjusted: shareRecon.adrAdjusted,
      primaryProvider: providers[0] ?? "Yahoo Global Feed",
      fallbacksUsed,
      warnings,
    },
    fetchedAt: new Date().toISOString(),
  };

  // Dynamically update the in-memory screener directory with freshly computed live ratios & valuation upside!
  try {
    const liveUs10Y = await fetchLiveUs10YYield();
    const ratios = computeRatios(snapshot);
    const forensics = computeForensics(snapshot);
    const base = extractValuationBaseline(snapshot, liveUs10Y);
    const assump = buildHeuristicAssumptions(base, undefined, liveUs10Y);
    const val = runValuationCore(base, assump, { skipReverseDcf: true });
    const fxToUsd = await fetchLiveFxRate(tradingCurrency, "USD");

    upsertRuntimeDirectoryEntry({
      symbol,
      name: snapshot.name,
      exchange: snapshot.exchange,
      country: snapshot.country,
      sector: snapshot.sector || "Equities",
      industry: snapshot.industry || "Public Equity",
      tradingCurrency,
      reportingCurrency,
      cik: snapshot.cik ?? undefined,
      adrRatio: snapshot.adrRatio,
      marketCapUsd: snapshot.marketCapTrading ? snapshot.marketCapTrading * fxToUsd.rate : undefined,
      peTtm: ratios.Valuation["P/E (TTM)"],
      roic: ratios.Profitability.ROIC,
      fcfMargin: ratios.Profitability["FCF Margin"],
      revenueGrowth: ratios.Growth["Revenue YoY"] ?? ratios.Growth["Revenue CAGR"],
      piotroskiF: forensics.piotroski.score,
      intrinsicUpside: val.upside,
      valuationModel: val.modelType,
    });
  } catch {
    // Non-fatal directory enrichment
  }

  await cacheSet(cacheKey, snapshot, 900);

  const db = getDb();
  if (db) {
    try {
      const expiresAt = new Date(Date.now() + 900 * 1000);
      await db
        .insert(companySnapshotsTable)
        .values({ symbol, snapshot, fetchedAt: new Date(), expiresAt })
        .onConflictDoUpdate({
          target: companySnapshotsTable.symbol,
          set: { snapshot, fetchedAt: new Date(), expiresAt },
        });
    } catch {
      // Non-fatal DB write
    }
  }

  return snapshot;
}

/**
 * Universal 60,000+ stock search combining:
 * 1. Instant `<5ms` seeded & runtime-enriched Global Directory
 * 2. Official SEC EDGAR 10,000-ticker US directory
 * 3. Live Yahoo Global 60-exchange symbol autocomplete
 */
export async function searchGlobalStocks(query: string, limit = 12): Promise<StockDirectoryEntry[]> {
  const q = query.trim();
  if (!q) {
    return getAllRuntimeDirectoryEntries().slice(0, limit);
  }

  const qUpper = q.toUpperCase();
  const qLower = q.toLowerCase();
  const results = new Map<string, { entry: StockDirectoryEntry; rank: number }>();

  for (const entry of getAllRuntimeDirectoryEntries()) {
    const sym = entry.symbol.toUpperCase();
    const nameLower = entry.name.toLowerCase();
    if (sym === qUpper) {
      results.set(sym, { entry, rank: 100 });
    } else if (sym.startsWith(qUpper)) {
      results.set(sym, { entry, rank: 85 });
    } else if (nameLower.includes(qLower) || entry.sector.toLowerCase().includes(qLower)) {
      results.set(sym, { entry, rank: 65 });
    }
  }

  // Augment from SEC 10k ticker cache if we still have room
  if (results.size < limit && !qUpper.includes(".")) {
    const secMap = await loadSecTickerDirectory();
    for (const [ticker, info] of secMap.entries()) {
      if (results.has(ticker)) continue;
      if (ticker === qUpper || ticker.startsWith(qUpper) || info.title.toLowerCase().includes(qLower)) {
        results.set(ticker, {
          entry: {
            symbol: ticker,
            name: info.title,
            exchange: "US SEC",
            country: "US",
            sector: "US Equities",
            industry: "SEC Issuer",
            tradingCurrency: "USD",
            reportingCurrency: "USD",
            cik: info.cik,
          },
          rank: ticker === qUpper ? 95 : ticker.startsWith(qUpper) ? 75 : 50,
        });
        if (results.size >= limit * 2) break;
      }
    }
  }

  // Live global search across all 60+ international exchanges if fewer than 5 local hits
  if (results.size < 5) {
    const yfHits = await searchYahooGlobalSymbols(q, limit);
    for (const hit of yfHits) {
      if (!results.has(hit.symbol)) {
        results.set(hit.symbol, { entry: hit, rank: hit.symbol === qUpper ? 90 : 60 });
      }
    }
  }

  return Array.from(results.values())
    .sort((a, b) => b.rank - a.rank || (b.entry.marketCapUsd ?? 0) - (a.entry.marketCapUsd ?? 0))
    .slice(0, limit)
    .map((x) => x.entry);
}

export interface ScreenerFilterInput {
  country?: string;
  sector?: string;
  valuationModel?: string;
  minRoic?: number;
  maxPe?: number;
  minPiotroskiF?: number;
  minUpside?: number;
  minRevenueGrowth?: number;
  sortBy?: "marketCapUsd" | "intrinsicUpside" | "roic" | "piotroskiF" | "peTtm" | "revenueGrowth";
  sortOrder?: "asc" | "desc";
  limit?: number;
}

export function runGlobalScreener(filter: ScreenerFilterInput): StockDirectoryEntry[] {
  let rows = getAllRuntimeDirectoryEntries();

  if (filter.country && filter.country !== "ALL") {
    const c = filter.country.toUpperCase();
    rows = rows.filter((r) => r.country.toUpperCase() === c);
  }
  if (filter.sector && filter.sector !== "ALL") {
    const s = filter.sector.toLowerCase();
    rows = rows.filter((r) => r.sector.toLowerCase().includes(s));
  }
  if (filter.valuationModel && filter.valuationModel !== "ALL") {
    rows = rows.filter((r) => r.valuationModel === filter.valuationModel);
  }
  if (filter.minRoic != null) {
    rows = rows.filter((r) => (r.roic ?? -999) >= filter.minRoic!);
  }
  if (filter.maxPe != null) {
    rows = rows.filter((r) => r.peTtm != null && r.peTtm > 0 && r.peTtm <= filter.maxPe!);
  }
  if (filter.minPiotroskiF != null) {
    rows = rows.filter((r) => (r.piotroskiF ?? 0) >= filter.minPiotroskiF!);
  }
  if (filter.minUpside != null) {
    rows = rows.filter((r) => (r.intrinsicUpside ?? -999) >= filter.minUpside!);
  }
  if (filter.minRevenueGrowth != null) {
    rows = rows.filter((r) => (r.revenueGrowth ?? -999) >= filter.minRevenueGrowth!);
  }

  const sortBy = filter.sortBy ?? "intrinsicUpside";
  const dir = filter.sortOrder === "asc" ? 1 : -1;

  return [...rows]
    .sort((a, b) => {
      const av = (a[sortBy] as number | null | undefined) ?? (dir === 1 ? Infinity : -Infinity);
      const bv = (b[sortBy] as number | null | undefined) ?? (dir === 1 ? Infinity : -Infinity);
      return (av - bv) * dir;
    })
    .slice(0, filter.limit ?? 30);
}
