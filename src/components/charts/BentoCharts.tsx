"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { MonteCarloResult } from "@/lib/domain/schemas";
import type { EnrichedPriceBar, RatioHistoryPoint } from "@/lib/quant";
import { formatBigNumber } from "@/lib/quant/ratios";

interface SplinePoint {
  label: string;
  primary: number;
  secondary?: number | null;
}

function buildSmoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

/**
 * Inline 5-Year Historical Ratio Sparkline SVG (renders clean trajectory + endpoint dot).
 */
export function MiniRatioSparkline({ points }: { points: RatioHistoryPoint[] }) {
  const valid = points.filter((p): p is { period: string; value: number } => typeof p.value === "number" && Number.isFinite(p.value));
  if (valid.length < 2) {
    return <span className="text-[10px] text-slate-300">—</span>;
  }

  const w = 52;
  const h = 18;
  const vals = valid.map((p) => p.value);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (minV === maxV) {
    minV -= 1;
    maxV += 1;
  }

  const coords = valid.map((p, i) => ({
    x: 2 + (i / (valid.length - 1)) * (w - 4),
    y: 2 + (h - 4) - ((p.value - minV) / (maxV - minV)) * (h - 4),
  }));

  const d = buildSmoothPath(coords);
  const up = valid[valid.length - 1].value >= valid[0].value;
  const stroke = up ? "#16a34a" : "#e11d48";
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-[52px] h-[18px] overflow-visible inline-block"
      aria-label={valid.map((p) => `${p.period}: ${p.value.toFixed(2)}`).join(", ")}
    >
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx={last.x} cy={last.y} r="2" fill={stroke} />
    </svg>
  );
}

/**
 * Finova-inspired smooth dual-series gradient spline area chart with interactive floating glassmorphic hover tooltip.
 */
export function DualSplineOverviewChart({
  data,
  primaryLabel,
  secondaryLabel,
  currencySym,
  isBigMoney = false,
}: {
  data: SplinePoint[];
  primaryLabel: string;
  secondaryLabel?: string;
  currencySym: string;
  isBigMoney?: boolean;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 640;
  const height = 225;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 30;

  const { pCoords, sCoords, minVal, maxVal } = useMemo(() => {
    if (data.length === 0) {
      return { pCoords: [], sCoords: [], minVal: 0, maxVal: 1 };
    }
    const vals: number[] = [];
    for (const d of data) {
      vals.push(d.primary);
      if (d.secondary != null && Number.isFinite(d.secondary)) vals.push(d.secondary);
    }
    let minV = Math.min(...vals);
    let maxV = Math.max(...vals);
    if (minV === maxV) {
      minV = minV * 0.9;
      maxV = maxV === 0 ? 1 : maxV * 1.1;
    }
    const span = maxV - minV;
    minV = minV - span * 0.08;
    maxV = maxV + span * 0.1;

    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const xAt = (i: number) => padL + (data.length > 1 ? (i / (data.length - 1)) * plotW : plotW / 2);
    const yAt = (v: number) => padT + plotH - ((v - minV) / (maxV - minV)) * plotH;

    const pPts = data.map((d, i) => ({ x: xAt(i), y: yAt(d.primary) }));
    const sPts = data
      .map((d, i) => (d.secondary != null ? { x: xAt(i), y: yAt(d.secondary) } : null))
      .filter((x): x is { x: number; y: number } => x !== null);

    return { pCoords: pPts, sCoords: sPts, minVal: minV, maxVal: maxV };
  }, [data]);

  if (data.length === 0) {
    return <div className="h-56 flex items-center justify-center text-sm text-slate-400">No series data available</div>;
  }

  const pLine = buildSmoothPath(pCoords);
  const baseLineY = height - padB;
  const pArea =
    pCoords.length > 1
      ? `${pLine} L ${pCoords[pCoords.length - 1].x.toFixed(1)} ${baseLineY} L ${pCoords[0].x.toFixed(1)} ${baseLineY} Z`
      : "";

  const sLine = sCoords.length > 1 ? buildSmoothPath(sCoords) : "";
  const sArea =
    sCoords.length > 1
      ? `${sLine} L ${sCoords[sCoords.length - 1].x.toFixed(1)} ${baseLineY} L ${sCoords[0].x.toFixed(1)} ${baseLineY} Z`
      : "";

  const activeIdx = hoverIdx ?? Math.max(0, Math.floor(data.length * 0.68));
  const activeDatum = data[activeIdx] ?? data[data.length - 1];
  const activePt = pCoords[activeIdx] ?? pCoords[pCoords.length - 1];

  const fmtVal = (v: number) =>
    isBigMoney
      ? formatBigNumber(v, currencySym)
      : `${currencySym}${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const yTicks = [0, 0.33, 0.66, 1].map((t) => {
    const val = minVal + (maxVal - minVal) * (1 - t);
    const y = padT + (height - padT - padB) * t;
    return { val, y };
  });

  const xTickIndices = Array.from(
    new Set([
      0,
      Math.floor(data.length * 0.25),
      Math.floor(data.length * 0.5),
      Math.floor(data.length * 0.75),
      data.length - 1,
    ])
  );

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const clamped = Math.max(padL, Math.min(width - padR, relX));
          const ratio = (clamped - padL) / Math.max(1, width - padL - padR);
          const idx = Math.round(ratio * (data.length - 1));
          setHoverIdx(Math.max(0, Math.min(data.length - 1, idx)));
        }}
      >
        <defs>
          <linearGradient id="finovaMintGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#16a34a" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#16a34a" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id="finovaBlueGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563eb" stopOpacity="0.20" />
            <stop offset="100%" stopColor="#2563eb" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {yTicks.map((t, idx) => (
          <g key={idx}>
            <line x1={padL} x2={width - padR} y1={t.y} y2={t.y} stroke="#f1f5f9" strokeWidth="1" />
            <text x={padL - 8} y={t.y + 4} textAnchor="end" className="fill-slate-400 text-[10px] tabular-nums">
              {isBigMoney ? formatBigNumber(t.val, currencySym) : `${currencySym}${Math.round(t.val)}`}
            </text>
          </g>
        ))}

        {pArea && <path d={pArea} fill="url(#finovaMintGrad)" />}
        {sArea && <path d={sArea} fill="url(#finovaBlueGrad)" />}
        {pLine && <path d={pLine} fill="none" stroke="#16a34a" strokeWidth="2.4" strokeLinecap="round" />}
        {sLine && <path d={sLine} fill="none" stroke="#2563eb" strokeWidth="2.1" strokeLinecap="round" />}

        {activePt && (
          <g>
            <line
              x1={activePt.x}
              x2={activePt.x}
              y1={padT}
              y2={baseLineY}
              stroke="#94a3b8"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <circle cx={activePt.x} cy={activePt.y} r="5.5" fill="#ffffff" stroke="#16a34a" strokeWidth="2.5" />
          </g>
        )}

        {xTickIndices.map((idx) => {
          const pt = pCoords[idx];
          const d = data[idx];
          if (!pt || !d) return null;
          return (
            <text key={idx} x={pt.x} y={height - 8} textAnchor="middle" className="fill-slate-400 text-[10px]">
              {d.label}
            </text>
          );
        })}
      </svg>

      {activeDatum && activePt && (
        <div
          className="pointer-events-none absolute top-2 bg-white/95 backdrop-blur-md rounded-2xl shadow-lg border border-slate-100 px-3.5 py-2.5 text-xs transition-all duration-75"
          style={{
            left: `${Math.min(72, Math.max(10, (activePt.x / width) * 100 - 12))}%`,
          }}
        >
          <div className="font-semibold text-slate-700 mb-1">{activeDatum.label}</div>
          <div className="flex items-center justify-between gap-4 tabular-nums">
            <span className="flex items-center gap-1.5 text-slate-500">
              <span className="w-2 h-2 rounded-full bg-emerald-600" />
              {primaryLabel}
            </span>
            <span className="font-bold text-slate-900">{fmtVal(activeDatum.primary)}</span>
          </div>
          {secondaryLabel && activeDatum.secondary != null && (
            <div className="flex items-center justify-between gap-4 tabular-nums mt-0.5">
              <span className="flex items-center gap-1.5 text-slate-500">
                <span className="w-2 h-2 rounded-full bg-blue-600" />
                {secondaryLabel}
              </span>
              <span className="font-bold text-slate-900">{fmtVal(activeDatum.secondary)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Finova-inspired multi-segment Donut Ring with bold center metric and clean right-hand percentage legend.
 */
export function ValuationDonutRing({
  centerTop,
  centerBottom,
  segments,
}: {
  centerTop: string;
  centerBottom: string;
  segments: { label: string; value: number; color: string }[];
}) {
  const clean = segments.filter((s) => s.value > 0);
  const total = clean.reduce((s, x) => s + x.value, 0) || 1;
  const radius = 54;
  const circumference = 2 * Math.PI * radius;

  let offsetAcc = 0;

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 140 140" className="w-36 h-36 -rotate-90">
          <circle cx="70" cy="70" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="18" />
          {clean.map((seg, idx) => {
            const frac = seg.value / total;
            const dash = Math.max(2, frac * circumference - 2.5);
            const dashOffset = -offsetAcc * circumference;
            offsetAcc += frac;
            return (
              <circle
                key={idx}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth="18"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={dashOffset}
                strokeLinecap="butt"
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="text-sm font-extrabold text-slate-900 tabular-nums leading-tight">{centerTop}</span>
          <span className="text-[11px] text-slate-400 font-medium mt-0.5">{centerBottom}</span>
        </div>
      </div>

      <div className="flex-1 space-y-2 text-xs">
        {clean.map((seg, idx) => {
          const pct = Math.round((seg.value / total) * 100);
          return (
            <div key={idx} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-slate-600 truncate">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
                <span className="truncate">{seg.label}</span>
              </span>
              <span className="font-bold text-slate-800 tabular-nums">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Interactive TradingView `lightweight-charts` v5 Candlestick chart supporting
 * `SMA 20/50/200`, `EMA 20/50/200`, and `20D Rolling / 63D Quarter-Anchored VWAP` overlays.
 */
export function TradingViewCandlesChart({
  bars,
  overlayMode = "SMA",
  vwapAnchor = "20D",
}: {
  bars: EnrichedPriceBar[];
  overlayMode?: "SMA" | "EMA";
  vwapAnchor?: "20D" | "63D" | "OFF";
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!containerRef.current || bars.length === 0) return;
    let disposed = false;
    let chartInstance: { remove: () => void } | null = null;

    (async () => {
      const lc = await import("lightweight-charts");
      if (disposed || !containerRef.current) return;

      containerRef.current.innerHTML = "";
      const chart = lc.createChart(containerRef.current, {
        height: 360,
        width: containerRef.current.clientWidth,
        layout: {
          background: { type: lc.ColorType.Solid, color: "#ffffff" },
          textColor: "#64748b",
          fontFamily: "Plus Jakarta Sans, system-ui, sans-serif",
        },
        grid: {
          vertLines: { color: "#f1f5f9" },
          horzLines: { color: "#f1f5f9" },
        },
        rightPriceScale: { borderColor: "#e2e8f0" },
        timeScale: { borderColor: "#e2e8f0" },
      });
      chartInstance = chart;

      const candleSeries = chart.addSeries(lc.CandlestickSeries, {
        upColor: "#16a34a",
        downColor: "#dc2626",
        borderVisible: false,
        wickUpColor: "#16a34a",
        wickDownColor: "#dc2626",
      });

      candleSeries.setData(
        bars.map((b) => ({
          time: b.date,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );

      if (overlayMode === "EMA") {
        const ema20Series = chart.addSeries(lc.LineSeries, { color: "#f59e0b", lineWidth: 1, title: "EMA 20" });
        ema20Series.setData(bars.map((b) => ({ time: b.date, value: b.ema20 })));

        const ema50Series = chart.addSeries(lc.LineSeries, { color: "#2563eb", lineWidth: 2, title: "EMA 50" });
        ema50Series.setData(bars.map((b) => ({ time: b.date, value: b.ema50 })));

        const ema200Series = chart.addSeries(lc.LineSeries, { color: "#9333ea", lineWidth: 2, title: "EMA 200" });
        ema200Series.setData(bars.map((b) => ({ time: b.date, value: b.ema200 })));
      } else {
        const sma20Series = chart.addSeries(lc.LineSeries, { color: "#f59e0b", lineWidth: 1, title: "SMA 20" });
        sma20Series.setData(bars.filter((b) => b.sma20 != null).map((b) => ({ time: b.date, value: b.sma20! })));

        const sma50Series = chart.addSeries(lc.LineSeries, { color: "#2563eb", lineWidth: 2, title: "SMA 50" });
        sma50Series.setData(bars.filter((b) => b.sma50 != null).map((b) => ({ time: b.date, value: b.sma50! })));

        const sma200Series = chart.addSeries(lc.LineSeries, { color: "#9333ea", lineWidth: 2, title: "SMA 200" });
        sma200Series.setData(bars.filter((b) => b.sma200 != null).map((b) => ({ time: b.date, value: b.sma200! })));
      }

      if (vwapAnchor !== "OFF") {
        const vwapSeries = chart.addSeries(lc.LineSeries, {
          color: "#0d9488",
          lineWidth: 2,
          lineStyle: lc.LineStyle.Dashed,
          title: vwapAnchor === "63D" ? "Qtr VWAP" : "20D VWAP",
        });
        vwapSeries.setData(
          bars.map((b) => ({
            time: b.date,
            value: vwapAnchor === "63D" ? b.anchoredVwap : b.vwap20,
          }))
        );
      }

      chart.timeScale().fitContent();

      const onResize = () => {
        if (containerRef.current) {
          chart.applyOptions({ width: containerRef.current.clientWidth });
        }
      };
      window.addEventListener("resize", onResize);
    })();

    return () => {
      disposed = true;
      if (chartInstance) {
        try {
          chartInstance.remove();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [bars, overlayMode, vwapAnchor]);

  return <div ref={containerRef} className="w-full h-[360px] rounded-2xl overflow-hidden" />;
}

/**
 * 10,000-Path Monte Carlo Intrinsic Value Distribution Histogram with Spot Price vs P10/P50/P90 markers.
 */
export function MonteCarloHistogramChart({
  mc,
  currentPrice,
  currencySym,
}: {
  mc: MonteCarloResult;
  currentPrice: number;
  currencySym: string;
}) {
  if (!mc.histogram.length) return null;
  const maxCount = Math.max(...mc.histogram.map((b) => b.count), 1);

  return (
    <div>
      <div className="flex items-end gap-1 h-36 pt-4">
        {mc.histogram.map((bin, idx) => {
          const mid = (bin.binStart + bin.binEnd) / 2;
          const aboveSpot = mid >= currentPrice;
          const heightPct = Math.max(6, Math.round((bin.count / maxCount) * 100));
          return (
            <div key={idx} className="flex-1 flex flex-col items-center justify-end h-full group relative">
              <div
                className={`w-full rounded-t-md transition-all ${
                  aboveSpot ? "bg-emerald-500/85 group-hover:bg-emerald-600" : "bg-slate-300 group-hover:bg-slate-400"
                }`}
                style={{ height: `${heightPct}%` }}
              />
              <div className="hidden group-hover:block absolute -top-8 z-10 bg-slate-900 text-white text-[10px] rounded-lg px-2 py-1 whitespace-nowrap tabular-nums">
                {currencySym}
                {bin.binStart.toFixed(0)}–{bin.binEnd.toFixed(0)} ({bin.count})
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2.5 tabular-nums">
        <span>
          P10: <strong className="text-slate-800">{currencySym}{mc.p10.toFixed(1)}</strong>
        </span>
        <span>
          Median (P50): <strong className="text-emerald-700">{currencySym}{mc.p50.toFixed(1)}</strong>
        </span>
        <span>
          P90: <strong className="text-slate-800">{currencySym}{mc.p90.toFixed(1)}</strong>
        </span>
      </div>
    </div>
  );
}

/**
 * Institutional Valuation Football Field comparing 52-Week Range, Monte Carlo P10-P90,
 * AI Committee Bear-to-Bull Range, and Analyst Consensus against Current Price.
 */
export function FootballFieldChart({
  currentPrice,
  currencySym,
  ranges,
}: {
  currentPrice: number;
  currencySym: string;
  ranges: { label: string; low: number; mid: number; high: number; color: string }[];
}) {
  const valid = ranges.filter((r) => r.high > 0 && Number.isFinite(r.low) && Number.isFinite(r.high));
  if (valid.length === 0) return null;

  const allVals = [currentPrice, ...valid.flatMap((r) => [r.low, r.high])];
  const minV = Math.min(...allVals) * 0.9;
  const maxV = Math.max(...allVals) * 1.08;
  const span = Math.max(maxV - minV, 1);

  const pct = (v: number) => Math.max(0, Math.min(100, ((v - minV) / span) * 100));
  const spotPct = pct(currentPrice);

  return (
    <div className="relative space-y-3.5 py-2">
      <div
        className="pointer-events-none absolute top-0 bottom-0 border-l-2 border-dashed border-slate-900/70 z-10"
        style={{ left: `${spotPct}%` }}
      >
        <span className="absolute -top-2 -translate-x-1/2 bg-slate-900 text-white text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap tabular-nums">
          Spot {currencySym}
          {currentPrice.toFixed(2)}
        </span>
      </div>

      <div className="pt-4 space-y-3">
        {valid.map((r, idx) => {
          const left = pct(r.low);
          const width = Math.max(2, pct(r.high) - left);
          const midPct = pct(r.mid);
          return (
            <div key={idx} className="space-y-1">
              <div className="flex justify-between text-xs text-slate-600">
                <span className="font-medium">{r.label}</span>
                <span className="tabular-nums text-slate-500">
                  {currencySym}
                  {r.low.toFixed(1)} – {currencySym}
                  {r.high.toFixed(1)}
                </span>
              </div>
              <div className="relative h-5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="absolute top-0 bottom-0 rounded-full opacity-85"
                  style={{ left: `${left}%`, width: `${width}%`, backgroundColor: r.color }}
                />
                <div
                  className="absolute top-1 bottom-1 w-1.5 bg-white rounded-full shadow"
                  style={{ left: `calc(${midPct}% - 3px)` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
