import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { ValuationAssumptionsSchema } from "@/lib/domain/schemas";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { fetchLiveIndia10YYield, fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import { buildPeerBetaSamples, findComparablePeers } from "@/lib/providers/universe-seed";
import {
  buildExitMultipleSensitivityGrid,
  buildHeuristicAssumptions,
  buildSensitivityGrid,
  extractValuationBaseline,
  runMonteCarloValuation,
  runValuationCore,
} from "@/lib/quant";

const CalculateValuationBodySchema = z.object({
  symbol: z.string().min(1),
  assumptions: ValuationAssumptionsSchema.partial().optional(),
  includeMonteCarlo: z.boolean().optional().default(true),
  monteCarloTrials: z.number().int().min(500).max(25000).optional().default(10000),
});

export async function POST(req: NextRequest) {
  const blocked = await guardApiRequest(req, 90);
  if (blocked) return blocked;

  try {
    const raw = await req.json();
    const body = CalculateValuationBodySchema.parse(raw);

    const [snapshot, liveUs10Y, liveIndia10Y] = await Promise.all([
      getCompanySnapshot(body.symbol),
      fetchLiveUs10YYield(),
      fetchLiveIndia10YYield(),
    ]);

    const peers = findComparablePeers(snapshot.symbol, snapshot.sector, snapshot.industry, snapshot.country);
    const baseline = extractValuationBaseline(snapshot, liveUs10Y, buildPeerBetaSamples(peers));
    const defaults = buildHeuristicAssumptions(baseline, body.assumptions?.modelType, liveUs10Y, liveIndia10Y);
    const mergedAssumptions = {
      ...defaults,
      ...body.assumptions,
      rationale: body.assumptions?.rationale ?? defaults.rationale,
    };

    const valuation = runValuationCore(baseline, mergedAssumptions);
    const sensitivity = buildSensitivityGrid(baseline, mergedAssumptions, valuation.wacc);
    const exitMultipleSensitivity = buildExitMultipleSensitivityGrid(baseline, mergedAssumptions, valuation.wacc);
    const monteCarlo = body.includeMonteCarlo
      ? runMonteCarloValuation(baseline, mergedAssumptions, body.monteCarloTrials)
      : null;

    return NextResponse.json({
      symbol: snapshot.symbol,
      valuation,
      sensitivity,
      exitMultipleSensitivity,
      monteCarlo,
    });
  } catch (err) {
    return jsonError(err, 400);
  }
}
