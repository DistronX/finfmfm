import { NextResponse, type NextRequest } from "next/server";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { findComparablePeers } from "@/lib/providers/universe-seed";
import { computeRatios } from "@/lib/quant";

function medianNum(vals: (number | null | undefined)[]): number | null {
  const clean = vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (clean.length === 0) return null;
  clean.sort((a, b) => a - b);
  const m = Math.floor(clean.length / 2);
  return clean.length % 2 === 0 ? (clean[m - 1] + clean[m]) / 2 : clean[m];
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const blocked = await guardApiRequest(req, 90);
  if (blocked) return blocked;

  try {
    const { symbol } = await context.params;
    const snapshot = await getCompanySnapshot(decodeURIComponent(symbol));
    const targetRatios = computeRatios(snapshot);
    const peers = findComparablePeers(snapshot.symbol, snapshot.sector, snapshot.industry, snapshot.country);

    const peerMedianPe = medianNum(peers.map((p) => p.peTtm));
    const peerMedianRoic = medianNum(peers.map((p) => p.roic));
    const peerMedianFcfMargin = medianNum(peers.map((p) => p.fcfMargin));

    const targetPe = targetRatios.Valuation["P/E (TTM)"];
    const impliedRelativePrice =
      peerMedianPe && targetPe && targetPe > 0
        ? Number(((snapshot.price * peerMedianPe) / targetPe).toFixed(2))
        : null;

    return NextResponse.json({
      symbol: snapshot.symbol,
      sector: snapshot.sector,
      industry: snapshot.industry,
      peerCount: peers.length,
      peerMedians: {
        peTtm: peerMedianPe,
        roic: peerMedianRoic,
        fcfMargin: peerMedianFcfMargin,
      },
      impliedRelativePrice,
      peers,
    });
  } catch (err) {
    return jsonError(err, 404);
  }
}
