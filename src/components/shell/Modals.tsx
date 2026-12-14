"use client";

import React, { useEffect, useState } from "react";
import { Check, Code2, Cpu, ExternalLink, Plus, Search, ShieldCheck, Sparkles, X } from "lucide-react";
import type { AiProviderId, RuntimeLlmConfig } from "@/lib/ai/provider-registry";
import type { DataHealthReport } from "@/lib/domain/schemas";
import type { StockDirectoryEntry } from "@/lib/providers/universe-seed";

export function GlobalCmdKSearchModal({
  open,
  onClose,
  onSelectSymbol,
  onAddToWatchlist,
  watchlistSymbols,
}: {
  open: boolean;
  onClose: () => void;
  onSelectSymbol: (symbol: string) => void;
  onAddToWatchlist: (symbol: string) => void;
  watchlistSymbols: string[];
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<StockDirectoryEntry[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/v1/stocks/search?q=${encodeURIComponent(query)}&limit=14`);
        const json = (await res.json()) as { items?: StockDirectoryEntry[] };
        if (active) setResults(json.items ?? []);
      } catch {
        if (active) setResults([]);
      } finally {
        if (active) setLoading(false);
      }
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start justify-center pt-16 px-4" onClick={onClose}>
      <div
        className="w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-100">
          <Search className="w-5 h-5 text-[#5f9ea2]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && query.trim()) {
                const exact = results[0]?.symbol ?? query.trim().toUpperCase();
                onSelectSymbol(exact);
                onClose();
              }
            }}
            placeholder="Search 60,000+ global stocks (AAPL, RELIANCE.NS, HDFCBANK.NS, TSM, 7203.T, ASML)…"
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 outline-none"
          />
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-slate-100 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-slate-50">
          {loading && results.length === 0 && (
            <div className="px-5 py-8 text-center text-xs text-slate-400">Searching global exchanges…</div>
          )}
          {!loading && results.length === 0 && query.trim() && (
            <div className="px-5 py-6 text-center">
              <button
                onClick={() => {
                  onSelectSymbol(query.trim().toUpperCase());
                  onClose();
                }}
                className="px-4 py-2 rounded-full bg-[#101318] text-white text-xs font-semibold hover:bg-slate-800"
              >
                Analyze &ldquo;{query.trim().toUpperCase()}&rdquo; Directly →
              </button>
            </div>
          )}
          {results.map((item) => {
            const inWatchlist = watchlistSymbols.includes(item.symbol);
            return (
              <div
                key={item.symbol}
                className="flex items-center justify-between px-5 py-3 hover:bg-[#dff2e3]/45 transition-colors cursor-pointer"
                onClick={() => {
                  onSelectSymbol(item.symbol);
                  onClose();
                }}
              >
                <div className="min-w-0 pr-3">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 tabular-nums">{item.symbol}</span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {item.exchange} · {item.tradingCurrency}
                    </span>
                    {item.adrRatio && item.adrRatio !== 1 && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                        ADR {item.adrRatio}:1 ({item.reportingCurrency})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 truncate mt-0.5">
                    {item.name} · {item.sector}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddToWatchlist(item.symbol);
                  }}
                  className={`shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                    inWatchlist
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                  }`}
                >
                  {inWatchlist ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {inWatchlist ? "Saved" : "Watch"}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const PROVIDERS: { id: AiProviderId; label: string; defaultModel: string; hint: string }[] = [
  { id: "offline", label: "Zero-Key Quant Mode (Free / Built-in)", defaultModel: "deterministic", hint: "Uses deterministic Quant IC & Financial Lexicon without external LLM calls." },
  { id: "gemini", label: "Google Gemini (Free Tier Available)", defaultModel: "gemini-2.5-flash", hint: "Paste a Google AI Studio GEMINI_API_KEY (or leave blank if set on Vercel)." },
  { id: "groq", label: "Groq (Llama 3.3 70B · Fast Free Tier)", defaultModel: "llama-3.3-70b-versatile", hint: "Paste a GROQ_API_KEY (or leave blank if set on Vercel)." },
  { id: "anthropic", label: "Anthropic Claude", defaultModel: "claude-sonnet-4-5", hint: "Paste an ANTHROPIC_API_KEY." },
  { id: "openai", label: "OpenAI", defaultModel: "gpt-4o-mini", hint: "Paste an OPENAI_API_KEY." },
];

export function AiSettingsAndApiModal({
  open,
  initialTab = "ai",
  onClose,
  llmConfig,
  onSaveLlmConfig,
  activeSymbol,
}: {
  open: boolean;
  initialTab?: "ai" | "api";
  onClose: () => void;
  llmConfig: RuntimeLlmConfig;
  onSaveLlmConfig: (cfg: RuntimeLlmConfig) => void;
  activeSymbol: string;
}) {
  const [tab, setTab] = useState<"ai" | "api">(initialTab);
  const [provider, setProvider] = useState<AiProviderId>(llmConfig.provider ?? "offline");
  const [apiKey, setApiKey] = useState(llmConfig.apiKey ?? "");
  const [model, setModel] = useState(llmConfig.model ?? "");

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  if (!open) return null;

  const selectedMeta = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 bg-[#101318] text-white">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab("ai")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === "ai" ? "bg-white text-slate-900" : "text-slate-300 hover:text-white"
              }`}
            >
              <Cpu className="w-3.5 h-3.5" /> AI Engine Config
            </button>
            <button
              onClick={() => setTab("api")}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === "api" ? "bg-white text-slate-900" : "text-slate-300 hover:text-white"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" /> REST & MCP APIs
            </button>
          </div>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-white/10 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        {tab === "ai" ? (
          <div className="p-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">AI Analyst Provider</label>
              <select
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as AiProviderId;
                  setProvider(next);
                  const def = PROVIDERS.find((p) => p.id === next)?.defaultModel ?? "";
                  setModel(next === "offline" ? "" : def);
                }}
                className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-[#5f9ea2]"
              >
                {PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1.5">{selectedMeta.hint}</p>
            </div>

            {provider !== "offline" && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Runtime API Key (Optional if configured in Vercel Env)
                  </label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Stored locally in your browser only…"
                    className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#5f9ea2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Model Identifier</label>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={selectedMeta.defaultModel}
                    className="w-full rounded-2xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono outline-none focus:border-[#5f9ea2]"
                  />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-full text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onSaveLlmConfig({ provider, apiKey: apiKey.trim() || undefined, model: model.trim() || undefined });
                  onClose();
                }}
                className="flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-semibold bg-[#101318] text-white hover:bg-slate-800"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" /> Save Engine
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 space-y-4 text-xs">
            <p className="text-slate-600">
              FinSight exposes strongly-typed <strong>REST + SSE endpoints</strong> (<code>/api/v1/*</code>) and a{" "}
              <strong>Streamable HTTP Model Context Protocol (MCP) server</strong> (<code>/api/mcp</code>).
            </p>
            <div className="space-y-2">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-100 font-mono text-[11px] text-slate-800 overflow-x-auto">
                GET /api/v1/stocks/{activeSymbol}/snapshot
                <br />
                GET /api/v1/stocks/{activeSymbol}/ratios
                <br />
                GET /api/v1/stocks/{activeSymbol}/peers
                <br />
                POST /api/v1/valuation/calculate
                <br />
                POST /api/v1/screener/query
                <br />
                POST /api/v1/ai/committee (SSE Stream)
              </div>
              <div className="p-3 rounded-2xl bg-[#101318] text-emerald-300 font-mono text-[11px] overflow-x-auto">
                {`// Connect Claude / Cursor / Antigravity MCP client:`}
                <br />
                {`{ "mcpServers": { "finsight": { "url": "${typeof window !== "undefined" ? window.location.origin : ""}/api/mcp" } } }`}
              </div>
            </div>
            <div className="flex items-center justify-between pt-1">
              <a
                href="/api/v1/openapi"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[#5f9ea2] font-semibold hover:underline"
              >
                View OpenAPI 3.1 JSON Spec <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href="/api/mcp"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-slate-700 font-semibold hover:underline"
              >
                Inspect MCP Tool Manifest <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function DataHealthModal({
  open,
  onClose,
  health,
  symbol,
  reportingCurrency,
  tradingCurrency,
  fxRate,
  adrRatio,
}: {
  open: boolean;
  onClose: () => void;
  health: DataHealthReport;
  symbol: string;
  reportingCurrency: string;
  tradingCurrency: string;
  fxRate: number;
  adrRatio: number;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-100 p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Data Health & Provenance · {symbol}</h3>
              <p className="text-xs text-slate-500">Completeness Score: {health.completenessScore}%</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-slate-100 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 text-xs">
          <div className="flex justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Primary Feed</span>
            <span className="font-semibold text-slate-900">{health.primaryProvider}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">TTM Construction</span>
            <span className="font-semibold text-slate-900">
              {health.ttmConstructedFromQuarters ? "True 4-Quarter TTM Sum" : "Latest Annual / Summary Period"}
            </span>
          </div>
          <div className="flex justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Reporting → Trading Currency</span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {reportingCurrency} → {tradingCurrency} (FX {fxRate.toFixed(4)})
            </span>
          </div>
          <div className="flex justify-between py-2 border-b border-slate-100">
            <span className="text-slate-500">Share / ADR Reconciliation</span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {adrRatio}:1 {health.adrAdjusted ? "(ADR Auto-Normalized)" : "(Direct Listing)"}
            </span>
          </div>
        </div>

        {health.warnings.length > 0 && (
          <div className="p-3 rounded-2xl bg-amber-50 text-amber-900 text-xs space-y-1">
            {health.warnings.map((w, i) => (
              <div key={i}>• {w}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
