import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { getWatchlistSymbols, saveWatchlistSymbols } from "@/lib/db/cache";
import { getDirectoryEntry } from "@/lib/providers/universe-seed";

export async function GET(req: NextRequest) {
  const blocked = await guardApiRequest(req, 120);
  if (blocked) return blocked;

  const owner = req.nextUrl.searchParams.get("owner") ?? "default";
  const symbols = await getWatchlistSymbols(owner);
  const enriched = symbols.map((sym) => {
    const entry = getDirectoryEntry(sym);
    return (
      entry ?? {
        symbol: sym,
        name: sym,
        exchange: sym.endsWith(".NS") ? "NSE" : "GLOBAL",
        country: sym.endsWith(".NS") ? "IN" : "US",
        sector: "Equities",
        industry: "Public Equity",
        tradingCurrency: sym.endsWith(".NS") ? "INR" : "USD",
        reportingCurrency: sym.endsWith(".NS") ? "INR" : "USD",
      }
    );
  });

  return NextResponse.json({ owner, symbols, items: enriched });
}

const WatchlistWriteSchema = z.object({
  owner: z.string().optional().default("default"),
  symbols: z.array(z.string()).min(1).max(50),
});

export async function POST(req: NextRequest) {
  const blocked = await guardApiRequest(req, 60);
  if (blocked) return blocked;

  try {
    const body = WatchlistWriteSchema.parse(await req.json());
    const saved = await saveWatchlistSymbols(body.symbols, body.owner);
    return NextResponse.json({ owner: body.owner, symbols: saved });
  } catch (err) {
    return jsonError(err, 400);
  }
}
