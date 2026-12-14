import { NextResponse, type NextRequest } from "next/server";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { computeForensics, computeRatios } from "@/lib/quant";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const blocked = await guardApiRequest(req, 90);
  if (blocked) return blocked;

  try {
    const { symbol } = await context.params;
    const snapshot = await getCompanySnapshot(decodeURIComponent(symbol));
    const ratios = computeRatios(snapshot);
    const forensics = computeForensics(snapshot);
    return NextResponse.json({
      symbol: snapshot.symbol,
      reportingCurrency: snapshot.reportingCurrency,
      tradingCurrency: snapshot.tradingCurrency,
      ttmConstructedFromQuarters: snapshot.dataHealth.ttmConstructedFromQuarters,
      ratios,
      forensics,
    });
  } catch (err) {
    return jsonError(err, 404);
  }
}
