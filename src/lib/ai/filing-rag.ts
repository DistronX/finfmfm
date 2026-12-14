import type { CompanySnapshot } from "@/lib/domain/schemas";

export interface CitedEvidence {
  citationId: string; // e.g. "C1", "C2"
  badge: string; // e.g. "10-K · 2025-11-01" or "Reuters · News"
  sourceType: "filing" | "news";
  title: string;
  excerpt: string;
  url: string | null;
  relevanceScore: number;
}

const FINANCIAL_BOOST_TERMS = new Set([
  "revenue",
  "margin",
  "guidance",
  "earnings",
  "cash",
  "debt",
  "risk",
  "regulation",
  "antitrust",
  "capex",
  "ai",
  "growth",
  "dividend",
  "buyback",
  "backlog",
  "litigation",
  "tariff",
  "competition",
  "dilution",
  "acquisition",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

/**
 * Hybrid BM25-inspired keyword + financial materiality retriever across primary SEC/exchange filings
 * and recent news items, producing numbered citations (`[C1]`, `[C2]`, ...) for the AI Investment Committee.
 */
export function retrieveCitedEvidence(
  snapshot: CompanySnapshot,
  query = "revenue growth margin guidance key risks competition regulation cash flow",
  topK = 8
): CitedEvidence[] {
  const queryTokens = new Set(tokenize(query));
  const pool: Omit<CitedEvidence, "citationId">[] = [];

  for (const f of snapshot.filings) {
    const tokens = tokenize(`${f.formType} ${f.section} ${f.content}`);
    let score = 3.5; // Primary regulatory filings get authoritative base boost
    for (const tok of tokens) {
      if (queryTokens.has(tok)) score += 1.2;
      if (FINANCIAL_BOOST_TERMS.has(tok)) score += 0.4;
    }
    pool.push({
      badge: `${f.formType} · ${f.filingDate}`,
      sourceType: "filing",
      title: `${f.formType} — ${f.section}`,
      excerpt: f.content.slice(0, 420),
      url: f.sourceUrl ?? null,
      relevanceScore: Number(score.toFixed(2)),
    });
  }

  for (const n of snapshot.news.slice(0, 14)) {
    const combined = `${n.title}. ${n.summary}`;
    const tokens = tokenize(combined);
    let score = 1.5;
    for (const tok of tokens) {
      if (queryTokens.has(tok)) score += 1.0;
      if (FINANCIAL_BOOST_TERMS.has(tok)) score += 0.5;
    }
    const datePart = n.publishedAt ? n.publishedAt.slice(0, 10) : "Recent";
    pool.push({
      badge: `${n.publisher || "News"} · ${datePart}`,
      sourceType: "news",
      title: n.title,
      excerpt: (n.summary ? `${n.title} — ${n.summary}` : n.title).slice(0, 340),
      url: n.url,
      relevanceScore: Number(score.toFixed(2)),
    });
  }

  return pool
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, topK)
    .map((item, idx) => ({
      ...item,
      citationId: `C${idx + 1}`,
    }));
}
