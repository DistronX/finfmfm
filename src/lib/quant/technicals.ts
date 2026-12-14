import type { PriceBar } from "@/lib/domain/schemas";

export interface EnrichedPriceBar extends PriceBar {
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  ema12: number;
  ema26: number;
  ema20: number;
  ema50: number;
  ema200: number;
  vwap20: number;
  anchoredVwap: number;
  macd: number;
  macdSignal: number;
  macdHist: number;
  rsi: number;
  bbUpper: number | null;
  bbLower: number | null;
  atr: number;
}

export interface TechnicalSignalItem {
  name: string;
  detail: string;
  vote: -1 | 0 | 1;
}

export interface TechnicalSubScoreGroup {
  score: number;
  label: "Bullish" | "Neutral" | "Bearish";
  weightPct: number;
  items: TechnicalSignalItem[];
}

export interface TechnicalSummary {
  score: number;
  label: "Bullish" | "Neutral" | "Bearish";
  items: TechnicalSignalItem[];
  subScores: {
    trend: TechnicalSubScoreGroup;
    momentum: TechnicalSubScoreGroup;
    volatility: TechnicalSubScoreGroup;
  };
  vwap20Current: number;
  anchoredVwapCurrent: number;
  volumeVs20dAvg: number;
  support60d: number;
  resistance60d: number;
  supportLevels: number[];
  resistanceLevels: number[];
  atrPct: number;
  annualizedVolatility: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  return1m: number | null;
  return1y: number | null;
  maxDrawdown: number;
}

function rollingMean(arr: number[], idx: number, window: number): number | null {
  if (idx + 1 < window) return null;
  let sum = 0;
  for (let i = idx - window + 1; i <= idx; i++) sum += arr[i];
  return sum / window;
}

function rollingStd(arr: number[], idx: number, window: number, mean: number | null): number | null {
  if (mean == null || idx + 1 < window) return null;
  let sq = 0;
  for (let i = idx - window + 1; i <= idx; i++) {
    const d = arr[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / Math.max(window - 1, 1));
}

function rollingVwap(typicalPrices: number[], volumes: number[], idx: number, window: number): number {
  const start = Math.max(0, idx - window + 1);
  let pvSum = 0;
  let vSum = 0;
  let tpSum = 0;
  const count = idx - start + 1;

  for (let i = start; i <= idx; i++) {
    const tp = typicalPrices[i];
    const vol = Math.max(0, volumes[i] || 0);
    pvSum += tp * vol;
    vSum += vol;
    tpSum += tp;
  }

  // Zero-volume index / halt guardrail: fall back cleanly to Typical Price TWAP
  return vSum > 0 ? pvSum / vSum : tpSum / Math.max(1, count);
}

function detectPivotLevels(bars: EnrichedPriceBar[], currentPrice: number): {
  supports: number[];
  resistances: number[];
} {
  const tail = bars.slice(-120);
  const lows: number[] = [];
  const highs: number[] = [];

  for (let i = 2; i < tail.length - 2; i++) {
    const b = tail[i];
    if (
      b.low <= tail[i - 1].low &&
      b.low <= tail[i - 2].low &&
      b.low <= tail[i + 1].low &&
      b.low <= tail[i + 2].low
    ) {
      lows.push(b.low);
    }
    if (
      b.high >= tail[i - 1].high &&
      b.high >= tail[i - 2].high &&
      b.high >= tail[i + 1].high &&
      b.high >= tail[i + 2].high
    ) {
      highs.push(b.high);
    }
  }

  const supports = lows
    .filter((v) => v < currentPrice * 0.998)
    .sort((a, b) => b - a)
    .slice(0, 2);

  const resistances = highs
    .filter((v) => v > currentPrice * 1.002)
    .sort((a, b) => a - b)
    .slice(0, 2);

  return { supports, resistances };
}

function scoreToRegime(s: number): "Bullish" | "Neutral" | "Bearish" {
  return s > 0.22 ? "Bullish" : s < -0.22 ? "Bearish" : "Neutral";
}

/**
 * Pure TypeScript technical indicator suite:
 * SMA 20/50/200, EMA 12/26, EMA 20/50/200, Rolling 20D VWAP, Quarter-Anchored (63D) VWAP,
 * MACD(12,26,9), Wilder RSI(14) with neutral warmup fix, Bollinger(20,2), and ATR(14).
 */
export function addTechnicalIndicators(history: PriceBar[]): EnrichedPriceBar[] {
  if (history.length === 0) return [];

  const closes = history.map((b) => b.close);
  const typicalPrices = history.map((b) => (b.high + b.low + b.close) / 3);
  const volumes = history.map((b) => b.volume);

  const k12 = 2 / (12 + 1);
  const k26 = 2 / (26 + 1);
  const k9 = 2 / (9 + 1);
  const k20 = 2 / (20 + 1);
  const k50 = 2 / (50 + 1);
  const k200 = 2 / (200 + 1);
  const alpha14 = 1 / 14;

  let ema12 = closes[0];
  let ema26 = closes[0];
  let ema20 = closes[0];
  let ema50 = closes[0];
  let ema200 = closes[0];
  let macdSignal = 0;
  let avgGain = 0;
  let avgLoss = 0;
  let atr = history[0].high - history[0].low;

  const out: EnrichedPriceBar[] = new Array(history.length);

  for (let i = 0; i < history.length; i++) {
    const b = history[i];
    const c = b.close;

    if (i > 0) {
      ema12 = c * k12 + ema12 * (1 - k12);
      ema26 = c * k26 + ema26 * (1 - k26);
      ema20 = c * k20 + ema20 * (1 - k20);
      ema50 = c * k50 + ema50 * (1 - k50);
      ema200 = c * k200 + ema200 * (1 - k200);
    }
    const macd = ema12 - ema26;
    macdSignal = i === 0 ? macd : macd * k9 + macdSignal * (1 - k9);
    const macdHist = macd - macdSignal;

    let rsi = 50;
    if (i > 0) {
      const delta = c - closes[i - 1];
      const gain = delta > 0 ? delta : 0;
      const loss = delta < 0 ? -delta : 0;
      if (i === 1) {
        avgGain = gain;
        avgLoss = loss;
      } else {
        avgGain = avgGain * (1 - alpha14) + gain * alpha14;
        avgLoss = avgLoss * (1 - alpha14) + loss * alpha14;
      }

      if (avgLoss === 0 && avgGain === 0) {
        rsi = 50;
      } else if (avgLoss === 0) {
        rsi = 100;
      } else {
        const rs = avgGain / avgLoss;
        rsi = 100 - 100 / (1 + rs);
      }
    }

    const prevClose = i > 0 ? closes[i - 1] : c;
    const tr = Math.max(
      b.high - b.low,
      Math.abs(b.high - prevClose),
      Math.abs(b.low - prevClose)
    );
    atr = i === 0 ? tr : atr * (1 - alpha14) + tr * alpha14;

    const sma20 = rollingMean(closes, i, 20);
    const sma50 = rollingMean(closes, i, 50);
    const sma200 = rollingMean(closes, i, 200);
    const std20 = rollingStd(closes, i, 20, sma20);

    const vwap20 = rollingVwap(typicalPrices, volumes, i, 20);
    const anchoredVwap = rollingVwap(typicalPrices, volumes, i, 63);

    out[i] = {
      ...b,
      sma20,
      sma50,
      sma200,
      ema12,
      ema26,
      ema20,
      ema50,
      ema200,
      vwap20,
      anchoredVwap,
      macd,
      macdSignal,
      macdHist,
      rsi,
      bbUpper: sma20 != null && std20 != null ? sma20 + 2 * std20 : null,
      bbLower: sma20 != null && std20 != null ? sma20 - 2 * std20 : null,
      atr,
    };
  }

  return out;
}

export function computeTechnicalSignals(enriched: EnrichedPriceBar[], riskFreeAnnual = 0.042): TechnicalSummary {
  const emptySub: TechnicalSubScoreGroup = { score: 0, label: "Neutral", weightPct: 0, items: [] };
  if (enriched.length === 0) {
    return {
      score: 0,
      label: "Neutral",
      items: [],
      subScores: { trend: emptySub, momentum: emptySub, volatility: emptySub },
      vwap20Current: 0,
      anchoredVwapCurrent: 0,
      volumeVs20dAvg: 1,
      support60d: 0,
      resistance60d: 0,
      supportLevels: [],
      resistanceLevels: [],
      atrPct: 0,
      annualizedVolatility: 0,
      sharpeRatio: null,
      sortinoRatio: null,
      return1m: null,
      return1y: null,
      maxDrawdown: 0,
    };
  }

  const last = enriched[enriched.length - 1];
  const c = last.close;

  const trendItems: TechnicalSignalItem[] = [];
  const momentumItems: TechnicalSignalItem[] = [];
  const volatilityItems: TechnicalSignalItem[] = [];

  // ─── 1. TREND SUB-SCORE (SMA 200, EMA 20/50/200 Stack, 50/200 Cross, Institutional VWAP) ───
  if (last.sma200 != null) {
    const above = c > last.sma200;
    trendItems.push({
      name: "200-DMA Trend",
      detail: `Spot ${above ? "above" : "below"} 200-day SMA`,
      vote: above ? 1 : -1,
    });
  }

  const bullEmaStack = last.ema20 > last.ema50 && last.ema50 > last.ema200;
  const bearEmaStack = last.ema20 < last.ema50 && last.ema50 < last.ema200;
  trendItems.push({
    name: "EMA 20/50/200 Stack",
    detail: bullEmaStack
      ? "Bullish alignment (EMA20 > EMA50 > EMA200)"
      : bearEmaStack
        ? "Bearish alignment (EMA20 < EMA50 < EMA200)"
        : "Mixed EMA ribbon transition",
    vote: bullEmaStack ? 1 : bearEmaStack ? -1 : 0,
  });

  if (last.sma50 != null && last.sma200 != null) {
    const golden = last.sma50 > last.sma200;
    trendItems.push({
      name: "50/200 Cross",
      detail: golden ? "Golden-cross regime (SMA50 > SMA200)" : "Death-cross regime (SMA50 < SMA200)",
      vote: golden ? 1 : -1,
    });
  }

  const aboveVwap = c >= last.vwap20;
  trendItems.push({
    name: "20D Institutional VWAP",
    detail: `Trading ${aboveVwap ? "above" : "below"} 20D VWAP (${((c / Math.max(last.vwap20, 0.01) - 1) * 100).toFixed(1)}%)`,
    vote: aboveVwap ? 1 : -1,
  });

  // ─── 2. MOMENTUM SUB-SCORE (Wilder RSI, MACD Impulse, 1M Momentum) ───
  if (last.rsi > 70) {
    momentumItems.push({ name: "RSI(14)", detail: `${last.rsi.toFixed(0)} — Overbought (>70)`, vote: -1 });
  } else if (last.rsi < 30) {
    momentumItems.push({ name: "RSI(14)", detail: `${last.rsi.toFixed(0)} — Oversold (<30)`, vote: 1 });
  } else if (last.rsi >= 54) {
    momentumItems.push({ name: "RSI(14)", detail: `${last.rsi.toFixed(0)} — Constructive momentum`, vote: 1 });
  } else if (last.rsi <= 44) {
    momentumItems.push({ name: "RSI(14)", detail: `${last.rsi.toFixed(0)} — Softening momentum`, vote: -1 });
  } else {
    momentumItems.push({ name: "RSI(14)", detail: `${last.rsi.toFixed(0)} — Neutral equilibrium`, vote: 0 });
  }

  const macdBull = last.macd > last.macdSignal;
  momentumItems.push({
    name: "MACD(12,26,9)",
    detail: macdBull ? "MACD above signal (positive impulse)" : "MACD below signal (negative impulse)",
    vote: macdBull ? 1 : -1,
  });

  const return1m =
    enriched.length > 21 && enriched[enriched.length - 22].close > 0
      ? c / enriched[enriched.length - 22].close - 1
      : null;
  if (return1m != null) {
    momentumItems.push({
      name: "1-Month Rate of Change",
      detail: `${return1m >= 0 ? "+" : ""}${(return1m * 100).toFixed(1)}% over 21 sessions`,
      vote: return1m > 0.02 ? 1 : return1m < -0.02 ? -1 : 0,
    });
  }

  // ─── 3. VOLATILITY & RISK SUB-SCORE (Bollinger Envelope, ATR %, Volume Surge) ───
  if (last.bbUpper != null && last.bbLower != null) {
    if (c > last.bbUpper) {
      volatilityItems.push({
        name: "Bollinger(20,2)",
        detail: "Above upper band (short-term extended)",
        vote: -1,
      });
    } else if (c < last.bbLower) {
      volatilityItems.push({
        name: "Bollinger(20,2)",
        detail: "Below lower band (mean-reversion zone)",
        vote: 1,
      });
    } else {
      volatilityItems.push({
        name: "Bollinger(20,2)",
        detail: "Inside normal 2σ volatility envelope",
        vote: 0,
      });
    }
  }

  const atrPct = c > 0 ? last.atr / c : 0;
  volatilityItems.push({
    name: "ATR(14) Daily Range",
    detail: `${(atrPct * 100).toFixed(2)}% daily range (${atrPct < 0.025 ? "orderly" : "elevated"} volatility)`,
    vote: atrPct < 0.022 ? 1 : atrPct > 0.04 ? -1 : 0,
  });

  const tail20Vol = enriched.slice(-20).map((b) => b.volume);
  const avgVol20 = tail20Vol.reduce((a, b) => a + b, 0) / Math.max(1, tail20Vol.length);
  const volumeVs20dAvg = avgVol20 > 0 ? last.volume / avgVol20 : 1;

  const avgVote = (list: TechnicalSignalItem[]) =>
    list.length > 0 ? list.reduce((s, x) => s + x.vote, 0) / list.length : 0;

  const trendScore = Number(avgVote(trendItems).toFixed(2));
  const momentumScore = Number(avgVote(momentumItems).toFixed(2));
  const volatilityScore = Number(avgVote(volatilityItems).toFixed(2));

  // Institutional composite weighting: 45% Trend + 35% Momentum + 20% Volatility
  const compositeScore = Number((0.45 * trendScore + 0.35 * momentumScore + 0.2 * volatilityScore).toFixed(2));
  const label = scoreToRegime(compositeScore);

  const tail60 = enriched.slice(-60);
  let support60d = Infinity;
  let resistance60d = -Infinity;
  for (const b of tail60) {
    if (b.low < support60d) support60d = b.low;
    if (b.high > resistance60d) resistance60d = b.high;
  }

  const pivots = detectPivotLevels(enriched, c);
  const safeSupport = Number.isFinite(support60d) ? support60d : c * 0.94;
  const safeResistance = Number.isFinite(resistance60d) ? resistance60d : c * 1.06;

  const dailyRets: number[] = [];
  let peak = enriched[0].close;
  let maxDrawdown = 0;
  for (let i = 0; i < enriched.length; i++) {
    const px = enriched[i].close;
    if (px > peak) peak = px;
    const dd = peak > 0 ? px / peak - 1 : 0;
    if (dd < maxDrawdown) maxDrawdown = dd;
    if (i > 0 && enriched[i - 1].close > 0) {
      dailyRets.push(px / enriched[i - 1].close - 1);
    }
  }

  const rets1y = dailyRets.slice(-252);
  let annualizedVolatility = 0;
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;

  if (rets1y.length >= 20) {
    const meanDaily = rets1y.reduce((a, b) => a + b, 0) / rets1y.length;
    const variance =
      rets1y.reduce((a, r) => a + (r - meanDaily) * (r - meanDaily), 0) / Math.max(rets1y.length - 1, 1);
    const stdDaily = Math.sqrt(variance);
    annualizedVolatility = stdDaily * Math.sqrt(252);

    const rfDaily = riskFreeAnnual / 252;
    if (stdDaily > 0) {
      sharpeRatio = ((meanDaily - rfDaily) / stdDaily) * Math.sqrt(252);
    }
    const downsideSq =
      rets1y.reduce((a, r) => {
        const diff = Math.min(0, r - rfDaily);
        return a + diff * diff;
      }, 0) / rets1y.length;
    const downsideStd = Math.sqrt(downsideSq);
    if (downsideStd > 0) {
      sortinoRatio = ((meanDaily - rfDaily) / downsideStd) * Math.sqrt(252);
    }
  }

  const return1y =
    enriched.length > 252 && enriched[enriched.length - 253].close > 0
      ? c / enriched[enriched.length - 253].close - 1
      : null;

  const allItems = [...trendItems, ...momentumItems, ...volatilityItems];

  return {
    score: compositeScore,
    label,
    items: allItems,
    subScores: {
      trend: {
        score: trendScore,
        label: scoreToRegime(trendScore),
        weightPct: 45,
        items: trendItems,
      },
      momentum: {
        score: momentumScore,
        label: scoreToRegime(momentumScore),
        weightPct: 35,
        items: momentumItems,
      },
      volatility: {
        score: volatilityScore,
        label: scoreToRegime(volatilityScore),
        weightPct: 20,
        items: volatilityItems,
      },
    },
    vwap20Current: last.vwap20,
    anchoredVwapCurrent: last.anchoredVwap,
    volumeVs20dAvg: Number(volumeVs20dAvg.toFixed(2)),
    support60d: safeSupport,
    resistance60d: safeResistance,
    supportLevels: pivots.supports.length > 0 ? pivots.supports : [safeSupport],
    resistanceLevels: pivots.resistances.length > 0 ? pivots.resistances : [safeResistance],
    atrPct,
    annualizedVolatility,
    sharpeRatio,
    sortinoRatio,
    return1m,
    return1y,
    maxDrawdown,
  };
}
