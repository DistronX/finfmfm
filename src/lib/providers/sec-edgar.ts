import { cacheGet, cacheSet } from "@/lib/db/cache";
import type { CellAuditEntry, FilingChunk, FinancialLineItems, FinancialPeriod } from "@/lib/domain/schemas";
import { getDirectoryEntry } from "./universe-seed";

const DEFAULT_SEC_UA = "FinSightAI/2.5 (research@finsight-workstation.app)";

function secHeaders(): HeadersInit {
  return {
    "User-Agent": process.env.SEC_USER_AGENT || DEFAULT_SEC_UA,
    Accept: "application/json",
  };
}

interface SecTickerRecord {
  cik_str: number;
  ticker: string;
  title: string;
}

let secTickerMapPromise: Promise<Map<string, { cik: string; title: string }>> | null = null;

export async function loadSecTickerDirectory(): Promise<Map<string, { cik: string; title: string }>> {
  if (secTickerMapPromise) return secTickerMapPromise;

  secTickerMapPromise = (async () => {
    const map = new Map<string, { cik: string; title: string }>();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch("https://www.sec.gov/files/company_tickers.json", {
        headers: secHeaders(),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const raw = (await res.json()) as Record<string, SecTickerRecord>;
        for (const rec of Object.values(raw)) {
          if (rec?.ticker && rec?.cik_str) {
            const cik = String(rec.cik_str).padStart(10, "0");
            map.set(rec.ticker.toUpperCase(), { cik, title: rec.title });
          }
        }
      }
    } catch {
      // Fallback to seeded CIKs
    }
    return map;
  })();

  return secTickerMapPromise;
}

export async function resolveSecCik(symbol: string): Promise<string | null> {
  const sym = symbol.trim().toUpperCase();
  if (sym.includes(".")) return null;

  const seeded = getDirectoryEntry(sym);
  if (seeded?.cik) return seeded.cik.padStart(10, "0");

  const dir = await loadSecTickerDirectory();
  const hit = dir.get(sym) ?? dir.get(sym.replace(".", "-"));
  return hit?.cik ?? null;
}

interface XbrlFactUnitItem {
  start?: string;
  end: string;
  val: number;
  accn?: string;
  fy?: number;
  fp?: string;
  form?: string;
  filed?: string;
}

const US_GAAP_TAG_MAP: { field: keyof FinancialLineItems; tags: string[]; isBalance?: boolean; negate?: boolean }[] = [
  {
    field: "totalRevenue",
    tags: [
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      "Revenues",
      "SalesRevenueNet",
      "SalesRevenueGoodsNet",
      "RevenuesNetOfInterestExpense",
    ],
  },
  {
    field: "costOfRevenue",
    tags: ["CostOfGoodsAndServicesSold", "CostOfRevenue", "CostOfGoodsSold"],
  },
  { field: "netInterestIncome", tags: ["InterestIncomeExpenseNet"] },
  { field: "grossProfit", tags: ["GrossProfit"] },
  { field: "operatingIncome", tags: ["OperatingIncomeLoss"] },
  { field: "netIncome", tags: ["NetIncomeLoss", "ProfitLoss"] },
  {
    field: "pretaxIncome",
    tags: [
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ],
  },
  { field: "taxProvision", tags: ["IncomeTaxExpenseBenefit"] },
  { field: "interestExpense", tags: ["InterestExpense", "InterestExpenseNonoperating"] },
  { field: "researchAndDevelopment", tags: ["ResearchAndDevelopmentExpense"] },
  { field: "sellingGeneralAdmin", tags: ["SellingGeneralAndAdministrativeExpense"] },
  { field: "depreciationAmortization", tags: ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization"] },
  { field: "operatingLeaseCost", tags: ["OperatingLeaseCost", "LeaseAndRentalExpense"] },
  { field: "exceptionalItems", tags: ["RestructuringCharges", "AssetImpairmentCharges"] },
  { field: "totalAssets", tags: ["Assets"], isBalance: true },
  { field: "totalLiabilities", tags: ["Liabilities"], isBalance: true },
  {
    field: "stockholdersEquity",
    tags: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
    isBalance: true,
  },
  { field: "preferredStock", tags: ["PreferredStockValue", "TemporaryEquityCarryingAmountAttributableToParent"], isBalance: true },
  {
    field: "minorityInterest",
    tags: ["MinorityInterest", "RedeemableNoncontrollingInterestEquityCarryingAmount"],
    isBalance: true,
  },
  { field: "retainedEarnings", tags: ["RetainedEarningsAccumulatedDeficit"], isBalance: true },
  {
    field: "cashAndShortTermInvestments",
    tags: ["CashCashEquivalentsAndShortTermInvestments", "CashAndCashEquivalentsAtCarryingValue"],
    isBalance: true,
  },
  { field: "currentAssets", tags: ["AssetsCurrent"], isBalance: true },
  { field: "currentLiabilities", tags: ["LiabilitiesCurrent"], isBalance: true },
  { field: "inventory", tags: ["InventoryNet"], isBalance: true },
  { field: "accountsReceivable", tags: ["AccountsReceivableNetCurrent"], isBalance: true },
  { field: "accountsPayable", tags: ["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"], isBalance: true },
  { field: "propertyPlantEquipmentNet", tags: ["PropertyPlantAndEquipmentNet"], isBalance: true },
  {
    field: "operatingLeaseLiability",
    tags: ["OperatingLeaseLiability", "OperatingLeaseLiabilityNoncurrent"],
    isBalance: true,
  },
  {
    field: "totalDebt",
    tags: ["LongTermDebtAndCapitalLeaseObligations", "LongTermDebt", "DebtCurrent"],
    isBalance: true,
  },
  {
    field: "ordinarySharesNumber",
    tags: ["CommonStockSharesOutstanding", "WeightedAverageNumberOfSharesOutstandingBasic"],
    isBalance: true,
  },
  {
    field: "dilutedSharesNumber",
    tags: ["WeightedAverageNumberOfDilutedSharesOutstanding"],
    isBalance: true,
  },
  {
    field: "operatingCashFlow",
    tags: [
      "NetCashProvidedByUsedInOperatingActivities",
      "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    ],
  },
  {
    field: "capitalExpenditure",
    tags: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    negate: true,
  },
  {
    field: "stockBasedCompensation",
    tags: ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
  },
];

function daysBetween(start?: string, end?: string): number {
  if (!start || !end) return 0;
  return (new Date(end).getTime() - new Date(start).getTime()) / (86400 * 1000);
}

/**
 * Fetches authoritative XBRL financial statements with cell-level filing audit provenance
 * (`us-gaap` tag, form, filing date, accession number, and direct SEC EDGAR archive link).
 */
export async function fetchSecEdgarData(symbol: string): Promise<{
  cik: string;
  annual: FinancialPeriod[];
  quarterly: FinancialPeriod[];
  filings: FilingChunk[];
  currency: string;
} | null> {
  const cik = await resolveSecCik(symbol);
  if (!cik) return null;

  const cacheKey = `sec:xbrl:v25:${cik}`;
  const cached = await cacheGet<{
    cik: string;
    annual: FinancialPeriod[];
    quarterly: FinancialPeriod[];
    filings: FilingChunk[];
    currency: string;
  }>(cacheKey);
  if (cached) return cached;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const [factsRes, subRes] = await Promise.all([
      fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
        headers: secHeaders(),
        signal: controller.signal,
      }),
      fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
        headers: secHeaders(),
        signal: controller.signal,
      }),
    ]);
    clearTimeout(timer);

    if (!factsRes.ok) return null;
    const factsJson = (await factsRes.json()) as {
      entityName?: string;
      facts?: {
        "us-gaap"?: Record<string, { units?: Record<string, XbrlFactUnitItem[]> }>;
        "ifrs-full"?: Record<string, { units?: Record<string, XbrlFactUnitItem[]> }>;
      };
    };

    const isUsGaap = Boolean(factsJson.facts?.["us-gaap"]);
    const taxonomyPrefix = isUsGaap ? "us-gaap" : "ifrs-full";
    const taxonomy = factsJson.facts?.["us-gaap"] ?? factsJson.facts?.["ifrs-full"];
    if (!taxonomy) return null;

    const cikInt = String(Number.parseInt(cik, 10));
    let detectedCurrency = "USD";
    const annualByEnd = new Map<string, { items: FinancialLineItems; prov: Record<string, CellAuditEntry> }>();
    const quarterlyByEnd = new Map<string, { items: FinancialLineItems; prov: Record<string, CellAuditEntry> }>();

    const recordCell = (
      map: Map<string, { items: FinancialLineItems; prov: Record<string, CellAuditEntry> }>,
      field: keyof FinancialLineItems,
      tag: string,
      unit: string,
      item: XbrlFactUnitItem,
      val: number
    ) => {
      const bucket = map.get(item.end) ?? { items: {}, prov: {} };
      if (bucket.items[field] == null) {
        bucket.items[field] = val;
        const accnNoHyphen = item.accn ? item.accn.replace(/-/g, "") : "";
        const sourceUrl = item.accn
          ? `https://www.sec.gov/Archives/edgar/data/${cikInt}/${accnNoHyphen}/${item.accn}-index.htm`
          : `https://www.sec.gov/edgar/browse/?CIK=${cikInt}`;
        bucket.prov[field] = {
          provider: "SEC_EDGAR_XBRL",
          tagOrLine: `${taxonomyPrefix}:${tag}`,
          formType: item.form || "10-K",
          filingDate: item.filed || item.end,
          periodStart: item.start,
          periodEnd: item.end,
          accessionNumber: item.accn,
          sourceUrl,
          rawReportedValue: item.val,
          reportedUnit: unit,
        };
        map.set(item.end, bucket);
      }
    };

    for (const mapping of US_GAAP_TAG_MAP) {
      for (const tag of mapping.tags) {
        const node = taxonomy[tag];
        if (!node?.units) continue;

        const unitKeys = Object.keys(node.units);
        const preferredUnit =
          unitKeys.find((u) => u === "USD") ??
          unitKeys.find((u) => u === "shares") ??
          unitKeys[0];
        if (!preferredUnit) continue;
        if (preferredUnit.length === 3 && preferredUnit !== "USD" && mapping.field === "totalRevenue") {
          detectedCurrency = preferredUnit;
        }

        const items = node.units[preferredUnit] ?? [];
        for (const item of items) {
          if (!item.end || typeof item.val !== "number") continue;
          const form = item.form || "";
          if (!["10-K", "20-F", "10-Q", "6-K"].includes(form)) continue;

          const val = mapping.negate ? -Math.abs(item.val) : item.val;

          if (mapping.isBalance) {
            if (form === "10-K" || form === "20-F") {
              recordCell(annualByEnd, mapping.field, tag, preferredUnit, item, val);
            }
            if (form === "10-Q" || form === "10-K" || form === "20-F") {
              recordCell(quarterlyByEnd, mapping.field, tag, preferredUnit, item, val);
            }
          } else {
            const spanDays = daysBetween(item.start, item.end);
            if ((form === "10-K" || form === "20-F") && spanDays >= 330 && spanDays <= 385) {
              recordCell(annualByEnd, mapping.field, tag, preferredUnit, item, val);
            }
            if ((form === "10-Q" || form === "10-K") && spanDays >= 70 && spanDays <= 108) {
              recordCell(quarterlyByEnd, mapping.field, tag, preferredUnit, item, val);
            }
          }
        }
      }
    }

    const annual: FinancialPeriod[] = Array.from(annualByEnd.entries())
      .filter(([, b]) => b.items.totalRevenue != null || b.items.netInterestIncome != null || b.items.netIncome != null)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([periodEnd, b]) => {
        if (b.items.freeCashFlow == null && b.items.operatingCashFlow != null && b.items.capitalExpenditure != null) {
          b.items.freeCashFlow = b.items.operatingCashFlow + b.items.capitalExpenditure;
        }
        return {
          periodEnd,
          periodType: "annual",
          currency: detectedCurrency,
          items: b.items,
          provenance: b.prov,
        };
      });

    const quarterly: FinancialPeriod[] = Array.from(quarterlyByEnd.entries())
      .filter(([, b]) => b.items.totalRevenue != null || b.items.netInterestIncome != null)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8)
      .map(([periodEnd, b]) => {
        if (b.items.freeCashFlow == null && b.items.operatingCashFlow != null && b.items.capitalExpenditure != null) {
          b.items.freeCashFlow = b.items.operatingCashFlow + b.items.capitalExpenditure;
        }
        return {
          periodEnd,
          periodType: "quarterly",
          currency: detectedCurrency,
          items: b.items,
          provenance: b.prov,
        };
      });

    const filings: FilingChunk[] = [];
    if (subRes.ok) {
      const subJson = (await subRes.json()) as {
        name?: string;
        sicDescription?: string;
        filings?: {
          recent?: {
            accessionNumber?: string[];
            filingDate?: string[];
            form?: string[];
            primaryDocument?: string[];
          };
        };
      };
      const recent = subJson.filings?.recent;
      if (recent?.form && recent.accessionNumber && recent.filingDate) {
        for (let i = 0; i < recent.form.length && filings.length < 6; i++) {
          const form = recent.form[i];
          if (!["10-K", "10-Q", "8-K", "20-F"].includes(form)) continue;
          const accn = recent.accessionNumber[i];
          const accnNoHyphen = accn.replace(/-/g, "");
          const doc = recent.primaryDocument?.[i] ?? "";
          const fDate = recent.filingDate[i];
          const url = doc
            ? `https://www.sec.gov/Archives/edgar/data/${cikInt}/${accnNoHyphen}/${doc}`
            : `https://www.sec.gov/edgar/browse/?CIK=${cikInt}`;

          const latestAnn = annual[annual.length - 1]?.items;
          const summaryMetrics = latestAnn
            ? `Reported Revenue: ${latestAnn.totalRevenue?.toLocaleString() ?? "N/A"} ${detectedCurrency}, Operating Income: ${latestAnn.operatingIncome?.toLocaleString() ?? "N/A"}, Net Income: ${latestAnn.netIncome?.toLocaleString() ?? "N/A"}, OCF: ${latestAnn.operatingCashFlow?.toLocaleString() ?? "N/A"}, SBC: ${latestAnn.stockBasedCompensation?.toLocaleString() ?? "0"}.`
            : "";

          filings.push({
            id: `${symbol.toUpperCase()}-${form}-${fDate}-${i}`,
            symbol: symbol.toUpperCase(),
            formType: form,
            filingDate: fDate,
            section:
              form === "10-K" || form === "20-F"
                ? "Annual Report (Item 7 MD&A & Audited XBRL Statements)"
                : form === "10-Q"
                  ? "Quarterly Report (Interim Financials & Liquidity)"
                  : "Current Report (Item 2.02 Material Event / Earnings)",
            content: `Official SEC EDGAR ${form} filed on ${fDate} (Accession ${accn}) for ${subJson.name || symbol} (${subJson.sicDescription || "Public Issuer"}). ${summaryMetrics}`,
            sourceUrl: url,
          });
        }
      }
    }

    const payload = { cik, annual, quarterly, filings, currency: detectedCurrency };
    await cacheSet(cacheKey, payload, 3600 * 6);
    return payload;
  } catch {
    return null;
  }
}
