import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { parseNaturalLanguageScreenerQuery } from "@/lib/ai/committee-and-scenarios";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { runGlobalScreener } from "@/lib/providers/composite";

const ScreenerBodySchema = z.object({
  prompt: z.string().optional(),
  country: z.string().optional(),
  sector: z.string().optional(),
  valuationModel: z.string().optional(),
  minRoic: z.number().optional(),
  maxPe: z.number().optional(),
  minPiotroskiF: z.number().optional(),
  minUpside: z.number().optional(),
  minRevenueGrowth: z.number().optional(),
  sortBy: z
    .enum(["marketCapUsd", "intrinsicUpside", "roic", "piotroskiF", "peTtm", "revenueGrowth"])
    .optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export async function POST(req: NextRequest) {
  const blocked = await guardApiRequest(req, 90);
  if (blocked) return blocked;

  try {
    const body = ScreenerBodySchema.parse(await req.json());
    let interpretedAs = "Structured Quantitative Filter";
    let filter = { ...body };

    if (body.prompt && body.prompt.trim().length > 0) {
      const nl = parseNaturalLanguageScreenerQuery(body.prompt);
      interpretedAs = nl.interpretedAs;
      filter = { ...nl.filter, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
    }

    const results = runGlobalScreener(filter);
    return NextResponse.json({
      interpretedAs,
      count: results.length,
      items: results,
    });
  } catch (err) {
    return jsonError(err, 400);
  }
}
