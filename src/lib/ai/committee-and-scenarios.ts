import { generateObject } from "ai";
import { z } from "zod";
import type { CompanySnapshot, ValuationAssumptions, ValuationResult } from "@/lib/domain/schemas";
import type { ScreenerFilterInput } from "@/lib/providers/composite";
import {
  type CompanyValuationBaseline,
  type ForensicReport,
  type RatioGroups,
  buildHeuristicAssumptions,
  runMonteCarloValuation,
  runValuationCore,
} from "@/lib/quant";
import { type CitedEvidence, retrieveCitedEvidence } from "./filing-rag";
import { type RuntimeLlmConfig, resolveLanguageModel } from "./provider-registry";

export interface AgentCaseOutput {
  role: "Bull Analyst" | "Forensic Short-Seller";
  headline: string;
  arguments: string[];
  citedIds: string[];
  intrinsicValuePerShare: number;
  upside: number;
  assumptionsUsed: ValuationAssumptions;
}

export interface InvestmentCommitteeReport {
  symbol: string;
  companyName: string;
  tradingCurrency: string;
  engine: string;
  verdict: "Strong Buy" | "Buy" | "Hold" | "Underperform" | "Sell";
  conviction: "High" | "Medium" | "Low";
  oneLineThesis: string;
  currentPrice: number;
  probabilityWeightedFairValue: number;
  expectedUpside: number;
  probabilities: {
    bull: number;
    base: number;
    bear: number;
  };
  bullCase: AgentCaseOutput;
  baseValuation: ValuationResult;
  bearCase: AgentCaseOutput;
  monteCarloP50: number;
  monteCarloProbAbovePrice: number;
  whatChangesOurView: string[];
  citations: CitedEvidence[];
  generatedAt: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

const CommitteeSynthesisSchema = z.object({
  bullCase: z.object({
    headline: z.string(),
    arguments: z.array(z.string()).min(2).max(4),
    citedIds: z.array(z.string()),
    growthStart: z.number(),
    growthEnd: z.number(),
    targetMargin: z.number(),
  }),
  bearCase: z.object({
    headline: z.string(),
    arguments: z.array(z.string()).min(2).max(4),
    citedIds: z.array(z.string()),
    growthStart: z.number(),
    growthEnd: z.number(),
    targetMargin: z.number(),
    subtractSbc: z.boolean(),
  }),
  pmDecision: z.object({
    verdict: z.enum(["Strong Buy", "Buy", "Hold", "Underperform", "Sell"]),
    conviction: z.enum(["High", "Medium", "Low"]),
    oneLineThesis: z.string(),
    bullProbability: z.number().min(0.1).max(0.7),
    baseProbability: z.number().min(0.2).max(0.7),
    bearProbability: z.number().min(0.1).max(0.7),
    whatChangesOurView: z.array(z.string()).min(2).max(4),
  }),
});

/**
 * Runs the 3-role Adversarial AI Investment Committee (Bull Analyst vs Forensic Short-Seller vs Lead PM).
 * Every scenario's dollar fair value is computed strictly by `runValuationCore` — zero hallucinated math!
 */
export async function runInvestmentCommittee(params: {
  snapshot: CompanySnapshot;
  base: CompanyValuationBaseline;
  ratios: RatioGroups;
  forensics: ForensicReport;
  baseAssumptions?: ValuationAssumptions;
  llmConfig?: RuntimeLlmConfig;
  onStep?: (step: string, detail: string) => void;
}): Promise<InvestmentCommitteeReport> {
  const { snapshot, base, ratios, forensics, llmConfig, onStep } = params;
  const baseAssump = params.baseAssumptions ?? buildHeuristicAssumptions(base);

  onStep?.("rag", `Retrieving primary filings & material catalysts for ${snapshot.symbol}…`);
  const citations = retrieveCitedEvidence(snapshot);

  onStep?.("quant", `Running deterministic ${base.recommendedModel} baseline, Reverse DCF & 10,000-path Monte Carlo…`);
  const baseVal = runValuationCore(base, baseAssump);
  const mc = runMonteCarloValuation(base, baseAssump, 10000);

  const handle = resolveLanguageModel(llmConfig);

  // Default calibrated Bull & Bear scenario parameters
  let bullAssump: ValuationAssumptions = {
    ...baseAssump,
    growthStart: clamp(baseAssump.growthStart + 0.05, 0.02, 0.65),
    growthEnd: clamp(baseAssump.growthEnd + 0.02, 0.02, 0.2),
    targetMargin: clamp(baseAssump.targetMargin + 0.035, 0.05, 0.62),
    subtractSbc: false,
  };
  let bearAssump: ValuationAssumptions = {
    ...baseAssump,
    growthStart: clamp(baseAssump.growthStart - 0.05, -0.2, 0.35),
    growthEnd: clamp(baseAssump.growthEnd - 0.015, -0.03, 0.1),
    targetMargin: clamp(baseAssump.targetMargin - 0.04, -0.08, 0.45),
    beta: clamp(baseAssump.beta + 0.15, 0.4, 3.0),
    subtractSbc: true,
  };

  if (handle) {
    try {
      onStep?.("debate", `Convening Bull Analyst, Forensic Short-Seller & Lead PM on ${handle.label}…`);
      const evidenceBlock = citations
        .map((c) => `[${c.citationId}] (${c.badge}) ${c.title}: ${c.excerpt}`)
        .join("\n");

      const { object } = await generateObject({
        model: handle.model,
        schema: CommitteeSynthesisSchema,
        temperature: 0.25,
        system: `You are an institutional Investment Committee evaluating ${snapshot.name} (${snapshot.symbol}).
1. The Bull Analyst builds the strongest data-backed upside case with citation IDs like [C1], [C2] and proposes bull growthStart, growthEnd, and targetMargin.
2. The Forensic Short-Seller audits accounting quality (Piotroski F-Score, Altman Z, Beneish M, SBC dilution, cash conversion, competitive/regulatory risks) with citation IDs and proposes conservative bear parameters.
3. The Lead PM weighs both sides, assigns bull/base/bear probabilities summing to ~1.0, and states clear falsifiable triggers.
Never invent numbers outside the provided baseline & citations. All growth/margin values are decimals (0.15 = 15%).`,
        prompt: `COMPANY: ${snapshot.name} (${snapshot.symbol}) · Sector: ${snapshot.sector}/${snapshot.industry}
PRICE: ${snapshot.price} ${snapshot.tradingCurrency} · BASE MODEL (${baseVal.modelLabel}): Fair Value ${baseVal.intrinsicValuePerShare.toFixed(2)} ${snapshot.tradingCurrency} (${(baseVal.upside * 100).toFixed(1)}% upside), Reverse-DCF Implied Growth: ${baseVal.reverseDcfImpliedGrowth != null ? `${(baseVal.reverseDcfImpliedGrowth * 100).toFixed(1)}%` : "N/A"}
BASE ASSUMPTIONS: ${JSON.stringify(baseAssump)}
KEY RATIOS: ${JSON.stringify(ratios)}
FORENSIC AUDIT: Piotroski ${forensics.piotroski.score}/9 (${forensics.piotroski.label}), Altman Z: ${forensics.altmanZ.score?.toFixed(2) ?? "N/A"} (${forensics.altmanZ.zone}), Beneish M: ${forensics.beneishM.score?.toFixed(2) ?? "N/A"} (${forensics.beneishM.flag}), Red Flags: ${JSON.stringify(forensics.accrualQuality.redFlags)}

CITED FILINGS & NEWS EVIDENCE:
${evidenceBlock}`,
      });

      bullAssump = {
        ...baseAssump,
        growthStart: clamp(object.bullCase.growthStart, baseAssump.growthStart, 0.7),
        growthEnd: clamp(object.bullCase.growthEnd, baseAssump.growthEnd, 0.25),
        targetMargin: clamp(object.bullCase.targetMargin, baseAssump.targetMargin, 0.65),
        subtractSbc: false,
      };
      bearAssump = {
        ...baseAssump,
        growthStart: clamp(object.bearCase.growthStart, -0.25, baseAssump.growthStart),
        growthEnd: clamp(object.bearCase.growthEnd, -0.05, baseAssump.growthEnd),
        targetMargin: clamp(object.bearCase.targetMargin, -0.1, baseAssump.targetMargin),
        beta: clamp(baseAssump.beta + 0.1, 0.4, 3.0),
        subtractSbc: object.bearCase.subtractSbc,
      };

      onStep?.("verify", "Executing deterministic Bull & Bear cash-flow models and probability-weighted synthesis…");
      const bullVal = runValuationCore(base, bullAssump, { skipReverseDcf: true });
      const bearVal = runValuationCore(base, bearAssump, { skipReverseDcf: true });

      const rawSum =
        object.pmDecision.bullProbability +
        object.pmDecision.baseProbability +
        object.pmDecision.bearProbability;
      const pBull = Number((object.pmDecision.bullProbability / rawSum).toFixed(2));
      const pBear = Number((object.pmDecision.bearProbability / rawSum).toFixed(2));
      const pBase = Number((1 - pBull - pBear).toFixed(2));

      const expectedFv =
        pBull * bullVal.intrinsicValuePerShare +
        pBase * baseVal.intrinsicValuePerShare +
        pBear * bearVal.intrinsicValuePerShare;
      const expectedUpside = snapshot.price > 0 ? expectedFv / snapshot.price - 1 : 0;

      return {
        symbol: snapshot.symbol,
        companyName: snapshot.name,
        tradingCurrency: snapshot.tradingCurrency,
        engine: handle.label,
        verdict: object.pmDecision.verdict,
        conviction: object.pmDecision.conviction,
        oneLineThesis: object.pmDecision.oneLineThesis,
        currentPrice: snapshot.price,
        probabilityWeightedFairValue: expectedFv,
        expectedUpside,
        probabilities: { bull: pBull, base: pBase, bear: pBear },
        bullCase: {
          role: "Bull Analyst",
          headline: object.bullCase.headline,
          arguments: object.bullCase.arguments,
          citedIds: object.bullCase.citedIds,
          intrinsicValuePerShare: bullVal.intrinsicValuePerShare,
          upside: bullVal.upside,
          assumptionsUsed: bullAssump,
        },
        baseValuation: baseVal,
        bearCase: {
          role: "Forensic Short-Seller",
          headline: object.bearCase.headline,
          arguments: object.bearCase.arguments,
          citedIds: object.bearCase.citedIds,
          intrinsicValuePerShare: bearVal.intrinsicValuePerShare,
          upside: bearVal.upside,
          assumptionsUsed: bearAssump,
        },
        monteCarloP50: mc.p50,
        monteCarloProbAbovePrice: mc.probabilityAboveCurrentPrice,
        whatChangesOurView: object.pmDecision.whatChangesOurView,
        citations,
        generatedAt: new Date().toISOString(),
      };
    } catch {
      // Fall through cleanly to deterministic Quant IC synthesis
    }
  }

  onStep?.("verify", "Synthesizing deterministic Quant Investment Committee scenarios (Zero-Key Mode)…");
  const bullVal = runValuationCore(base, bullAssump, { skipReverseDcf: true });
  const bearVal = runValuationCore(base, bearAssump, { skipReverseDcf: true });

  const pBull = forensics.piotroski.score >= 7 ? 0.3 : 0.22;
  const pBear = forensics.accrualQuality.redFlags.length > 0 ? 0.33 : 0.23;
  const pBase = Number((1 - pBull - pBear).toFixed(2));

  const expectedFv =
    pBull * bullVal.intrinsicValuePerShare +
    pBase * baseVal.intrinsicValuePerShare +
    pBear * bearVal.intrinsicValuePerShare;
  const expectedUpside = snapshot.price > 0 ? expectedFv / snapshot.price - 1 : 0;

  const verdict: InvestmentCommitteeReport["verdict"] =
    expectedUpside > 0.25
      ? "Strong Buy"
      : expectedUpside > 0.1
        ? "Buy"
        : expectedUpside > -0.1
          ? "Hold"
          : expectedUpside > -0.22
            ? "Underperform"
            : "Sell";

  const roicPct = ratios.Profitability.ROIC != null ? `${(ratios.Profitability.ROIC * 100).toFixed(1)}%` : "solid";
  const c1 = citations[0]?.citationId ?? "C1";
  const c2 = citations[1]?.citationId ?? c1;

  return {
    symbol: snapshot.symbol,
    companyName: snapshot.name,
    tradingCurrency: snapshot.tradingCurrency,
    engine: "FinSight Quant IC Engine (Zero-Key Mode)",
    verdict,
    conviction: forensics.piotroski.score >= 7 ? "High" : "Medium",
    oneLineThesis: `Probability-weighted ${baseVal.modelLabel} implies ${(expectedUpside * 100).toFixed(1)}% ${expectedUpside >= 0 ? "upside" : "downside"} backed by Piotroski F-Score ${forensics.piotroski.score}/9 and ${(mc.probabilityAboveCurrentPrice * 100).toFixed(0)}% Monte Carlo odds above spot.`,
    currentPrice: snapshot.price,
    probabilityWeightedFairValue: expectedFv,
    expectedUpside,
    probabilities: { bull: pBull, base: pBase, bear: pBear },
    bullCase: {
      role: "Bull Analyst",
      headline: `Operating leverage & ${roicPct} capital efficiency drive compounding upside [${c1}]`,
      arguments: [
        `Sustaining ${(bullAssump.growthStart * 100).toFixed(1)}% near-term growth with ${(bullAssump.targetMargin * 100).toFixed(1)}% target margin lifts fair value to ${bullVal.intrinsicValuePerShare.toFixed(2)} ${snapshot.tradingCurrency} [${c1}].`,
        `Fundamental quality scores ${forensics.piotroski.score}/9 on Piotroski F-Score, supporting premium cash conversion.`,
        baseVal.reverseDcfImpliedGrowth != null
          ? `Market currently prices in ${(baseVal.reverseDcfImpliedGrowth * 100).toFixed(1)}% Year-1 growth — achievable if core execution holds.`
          : `Strong balance sheet capacity supports reinvestment and shareholder returns.`,
      ],
      citedIds: [c1],
      intrinsicValuePerShare: bullVal.intrinsicValuePerShare,
      upside: bullVal.upside,
      assumptionsUsed: bullAssump,
    },
    baseValuation: baseVal,
    bearCase: {
      role: "Forensic Short-Seller",
      headline: `Margin compression, WACC sensitivity & SBC dilution cap multiple expansion [${c2}]`,
      arguments: [
        forensics.accrualQuality.redFlags[0] ??
          `Beneish M-Score (${forensics.beneishM.score?.toFixed(2) ?? "N/A"}) and Altman Z (${forensics.altmanZ.score?.toFixed(2) ?? "N/A"}) require ongoing working-capital discipline [${c2}].`,
        `Deducting Stock-Based Compensation (${(base.sbcToRevenue * 100).toFixed(1)}% of revenue) and modeling ${(bearAssump.targetMargin * 100).toFixed(1)}% margin compresses fair value to ${bearVal.intrinsicValuePerShare.toFixed(2)} ${snapshot.tradingCurrency}.`,
        `Terminal value represents ${((baseVal.tvShareOfEv ?? 0) * 100).toFixed(0)}% of Enterprise Value, creating duration sensitivity if sovereign yields rise +75bps.`,
      ],
      citedIds: [c2],
      intrinsicValuePerShare: bearVal.intrinsicValuePerShare,
      upside: bearVal.upside,
      assumptionsUsed: bearAssump,
    },
    monteCarloP50: mc.p50,
    monteCarloProbAbovePrice: mc.probabilityAboveCurrentPrice,
    whatChangesOurView: [
      `Upgrade trigger: Revenue growth accelerating >250bps above ${(baseAssump.growthStart * 100).toFixed(1)}% with expanding OCF/Net Income conversion.`,
      `Downgrade trigger: Margin compression toward ${(bearAssump.targetMargin * 100).toFixed(1)}% or 10Y sovereign yields rising >75bps.`,
    ],
    citations,
    generatedAt: new Date().toISOString(),
  };
}

const ScenarioShockSchema = z.object({
  summary: z.string(),
  growthStartDelta: z.number().min(-0.4).max(0.4),
  growthEndDelta: z.number().min(-0.15).max(0.15),
  targetMarginDelta: z.number().min(-0.3).max(0.3),
  riskFreeDelta: z.number().min(-0.05).max(0.05),
  betaDelta: z.number().min(-0.8).max(0.8),
  subtractSbc: z.boolean().optional(),
});

export interface ScenarioShockResult {
  prompt: string;
  explanation: string;
  engine: string;
  before: ValuationResult;
  after: ValuationResult;
  updatedAssumptions: ValuationAssumptions;
  fairValueDeltaPerShare: number;
  fairValueDeltaPct: number;
}

/**
 * Interactive Natural-Language "What-If" Scenario Copilot:
 * Translates natural-language macro or business shocks into exact ValuationAssumptions mutations
 * and returns before/after deterministic valuations.
 */
export async function applyWhatIfScenario(params: {
  prompt: string;
  base: CompanyValuationBaseline;
  currentAssumptions: ValuationAssumptions;
  llmConfig?: RuntimeLlmConfig;
}): Promise<ScenarioShockResult> {
  const { prompt, base, currentAssumptions, llmConfig } = params;
  const before = runValuationCore(base, currentAssumptions);
  const handle = resolveLanguageModel(llmConfig);

  let g1Delta = 0;
  let gEndDelta = 0;
  let mDelta = 0;
  let rfDelta = 0;
  let betaDelta = 0;
  let sbcToggle = currentAssumptions.subtractSbc;
  let explanation = "";
  let engine = "FinSight Deterministic Shock Parser";

  if (handle) {
    try {
      const { object } = await generateObject({
        model: handle.model,
        schema: ScenarioShockSchema,
        temperature: 0.1,
        system:
          "Translate the user's qualitative/quantitative 'What-If' investment scenario into parameter deltas (in decimals: +100bps = +0.01, -300bps = -0.03, +5% = +0.05) relative to the current valuation assumptions.",
        prompt: `Company: ${base.name} (${base.symbol}), Model: ${base.recommendedModel}
Current Assumptions: ${JSON.stringify(currentAssumptions)}
User What-If Prompt: "${prompt}"`,
      });
      g1Delta = object.growthStartDelta;
      gEndDelta = object.growthEndDelta;
      mDelta = object.targetMarginDelta;
      rfDelta = object.riskFreeDelta;
      betaDelta = object.betaDelta;
      if (object.subtractSbc !== undefined) sbcToggle = object.subtractSbc;
      explanation = object.summary;
      engine = handle.label;
    } catch {
      // Fall back to deterministic parser below
    }
  }

  if (!explanation) {
    const p = prompt.toLowerCase();
    // Parse basis points (e.g. "300bps" or "75 bps") and percentages ("5%")
    const bpsMatches = [...p.matchAll(/([+-]?\d+)\s*bps/g)];
    const pctMatches = [...p.matchAll(/([+-]?\d+(?:\.\d+)?)\s*%/g)];

    if (p.includes("recession") || p.includes("tariff") || p.includes("slowdown") || p.includes("bear")) {
      g1Delta -= 0.05;
      mDelta -= 0.03;
      betaDelta += 0.15;
    }
    if (p.includes("boom") || p.includes("ai") || p.includes("accelerate") || p.includes("bull")) {
      g1Delta += 0.05;
      mDelta += 0.025;
    }
    if (p.includes("yield") || p.includes("rate") || p.includes("fed") || p.includes("rbi") || p.includes("wacc")) {
      const bps = bpsMatches[0] ? Number.parseInt(bpsMatches[0][1], 10) / 10000 : 0.0075;
      rfDelta += p.includes("cut") || p.includes("drop") || p.includes("fall") ? -Math.abs(bps) : Math.abs(bps);
    }
    if (p.includes("margin")) {
      const bps = bpsMatches[0]
        ? Number.parseInt(bpsMatches[0][1], 10) / 10000
        : pctMatches[0]
          ? Number.parseFloat(pctMatches[0][1]) / 100
          : 0.025;
      mDelta = p.includes("compress") || p.includes("cut") || p.includes("drop") || p.includes("lower")
        ? -Math.abs(bps)
        : Math.abs(bps);
    }
    if (p.includes("growth") && pctMatches[0]) {
      const val = Number.parseFloat(pctMatches[0][1]) / 100;
      g1Delta = p.includes("drop") || p.includes("slow") ? -Math.abs(val) : val;
    }
    if (p.includes("sbc") || p.includes("dilution")) {
      sbcToggle = true;
    }

    explanation = `Applied scenario shock (${g1Delta >= 0 ? "+" : ""}${(g1Delta * 100).toFixed(1)}% Yr-1 growth, ${mDelta >= 0 ? "+" : ""}${(mDelta * 100).toFixed(1)}% target margin, ${rfDelta >= 0 ? "+" : ""}${(rfDelta * 10000).toFixed(0)}bps risk-free rate${sbcToggle ? ", SBC expensed" : ""}).`;
  }

  const newRf = Number(clamp(currentAssumptions.riskFreeRate + rfDelta, 0.005, 0.18).toFixed(4));
  const updatedAssumptions: ValuationAssumptions = {
    ...currentAssumptions,
    growthStart: Number(clamp(currentAssumptions.growthStart + g1Delta, -0.3, 0.75).toFixed(4)),
    growthEnd: Number(clamp(currentAssumptions.growthEnd + gEndDelta, -0.05, 0.25).toFixed(4)),
    targetMargin: Number(clamp(currentAssumptions.targetMargin + mDelta, -0.15, 0.65).toFixed(4)),
    riskFreeRate: newRf,
    beta: Number(clamp(currentAssumptions.beta + betaDelta, 0.3, 3.0).toFixed(2)),
    terminalGrowth: Number(Math.min(currentAssumptions.terminalGrowth, newRf - 0.005).toFixed(4)),
    subtractSbc: sbcToggle,
    rationale: {
      ...currentAssumptions.rationale,
      _source: `What-If Scenario (${engine})`,
      scenario: explanation,
    },
  };

  const after = runValuationCore(base, updatedAssumptions);
  const delta = after.intrinsicValuePerShare - before.intrinsicValuePerShare;
  const deltaPct = before.intrinsicValuePerShare > 0 ? delta / before.intrinsicValuePerShare : 0;

  return {
    prompt,
    explanation,
    engine,
    before,
    after,
    updatedAssumptions,
    fairValueDeltaPerShare: delta,
    fairValueDeltaPct: deltaPct,
  };
}

/**
 * Natural-Language Global Screener Translator (`NL -> ScreenerFilterInput`).
 */
export function parseNaturalLanguageScreenerQuery(prompt: string): {
  filter: ScreenerFilterInput;
  interpretedAs: string;
} {
  const p = prompt.toLowerCase();
  const filter: ScreenerFilterInput = { sortBy: "intrinsicUpside", sortOrder: "desc", limit: 25 };
  const notes: string[] = [];

  if (p.includes("india") || p.includes("nse") || p.includes("bse") || p.includes("indian")) {
    filter.country = "IN";
    notes.push("Market = India (NSE/BSE)");
  } else if (p.includes("us ") || p.includes("usa") || p.includes("american") || p.includes("nasdaq") || p.includes("nyse")) {
    filter.country = "US";
    notes.push("Market = United States");
  }

  if (p.includes("bank") || p.includes("financial")) {
    filter.sector = "Financial";
    notes.push("Sector = Financial Services");
  } else if (p.includes("tech") || p.includes("software") || p.includes("semi") || p.includes("ai")) {
    filter.sector = "Technology";
    notes.push("Sector = Technology");
  } else if (p.includes("reit") || p.includes("real estate")) {
    filter.sector = "Real Estate";
    notes.push("Sector = Real Estate / REIT");
  } else if (p.includes("energy") || p.includes("oil")) {
    filter.sector = "Energy";
    notes.push("Sector = Energy");
  } else if (p.includes("health") || p.includes("pharma") || p.includes("biotech")) {
    filter.sector = "Healthcare";
    notes.push("Sector = Healthcare");
  }

  if (p.includes("roic")) {
    const m = p.match(/roic\s*[>≥=]?\s*(\d+)/);
    filter.minRoic = m ? Number.parseInt(m[1], 10) / 100 : 0.18;
    filter.sortBy = "roic";
    notes.push(`ROIC ≥ ${(filter.minRoic * 100).toFixed(0)}%`);
  }
  if (p.includes("piotroski") || p.includes("quality") || p.includes("f-score") || p.includes("strong")) {
    const m = p.match(/(?:piotroski|score)\s*[>≥=]?\s*(\d)/);
    filter.minPiotroskiF = m ? Number.parseInt(m[1], 10) : 7;
    notes.push(`Piotroski F ≥ ${filter.minPiotroskiF}`);
  }
  if (p.includes("undervalued") || p.includes("cheap") || p.includes("upside")) {
    filter.minUpside = 0.1;
    filter.sortBy = "intrinsicUpside";
    notes.push("Intrinsic Upside ≥ +10%");
  }
  if (p.includes("low pe") || p.includes("p/e <")) {
    const m = p.match(/p\/?e\s*[<≤=]?\s*(\d+)/);
    filter.maxPe = m ? Number.parseInt(m[1], 10) : 22;
    notes.push(`P/E ≤ ${filter.maxPe}x`);
  }
  if (p.includes("growth") || p.includes("fast")) {
    filter.minRevenueGrowth = 0.12;
    notes.push("Revenue Growth ≥ 12%");
  }

  return {
    filter,
    interpretedAs: notes.length > 0 ? notes.join(" · ") : "Global Universe ranked by Intrinsic Valuation Upside",
  };
}
