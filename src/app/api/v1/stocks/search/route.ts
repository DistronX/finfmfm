import { NextResponse, type NextRequest } from "next/server";
import { guardApiRequest, jsonError } from "@/lib/api-helpers";
import { searchGlobalStocks } from "@/lib/providers/composite";

export async function GET(req: NextRequest) {
  const blocked = await guardApiRequest(req, 120);
  if (blocked) return blocked;

  try {
    const q = req.nextUrl.searchParams.get("q") ?? "";
    const limit = Math.min(30, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? "12")));
    const items = await searchGlobalStocks(q, limit);
    return NextResponse.json({ query: q, count: items.length, items });
  } catch (err) {
    return jsonError(err, 500);
  }
}
