import { cacheGet, cacheSet } from "@/lib/db/cache";
import { fallbackCrossFxRate } from "@/lib/quant/wacc-country";

/**
 * Fetches live spot FX conversion rate (1 unit of `fromCurrency` -> `toCurrency`)
 * via Frankfurter (European Central Bank daily rates, 100% free, zero key, cloud-safe JSON).
 * Falls back cleanly to curated cross-rates if offline or exotic currency.
 */
export async function fetchLiveFxRate(fromCurrency: string, toCurrency: string): Promise<{ rate: number; live: boolean }> {
  const from = (fromCurrency || "USD").toUpperCase();
  const to = (toCurrency || "USD").toUpperCase();
  if (from === to) return { rate: 1.0, live: true };

  // Handle GBp / GBX (British pence on LSE: 100 GBp = 1 GBP)
  if ((fromCurrency === "GBp" || from === "GBX") && to === "GBP") {
    return { rate: 0.01, live: true };
  }
  if (from === "GBP" && (toCurrency === "GBp" || to === "GBX")) {
    return { rate: 100, live: true };
  }

  const cacheKey = `fx:${from}:${to}`;
  const cached = await cacheGet<number>(cacheKey);
  if (cached && cached > 0) {
    return { rate: cached, live: true };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(from)}&symbols=${encodeURIComponent(to)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as { rates?: Record<string, number> };
      const r = json.rates?.[to];
      if (typeof r === "number" && r > 0) {
        await cacheSet(cacheKey, r, 3600 * 6);
        return { rate: r, live: true };
      }
    }
  } catch {
    // Fallback below
  }

  return { rate: fallbackCrossFxRate(from, to), live: false };
}

/**
 * Fetches live US 10-Year Treasury Yield (`DGS10`) from St. Louis Fed FRED API when `FRED_API_KEY` is configured.
 */
export async function fetchLiveUs10YYield(): Promise<number | null> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return null;

  const cacheKey = "macro:fred:DGS10";
  const cached = await cacheGet<number>(cacheKey);
  if (cached != null) return cached;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=DGS10&api_key=${encodeURIComponent(apiKey)}&file_type=json&sort_order=desc&limit=5`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { observations?: { value: string }[] };
      for (const obs of data.observations ?? []) {
        const parsed = Number.parseFloat(obs.value);
        if (Number.isFinite(parsed) && parsed > 0 && parsed < 20) {
          const decimal = parsed / 100;
          await cacheSet(cacheKey, decimal, 3600 * 12);
          return decimal;
        }
      }
    }
  } catch {
    // Non-fatal
  }

  return null;
}

/**
 * Fetches live India 10-Year G-Sec Sovereign Yield (`INDIRLTLT01STM`) from FRED when `FRED_API_KEY` is configured.
 */
export async function fetchLiveIndia10YYield(): Promise<number | null> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return null;

  const cacheKey = "macro:fred:INDIRLTLT01STM";
  const cached = await cacheGet<number>(cacheKey);
  if (cached != null) return cached;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=INDIRLTLT01STM&api_key=${encodeURIComponent(apiKey)}&file_type=json&sort_order=desc&limit=5`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { observations?: { value: string }[] };
      for (const obs of data.observations ?? []) {
        const parsed = Number.parseFloat(obs.value);
        if (Number.isFinite(parsed) && parsed > 0 && parsed < 20) {
          const decimal = parsed / 100;
          await cacheSet(cacheKey, decimal, 3600 * 12);
          return decimal;
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}
