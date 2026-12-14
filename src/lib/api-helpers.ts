import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/db/cache";

export async function guardApiRequest(req: NextRequest, limitPerMin = 90): Promise<NextResponse | null> {
  // Optional API-key enforcement when FINSIGHT_API_KEY is configured on server
  const requiredKey = process.env.FINSIGHT_API_KEY;
  if (requiredKey) {
    const provided =
      req.headers.get("x-api-key") ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    // Allow same-origin browser UI calls without header while protecting external API consumers if desired
    const referer = req.headers.get("referer") || "";
    const host = req.headers.get("host") || "";
    const isSameOriginUi = host && referer.includes(host);
    if (!isSameOriginUi && provided !== requiredKey) {
      return NextResponse.json(
        { error: "Unauthorized: valid X-API-Key or Bearer token required." },
        { status: 401 }
      );
    }
  }

  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || "local";
  const rl = await checkRateLimit(ip, limitPerMin, 60);

  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please retry in a moment." },
      { status: 429, headers: { "X-RateLimit-Remaining": "0" } }
    );
  }

  return null;
}

export function jsonError(err: unknown, status = 400): NextResponse {
  const message = err instanceof Error ? err.message : "Unexpected server error";
  return NextResponse.json({ error: message }, { status });
}
