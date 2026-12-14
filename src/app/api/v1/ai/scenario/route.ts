import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { applyWhatIfScenario } from "@/lib/ai/committee-and-scenarios";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { ValuationAssumptionsSchema } from "@/lib/domain/schemas";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import { buildHeuristicAssumptions, extractValuationBaseline } from "@/lib/quant";

const BodySchema = z.object({
  symbol: z.string().min(1),
  prompt: z.string().min(2),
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
  const blocked = await guardApiRequest(req, 40);
  if (blocked) return blocked;

  try {
    const body = BodySchema.parse(await req.json());
    const [snapshot, liveUs10Y] = await Promise.all([
      getCompanySnapshot(body.symbol),
      fetchLiveUs10YYield(),
    ]);
    const base = extractValuationBaseline(snapshot, liveUs10Y);
    const currentAssumptions = body.currentAssumptions ?? buildHeuristicAssumptions(base, undefined, liveUs10Y);

    const result = await applyWhatIfScenario({
      prompt: body.prompt,
      base,
      currentAssumptions,
      llmConfig: body.llm,
    });

    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err, 400);
  }
}
