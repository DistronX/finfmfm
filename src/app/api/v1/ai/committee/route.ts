import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { runInvestmentCommittee } from "@/lib/ai/committee-and-scenarios";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { ValuationAssumptionsSchema } from "@/lib/domain/schemas";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import { computeForensics, computeRatios, extractValuationBaseline } from "@/lib/quant";

const BodySchema = z.object({
  symbol: z.string().min(1),
  assumptions: ValuationAssumptionsSchema.optional(),
  stream: z.boolean().optional().default(true),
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
    const wantsStream = body.stream || req.headers.get("accept")?.includes("text/event-stream");

    if (!wantsStream) {
      const [snapshot, liveUs10Y] = await Promise.all([
        getCompanySnapshot(body.symbol),
        fetchLiveUs10YYield(),
      ]);
      const base = extractValuationBaseline(snapshot, liveUs10Y);
      const ratios = computeRatios(snapshot);
      const forensics = computeForensics(snapshot);
      const report = await runInvestmentCommittee({
        snapshot,
        base,
        ratios,
        forensics,
        baseAssumptions: body.assumptions,
        llmConfig: body.llm,
      });
      return NextResponse.json(report);
    }

    // Server-Sent Events (SSE) progressive stream for live UI agent timeline
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };

        try {
          sendEvent("step", {
            phase: "fetch",
            detail: `Loading normalized TTM financials & FX/ADR profile for ${body.symbol.toUpperCase()}…`,
          });

          const [snapshot, liveUs10Y] = await Promise.all([
            getCompanySnapshot(body.symbol),
            fetchLiveUs10YYield(),
          ]);
          const base = extractValuationBaseline(snapshot, liveUs10Y);
          const ratios = computeRatios(snapshot);
          const forensics = computeForensics(snapshot);

          const report = await runInvestmentCommittee({
            snapshot,
            base,
            ratios,
            forensics,
            baseAssumptions: body.assumptions,
            llmConfig: body.llm,
            onStep: (phase, detail) => sendEvent("step", { phase, detail }),
          });

          sendEvent("complete", report);
        } catch (err) {
          sendEvent("error", {
            message: err instanceof Error ? err.message : "Failed to run Investment Committee",
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return jsonError(err, 400);
  }
}
