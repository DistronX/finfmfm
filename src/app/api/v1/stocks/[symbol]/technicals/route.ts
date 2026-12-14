import { NextResponse, type NextRequest } from "next/server";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { addTechnicalIndicators, computeTechnicalSignals } from "@/lib/quant";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const blocked = await guardApiRequest(req, 90);
  if (blocked) return blocked;

  try {
    const { symbol } = await context.params;
    const period = req.nextUrl.searchParams.get("period") ?? "2y";
    const snapshot = await getCompanySnapshot(decodeURIComponent(symbol), period);
    const bars = addTechnicalIndicators(snapshot.history);
    const summary = computeTechnicalSignals(bars);
    return NextResponse.json({
      symbol: snapshot.symbol,
      summary,
      bars: bars.slice(-260),
    });
  } catch (err) {
    return jsonError(err, 404);
  }
}
