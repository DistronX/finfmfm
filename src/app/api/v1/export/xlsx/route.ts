import { type NextRequest } from "next/server";
import { z } from "zod";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { UnitScaleModeSchema, ValuationAssumptionsSchema } from "@/lib/domain/schemas";
import { buildWallStreetExcelWorkbook } from "@/lib/export/excel-model-builder";
import { getCompanySnapshot } from "@/lib/providers/composite";
import { fetchLiveIndia10YYield, fetchLiveUs10YYield } from "@/lib/providers/macro-fx";
import { buildPeerBetaSamples, findComparablePeers } from "@/lib/providers/universe-seed";
import { buildHeuristicAssumptions, extractValuationBaseline } from "@/lib/quant";

const ExportBodySchema = z.object({
  symbol: z.string().min(1),
  assumptions: ValuationAssumptionsSchema.partial().optional(),
  unitMode: UnitScaleModeSchema.optional().default("AUTO"),
});

export async function POST(req: NextRequest) {
  const blocked = await guardApiRequest(req, 30);
  if (blocked) return blocked;

  try {
    const body = ExportBodySchema.parse(await req.json());
    const [snapshot, liveUs10Y, liveIndia10Y] = await Promise.all([
      getCompanySnapshot(body.symbol),
      fetchLiveUs10YYield(),
      fetchLiveIndia10YYield(),
    ]);

    const peers = findComparablePeers(snapshot.symbol, snapshot.sector, snapshot.industry, snapshot.country);
    const peerBetas = buildPeerBetaSamples(peers);
    const baseline = extractValuationBaseline(snapshot, liveUs10Y, peerBetas);
    const defaults = buildHeuristicAssumptions(baseline, body.assumptions?.modelType, liveUs10Y, liveIndia10Y);
    const mergedAssumptions: z.infer<typeof ValuationAssumptionsSchema> = {
      ...defaults,
      ...body.assumptions,
      rationale: body.assumptions?.rationale ?? defaults.rationale,
    };

    const xlsxBuffer = await buildWallStreetExcelWorkbook({
      snapshot,
      baseline,
      assumptions: mergedAssumptions,
      peers,
      unitMode: body.unitMode,
    });

    const filename = `${snapshot.symbol.replace(/[^A-Z0-9._-]/gi, "_")}_FinSight_Institutional_DCF.xlsx`;

    return new Response(new Uint8Array(xlsxBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return jsonError(err, 400);
  }
}
