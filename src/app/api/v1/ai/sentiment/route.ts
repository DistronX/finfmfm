import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { analyzeNewsSentiment } from "@/lib/ai/sentiment-and-assumptions";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { getCompanySnapshot } from "@/lib/providers/composite";

const BodySchema = z.object({
  symbol: z.string().min(1),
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
    const snapshot = await getCompanySnapshot(body.symbol);
    const sentiment = await analyzeNewsSentiment(snapshot, body.llm);
    return NextResponse.json({ symbol: snapshot.symbol, sentiment });
  } catch (err) {
    return jsonError(err, 400);
  }
}
