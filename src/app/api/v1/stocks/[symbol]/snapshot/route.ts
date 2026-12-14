import { NextResponse, type NextRequest } from "next/server";
import { retrieveCitedEvidence } from "@/lib/ai/filing-rag";
import { analyzeNewsSentiment } from "@/lib/ai/sentiment-and-assumptions";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { fetchLiveIndia10YYield, fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import { buildPeerBetaSamples, findComparablePeers } from "@/lib/providers/universe-seed";
import {
  addTechnicalIndicators,
  buildExitMultipleSensitivityGrid,
  buildHeuristicAssumptions,
  buildSensitivityGrid,
  calendarizeToCalendarYears,
  computeForensics,
  computeRatioBenchmarks,
  computeRatios,
  computeTechnicalSignals,
  extractValuationBaseline,
  runMonteCarloValuation,
  runValuationCore,
} from "@/lib/quant";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const blocked = await guardApiRequest(req, 60);
  if (blocked) return blocked;

  try {
    const { symbol } = await context.params;
    const period = req.nextUrl.searchParams.get("period") ?? "2y";
    const refresh = req.nextUrl.searchParams.get("refresh") === "true";

    const [snapshot, liveUs10Y, liveIndia10Y] = await Promise.all([
      getCompanySnapshot(decodeURIComponent(symbol), period, refresh),
      fetchLiveUs10YYield(),
      fetchLiveIndia10YYield(),
    ]);

    const peers = findComparablePeers(snapshot.symbol, snapshot.sector, snapshot.industry, snapshot.country);
    const peerBetas = buildPeerBetaSamples(peers);

    const ratios = computeRatios(snapshot);
    const ratioBenchmarks = computeRatioBenchmarks(snapshot, peers, ratios);
    const forensics = computeForensics(snapshot);
    const enrichedHistory = addTechnicalIndicators(snapshot.history);
    const technicals = computeTechnicalSignals(enrichedHistory, liveUs10Y ?? 0.042);

    const baseline = extractValuationBaseline(snapshot, liveUs10Y, peerBetas);
    const defaultAssumptions = buildHeuristicAssumptions(baseline, undefined, liveUs10Y, liveIndia10Y);
    let valuation = null;
    let sensitivity = null;
    let exitMultipleSensitivity = null;
    let monteCarlo = null;

    try {
      valuation = runValuationCore(baseline, defaultAssumptions);
      sensitivity = buildSensitivityGrid(baseline, defaultAssumptions, valuation.wacc);
      exitMultipleSensitivity = buildExitMultipleSensitivityGrid(baseline, defaultAssumptions, valuation.wacc);
      monteCarlo = runMonteCarloValuation(baseline, defaultAssumptions, 10000);
    } catch {
      // Pre-revenue or missing statements handled gracefully in UI
    }

    const calendarizedAnnuals = calendarizeToCalendarYears({
      annualStatements: snapshot.annualStatements,
      quarterlyStatements: snapshot.quarterlyStatements,
      analystForwardGrowth: snapshot.analystRevenueGrowth,
    });

    const sentiment = await analyzeNewsSentiment(snapshot, { provider: "offline" }, technicals);
    const citations = retrieveCitedEvidence(snapshot);

    return NextResponse.json({
      snapshot,
      calendarizedAnnuals,
      ratios,
      ratioBenchmarks,
      forensics,
      technicals,
      enrichedHistory: enrichedHistory.slice(-260),
      baseline,
      defaultAssumptions,
      valuation,
      sensitivity,
      exitMultipleSensitivity,
      monteCarlo,
      peers,
      sentiment,
      citations,
    });
  } catch (err) {
    return jsonError(err, 404);
  }
}
