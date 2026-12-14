import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { suggestCitedAiValuationDrivers } from "@/lib/ai/sentiment-and-assumptions";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { ValuationAssumptionsSchema } from "@/lib/domain/schemas";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { fetchLiveIndia10YYield, fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import { buildPeerBetaSamples, findComparablePeers } from "@/lib/providers/universe-seed";
import { computeForensics, computeRatios, extractValuationBaseline } from "@/lib/quant";

const BodySchema = z.object({
  symbol: z.string().min(1),
  currentAssumptions: ValuationAssumptionsSchema.optional(),
  llm: z
    .object({
      provider: z.enum(["gemini", "anthropic", "openai", "groq", "offline"]).optional(),
      apiKey: z.string().optional(),
      model: z.string().optional(),
    })
    .optional(),
});

export async function POST(req: NextRequest) {
  const blocked = await guardApiRequest(req, 30);
  if (blocked) return blocked;

  try {
    const body = BodySchema.parse(await req.json());
    const [snapshot, liveUs10Y] = await Promise.all([
      getCompanySnapshot(body.symbol),
      fetchLiveUs10YYield(),
      fetchLiveIndia10YYield(),
    ]);
    const peers = findComparablePeers(snapshot.symbol, snapshot.sector, snapshot.industry, snapshot.country);
    const base = extractValuationBaseline(snapshot, liveUs10Y, buildPeerBetaSamples(peers));
    const ratios = computeRatios(snapshot);
    const forensics = computeForensics(snapshot);

    const bundle = await suggestCitedAiValuationDrivers({
      snapshot,
      base,
      ratios,
      forensics,
      currentAssumptions: body.currentAssumptions,
      llmConfig: body.llm,
    });

    return NextResponse.json({
      symbol: snapshot.symbol,
      ...bundle,
    });
  } catch (err) {
    return jsonError(err, 400);
  }
}
