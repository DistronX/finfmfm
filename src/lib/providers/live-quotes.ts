import type { NewsItem } from "@/lib/domain/schemas";

export interface RealtimeQuoteOverlay {
  price: number;
  previousClose?: number;
  changePercent?: number;
  provider: string;
}

/**
 * Fetches real-time sub-second US stock quote + breaking company news from Finnhub
 * when `FINNHUB_API_KEY` is configured (Free tier: 60 calls/min + live US WebSocket).
 */
export async function fetchFinnhubOverlay(symbol: string): Promise<{
  quote: RealtimeQuoteOverlay | null;
  news: NewsItem[];
}> {
  const key = process.env.FINNHUB_API_KEY;
  if (!key || symbol.includes(".")) return { quote: null, news: [] };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 10 * 86400 * 1000).toISOString().slice(0, 10);

    const [qRes, nRes] = await Promise.all([
      fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(key)}`, {
        signal: controller.signal,
      }),
      fetch(
        `https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(symbol)}&from=${weekAgo}&to=${today}&token=${encodeURIComponent(key)}`,
        { signal: controller.signal }
      ),
    ]);
    clearTimeout(timer);

    let quote: RealtimeQuoteOverlay | null = null;
    if (qRes.ok) {
      const q = (await qRes.json()) as { c?: number; pc?: number; dp?: number };
      if (q.c && q.c > 0) {
        quote = {
          price: q.c,
          previousClose: q.pc || q.c,
          changePercent: q.dp ?? (q.pc ? (q.c / q.pc - 1) * 100 : 0),
          provider: "Finnhub Real-Time",
        };
      }
    }

    const news: NewsItem[] = [];
    if (nRes.ok) {
      const rawNews = (await nRes.json()) as {
        id?: number;
        headline?: string;
        summary?: string;
        source?: string;
        url?: string;
        datetime?: number;
      }[];
      if (Array.isArray(rawNews)) {
        for (const item of rawNews.slice(0, 15)) {
          if (!item.headline) continue;
          news.push({
            id: String(item.id ?? item.headline.slice(0, 24)),
            title: item.headline.trim(),
            summary: (item.summary || "").trim(),
            publisher: item.source || "Finnhub Wire",
            url: item.url || null,
            publishedAt: item.datetime ? new Date(item.datetime * 1000).toISOString() : null,
          });
        }
      }
    }

    return { quote, news };
  } catch {
    return { quote: null, news: [] };
  }
}

/**
 * Fetches real-time US IEX trade price via Alpaca Markets Free Data API when `ALPACA_API_KEY` is configured.
 */
export async function fetchAlpacaQuote(symbol: string): Promise<RealtimeQuoteOverlay | null> {
  const key = process.env.ALPACA_API_KEY;
  const secret = process.env.ALPACA_SECRET_KEY;
  if (!key || !secret || symbol.includes(".")) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    const res = await fetch(
      `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(symbol)}/trades/latest?feed=iex`,
      {
        signal: controller.signal,
        headers: {
          "APCA-API-KEY-ID": key,
          "APCA-API-SECRET-KEY": secret,
        },
      }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { trade?: { p?: number } };
      if (data.trade?.p && data.trade.p > 0) {
        return {
          price: data.trade.p,
          provider: "Alpaca IEX Real-Time",
        };
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Optional Upstox v2 free Indian market live LTP overlay for `.NS` / `.BO` symbols when `UPSTOX_ACCESS_TOKEN` is set.
 */
export async function fetchUpstoxIndiaQuote(
  symbol: string,
  isin?: string | null
): Promise<RealtimeQuoteOverlay | null> {
  const token = process.env.UPSTOX_ACCESS_TOKEN;
  if (!token || (!symbol.endsWith(".NS") && !symbol.endsWith(".BO")) || !isin) return null;

  const prefix = symbol.endsWith(".BO") ? "BSE_EQ" : "NSE_EQ";
  const instrumentKey = `${prefix}|${isin}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    const res = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${encodeURIComponent(instrumentKey)}`,
      {
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      }
    );
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Record<string, { last_price?: number; cp?: number }>;
      };
      const entry = Object.values(json.data ?? {})[0];
      if (entry?.last_price && entry.last_price > 0) {
        return {
          price: entry.last_price,
          previousClose: entry.cp,
          changePercent: entry.cp ? (entry.last_price / entry.cp - 1) * 100 : undefined,
          provider: "Upstox NSE/BSE Live",
        };
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}
