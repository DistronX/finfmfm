import { NextResponse } from "next/server";

export async function GET() {
  const spec = {
    openapi: "3.1.0",
    info: {
      title: "FinSight AI — Universal Equity Valuation, Forensics & Multi-Agent API",
      version: "2.0.0",
      description:
        "100% Vercel-Native REST, SSE Streaming, and Model Context Protocol (MCP) API covering 60,000+ global equities with True-TTM normalization, FX/ADR share reconciliation, 5-Model Sector-Adaptive Valuation, 10,000-trial Float64Array Monte Carlo, Forensic Accounting (Piotroski F, Altman Z, Beneish M), and Cited Filing RAG.",
    },
    paths: {
      "/api/v1/stocks/search": {
        get: {
          summary: "Global 60,000+ Stock Search",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 12 } },
          ],
        },
      },
      "/api/v1/stocks/{symbol}/snapshot": {
        get: {
          summary: "Full Multiplexed Company Snapshot, TTM Ratios, Forensics, Technicals & Auto-Valuation",
          parameters: [
            { name: "symbol", in: "path", required: true, schema: { type: "string" } },
            { name: "period", in: "query", schema: { type: "string", default: "2y" } },
          ],
        },
      },
      "/api/v1/stocks/{symbol}/ratios": {
        get: { summary: "35+ Normalized Financial Ratios & Forensic Accounting Scores" },
      },
      "/api/v1/stocks/{symbol}/peers": {
        get: { summary: "Comparable Peer Group Discovery & Relative Multiple Valuation" },
      },
      "/api/v1/stocks/{symbol}/technicals": {
        get: { summary: "Technical Indicators (SMA/EMA/MACD/Wilder RSI/Bollinger/ATR) & Sharpe/Sortino Risk Metrics" },
      },
      "/api/v1/valuation/calculate": {
        post: { summary: "Deterministic 5-Model Sector-Adaptive Valuation, Dual TV, Hamada Beta, TSM Bridge & 10k Monte Carlo" },
      },
      "/api/v1/export/xlsx": {
        post: { summary: "Generate 5-Sheet Live-Formula Wall Street Valuation .xlsx Workbook (Blue/Black/Green Color-Coded)" },
      },
      "/api/v1/screener/query": {
        post: { summary: "Structured & Natural-Language Global Equity Screener" },
      },
      "/api/v1/watchlists": {
        get: { summary: "Fetch Persistent Watchlist" },
        post: { summary: "Update Persistent Watchlist" },
      },
      "/api/v1/ai/assumptions": {
        post: { summary: "Zod-Validated AI DCF / Excess-Return Assumption Calibration" },
      },
      "/api/v1/ai/sentiment": {
        post: { summary: "Materiality-Weighted News Catalyst Sentiment Engine" },
      },
      "/api/v1/ai/scenario": {
        post: { summary: "Interactive Natural-Language 'What-If' Macro & Business Shock Translator" },
      },
      "/api/v1/ai/committee": {
        post: { summary: "SSE Streaming Adversarial AI Investment Committee (Bull vs Forensic Bear vs Lead PM)" },
      },
      "/api/mcp": {
        post: { summary: "Streamable HTTP Model Context Protocol (MCP) JSON-RPC 2.0 Server" },
      },
    },
  };

  return NextResponse.json(spec);
}
