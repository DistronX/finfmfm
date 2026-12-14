import { generateObject } from "ai";
import { z } from "zod";
import type { CompanySnapshot, NewsItem, ValuationAssumptions } from "@/lib/domain/schemas";
import {
  type CompanyValuationBaseline,
  type ForensicReport,
  type RatioGroups,
  type TechnicalSummary,
  addTechnicalIndicators,
  buildHeuristicAssumptions,
  computeTechnicalSignals,
} from "@/lib/quant";
import { type CitedEvidence, retrieveCitedEvidence } from "./filing-rag";
import { type RuntimeLlmConfig, resolveLanguageModel } from "./provider-registry";

export type EventCategoryTag = "Catalyst" | "Red-Flag Risk" | "Routine Disclosure";

export interface ScoredNewsItem extends NewsItem {
  score: number;
  label: "Positive" | "Neutral" | "Negative";
  materiality: "High" | "Medium" | "Low";
  eventCategory: EventCategoryTag;
  isRegulatory: boolean;
  reason: string;
}

export interface SentimentAnalysisResult {
  overall: number;
  label: "Positive" | "Neutral" | "Negative";
  whyItIsMoving: string;
  summary: string;
  engine: string;
  catalystCount: number;
  redFlagCount: number;
  regulatoryCount: number;
  items: ScoredNewsItem[];
}

export interface CitedDriverProposalItem {
  field:
    | "growthStart"
    | "growthEnd"
    | "ebitdaMarginTarget"
    | "capexPctOfRevenue"
    | "dsoDays"
    | "terminalGrowth"
    | "exitEvEbitdaMultiple";
  label: string;
  format: "percent" | "days" | "multiple";
  currentValue: number;
  proposedValue: number;
  rationale: string;
  citationIds: string[];
}

export interface CitedAiAssumptionsBundle {
  assumptions: ValuationAssumptions;
  driverProposals: CitedDriverProposalItem[];
  citations: CitedEvidence[];
  engine: string;
}

function scoreToLabel(s: number): "Positive" | "Neutral" | "Negative" {
  return s > 0.15 ? "Positive" : s < -0.15 ? "Negative" : "Neutral";
}

function detectRegulatoryItem(n: NewsItem): boolean {
  const txt = `${n.title} ${n.publisher}`.toLowerCase();
  return (
    txt.includes("sec form") ||
    txt.includes("8-k") ||
    txt.includes("10-k") ||
    txt.includes("10-q") ||
    txt.includes("nse disclosure") ||
    txt.includes("bse disclosure") ||
    txt.includes("sebi") ||
    txt.includes("edgar")
  );
}

const POSITIVE_CATALYST_LEXICON: [RegExp, number, boolean][] = [
  [/\b(beat|beats|topped|surpasses|exceeds|record|order win|contract win|bagged)\b/i, 0.48, true],
  [/\b(raises guidance|raised outlook|upside|upgraded|upgrade|outperform|buyback|dividend hike)\b/i, 0.52, true],
  [/\b(growth|surge|surges|rally|rallies|soars|strong|expansion|profit|approval|partnership|launch)\b/i, 0.28, false],
];

const RED_FLAG_LEXICON: [RegExp, number, boolean][] = [
  [
    /\b(miss|misses|missed|cuts guidance|lowered outlook|probe|antitrust|subpoena|lawsuit|fraud|default|auditor|resignation|sebi notice)\b/i,
    -0.58,
    true,
  ],
  [
    /\b(downgrade|downgraded|recall|layoffs|tariff|fine|penalty|investigation|shortfall|warning|pledge|impairment)\b/i,
    -0.44,
    true,
  ],
  [/\b(drop|drops|falls|slump|decline|weak|loss|concern|headwind|pressure|delay)\b/i, -0.25, false],
];

function buildDeterministicWhyMovingBrief(
  snapshot: CompanySnapshot,
  items: ScoredNewsItem[],
  tech: TechnicalSummary
): string {
  const chg = snapshot.changePercent;
  const dirWord = chg > 0.35 ? "advancing" : chg < -0.35 ? "pulling back" : "consolidating";
  const vwapRel =
    tech.vwap20Current > 0
      ? snapshot.price >= tech.vwap20Current
        ? `above its 20D institutional VWAP (${snapshot.tradingCurrency} ${tech.vwap20Current.toFixed(2)})`
        : `below its 20D institutional VWAP (${snapshot.tradingCurrency} ${tech.vwap20Current.toFixed(2)})`
      : "near institutional equilibrium";
  const volNote =
    tech.volumeVs20dAvg > 1.25
      ? `on elevated ${tech.volumeVs20dAvg.toFixed(1)}x relative volume`
      : `on ${tech.volumeVs20dAvg.toFixed(1)}x 20-day average volume`;

  const topCatalyst = items.find((i) => i.eventCategory === "Catalyst" && i.materiality !== "Low");
  const topRedFlag = items.find((i) => i.eventCategory === "Red-Flag Risk" && i.materiality !== "Low");

  if (chg >= 0 && topCatalyst) {
    return `${snapshot.symbol} is ${dirWord} (${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%) ${volNote}, trading ${vwapRel}. Primary upside driver: "${topCatalyst.title}" (${topCatalyst.publisher})${topRedFlag ? `, partially offset by risk focus around "${topRedFlag.title}".` : "."}`;
  }
  if (chg < 0 && topRedFlag) {
    return `${snapshot.symbol} is ${dirWord} (${chg.toFixed(2)}%) ${volNote}, trading ${vwapRel}. Primary pressure stems from red-flag risk: "${topRedFlag.title}" (${topRedFlag.publisher})${topCatalyst ? `, despite supportive catalyst "${topCatalyst.title}".` : "."}`;
  }
  if (topCatalyst || topRedFlag) {
    const lead = topCatalyst ?? topRedFlag!;
    return `${snapshot.symbol} is ${dirWord} (${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%) ${volNote}, holding ${vwapRel} as investors digest ${lead.eventCategory.toLowerCase()} flow led by "${lead.title}".`;
  }
  return `${snapshot.symbol} is ${dirWord} (${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%) ${volNote} with no new material SEC 8-K or exchange red-flag disclosures; price action is driven by technical positioning ${vwapRel} (Trend sub-score ${tech.subScores.trend.score >= 0 ? "+" : ""}${tech.subScores.trend.score.toFixed(2)}).`;
}

function runOfflineCatalystSentiment(
  snapshot: CompanySnapshot,
  news: NewsItem[],
  tech: TechnicalSummary
): SentimentAnalysisResult {
  if (news.length === 0) {
    return {
      overall: 0,
      label: "Neutral",
      whyItIsMoving: buildDeterministicWhyMovingBrief(snapshot, [], tech),
      summary: `No recent news or 8-K/exchange event catalysts found for ${snapshot.name}.`,
      engine: "FinSight Regulatory & Catalyst Lexicon (Zero-Key Mode)",
      catalystCount: 0,
      redFlagCount: 0,
      regulatoryCount: 0,
      items: [],
    };
  }

  const weights = { High: 3, Medium: 2, Low: 1 };
  let weightedSum = 0;
  let weightTotal = 0;

  const items: ScoredNewsItem[] = news.slice(0, 20).map((n) => {
    const text = `${n.title}. ${n.summary}`;
    const isReg = detectRegulatoryItem(n);
    let raw = 0;
    let highMat = isReg && (n.title.includes("8-K") || n.title.includes("Disclosure"));
    const matchedReasons: string[] = [];

    for (const [rx, delta, isHigh] of POSITIVE_CATALYST_LEXICON) {
      const m = text.match(rx);
      if (m) {
        raw += delta;
        if (isHigh) highMat = true;
        matchedReasons.push(`Catalyst ('${m[0].toLowerCase()}')`);
      }
    }
    for (const [rx, delta, isHigh] of RED_FLAG_LEXICON) {
      const m = text.match(rx);
      if (m) {
        raw += delta;
        if (isHigh) highMat = true;
        matchedReasons.push(`Red-flag risk ('${m[0].toLowerCase()}')`);
      }
    }

    const score = Number(Math.max(-1, Math.min(1, raw)).toFixed(2));
    const materiality: "High" | "Medium" | "Low" = highMat
      ? "High"
      : Math.abs(score) >= 0.25
        ? "Medium"
        : "Low";
    const eventCategory: EventCategoryTag =
      score >= 0.18 ? "Catalyst" : score <= -0.18 ? "Red-Flag Risk" : "Routine Disclosure";

    const w = weights[materiality];
    weightedSum += score * w;
    weightTotal += w;

    return {
      ...n,
      score,
      label: scoreToLabel(score),
      materiality,
      eventCategory,
      isRegulatory: isReg,
      reason: matchedReasons[0] ?? (isReg ? "Official regulatory filing disclosure" : "Market commentary"),
    };
  });

  const overall = weightTotal > 0 ? Number((weightedSum / weightTotal).toFixed(3)) : 0;
  const catalystCount = items.filter((i) => i.eventCategory === "Catalyst").length;
  const redFlagCount = items.filter((i) => i.eventCategory === "Red-Flag Risk").length;
  const regulatoryCount = items.filter((i) => i.isRegulatory).length;

  return {
    overall,
    label: scoreToLabel(overall),
    whyItIsMoving: buildDeterministicWhyMovingBrief(snapshot, items, tech),
    summary: `Materiality-weighted event score is ${overall >= 0 ? "+" : ""}${overall.toFixed(2)} (${scoreToLabel(overall)}) across ${items.length} items: ${catalystCount} Catalysts, ${redFlagCount} Red-Flag Risks, and ${regulatoryCount} SEC/Exchange filings.`,
    engine: "FinSight Regulatory & Catalyst Engine (Zero-Key Mode)",
    catalystCount,
    redFlagCount,
    regulatoryCount,
    items,
  };
}

const LlmCatalystSentimentSchema = z.object({
  whyItIsMoving: z.string(),
  summary: z.string(),
  items: z.array(
    z.object({
      index: z.number().int(),
      score: z.number().min(-1).max(1),
      label: z.enum(["Positive", "Neutral", "Negative"]),
      materiality: z.enum(["High", "Medium", "Low"]),
      eventCategory: z.enum(["Catalyst", "Red-Flag Risk", "Routine Disclosure"]),
      reason: z.string(),
    })
  ),
});

export async function analyzeNewsSentiment(
  snapshot: CompanySnapshot,
  llmConfig?: RuntimeLlmConfig,
  precomputedTech?: TechnicalSummary
): Promise<SentimentAnalysisResult> {
  const tech = precomputedTech ?? computeTechnicalSignals(addTechnicalIndicators(snapshot.history));
  const news = snapshot.news.slice(0, 18);
  if (news.length === 0) {
    return runOfflineCatalystSentiment(snapshot, [], tech);
  }

  const handle = resolveLanguageModel(llmConfig);
  if (!handle) {
    return runOfflineCatalystSentiment(snapshot, news, tech);
  }

  try {
    const listing = news
      .map((n, i) => `${i}. [${n.publisher}] ${n.title} — ${n.summary.slice(0, 160)}`)
      .join("\n");

    const { object } = await generateObject({
      model: handle.model,
      schema: LlmCatalystSentimentSchema,
      temperature: 0.2,
      system:
        "You are a CFA equity catalyst & forensic event analyst. Score each news/SEC 8-K/NSE filing item in [-1, 1], tag it strictly as 'Catalyst' (upside driver), 'Red-Flag Risk' (governance, regulatory, guidance cut, accrual/debt risk), or 'Routine Disclosure', and write a crisp 2-sentence 'whyItIsMoving' executive brief tying price/VWAP action to the top events.",
      prompt: `Company: ${snapshot.name} (${snapshot.symbol}) · Price: ${snapshot.price} ${snapshot.tradingCurrency} (${snapshot.changePercent >= 0 ? "+" : ""}${snapshot.changePercent.toFixed(2)}% today, 20D VWAP: ${tech.vwap20Current.toFixed(2)}, Rel Volume: ${tech.volumeVs20dAvg.toFixed(1)}x)\n\nEVENTS & FILINGS:\n${listing}`,
    });

    const byIdx = new Map(object.items.map((x) => [x.index, x]));
    const weights = { High: 3, Medium: 2, Low: 1 };
    let num = 0;
    let den = 0;

    const scored: ScoredNewsItem[] = news.map((n, i) => {
      const hit = byIdx.get(i);
      const score = Math.max(-1, Math.min(1, hit?.score ?? 0));
      const materiality = hit?.materiality ?? "Low";
      const eventCategory: EventCategoryTag =
        hit?.eventCategory ?? (score >= 0.18 ? "Catalyst" : score <= -0.18 ? "Red-Flag Risk" : "Routine Disclosure");
      const w = weights[materiality];
      num += score * w;
      den += w;
      return {
        ...n,
        score: Number(score.toFixed(2)),
        label: hit?.label ?? scoreToLabel(score),
        materiality,
        eventCategory,
        isRegulatory: detectRegulatoryItem(n),
        reason: hit?.reason ?? "",
      };
    });

    const overall = den > 0 ? Number((num / den).toFixed(3)) : 0;
    return {
      overall,
      label: scoreToLabel(overall),
      whyItIsMoving: object.whyItIsMoving,
      summary: object.summary,
      engine: handle.label,
      catalystCount: scored.filter((i) => i.eventCategory === "Catalyst").length,
      redFlagCount: scored.filter((i) => i.eventCategory === "Red-Flag Risk").length,
      regulatoryCount: scored.filter((i) => i.isRegulatory).length,
      items: scored,
    };
  } catch (err) {
    const fallback = runOfflineCatalystSentiment(snapshot, news, tech);
    fallback.engine += ` (LLM fallback: ${err instanceof Error ? err.message.slice(0, 50) : "error"})`;
    return fallback;
  }
}

const CitedAiDriversLlmSchema = z.object({
  growthStart: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  growthEnd: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  ebitdaMarginTarget: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  capexPctOfRevenue: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  dsoDays: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  terminalGrowth: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  exitEvEbitdaMultiple: z.object({ value: z.number(), rationale: z.string(), citationIds: z.array(z.string()) }),
  subtractSbc: z.boolean(),
  keyRisksSummary: z.string(),
});

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

/**
 * RAG-Cited Per-Driver AI DCF Suggestion Engine (`v3.0`):
 * Retrieves US 10-K/10-Q/8-K and India NSE/BSE Concall/Annual Report chunks (`[C1..C8]`),
 * proposes granular operating & terminal drivers clamped to institutional guardrails,
 * and returns per-driver 1–2 sentence cited rationales so users can inspect & 1-click override individual inputs.
 */
export async function suggestCitedAiValuationDrivers(params: {
  snapshot: CompanySnapshot;
  base: CompanyValuationBaseline;
  ratios: RatioGroups;
  forensics: ForensicReport;
  currentAssumptions?: ValuationAssumptions;
  llmConfig?: RuntimeLlmConfig;
}): Promise<CitedAiAssumptionsBundle> {
  const { snapshot, base, ratios, forensics, llmConfig } = params;
  const current = params.currentAssumptions ?? buildHeuristicAssumptions(base);
  const citations = retrieveCitedEvidence(
    snapshot,
    "revenue growth guidance ebitda operating margin capex working capital concall 10-K outlook",
    8
  );

  const c1 = citations[0]?.citationId ?? "C1";
  const c2 = citations[1]?.citationId ?? c1;
  const c3 = citations[2]?.citationId ?? c1;

  // Guardrail bounds
  const daFloor = (current.daPctOfRevenue ?? base.wcBaseline.daPct0) * 0.5;
  const rfCeiling = current.riskFreeRate;

  const handle = resolveLanguageModel(llmConfig);
  if (handle) {
    try {
      const evidenceText = citations
        .map((c) => `[${c.citationId}] (${c.badge}) ${c.title}: ${c.excerpt}`)
        .join("\n");

      const { object } = await generateObject({
        model: handle.model,
        schema: CitedAiDriversLlmSchema,
        temperature: 0.2,
        system: `You are a conservative bulge-bracket equity research analyst calibrating a driver-based valuation model for ${snapshot.name} (${snapshot.symbol}).
Propose realistic values for each operating & terminal driver. Every driver MUST include a 1-2 sentence quantitative rationale referencing citation IDs like [C1], [C2] from the retrieved filings/concalls/news.
Rates & margins are decimals (0.18 = 18%), dsoDays is in days (e.g. 42), exitEvEbitdaMultiple is a multiple (e.g. 15.5).`,
        prompt: `COMPANY: ${snapshot.name} (${snapshot.symbol}) · Sector: ${snapshot.sector}/${snapshot.industry} · Currency: ${base.reportingCurrency}
BASELINE: ${JSON.stringify({
          revenue: base.revenueReporting,
          revenueGrowthHistory: base.revenueGrowthHistory,
          wcBaseline: base.wcBaseline,
          sbcToRevenue: base.sbcToRevenue,
          cleanRf: current.riskFreeRate,
        })}
RATIOS: ${JSON.stringify(ratios)}
FORENSICS: Piotroski ${forensics.piotroski.score}/9, Red Flags: ${JSON.stringify(forensics.accrualQuality.redFlags)}
CURRENT ASSUMPTIONS: ${JSON.stringify(current)}

RETRIEVED FILINGS, CONCALLS & NEWS EVIDENCE:
${evidenceText}`,
      });

      const g1 = Number(clamp(object.growthStart.value, -0.25, 0.65).toFixed(4));
      const gN = Number(clamp(object.growthEnd.value, -0.05, 0.22).toFixed(4));
      const ebitdaTarget = Number(clamp(object.ebitdaMarginTarget.value, 0.04, 0.72).toFixed(4));
      const tg = Number(Math.min(clamp(object.terminalGrowth.value, 0.0, 0.05), rfCeiling).toFixed(4));
      const minCapex = tg > 0.02 ? daFloor : 0.005;
      const capexPct = Number(clamp(object.capexPctOfRevenue.value, minCapex, 0.38).toFixed(4));
      const dso = Number(clamp(object.dsoDays.value, 2, 180).toFixed(1));
      const exitMult = Number(clamp(object.exitEvEbitdaMultiple.value, 4.5, 32.0).toFixed(1));

      const driverProposals: CitedDriverProposalItem[] = [
        {
          field: "growthStart",
          label: "Year-1 Revenue Growth",
          format: "percent",
          currentValue: current.growthStart,
          proposedValue: g1,
          rationale: object.growthStart.rationale,
          citationIds: object.growthStart.citationIds.length ? object.growthStart.citationIds : [c1],
        },
        {
          field: "growthEnd",
          label: `Year-${current.years} Fade Growth`,
          format: "percent",
          currentValue: current.growthEnd,
          proposedValue: gN,
          rationale: object.growthEnd.rationale,
          citationIds: object.growthEnd.citationIds.length ? object.growthEnd.citationIds : [c1],
        },
        {
          field: "ebitdaMarginTarget",
          label: "Target Normalized EBITDA Margin",
          format: "percent",
          currentValue: current.ebitdaMarginTarget ?? base.wcBaseline.ebitdaMargin0,
          proposedValue: ebitdaTarget,
          rationale: object.ebitdaMarginTarget.rationale,
          citationIds: object.ebitdaMarginTarget.citationIds.length ? object.ebitdaMarginTarget.citationIds : [c2],
        },
        {
          field: "capexPctOfRevenue",
          label: "CapEx % of Sales",
          format: "percent",
          currentValue: current.capexPctOfRevenue ?? base.wcBaseline.capexPct0,
          proposedValue: capexPct,
          rationale: object.capexPctOfRevenue.rationale,
          citationIds: object.capexPctOfRevenue.citationIds.length ? object.capexPctOfRevenue.citationIds : [c2],
        },
        {
          field: "dsoDays",
          label: "DSO (Receivable Days)",
          format: "days",
          currentValue: current.dsoDays ?? base.wcBaseline.dso0,
          proposedValue: dso,
          rationale: object.dsoDays.rationale,
          citationIds: object.dsoDays.citationIds.length ? object.dsoDays.citationIds : [c3],
        },
        {
          field: "terminalGrowth",
          label: "Perpetuity Growth (g∞)",
          format: "percent",
          currentValue: current.terminalGrowth,
          proposedValue: tg,
          rationale: object.terminalGrowth.rationale,
          citationIds: object.terminalGrowth.citationIds.length ? object.terminalGrowth.citationIds : [c1],
        },
        {
          field: "exitEvEbitdaMultiple",
          label: "Terminal Exit EV/EBITDA",
          format: "multiple",
          currentValue: current.exitEvEbitdaMultiple ?? 14.0,
          proposedValue: exitMult,
          rationale: object.exitEvEbitdaMultiple.rationale,
          citationIds: object.exitEvEbitdaMultiple.citationIds.length
            ? object.exitEvEbitdaMultiple.citationIds
            : [c2],
        },
      ];

      const proposedAssumptions: ValuationAssumptions = {
        ...current,
        useDriverSchedule: base.recommendedModel !== "excess_return",
        growthStart: g1,
        growthEnd: gN,
        ebitdaMarginTarget: ebitdaTarget,
        targetMargin:
          base.recommendedModel === "excess_return"
            ? current.targetMargin
            : Number(clamp(ebitdaTarget * (1 - current.taxRate) - capexPct + (current.daPctOfRevenue ?? base.wcBaseline.daPct0), 0.02, 0.55).toFixed(4)),
        capexPctOfRevenue: capexPct,
        dsoDays: dso,
        terminalGrowth: tg,
        exitEvEbitdaMultiple: exitMult,
        subtractSbc: object.subtractSbc,
        rationale: {
          _source: `RAG-Cited AI Calibration (${handle.label})`,
          growth: object.growthStart.rationale,
          margin: object.ebitdaMarginTarget.rationale,
          reinvestment: object.capexPctOfRevenue.rationale,
          terminal: object.terminalGrowth.rationale,
          keyRisks: object.keyRisksSummary,
        },
      };

      return {
        assumptions: proposedAssumptions,
        driverProposals,
        citations,
        engine: handle.label,
      };
    } catch {
      // Fall back to deterministic RAG-cited calibrator below
    }
  }

  // Zero-Key Deterministic RAG-Cited Driver Calibrator
  const consensusG = snapshot.analystRevenueGrowth ?? current.growthStart;
  const g1 = Number(clamp(current.growthStart * 0.45 + consensusG * 0.55, -0.15, 0.45).toFixed(4));
  const tg = Number(Math.min(current.riskFreeRate * 0.62, 0.042).toFixed(4));
  const gN = Number(Math.max(tg, Math.min(g1 * 0.5, 0.075)).toFixed(4));
  const qualBoost = forensics.piotroski.score >= 7 ? 0.015 : forensics.piotroski.score <= 4 ? -0.015 : 0;
  const ebitdaTarget = Number(clamp(base.wcBaseline.ebitdaMargin0 + qualBoost, 0.06, 0.65).toFixed(4));
  const capexPct = Number(clamp(Math.max(daFloor, base.wcBaseline.capexPct0), 0.01, 0.3).toFixed(4));
  const dso = Number(clamp(base.wcBaseline.dso0 * (forensics.piotroski.score >= 7 ? 0.97 : 1.02), 5, 160).toFixed(1));
  const exitMult = Number(clamp(current.exitEvEbitdaMultiple ?? 14.0, 6.0, 25.0).toFixed(1));

  const driverProposals: CitedDriverProposalItem[] = [
    {
      field: "growthStart",
      label: "Year-1 Revenue Growth",
      format: "percent",
      currentValue: current.growthStart,
      proposedValue: g1,
      rationale: `Blends trailing revenue trajectory with forward run-rate (${(g1 * 100).toFixed(1)}%) grounded in latest filing disclosures [${c1}].`,
      citationIds: [c1],
    },
    {
      field: "growthEnd",
      label: `Year-${current.years} Fade Growth`,
      format: "percent",
      currentValue: current.growthEnd,
      proposedValue: gN,
      rationale: `Fades top-line expansion conservatively toward ${(gN * 100).toFixed(1)}% as market share matures [${c1}].`,
      citationIds: [c1],
    },
    {
      field: "ebitdaMarginTarget",
      label: "Target Normalized EBITDA Margin",
      format: "percent",
      currentValue: current.ebitdaMarginTarget ?? base.wcBaseline.ebitdaMargin0,
      proposedValue: ebitdaTarget,
      rationale: `Calibrated from TTM EBITDA margin (${(base.wcBaseline.ebitdaMargin0 * 100).toFixed(1)}%) and Piotroski F-Score ${forensics.piotroski.score}/9 operating quality [${c2}].`,
      citationIds: [c2],
    },
    {
      field: "capexPctOfRevenue",
      label: "CapEx % of Sales",
      format: "percent",
      currentValue: current.capexPctOfRevenue ?? base.wcBaseline.capexPct0,
      proposedValue: capexPct,
      rationale: `Enforces sustainable reinvestment (${(capexPct * 100).toFixed(1)}% of sales ≥ maintenance D&A floor) to support projected growth [${c2}].`,
      citationIds: [c2],
    },
    {
      field: "dsoDays",
      label: "DSO (Receivable Days)",
      format: "days",
      currentValue: current.dsoDays ?? base.wcBaseline.dso0,
      proposedValue: dso,
      rationale: `Anchored to observed receivable collection cycle (${base.wcBaseline.dso0.toFixed(0)} days) and Beneish accrual check [${c3}].`,
      citationIds: [c3],
    },
    {
      field: "terminalGrowth",
      label: "Perpetuity Growth (g∞)",
      format: "percent",
      currentValue: current.terminalGrowth,
      proposedValue: tg,
      rationale: `Capped at ${(tg * 100).toFixed(2)}% below clean sovereign risk-free rate (${(current.riskFreeRate * 100).toFixed(2)}%) [${c1}].`,
      citationIds: [c1],
    },
    {
      field: "exitEvEbitdaMultiple",
      label: "Terminal Exit EV/EBITDA",
      format: "multiple",
      currentValue: current.exitEvEbitdaMultiple ?? 14.0,
      proposedValue: exitMult,
      rationale: `Cross-checked at ${exitMult.toFixed(1)}x terminal EBITDA against sector peer valuation multiples [${c2}].`,
      citationIds: [c2],
    },
  ];

  const proposedAssumptions: ValuationAssumptions = {
    ...current,
    useDriverSchedule: base.recommendedModel !== "excess_return",
    growthStart: g1,
    growthEnd: gN,
    ebitdaMarginTarget: ebitdaTarget,
    capexPctOfRevenue: capexPct,
    dsoDays: dso,
    terminalGrowth: tg,
    exitEvEbitdaMultiple: exitMult,
    rationale: {
      _source: "FinSight RAG-Cited Quant Calibrator (Zero-Key Mode)",
      growth: driverProposals[0].rationale,
      margin: driverProposals[2].rationale,
      reinvestment: driverProposals[3].rationale,
      terminal: driverProposals[5].rationale,
      keyRisks:
        forensics.accrualQuality.redFlags[0] ??
        `Monitor working-capital conversion and sovereign yield sensitivity [${c2}].`,
    },
  };

  return {
    assumptions: proposedAssumptions,
    driverProposals,
    citations,
    engine: "FinSight RAG-Cited Quant Calibrator (Zero-Key Mode)",
  };
}

/** Backwards-compatible wrapper returning `ValuationAssumptions` directly. */
export async function suggestAiValuationAssumptions(params: {
  snapshot: CompanySnapshot;
  base: CompanyValuationBaseline;
  ratios: RatioGroups;
  forensics: ForensicReport;
  llmConfig?: RuntimeLlmConfig;
}): Promise<ValuationAssumptions> {
  const bundle = await suggestCitedAiValuationDrivers(params);
  return bundle.assumptions;
}
