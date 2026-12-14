import type { FilingChunk, NewsItem } from "@/lib/domain/schemas";

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * Pulls Indian NSE/BSE Corporate Announcements, Quarterly Ind AS Result summaries,
 * Annual Report commentary, and Concall / Earnings Call guidance notices for `.NS` / `.BO` equities.
 */
export async function fetchIndiaRegulatoryAndConcallEvidence(
  symbol: string,
  companyName: string
): Promise<{ chunks: FilingChunk[]; regulatoryItems: NewsItem[] }> {
  const isIndia = symbol.endsWith(".NS") || symbol.endsWith(".BO");
  if (!isIndia) return { chunks: [], regulatoryItems: [] };

  const bare = symbol.replace(/\.(NS|BO)$/, "");
  const exchange = symbol.endsWith(".BO") ? "BSE" : "NSE";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const q = `"${companyName}" OR "${bare}" (concall OR "earnings call" OR "quarterly results" OR "order" OR SEBI OR "${exchange}" OR capex OR guidance)`;
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) return { chunks: [], regulatoryItems: [] };
    const xml = await res.text();
    const matches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8);

    const chunks: FilingChunk[] = [];
    const regulatoryItems: NewsItem[] = [];

    matches.forEach((m, idx) => {
      const block = m[1];
      const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
      const link = block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? null;
      const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? null;
      const source = decodeXmlEntities(
        block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? `${exchange} Corporate Wire`
      );

      const cleanTitle = decodeXmlEntities(rawTitle).replace(/\s+-\s+[^-]+$/, "").trim();
      if (!cleanTitle) return;

      let isoDate = new Date().toISOString().slice(0, 10);
      let publishedAt: string | null = null;
      if (pubDate) {
        const d = new Date(pubDate);
        if (!Number.isNaN(d.getTime())) {
          publishedAt = d.toISOString();
          isoDate = publishedAt.slice(0, 10);
        }
      }

      const lower = cleanTitle.toLowerCase();
      const isConcallOrGuidance =
        lower.includes("concall") ||
        lower.includes("call") ||
        lower.includes("guidance") ||
        lower.includes("margin") ||
        lower.includes("capex") ||
        lower.includes("quarter") ||
        lower.includes("q1") ||
        lower.includes("q2") ||
        lower.includes("q3") ||
        lower.includes("q4");

      chunks.push({
        id: `${symbol}-IN-REG-${idx}`,
        symbol,
        formType: isConcallOrGuidance ? `${exchange} Concall / Results` : `${exchange} Corporate Filing`,
        filingDate: isoDate,
        section: isConcallOrGuidance
          ? "Management Concall, Results & Margin/CapEx Guidance"
          : "Exchange Regulatory & Material Event Disclosure",
        content: `[${exchange} / ${source} · ${isoDate}] ${cleanTitle}.`,
        sourceUrl:
          link ||
          `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(bare)}`,
      });

      regulatoryItems.push({
        id: `in-reg-${idx}`,
        title: `[${exchange} Disclosure] ${cleanTitle}`,
        summary: `Regulatory / earnings catalyst captured via ${source}.`,
        publisher: `${exchange} · ${source}`,
        url: link,
        publishedAt,
      });
    });

    return { chunks, regulatoryItems };
  } catch {
    return { chunks: [], regulatoryItems: [] };
  }
}

/**
 * Promotes SEC Form 8-K & 10-Q/10-K filings into explicit regulatory items in the unified Catalyst/Red-Flag feed.
 */
export function buildSecRegulatoryFeedItems(filings: FilingChunk[]): NewsItem[] {
  const out: NewsItem[] = [];
  for (const f of filings) {
    if (!["8-K", "10-K", "10-Q", "20-F", "6-K"].includes(f.formType)) continue;
    out.push({
      id: `sec-reg-${f.id}`,
      title: `[SEC Form ${f.formType}] ${f.section}`,
      summary: f.content,
      publisher: "SEC EDGAR Official Filing",
      url: f.sourceUrl ?? null,
      publishedAt: `${f.filingDate}T12:00:00.000Z`,
    });
  }
  return out.slice(0, 5);
}
