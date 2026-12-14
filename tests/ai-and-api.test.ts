import { describe, expect, it } from "vitest";
import {
  applyWhatIfScenario,
  parseNaturalLanguageScreenerQuery,
  runInvestmentCommittee,
} from "@/lib/ai/committee-and-scenarios";
import { retrieveCitedEvidence } from "@/lib/ai/filing-rag";
import { analyzeNewsSentiment, suggestAiValuationAssumptions } from "@/lib/ai/sentiment-and-assumptions";
import { runGlobalScreener } from "@/lib/providers/composite";
import {
  buildHeuristicAssumptions,
  computeForensics,
  computeRatios,
  extractValuationBaseline,
} from "@/lib/quant";
import { makeSyntheticSnapshot } from "./fixtures";

describe("AI Investment Committee, Filing RAG, What-If Copilot & Global Screener", () => {
  it("retrieves ranked primary filing & news citations with [C1]..[Cn] IDs", () => {
    const snap = makeSyntheticSnapshot();
    const citations = retrieveCitedEvidence(snap, "services gross margin regulatory antitrust");
    expect(citations.length).toBeGreaterThanOrEqual(3);
    expect(citations[0].citationId).toBe("C1");
    // Regulatory 10-K filings get authoritative priority boost
    expect(citations[0].sourceType).toBe("filing");
  });

  it("scores news catalyst sentiment & materiality cleanly in zero-key offline mode", async () => {
    const snap = makeSyntheticSnapshot();
    const sent = await analyzeNewsSentiment(snap, { provider: "offline" });
    expect(sent.items.length).toBe(2);
    expect(sent.items[0].score).toBeGreaterThan(0); // "beats quarterly earnings estimates..."
    expect(sent.items[1].score).toBeLessThan(0); // "antitrust inquiry..."
    expect(sent.items[0].materiality).toBe("High");
  });

  it("convenes the 3-role Adversarial Investment Committee with deterministic Bull/Base/Bear valuations", async () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    const ratios = computeRatios(snap);
    const forensics = computeForensics(snap);

    const steps: string[] = [];
    const report = await runInvestmentCommittee({
      snapshot: snap,
      base,
      ratios,
      forensics,
      llmConfig: { provider: "offline" },
      onStep: (phase) => steps.push(phase),
    });

    expect(steps).toContain("rag");
    expect(steps).toContain("quant");
    expect(report.bullCase.intrinsicValuePerShare).toBeGreaterThan(report.baseValuation.intrinsicValuePerShare);
    expect(report.baseValuation.intrinsicValuePerShare).toBeGreaterThan(report.bearCase.intrinsicValuePerShare);
    expect(report.probabilities.bull + report.probabilities.base + report.probabilities.bear).toBeCloseTo(1.0, 2);
    expect(report.citations.length).toBeGreaterThan(0);
  });

  it("translates natural-language What-If shocks into live before/after DCF mutations", async () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    const assump = buildHeuristicAssumptions(base);

    const shock = await applyWhatIfScenario({
      prompt: "What if tariffs compress margin by 300bps and 10Y yields jump +75bps?",
      base,
      currentAssumptions: assump,
      llmConfig: { provider: "offline" },
    });

    expect(shock.updatedAssumptions.targetMargin).toBeLessThan(assump.targetMargin);
    expect(shock.updatedAssumptions.riskFreeRate).toBeGreaterThan(assump.riskFreeRate);
    expect(shock.after.intrinsicValuePerShare).toBeLessThan(shock.before.intrinsicValuePerShare);
  });

  it("parses natural-language global screener queries across US and Indian markets", () => {
    const { filter, interpretedAs } = parseNaturalLanguageScreenerQuery(
      "Find undervalued Indian banks with Piotroski >= 7"
    );
    expect(filter.country).toBe("IN");
    expect(filter.sector).toBe("Financial");
    expect(filter.minPiotroskiF).toBe(7);
    expect(interpretedAs).toContain("India");

    const hits = runGlobalScreener(filter);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.country === "IN")).toBe(true);
  });

  it("calibrates valuation assumptions safely within institutional bounds", async () => {
    const snap = makeSyntheticSnapshot();
    const base = extractValuationBaseline(snap);
    const ratios = computeRatios(snap);
    const forensics = computeForensics(snap);

    const assump = await suggestAiValuationAssumptions({
      snapshot: snap,
      base,
      ratios,
      forensics,
      llmConfig: { provider: "offline" },
    });

    expect(assump.terminalGrowth).toBeLessThanOrEqual(assump.riskFreeRate);
    expect(assump.rationale.growth).toBeTruthy();
  });
});
