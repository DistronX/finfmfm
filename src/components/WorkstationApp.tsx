"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  ChevronRight,
  Coins,
  Download,
  ExternalLink,
  FileSearch,
  FileSpreadsheet,
  Filter,
  HelpCircle,
  Home,
  Info,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import {
  DualSplineOverviewChart,
  FootballFieldChart,
  MiniRatioSparkline,
  MonteCarloHistogramChart,
  TradingViewCandlesChart,
  ValuationDonutRing,
} from "@/components/charts/BentoCharts";
import {
  AiSettingsAndApiModal,
  DataHealthModal,
  GlobalCmdKSearchModal,
} from "@/components/shell/Modals";
import type { InvestmentCommitteeReport, ScenarioShockResult } from "@/lib/ai/committee-and-scenarios";
import type { CitedEvidence } from "@/lib/ai/filing-rag";
import type { RuntimeLlmConfig } from "@/lib/ai/provider-registry";
import type {
  CitedAiAssumptionsBundle,
  CitedDriverProposalItem,
  SentimentAnalysisResult,
} from "@/lib/ai/sentiment-and-assumptions";
import {
  type CellAuditEntry,
  type CompanySnapshot,
  type DriverYearOverride,
  type FinancialPeriod,
  type UnitScaleMode,
  type ValuationAssumptions,
  type ValuationModelType,
  currencySymbol,
} from "@/lib/domain/schemas";
import type { StockDirectoryEntry } from "@/lib/providers/universe-seed";
import { buildPeerBetaSamples } from "@/lib/providers/universe-seed";
import {
  type BenchmarkedRatioItem,
  type CompanyValuationBaseline,
  type EnrichedPriceBar,
  type ForensicReport,
  MODEL_LABELS,
  type RatioGroups,
  type TechnicalSummary,
  buildExitMultipleSensitivityGrid,
  buildHeuristicAssumptions,
  buildSensitivityGrid,
  computeRatioBenchmarks,
  formatInstitutionalMoney,
  formatRatioValue,
  runMonteCarloValuation,
  runValuationCore,
} from "@/lib/quant";

type ActiveTab = "dashboard" | "valuation" | "ratios" | "technicals" | "screener" | "committee";
type EventFilterMode = "ALL" | "CATALYST" | "RED_FLAG" | "REGULATORY";

interface SnapshotApiPayload {
  snapshot: CompanySnapshot;
  calendarizedAnnuals?: FinancialPeriod[];
  ratios: RatioGroups;
  ratioBenchmarks?: BenchmarkedRatioItem[];
  forensics: ForensicReport;
  technicals: TechnicalSummary;
  enrichedHistory: EnrichedPriceBar[];
  baseline: CompanyValuationBaseline;
  defaultAssumptions: ValuationAssumptions;
  peers: StockDirectoryEntry[];
  sentiment: SentimentAnalysisResult;
  citations: CitedEvidence[];
}

const NAV_ITEMS: { id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "dashboard", label: "Dashboard", icon: Home },
  { id: "valuation", label: "Valuation", icon: Coins },
  { id: "ratios", label: "Ratios & Forensics", icon: Calculator },
  { id: "technicals", label: "Technicals", icon: BarChart3 },
  { id: "screener", label: "Screener", icon: Filter },
  { id: "committee", label: "AI Committee", icon: Bot },
];

const SQUIRCLE_PALETTES = [
  "bg-emerald-100 text-emerald-700",
  "bg-sky-100 text-sky-700",
  "bg-violet-100 text-violet-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
];

const HISTORICAL_AUDIT_ROWS: { key: keyof FinancialPeriod["items"]; label: string }[] = [
  { key: "totalRevenue", label: "Total Revenue" },
  { key: "costOfRevenue", label: "Cost of Revenue (COGS)" },
  { key: "grossProfit", label: "Gross Profit" },
  { key: "operatingIncome", label: "Operating Income (EBIT)" },
  { key: "ebitda", label: "EBITDA" },
  { key: "researchAndDevelopment", label: "R&D Expense" },
  { key: "netIncome", label: "Net Income" },
  { key: "operatingCashFlow", label: "Operating Cash Flow" },
  { key: "capitalExpenditure", label: "Capital Expenditure" },
  { key: "stockBasedCompensation", label: "Stock-Based Comp (SBC)" },
  { key: "totalAssets", label: "Total Assets" },
  { key: "totalDebt", label: "Total Debt" },
  { key: "operatingLeaseLiability", label: "Operating Lease Liability" },
  { key: "preferredStock", label: "Preferred Stock" },
  { key: "minorityInterest", label: "Minority Interest (NCI)" },
  { key: "cashAndShortTermInvestments", label: "Cash & Marketable Sec." },
  { key: "accountsReceivable", label: "Accounts Receivable" },
  { key: "inventory", label: "Inventory" },
  { key: "accountsPayable", label: "Accounts Payable" },
];

function formatProposalVal(item: CitedDriverProposalItem, v: number): string {
  if (item.format === "percent") return `${(v * 100).toFixed(1)}%`;
  if (item.format === "days") return `${v.toFixed(0)}d`;
  return `${v.toFixed(1)}x`;
}

export default function WorkstationApp() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");
  const [symbol, setSymbol] = useState<string>("AAPL");
  const [period, setPeriod] = useState<string>("2y");
  const [chartMode, setChartMode] = useState<"price" | "fundamentals">("price");

  // v2.5 / v3.0 Institutional Controls
  const [unitMode, setUnitMode] = useState<UnitScaleMode>("AUTO");
  const [useCalendarizedStatements, setUseCalendarizedStatements] = useState<boolean>(false);
  const [eventFilter, setEventFilter] = useState<EventFilterMode>("ALL");
  const [techOverlayMode, setTechOverlayMode] = useState<"SMA" | "EMA">("SMA");
  const [techVwapAnchor, setTechVwapAnchor] = useState<"20D" | "63D" | "OFF">("20D");

  const [activeAuditCell, setActiveAuditCell] = useState<{
    label: string;
    periodEnd: string;
    entry: CellAuditEntry;
  } | null>(null);
  const [xlsxDownloading, setXlsxDownloading] = useState<boolean>(false);

  // RAG-Cited AI Driver Proposal Drawer State
  const [aiDriverBundle, setAiDriverBundle] = useState<CitedAiAssumptionsBundle | null>(null);

  const [data, setData] = useState<SnapshotApiPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [assumptions, setAssumptions] = useState<ValuationAssumptions | null>(null);
  const [aiBusy, setAiBusy] = useState<string | null>(null);

  const [sentiment, setSentiment] = useState<SentimentAnalysisResult | null>(null);
  const [whatIfPrompt, setWhatIfPrompt] = useState<string>("");
  const [whatIfResult, setWhatIfResult] = useState<ScenarioShockResult | null>(null);
  const [icReport, setIcReport] = useState<InvestmentCommitteeReport | null>(null);
  const [icStreamSteps, setIcStreamSteps] = useState<{ phase: string; detail: string; ts: string }[]>([]);
  const [selectedCitationId, setSelectedCitationId] = useState<string | null>(null);

  const [screenerPrompt, setScreenerPrompt] = useState<string>("Undervalued global stocks with Piotroski >= 7");
  const [screenerCountry, setScreenerCountry] = useState<string>("ALL");
  const [screenerSector, setScreenerSector] = useState<string>("ALL");
  const [screenerItems, setScreenerItems] = useState<StockDirectoryEntry[]>([]);
  const [screenerInterpreted, setScreenerInterpreted] = useState<string>("Global Universe");

  const [watchlist, setWatchlist] = useState<string[]>([
    "AAPL",
    "NVDA",
    "RELIANCE.NS",
    "TCS.NS",
    "HDFCBANK.NS",
    "TSM",
    "ASML",
  ]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"ai" | "api">("ai");
  const [healthOpen, setHealthOpen] = useState(false);

  const [llmConfig, setLlmConfig] = useState<RuntimeLlmConfig>({ provider: "offline" });

  useEffect(() => {
    try {
      const savedLlm = localStorage.getItem("finsight_llm_config");
      if (savedLlm) setLlmConfig(JSON.parse(savedLlm));
      const savedWl = localStorage.getItem("finsight_watchlist");
      if (savedWl) setWatchlist(JSON.parse(savedWl));
    } catch {
      // Ignore
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const loadCompany = useCallback(async (targetSym: string, targetPeriod: string, force = false) => {
    setLoading(true);
    setError(null);
    setIcReport(null);
    setWhatIfResult(null);
    setIcStreamSteps([]);
    setActiveAuditCell(null);
    setAiDriverBundle(null);
    try {
      const res = await fetch(
        `/api/v1/stocks/${encodeURIComponent(targetSym)}/snapshot?period=${encodeURIComponent(targetPeriod)}${force ? "&refresh=true" : ""}`
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || `Failed to load ${targetSym}`);
      }
      const payload = json as SnapshotApiPayload;
      payload.baseline.snapshotContext = payload.snapshot;
      payload.baseline.peerBetas = buildPeerBetaSamples(payload.peers);
      setData(payload);
      setAssumptions(payload.defaultAssumptions);
      setSentiment(payload.sentiment);
      setSelectedCitationId(payload.citations[0]?.citationId ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load stock data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCompany(symbol, period);
  }, [symbol, period, loadCompany]);

  const executeScreener = useCallback(
    async (customPrompt?: string) => {
      try {
        const res = await fetch("/api/v1/screener/query", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: customPrompt ?? screenerPrompt,
            country: screenerCountry !== "ALL" ? screenerCountry : undefined,
            sector: screenerSector !== "ALL" ? screenerSector : undefined,
          }),
        });
        const json = await res.json();
        if (res.ok) {
          setScreenerItems(json.items ?? []);
          setScreenerInterpreted(json.interpretedAs ?? "Filtered Universe");
        }
      } catch {
        // Non-fatal
      }
    },
    [screenerPrompt, screenerCountry, screenerSector]
  );

  useEffect(() => {
    if (activeTab === "screener" || screenerItems.length === 0) {
      executeScreener("");
    }
  }, [activeTab, screenerCountry, screenerSector]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── 0ms Client-Side Reactive Valuation, Dual Sensitivity Heatmaps & 10k Monte Carlo ───
  const liveValuationBundle = useMemo(() => {
    if (!data || !assumptions) {
      return {
        valuation: null,
        sensitivity: null,
        exitSensitivity: null,
        monteCarlo: null,
        valError: null,
      };
    }
    try {
      const valuation = runValuationCore(data.baseline, assumptions);
      const sensitivity = buildSensitivityGrid(data.baseline, assumptions, valuation.wacc);
      const exitSensitivity = buildExitMultipleSensitivityGrid(data.baseline, assumptions, valuation.wacc);
      const monteCarlo = runMonteCarloValuation(data.baseline, assumptions, 10000);
      return { valuation, sensitivity, exitSensitivity, monteCarlo, valError: null };
    } catch (err) {
      return {
        valuation: null,
        sensitivity: null,
        exitSensitivity: null,
        monteCarlo: null,
        valError: err instanceof Error ? err.message : "Invalid assumption range",
      };
    }
  }, [data, assumptions]);

  const benchmarkByKey = useMemo(() => {
    if (!data) return new Map<string, BenchmarkedRatioItem>();
    const list =
      data.ratioBenchmarks ?? computeRatioBenchmarks(data.snapshot, data.peers, data.ratios);
    return new Map(list.map((b) => [b.key, b]));
  }, [data]);

  const handleDownloadWallStreetXlsx = async () => {
    if (!data) return;
    setXlsxDownloading(true);
    try {
      const res = await fetch("/api/v1/export/xlsx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: data.snapshot.symbol,
          assumptions: assumptions ?? undefined,
          unitMode,
        }),
      });
      if (!res.ok) throw new Error("Failed to build .xlsx model");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data.snapshot.symbol}_FinSight_Institutional_DCF.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Non-fatal
    } finally {
      setXlsxDownloading(false);
    }
  };

  // Opens Cited AI Driver Proposal Drawer first so user can inspect [C1..Cn] rationales & 1-click override per driver!
  const handleAiSuggestAssumptions = async () => {
    if (!data) return;
    setAiBusy("dcf");
    setActiveTab("valuation");
    try {
      const res = await fetch("/api/v1/ai/assumptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: data.snapshot.symbol,
          currentAssumptions: assumptions ?? undefined,
          llm: llmConfig,
        }),
      });
      const json = (await res.json()) as CitedAiAssumptionsBundle;
      if (res.ok && json.driverProposals) {
        setAiDriverBundle(json);
      }
    } finally {
      setAiBusy(null);
    }
  };

  const applySingleProposedDriver = (item: CitedDriverProposalItem) => {
    if (!assumptions) return;
    const next: ValuationAssumptions = {
      ...assumptions,
      [item.field]: item.proposedValue,
    };
    if (item.field === "ebitdaMarginTarget" || item.field === "capexPctOfRevenue" || item.field === "dsoDays") {
      next.useDriverSchedule = true;
    }
    setAssumptions(next);
  };

  const updateYearDriverOverride = (year: number, patch: Partial<DriverYearOverride>) => {
    if (!assumptions) return;
    const existing = [...(assumptions.driverOverrides ?? [])];
    const idx = existing.findIndex((o) => o.year === year);
    if (idx >= 0) {
      existing[idx] = { ...existing[idx], ...patch };
    } else {
      existing.push({ year, ...patch });
    }
    setAssumptions({
      ...assumptions,
      useDriverSchedule: true,
      driverOverrides: existing,
    });
  };

  const handleRunAiSentiment = async () => {
    if (!data) return;
    setAiBusy("sentiment");
    try {
      const res = await fetch("/api/v1/ai/sentiment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: data.snapshot.symbol, llm: llmConfig }),
      });
      const json = await res.json();
      if (res.ok && json.sentiment) {
        setSentiment(json.sentiment);
      }
    } finally {
      setAiBusy(null);
    }
  };

  const handleApplyWhatIf = async (promptOverride?: string) => {
    const q = (promptOverride ?? whatIfPrompt).trim();
    if (!data || !assumptions || !q) return;
    setAiBusy("whatif");
    try {
      const res = await fetch("/api/v1/ai/scenario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: data.snapshot.symbol,
          prompt: q,
          currentAssumptions: assumptions,
          llm: llmConfig,
        }),
      });
      const json = (await res.json()) as ScenarioShockResult;
      if (res.ok && json.updatedAssumptions) {
        setWhatIfResult(json);
        setAssumptions((prev) => ({ ...(prev ?? assumptions), ...json.updatedAssumptions }));
      }
    } finally {
      setAiBusy(null);
    }
  };

  const handleRunInvestmentCommittee = async () => {
    if (!data) return;
    setActiveTab("committee");
    setAiBusy("committee");
    setIcStreamSteps([]);

    try {
      const res = await fetch("/api/v1/ai/committee", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          symbol: data.snapshot.symbol,
          assumptions: assumptions ?? undefined,
          stream: true,
          llm: llmConfig,
        }),
      });

      if (!res.body) throw new Error("Streaming unavailable");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const rawEv of events) {
          const lines = rawEv.split("\n");
          const evLine = lines.find((l) => l.startsWith("event:"));
          const dataLine = lines.find((l) => l.startsWith("data:"));
          if (!evLine || !dataLine) continue;

          const evType = evLine.replace("event:", "").trim();
          const payload = JSON.parse(dataLine.replace("data:", "").trim());

          if (evType === "step") {
            setIcStreamSteps((prev) => [
              ...prev,
              { phase: payload.phase, detail: payload.detail, ts: new Date().toLocaleTimeString() },
            ]);
          } else if (evType === "complete") {
            setIcReport(payload as InvestmentCommitteeReport);
          }
        }
      }
    } catch {
      const res = await fetch("/api/v1/ai/committee", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: data.snapshot.symbol,
          assumptions: assumptions ?? undefined,
          stream: false,
          llm: llmConfig,
        }),
      });
      if (res.ok) {
        setIcReport((await res.json()) as InvestmentCommitteeReport);
      }
    } finally {
      setAiBusy(null);
    }
  };

  const handleToggleWatchlist = (symStr: string) => {
    const upper = symStr.toUpperCase();
    const next = watchlist.includes(upper) ? watchlist.filter((x) => x !== upper) : [upper, ...watchlist].slice(0, 20);
    setWatchlist(next);
    try {
      localStorage.setItem("finsight_watchlist", JSON.stringify(next));
    } catch {
      // Ignore
    }
    fetch("/api/v1/watchlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols: next }),
    }).catch(() => {});
  };

  const snap = data?.snapshot;
  const sym = snap ? currencySymbol(snap.tradingCurrency) : "$";
  const val = liveValuationBundle.valuation;
  const mc = liveValuationBundle.monteCarlo;
  const sens = liveValuationBundle.sensitivity;
  const exitSens = liveValuationBundle.exitSensitivity;

  const fmtMoney = useCallback(
    (amount: number | null | undefined, nativeCur?: string) =>
      formatInstitutionalMoney(amount, {
        mode: unitMode,
        nativeCurrency: nativeCur ?? snap?.reportingCurrency ?? "USD",
      }),
    [unitMode, snap?.reportingCurrency]
  );

  const cycleUnitMode = () => {
    setUnitMode((prev) =>
      prev === "AUTO" ? "USD_M_B" : prev === "USD_M_B" ? "INR_CR_LAKH" : "AUTO"
    );
  };

  const unitBadgeText =
    unitMode === "AUTO"
      ? snap?.reportingCurrency === "INR"
        ? "Auto (₹ Cr)"
        : `Auto (${sym}M/B)`
      : unitMode === "USD_M_B"
        ? "$M / $B"
        : "₹ Cr / L";

  const overviewSplineData = useMemo(() => {
    if (!data) return [];
    const stmts =
      useCalendarizedStatements && data.calendarizedAnnuals?.length
        ? data.calendarizedAnnuals
        : data.snapshot.annualStatements;
    if (chartMode === "fundamentals" && stmts.length > 0) {
      return stmts.map((st) => ({
        label: st.periodEnd.slice(0, 4),
        primary: st.items.totalRevenue ?? st.items.netInterestIncome ?? 0,
        secondary: st.items.netIncome ?? st.items.freeCashFlow ?? 0,
      }));
    }
    const bars = data.enrichedHistory;
    const step = Math.max(1, Math.floor(bars.length / 45));
    return bars
      .filter((_, idx) => idx % step === 0 || idx === bars.length - 1)
      .map((b) => ({
        label: b.date.slice(5),
        primary: b.close,
        secondary: b.vwap20 ?? b.sma50,
      }));
  }, [data, chartMode, useCalendarizedStatements]);

  const displayedStatements = useMemo(() => {
    if (!data) return [];
    const list =
      useCalendarizedStatements && data.calendarizedAnnuals?.length
        ? data.calendarizedAnnuals
        : data.snapshot.annualStatements;
    return [...list].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).slice(-4);
  }, [data, useCalendarizedStatements]);

  const filteredEvents = useMemo(() => {
    const all = sentiment?.items ?? [];
    if (eventFilter === "CATALYST") return all.filter((i) => i.eventCategory === "Catalyst");
    if (eventFilter === "RED_FLAG") return all.filter((i) => i.eventCategory === "Red-Flag Risk");
    if (eventFilter === "REGULATORY") return all.filter((i) => i.isRegulatory);
    return all;
  }, [sentiment, eventFilter]);

  const redFlagCount =
    (data?.forensics.accrualQuality.redFlags.length ?? 0) +
    (sentiment?.redFlagCount ?? 0);

  return (
    <div className="min-h-screen bg-[#090c0f] p-2 sm:p-4 md:p-5 flex flex-col gap-3">
      {/* ═══════════════════ SOFT-MINT ROUNDED BENTO WORKSPACE ═══════════════════ */}
      <div className="flex-1 bg-gradient-to-br from-[#e2f5e6] via-[#dff2e3] to-[#d5ecd9] rounded-[30px] p-4 sm:p-6 shadow-2xl flex flex-col gap-5">
        {/* ─── Top Header Row ─── */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#101318] text-white flex items-center justify-center font-black text-xl tracking-tighter shadow-md">
              F
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-lg tracking-tight text-slate-900">FinSight</span>
                {snap && (
                  <button
                    onClick={() => setSearchOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/85 hover:bg-white text-xs font-bold text-slate-800 shadow-xs transition-all"
                  >
                    <span>{snap.symbol}</span>
                    <span className="text-[10px] font-medium text-slate-400">{snap.exchange}</span>
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-600 hidden sm:block">
                {snap ? `${snap.name} · ${snap.sector ?? "Global Equities"}` : "Universal Equity Valuation & AI IC"}
              </p>
            </div>
          </div>

          <nav className="order-3 xl:order-2 w-full xl:w-auto overflow-x-auto">
            <div className="inline-flex items-center gap-1 bg-[#5f9ea2] p-1.5 rounded-full shadow-inner min-w-max">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                      active
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-white/90 hover:text-white hover:bg-white/15"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="order-2 xl:order-3 flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-full bg-white/85 hover:bg-white text-slate-700 text-xs font-medium shadow-xs transition-all"
              title="Search 60,000+ Global Stocks (Cmd+K)"
            >
              <Search className="w-3.5 h-3.5 text-slate-600" />
              <span className="hidden md:inline text-slate-500">Search…</span>
              <kbd className="hidden md:inline text-[10px] font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-500">
                ⌘K
              </kbd>
            </button>

            <button
              onClick={cycleUnitMode}
              className="px-3 py-2 rounded-full bg-white/85 hover:bg-white text-xs font-extrabold text-slate-800 shadow-xs tabular-nums"
              title="Toggle Unit System: Auto ↔ USD ($M/$B) ↔ India (₹ Crores/Lakhs)"
            >
              {unitBadgeText}
            </button>

            <button
              onClick={handleDownloadWallStreetXlsx}
              disabled={!data || xlsxDownloading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors"
              title="Download 5-Sheet Live-Formula Wall Street .xlsx Model (Blue/Black/Green)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{xlsxDownloading ? "Building…" : ".xlsx"}</span>
            </button>

            <button
              onClick={() => setPeriod(period === "1y" ? "2y" : period === "2y" ? "5y" : "1y")}
              className="px-2.5 py-2 rounded-full bg-white/80 hover:bg-white text-xs font-bold text-slate-700 shadow-xs tabular-nums"
              title="Cycle Price History Window"
            >
              {period.toUpperCase()}
            </button>

            <button
              onClick={() => setHealthOpen(true)}
              className="relative p-2 rounded-full bg-white/80 hover:bg-white text-slate-700 shadow-xs"
              title="Forensic & Red-Flag Risk Alerts"
            >
              <Bell className="w-4 h-4" />
              {redFlagCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {redFlagCount}
                </span>
              )}
            </button>

            <button
              onClick={() => {
                setSettingsTab("api");
                setSettingsOpen(true);
              }}
              className="p-2 rounded-full bg-white/80 hover:bg-white text-slate-700 shadow-xs"
              title="OpenAPI 3.1 & MCP Server Docs"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <button
              onClick={() => {
                setSettingsTab("ai");
                setSettingsOpen(true);
              }}
              className="flex items-center gap-1.5 pl-1.5 pr-3 py-1 rounded-full bg-[#101318] text-white text-xs font-semibold shadow-sm hover:bg-slate-800"
              title="Configure AI Analyst Provider"
            >
              <span className="w-6 h-6 rounded-full bg-[#5f9ea2] flex items-center justify-center text-[11px] font-bold">
                AI
              </span>
              <span className="hidden sm:inline capitalize">{llmConfig.provider ?? "offline"}</span>
            </button>
          </div>
        </header>

        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-3xl p-4 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              onClick={() => setSearchOpen(true)}
              className="px-3 py-1.5 rounded-full bg-rose-600 text-white font-semibold"
            >
              Pick Another Stock
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 animate-pulse">
            <div className="lg:col-span-3 space-y-5">
              <div className="h-36 bg-white/70 rounded-3xl" />
              <div className="h-44 bg-[#101318]/80 rounded-3xl" />
              <div className="h-64 bg-white/70 rounded-3xl" />
            </div>
            <div className="lg:col-span-6 space-y-5">
              <div className="h-80 bg-white/70 rounded-3xl" />
              <div className="h-64 bg-white/70 rounded-3xl" />
            </div>
            <div className="lg:col-span-3 space-y-5">
              <div className="h-36 bg-[#101318]/80 rounded-3xl" />
              <div className="h-52 bg-white/70 rounded-3xl" />
              <div className="h-56 bg-white/70 rounded-3xl" />
            </div>
          </div>
        ) : data && snap ? (
          <>
            {/* ═══════════════════ TAB 1: FINOVA BENTO DASHBOARD ═══════════════════ */}
            {activeTab === "dashboard" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-3 space-y-5">
                  <div className="bg-white rounded-3xl p-5 shadow-[0_6px_24px_rgba(15,23,42,0.04)]">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                          <span>Market Price ({snap.tradingCurrency})</span>
                          {loading && <RefreshCw className="w-3 h-3 animate-spin text-[#5f9ea2]" />}
                        </div>
                        <div className="text-3xl font-extrabold text-slate-900 tabular-nums mt-1.5 tracking-tight">
                          {sym}
                          {snap.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                      <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <Building2 className="w-6 h-6" />
                      </div>
                    </div>

                    <div className="flex items-center justify-between mt-3 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-bold tabular-nums ${
                          snap.changePercent >= 0 ? "text-emerald-600" : "text-rose-600"
                        }`}
                      >
                        {snap.changePercent >= 0 ? "↑" : "↓"} {snap.changePercent >= 0 ? "+" : ""}
                        {snap.changePercent.toFixed(2)}%
                        <span className="text-slate-400 font-normal">today</span>
                      </span>
                      <span className="text-slate-500 tabular-nums">
                        MCap <strong className="text-slate-800">{fmtMoney(snap.marketCapTrading, snap.tradingCurrency)}</strong>
                      </span>
                    </div>

                    {snap.reportingCurrency !== snap.tradingCurrency && (
                      <div className="mt-2.5 px-2.5 py-1 rounded-xl bg-amber-50 text-amber-900 text-[11px] font-medium tabular-nums">
                        Statements in {snap.reportingCurrency} · FX {snap.fxRateReportingToTrading.toFixed(4)} · ADR{" "}
                        {snap.adrRatio}:1
                      </div>
                    )}
                  </div>

                  {/* Matte Obsidian Intrinsic Fair Value Card */}
                  <div className="bg-[#101318] text-white rounded-3xl p-5 shadow-lg relative overflow-hidden">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                        Intrinsic Fair Value
                        <Zap className="w-3.5 h-3.5 text-emerald-400" />
                      </span>
                      <div className="flex items-center">
                        <span className="w-5 h-5 rounded-full bg-emerald-500/90 inline-block" />
                        <span className="w-5 h-5 rounded-full bg-amber-400/90 -ml-2 inline-block" />
                      </div>
                    </div>

                    {val ? (
                      <>
                        <div className="mt-4 flex items-baseline justify-between gap-2">
                          <div className="text-2xl font-extrabold tabular-nums tracking-tight">
                            {sym}
                            {val.intrinsicValuePerShare.toLocaleString("en-US", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </div>
                          <span
                            className={`text-xs font-bold px-2.5 py-0.5 rounded-full tabular-nums ${
                              val.upside > 0.15
                                ? "bg-emerald-500/20 text-emerald-300"
                                : val.upside < -0.15
                                  ? "bg-rose-500/20 text-rose-300"
                                  : "bg-slate-700 text-slate-200"
                            }`}
                          >
                            {val.upside >= 0 ? "+" : ""}
                            {(val.upside * 100).toFixed(1)}% · {val.verdict}
                          </span>
                        </div>
                        <div className="mt-2 text-[11px] text-slate-400 tabular-nums">
                          {val.modelLabel} · WACC {(val.wacc * 100).toFixed(1)}% · β {val.assumptions.beta.toFixed(2)}
                        </div>
                      </>
                    ) : (
                      <div className="mt-4 text-xs text-slate-400">
                        {liveValuationBundle.valError ?? "Adjust assumptions in Valuation lab"}
                      </div>
                    )}

                    <div className="mt-5 pt-3 border-t border-white/10 flex items-center justify-between text-xs">
                      <span className="text-slate-400 tabular-nums">
                        {val?.dualTerminal?.impliedExitMultipleFromPerpetuity != null
                          ? `Implied Exit: ${val.dualTerminal.impliedExitMultipleFromPerpetuity.toFixed(1)}x EBITDA`
                          : `F-Score ${data.forensics.piotroski.score}/9`}
                      </span>
                      <button
                        onClick={() => setActiveTab("valuation")}
                        className="inline-flex items-center gap-1.5 font-semibold text-white hover:text-emerald-300 transition-colors"
                      >
                        Inspect model
                        <span className="w-5 h-5 rounded-full border border-white/25 flex items-center justify-center">
                          <ArrowRight className="w-3 h-3" />
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Watchlist & Sector Peers */}
                  <div className="bg-white rounded-3xl p-5 shadow-[0_6px_24px_rgba(15,23,42,0.04)]">
                    <div className="flex items-center justify-between mb-3.5">
                      <h3 className="text-sm font-bold text-slate-900">Watchlist & Peers</h3>
                      <button
                        onClick={() => setSearchOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      {data.peers.slice(0, 5).map((peer, idx) => (
                        <button
                          key={peer.symbol}
                          onClick={() => setSymbol(peer.symbol)}
                          className="w-full flex items-center justify-between gap-2 p-2 -mx-2 rounded-2xl hover:bg-slate-50 transition-colors text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-2xl flex items-center justify-center font-bold text-xs shrink-0 ${
                                SQUIRCLE_PALETTES[idx % SQUIRCLE_PALETTES.length]
                              }`}
                            >
                              {peer.symbol.slice(0, 2)}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">{peer.name}</div>
                              <div className="text-[11px] text-slate-400 tabular-nums">
                                {peer.symbol} · {peer.exchange}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <div className="text-xs font-bold text-slate-800">
                              {peer.peTtm ? `${peer.peTtm.toFixed(1)}x` : "—"}
                            </div>
                            {peer.intrinsicUpside != null && (
                              <div
                                className={`text-[10px] font-semibold ${
                                  peer.intrinsicUpside >= 0 ? "text-emerald-600" : "text-rose-500"
                                }`}
                              >
                                {peer.intrinsicUpside >= 0 ? "+" : ""}
                                {(peer.intrinsicUpside * 100).toFixed(0)}% IV
                              </div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>

                    <button
                      onClick={() => setActiveTab("screener")}
                      className="mt-4 pt-3 border-t border-slate-100 w-full flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-[#5f9ea2]"
                    >
                      <span>Explore global stock screener</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* ─── CENTER COLUMN (6 cols): Overview Spline + "Why Is It Moving?" Regulatory/Catalyst Feed ─── */}
                <div className="lg:col-span-6 space-y-5">
                  <div className="bg-white rounded-3xl p-5 sm:p-6 shadow-[0_6px_24px_rgba(15,23,42,0.04)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                      <h2 className="text-base font-extrabold text-slate-900">Overview</h2>
                      <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-full text-xs">
                        <button
                          onClick={() => setChartMode("price")}
                          className={`px-3 py-1 rounded-full font-semibold transition-all ${
                            chartMode === "price" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                          }`}
                        >
                          Price & 20D VWAP
                        </button>
                        <button
                          onClick={() => setChartMode("fundamentals")}
                          className={`px-3 py-1 rounded-full font-semibold transition-all ${
                            chartMode === "fundamentals" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                          }`}
                        >
                          Revenue & Profit
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                      <div className="rounded-2xl bg-slate-50/90 px-4 py-3">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                          <span className="w-2 h-2 rounded-full bg-emerald-600" />
                          <span>Revenue (TTM)</span>
                        </div>
                        <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
                          <span className="text-lg font-extrabold text-slate-900">
                            {fmtMoney(
                              snap.ttmStatement?.items.totalRevenue ?? snap.ttmStatement?.items.netInterestIncome
                            )}
                          </span>
                          {data.ratios.Growth["Revenue YoY"] != null && (
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                                data.ratios.Growth["Revenue YoY"] >= 0
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-rose-100 text-rose-700"
                              }`}
                            >
                              {data.ratios.Growth["Revenue YoY"] >= 0 ? "↑ " : "↓ "}
                              {(data.ratios.Growth["Revenue YoY"] * 100).toFixed(1)}%
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-slate-50/90 px-4 py-3">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                          <span className="w-2 h-2 rounded-full bg-blue-600" />
                          <span>Net Income · ROCE / ROIC</span>
                        </div>
                        <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
                          <span className="text-lg font-extrabold text-slate-900">
                            {fmtMoney(snap.ttmStatement?.items.netIncome)}
                          </span>
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">
                            {data.ratios.Profitability.ROCE != null
                              ? `ROCE ${(data.ratios.Profitability.ROCE * 100).toFixed(1)}%`
                              : data.ratios.Profitability.ROIC != null
                                ? `ROIC ${(data.ratios.Profitability.ROIC * 100).toFixed(1)}%`
                                : `P/E ${formatRatioValue("P/E (TTM)", data.ratios.Valuation["P/E (TTM)"])}`}
                          </span>
                        </div>
                      </div>
                    </div>

                    <DualSplineOverviewChart
                      data={overviewSplineData}
                      primaryLabel={chartMode === "price" ? "Close" : "Revenue"}
                      secondaryLabel={chartMode === "price" ? "20D VWAP" : "Net Income"}
                      currencySym={chartMode === "price" ? sym : currencySymbol(snap.reportingCurrency)}
                      isBigMoney={chartMode === "fundamentals"}
                    />
                  </div>

                  {/* Card C2: "Why Is It Moving?" Brief + SEC 8-K / NSE Regulatory Catalyst vs Red-Flag Feed */}
                  <div className="bg-white rounded-3xl p-5 sm:p-6 shadow-[0_6px_24px_rgba(15,23,42,0.04)] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-extrabold text-slate-900">
                          Regulatory Filings, Catalysts & Red-Flag Risks
                        </h3>
                        <p className="text-xs text-slate-400">
                          {sentiment?.engine ?? "SEC Form 8-K + NSE/BSE Disclosures + News"}
                        </p>
                      </div>
                      <button
                        onClick={handleRunAiSentiment}
                        disabled={aiBusy === "sentiment"}
                        className="text-xs font-bold text-blue-600 hover:text-blue-700"
                      >
                        {aiBusy === "sentiment" ? "Scoring…" : "Refresh AI Catalyst Scan"}
                      </button>
                    </div>

                    {/* "Why Is It Moving?" Executive Brief Callout */}
                    {sentiment?.whyItIsMoving && (
                      <div className="p-3.5 rounded-2xl bg-[#dff2e3]/65 border border-emerald-200/70 text-xs text-slate-800 leading-relaxed">
                        <span className="inline-flex items-center gap-1 font-extrabold text-slate-900 mr-1.5">
                          <Zap className="w-3.5 h-3.5 text-emerald-700" /> Why Is It Moving:
                        </span>
                        {sentiment.whyItIsMoving}
                      </div>
                    )}

                    {/* Filter Pills: All · Catalysts · Red-Flag Risks · SEC 8-K / NSE Filings */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                      {(
                        [
                          ["ALL", `All (${sentiment?.items.length ?? 0})`],
                          ["CATALYST", `🟢 Catalysts (${sentiment?.catalystCount ?? 0})`],
                          ["RED_FLAG", `🔴 Red-Flag Risks (${sentiment?.redFlagCount ?? 0})`],
                          ["REGULATORY", `🏛️ 8-K / NSE (${sentiment?.regulatoryCount ?? 0})`],
                        ] as const
                      ).map(([mode, lbl]) => (
                        <button
                          key={mode}
                          onClick={() => setEventFilter(mode)}
                          className={`px-3 py-1 rounded-full transition-colors ${
                            eventFilter === mode
                              ? "bg-[#101318] text-white"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2.5">
                      {filteredEvents.slice(0, 6).map((item) => {
                        const isCat = item.eventCategory === "Catalyst";
                        const isRisk = item.eventCategory === "Red-Flag Risk";
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-50 last:border-0"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                                  isCat
                                    ? "bg-emerald-100 text-emerald-700"
                                    : isRisk
                                      ? "bg-rose-100 text-rose-700"
                                      : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {isCat ? (
                                  <TrendingUp className="w-4 h-4" />
                                ) : isRisk ? (
                                  <ShieldAlert className="w-4 h-4" />
                                ) : (
                                  <Activity className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                                      isCat
                                        ? "bg-emerald-100 text-emerald-800"
                                        : isRisk
                                          ? "bg-rose-100 text-rose-800"
                                          : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {item.eventCategory}
                                  </span>
                                  {item.isRegulatory && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#101318] text-white">
                                      FILING
                                    </span>
                                  )}
                                </div>
                                {item.url ? (
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-xs font-bold text-slate-900 hover:text-[#5f9ea2] line-clamp-1 mt-0.5 block"
                                  >
                                    {item.title}
                                  </a>
                                ) : (
                                  <div className="text-xs font-bold text-slate-900 line-clamp-1 mt-0.5">
                                    {item.title}
                                  </div>
                                )}
                                <div className="text-[11px] text-slate-400 truncate">
                                  {item.publisher} · {item.publishedAt ? item.publishedAt.slice(0, 10) : "Recent"} ·{" "}
                                  {item.materiality} materiality
                                </div>
                              </div>
                            </div>
                            <div
                              className={`text-xs font-extrabold tabular-nums shrink-0 ${
                                isCat ? "text-emerald-600" : isRisk ? "text-rose-600" : "text-slate-500"
                              }`}
                            >
                              {item.score >= 0 ? "+" : ""}
                              {item.score.toFixed(2)}
                            </div>
                          </div>
                        );
                      })}
                      {filteredEvents.length === 0 && (
                        <div className="text-xs text-slate-400 py-4 text-center">
                          No events match this filter for {snap.symbol}.
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* ─── RIGHT COLUMN (3 cols) ─── */}
                <div className="lg:col-span-3 space-y-5">
                  <div className="bg-[#101318] text-white rounded-3xl p-5 shadow-lg">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-sm font-bold">Quick Actions</span>
                      <button
                        onClick={handleDownloadWallStreetXlsx}
                        disabled={xlsxDownloading}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#5f9ea2] text-white text-[11px] font-bold hover:bg-[#528e92]"
                        title="Download Live-Formula Excel Model"
                      >
                        <Download className="w-3 h-3" /> .xlsx
                      </button>
                    </div>

                    <div className="grid grid-cols-4 gap-2.5 text-center">
                      <button
                        onClick={handleRunInvestmentCommittee}
                        className="group flex flex-col items-center gap-1.5 p-2 rounded-2xl bg-white/5 hover:bg-white/10 transition-all"
                      >
                        <div className="w-10 h-10 rounded-2xl bg-emerald-400/20 text-emerald-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Bot className="w-5 h-5" />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-300">IC Debate</span>
                      </button>

                      <button
                        onClick={handleAiSuggestAssumptions}
                        className="group flex flex-col items-center gap-1.5 p-2 rounded-2xl bg-white/5 hover:bg-white/10 transition-all"
                      >
                        <div className="w-10 h-10 rounded-2xl bg-sky-400/20 text-sky-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Sparkles className="w-5 h-5" />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-300">AI DCF</span>
                      </button>

                      <button
                        onClick={() => setActiveTab("valuation")}
                        className="group flex flex-col items-center gap-1.5 p-2 rounded-2xl bg-white/5 hover:bg-white/10 transition-all"
                      >
                        <div className="w-10 h-10 rounded-2xl bg-amber-400/20 text-amber-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Wand2 className="w-5 h-5" />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-300">What-If</span>
                      </button>

                      <button
                        onClick={() => setActiveTab("ratios")}
                        className="group flex flex-col items-center gap-1.5 p-2 rounded-2xl bg-white/5 hover:bg-white/10 transition-all"
                      >
                        <div className="w-10 h-10 rounded-2xl bg-violet-400/20 text-violet-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                          <FileSearch className="w-5 h-5" />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-300">Audit 10-K</span>
                      </button>
                    </div>
                  </div>

                  <div className="bg-white rounded-3xl p-5 shadow-[0_6px_24px_rgba(15,23,42,0.04)]">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-sm font-bold text-slate-900">Valuation Breakdown</h3>
                      <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                        {unitBadgeText}
                      </span>
                    </div>

                    {val ? (
                      <ValuationDonutRing
                        centerTop={fmtMoney(val.enterpriseValueReporting)}
                        centerBottom={val.modelType === "excess_return" ? "Intrinsic Eq" : "Enterprise Val"}
                        segments={[
                          {
                            label: val.modelType === "excess_return" ? "PV Excess ROE" : "Explicit FCF",
                            value: Math.max(0, val.pvExplicitCashFlowsReporting),
                            color: "#22c55e",
                          },
                          {
                            label: "Terminal Value",
                            value: Math.max(0, val.pvTerminalReporting),
                            color: "#3b82f6",
                          },
                          {
                            label: "Cash Cushion",
                            value: Math.max(0, data.baseline.cashReporting),
                            color: "#eab308",
                          },
                          {
                            label: "Debt & Leases",
                            value: Math.max(
                              0,
                              val.equityBridge?.totalDebtInclLeasesReporting ?? data.baseline.debtReporting
                            ),
                            color: "#8b5cf6",
                          },
                        ]}
                      />
                    ) : (
                      <div className="text-xs text-slate-400 py-8 text-center">Valuation model pending inputs</div>
                    )}
                  </div>

                  <div className="bg-white rounded-3xl p-5 shadow-[0_6px_24px_rgba(15,23,42,0.04)]">
                    <div className="flex items-center justify-between mb-3.5">
                      <h3 className="text-sm font-bold text-slate-900">Technical & Forensic Pulse</h3>
                      <button
                        onClick={() => setActiveTab("technicals")}
                        className="text-xs font-bold text-blue-600 hover:underline"
                      >
                        Sub-Scores
                      </button>
                    </div>

                    <div className="space-y-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600 font-medium">Piotroski F-Score</span>
                        <span className="font-extrabold text-emerald-600 tabular-nums">
                          {data.forensics.piotroski.score}/9
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600 font-medium">Cash Conversion Cycle</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {formatRatioValue("Cash Conversion Cycle", data.ratios["Efficiency & DuPont"]["Cash Conversion Cycle"])}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600 font-medium">Trend Sub-Score (VWAP/EMA)</span>
                        <span
                          className={`font-bold ${
                            data.technicals.subScores.trend.label === "Bullish"
                              ? "text-emerald-600"
                              : data.technicals.subScores.trend.label === "Bearish"
                                ? "text-rose-600"
                                : "text-slate-600"
                          }`}
                        >
                          {data.technicals.subScores.trend.label} ({data.technicals.subScores.trend.score >= 0 ? "+" : ""}
                          {data.technicals.subScores.trend.score.toFixed(2)})
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600 font-medium">Momentum Sub-Score (RSI/MACD)</span>
                        <span
                          className={`font-bold ${
                            data.technicals.subScores.momentum.label === "Bullish"
                              ? "text-emerald-600"
                              : data.technicals.subScores.momentum.label === "Bearish"
                                ? "text-rose-600"
                                : "text-slate-600"
                          }`}
                        >
                          {data.technicals.subScores.momentum.label} (
                          {data.technicals.subScores.momentum.score >= 0 ? "+" : ""}
                          {data.technicals.subScores.momentum.score.toFixed(2)})
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ═══════════════════ TAB 2: BULGE-BRACKET 0ms VALUATION LAB ═══════════════════ */}
            {activeTab === "valuation" && assumptions && (
              <div className="space-y-5">
                {/* Top IB Control Strip */}
                <div className="bg-white rounded-3xl p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-extrabold text-slate-900 mr-1">IB Controls:</span>

                    <button
                      onClick={() =>
                        setAssumptions({
                          ...assumptions,
                          years: assumptions.years === 5 ? 7 : assumptions.years === 7 ? 10 : 5,
                        })
                      }
                      className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 font-bold text-slate-800 tabular-nums"
                    >
                      Horizon: {assumptions.years}Y
                    </button>

                    <button
                      onClick={() =>
                        setAssumptions({ ...assumptions, useDriverSchedule: !assumptions.useDriverSchedule })
                      }
                      className={`px-3 py-1.5 rounded-full font-semibold transition-colors ${
                        assumptions.useDriverSchedule
                          ? "bg-[#101318] text-emerald-300"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      Bottom-Up DSO/DIO/DPO: {assumptions.useDriverSchedule ? "ON" : "OFF"}
                    </button>

                    <button
                      onClick={() =>
                        setAssumptions({
                          ...assumptions,
                          accountingBasis:
                            assumptions.accountingBasis === "ASC842_CASH_RENT"
                              ? "LEASE_CAPITALIZED"
                              : "ASC842_CASH_RENT",
                        })
                      }
                      className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700"
                    >
                      Leases:{" "}
                      {assumptions.accountingBasis === "ASC842_CASH_RENT"
                        ? "ASC 842 Cash-Rent"
                        : "Ind AS 116 / Lease-Cap"}
                    </button>

                    <button
                      onClick={() => setAssumptions({ ...assumptions, capitalizeRd: !assumptions.capitalizeRd })}
                      className={`px-3 py-1.5 rounded-full font-semibold transition-colors ${
                        assumptions.capitalizeRd
                          ? "bg-[#101318] text-sky-300"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      R&D Cap ({assumptions.rdAmortizationYears ?? 4}Y): {assumptions.capitalizeRd ? "ON" : "OFF"}
                    </button>

                    <button
                      onClick={() =>
                        setAssumptions({
                          ...assumptions,
                          useBottomUpHamadaBeta: !assumptions.useBottomUpHamadaBeta,
                        })
                      }
                      className={`px-3 py-1.5 rounded-full font-semibold transition-colors ${
                        assumptions.useBottomUpHamadaBeta
                          ? "bg-[#101318] text-amber-300"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      Hamada Peer β ({val?.hamada?.releveredBeta.toFixed(2) ?? "—"}):{" "}
                      {assumptions.useBottomUpHamadaBeta ? "ON" : "OFF"}
                    </button>

                    <button
                      onClick={() => setAssumptions({ ...assumptions, useStubPeriod: !assumptions.useStubPeriod })}
                      className={`px-3 py-1.5 rounded-full font-semibold transition-colors ${
                        assumptions.useStubPeriod
                          ? "bg-[#101318] text-violet-300"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      Stub Period (α={val?.stubFraction.toFixed(2) ?? "1.00"}):{" "}
                      {assumptions.useStubPeriod ? "ON" : "OFF"}
                    </button>
                  </div>

                  <button
                    onClick={handleDownloadWallStreetXlsx}
                    disabled={xlsxDownloading}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    {xlsxDownloading ? "Generating Workbook…" : "Export Wall Street .xlsx (Live Formulas)"}
                  </button>
                </div>

                {/* RAG-Cited AI Driver Proposal Drawer (Per-Driver 1-Click Override + Apply All) */}
                {aiDriverBundle && (
                  <div className="bg-[#101318] text-white rounded-3xl p-5 shadow-xl space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                          RAG-Cited AI Driver Proposals ({aiDriverBundle.engine})
                        </span>
                        <h3 className="text-sm font-extrabold mt-0.5">
                          Inspect 10-K / Concall Rationales & Override Individual Drivers
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setAssumptions(aiDriverBundle.assumptions)}
                          className="px-4 py-1.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold"
                        >
                          Apply All Drivers
                        </button>
                        <button
                          onClick={() => setAiDriverBundle(null)}
                          className="p-1.5 rounded-full hover:bg-white/10 text-slate-400"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
                      {aiDriverBundle.driverProposals.map((item) => {
                        const liveVal = (assumptions[item.field] as number | undefined) ?? item.currentValue;
                        const isApplied = Math.abs(liveVal - item.proposedValue) < 1e-4;
                        return (
                          <div
                            key={item.field}
                            className="p-3.5 rounded-2xl bg-white/5 border border-white/10 flex flex-col justify-between gap-2.5"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-200">{item.label}</span>
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                                  {item.citationIds.join(", ")}
                                </span>
                              </div>
                              <div className="mt-1.5 flex items-baseline gap-2 tabular-nums">
                                <span className="text-slate-400 line-through text-[11px]">
                                  {formatProposalVal(item, item.currentValue)}
                                </span>
                                <span className="text-base font-extrabold text-white">
                                  → {formatProposalVal(item, item.proposedValue)}
                                </span>
                              </div>
                              <p className="mt-1.5 text-[11px] text-slate-300 leading-relaxed">{item.rationale}</p>
                            </div>
                            <button
                              onClick={() => applySingleProposedDriver(item)}
                              className={`w-full py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 transition-colors ${
                                isApplied
                                  ? "bg-emerald-500/25 text-emerald-300"
                                  : "bg-white/10 hover:bg-white/20 text-white"
                              }`}
                            >
                              {isApplied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" /> Applied
                                </>
                              ) : (
                                "Apply This Driver"
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left Sliders Card (4 cols) */}
                  <div className="lg:col-span-4 bg-white rounded-3xl p-5 shadow-[0_6px_24px_rgba(15,23,42,0.04)] space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-extrabold text-slate-900">Drivers & Terminal</h2>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={handleAiSuggestAssumptions}
                          disabled={aiBusy === "dcf"}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#101318] text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                          {aiBusy === "dcf" ? "Retrieving RAG…" : "AI Suggest"}
                        </button>
                        <button
                          onClick={() => {
                            setAssumptions(data.defaultAssumptions);
                            setWhatIfResult(null);
                            setAiDriverBundle(null);
                          }}
                          className="px-2.5 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700"
                        >
                          Reset
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Methodology (Auto: {MODEL_LABELS[data.baseline.recommendedModel]})
                      </label>
                      <select
                        value={assumptions.modelType ?? data.baseline.recommendedModel}
                        onChange={(e) => {
                          const nextModel = e.target.value as ValuationModelType;
                          setAssumptions(buildHeuristicAssumptions(data.baseline, nextModel));
                        }}
                        className="w-full rounded-2xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-900 bg-slate-50"
                      >
                        {Object.entries(MODEL_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Terminal Value Method
                      </label>
                      <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-2xl text-[11px] font-semibold">
                        {(
                          [
                            ["PERPETUITY", "Gordon g∞"],
                            ["EXIT_MULTIPLE", "Exit Mult"],
                            ["BLEND_50_50", "50/50 Blend"],
                          ] as const
                        ).map(([mId, lbl]) => (
                          <button
                            key={mId}
                            onClick={() => setAssumptions({ ...assumptions, terminalMethod: mId })}
                            className={`py-1.5 rounded-xl transition-all ${
                              (assumptions.terminalMethod ?? "PERPETUITY") === mId
                                ? "bg-white text-slate-900 shadow-xs"
                                : "text-slate-500"
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {(
                        [
                          {
                            key: "growthStart" as const,
                            label: "Revenue Growth — Year 1",
                            min: -0.25,
                            max: 0.65,
                            step: 0.005,
                            isPct: true,
                          },
                          {
                            key: "growthEnd" as const,
                            label: `Revenue Growth — Year ${assumptions.years}`,
                            min: -0.05,
                            max: 0.22,
                            step: 0.005,
                            isPct: true,
                          },
                          assumptions.useDriverSchedule
                            ? {
                                key: "ebitdaMarginTarget" as const,
                                label: "Target Normalized EBITDA Margin",
                                min: 0.04,
                                max: 0.75,
                                step: 0.005,
                                isPct: true,
                              }
                            : {
                                key: "targetMargin" as const,
                                label:
                                  (assumptions.modelType ?? data.baseline.recommendedModel) === "excess_return"
                                    ? "Target Sustainable ROE"
                                    : "Target FCFF Margin",
                                min: -0.1,
                                max: 0.62,
                                step: 0.005,
                                isPct: true,
                              },
                          {
                            key: "riskFreeRate" as const,
                            label: `Clean Risk-Free Rate (${snap.reportingCurrency})`,
                            min: 0.005,
                            max: 0.16,
                            step: 0.001,
                            isPct: true,
                          },
                          {
                            key: "equityRiskPremium" as const,
                            label: "Country Equity Risk Premium",
                            min: 0.025,
                            max: 0.14,
                            step: 0.001,
                            isPct: true,
                          },
                          {
                            key: "beta" as const,
                            label: assumptions.useBottomUpHamadaBeta ? "Beta (Overridden by Hamada)" : "Equity Beta",
                            min: 0.3,
                            max: 3.0,
                            step: 0.05,
                            isPct: false,
                          },
                          {
                            key: "terminalGrowth" as const,
                            label: "Perpetuity Terminal Growth (g∞)",
                            min: 0.0,
                            max: 0.055,
                            step: 0.001,
                            isPct: true,
                          },
                          {
                            key: "exitEvEbitdaMultiple" as const,
                            label: "Terminal Exit EV / EBITDA Multiple",
                            min: 4.0,
                            max: 35.0,
                            step: 0.5,
                            isPct: false,
                            isMult: true,
                          },
                        ] as const
                      ).map((f) => {
                        const rawVal = (assumptions[f.key] as number | undefined) ?? 0.15;
                        return (
                          <div key={f.key}>
                            <div className="flex justify-between text-xs mb-1">
                              <span className="font-medium text-slate-600">{f.label}</span>
                              <span className="font-bold text-slate-900 tabular-nums">
                                {f.isPct
                                  ? `${(rawVal * 100).toFixed(1)}%`
                                  : "isMult" in f && f.isMult
                                    ? `${rawVal.toFixed(1)}x`
                                    : rawVal.toFixed(2)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={f.min}
                              max={f.max}
                              step={f.step}
                              value={rawVal}
                              onChange={(e) =>
                                setAssumptions({
                                  ...assumptions,
                                  [f.key]: Number.parseFloat(e.target.value),
                                })
                              }
                              className="w-full finsight-slider"
                            />
                          </div>
                        );
                      })}
                    </div>

                    {assumptions.useDriverSchedule && (
                      <div className="pt-3 border-t border-slate-100 space-y-2.5">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#5f9ea2]">
                          CapEx & Working Capital Days (DSO / DIO / DPO)
                        </div>
                        <div className="grid grid-cols-2 gap-2.5 text-xs">
                          <label className="block">
                            <span className="text-slate-500">CapEx % Sales</span>
                            <input
                              type="number"
                              step="0.5"
                              value={((assumptions.capexPctOfRevenue ?? 0.045) * 100).toFixed(1)}
                              onChange={(e) =>
                                setAssumptions({
                                  ...assumptions,
                                  capexPctOfRevenue: Math.max(0, Number.parseFloat(e.target.value || "0") / 100),
                                })
                              }
                              className="mt-0.5 w-full rounded-xl border border-slate-200 bg-blue-50/40 px-2.5 py-1.5 font-bold text-blue-700 tabular-nums"
                            />
                          </label>
                          <label className="block">
                            <span className="text-slate-500">D&A % Sales</span>
                            <input
                              type="number"
                              step="0.5"
                              value={((assumptions.daPctOfRevenue ?? 0.035) * 100).toFixed(1)}
                              onChange={(e) =>
                                setAssumptions({
                                  ...assumptions,
                                  daPctOfRevenue: Math.max(0, Number.parseFloat(e.target.value || "0") / 100),
                                })
                              }
                              className="mt-0.5 w-full rounded-xl border border-slate-200 bg-blue-50/40 px-2.5 py-1.5 font-bold text-blue-700 tabular-nums"
                            />
                          </label>
                          <label className="block">
                            <span className="text-slate-500">DSO (AR Days)</span>
                            <input
                              type="number"
                              step="1"
                              value={(assumptions.dsoDays ?? data.baseline.wcBaseline.dso0).toFixed(0)}
                              onChange={(e) =>
                                setAssumptions({
                                  ...assumptions,
                                  dsoDays: Math.max(0, Number.parseFloat(e.target.value || "0")),
                                })
                              }
                              className="mt-0.5 w-full rounded-xl border border-slate-200 bg-blue-50/40 px-2.5 py-1.5 font-bold text-blue-700 tabular-nums"
                            />
                          </label>
                          <label className="block">
                            <span className="text-slate-500">DIO / DPO Days</span>
                            <div className="flex gap-1 mt-0.5">
                              <input
                                type="number"
                                step="1"
                                value={(assumptions.dioDays ?? data.baseline.wcBaseline.dio0).toFixed(0)}
                                onChange={(e) =>
                                  setAssumptions({
                                    ...assumptions,
                                    dioDays: Math.max(0, Number.parseFloat(e.target.value || "0")),
                                  })
                                }
                                className="w-1/2 rounded-xl border border-slate-200 bg-blue-50/40 px-2 py-1.5 font-bold text-blue-700 tabular-nums"
                                title="Days Inventory Outstanding (DIO)"
                              />
                              <input
                                type="number"
                                step="1"
                                value={(assumptions.dpoDays ?? data.baseline.wcBaseline.dpo0).toFixed(0)}
                                onChange={(e) =>
                                  setAssumptions({
                                    ...assumptions,
                                    dpoDays: Math.max(0, Number.parseFloat(e.target.value || "0")),
                                  })
                                }
                                className="w-1/2 rounded-xl border border-slate-200 bg-blue-50/40 px-2 py-1.5 font-bold text-blue-700 tabular-nums"
                                title="Days Payable Outstanding (DPO)"
                              />
                            </div>
                          </label>
                        </div>
                      </div>
                    )}

                    <label className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs cursor-pointer">
                      <span className="font-semibold text-slate-700">
                        Expense SBC ({(data.baseline.sbcToRevenue * 100).toFixed(1)}% rev)
                      </span>
                      <input
                        type="checkbox"
                        checked={assumptions.subtractSbc}
                        onChange={(e) => setAssumptions({ ...assumptions, subtractSbc: e.target.checked })}
                        className="rounded accent-[#101318] w-4 h-4"
                      />
                    </label>
                  </div>

                  {/* Right Valuation Results, EV->Equity TSM Bridge, Dual Heatmaps & Inline-Editable 5-10Y Schedule (8 cols) */}
                  <div className="lg:col-span-8 space-y-5">
                    <div className="bg-[#101318] text-white rounded-3xl p-4 sm:p-5 shadow-lg">
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-300 shrink-0">
                          <Wand2 className="w-4 h-4" />
                          <span>What-If Shock:</span>
                        </div>
                        <input
                          value={whatIfPrompt}
                          onChange={(e) => setWhatIfPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleApplyWhatIf();
                          }}
                          placeholder="e.g. What if tariffs cut margin 300bps and 10Y yields jump +75bps?"
                          className="flex-1 bg-white/10 rounded-full px-4 py-2 text-xs text-white placeholder:text-slate-400 outline-none focus:bg-white/15"
                        />
                        <button
                          onClick={() => handleApplyWhatIf()}
                          disabled={aiBusy === "whatif"}
                          className="px-4 py-2 rounded-full bg-[#5f9ea2] hover:bg-[#528e92] text-xs font-bold text-white shrink-0"
                        >
                          {aiBusy === "whatif" ? "Simulating…" : "Apply Shock"}
                        </button>
                      </div>
                      {whatIfResult && (
                        <div className="mt-3 pt-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                          <span>{whatIfResult.explanation}</span>
                          <span
                            className={`font-bold tabular-nums ${
                              whatIfResult.fairValueDeltaPerShare >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            Delta: {whatIfResult.fairValueDeltaPerShare >= 0 ? "+" : ""}
                            {sym}
                            {whatIfResult.fairValueDeltaPerShare.toFixed(2)} (
                            {(whatIfResult.fairValueDeltaPct * 100).toFixed(1)}%)
                          </span>
                        </div>
                      )}
                    </div>

                    {val ? (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                          <div className="bg-white rounded-3xl p-4 shadow-xs">
                            <div className="text-[11px] text-slate-500 font-medium">Intrinsic / Diluted Share</div>
                            <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
                              {sym}
                              {val.intrinsicValuePerShare.toFixed(2)}
                            </div>
                            <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">{val.verdict}</div>
                          </div>

                          <div className="bg-white rounded-3xl p-4 shadow-xs">
                            <div className="text-[11px] text-slate-500 font-medium">Upside vs Spot</div>
                            <div
                              className={`text-xl font-extrabold tabular-nums mt-1 ${
                                val.upside >= 0 ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              {val.upside >= 0 ? "+" : ""}
                              {(val.upside * 100).toFixed(1)}%
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                              Spot {sym}
                              {snap.price.toFixed(2)}
                            </div>
                          </div>

                          <div className="bg-white rounded-3xl p-4 shadow-xs">
                            <div className="text-[11px] text-slate-500 font-medium">WACC / Active β</div>
                            <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
                              {(val.wacc * 100).toFixed(2)}%
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                              Ke {(val.costOfEquity * 100).toFixed(1)}% · β {val.assumptions.beta.toFixed(2)}
                            </div>
                          </div>

                          <div className="bg-white rounded-3xl p-4 shadow-xs">
                            <div className="text-[11px] text-slate-500 font-medium">Dual TV Cross-Check</div>
                            <div className="text-xl font-extrabold text-slate-900 tabular-nums mt-1">
                              {val.dualTerminal?.impliedExitMultipleFromPerpetuity != null
                                ? `${val.dualTerminal.impliedExitMultipleFromPerpetuity.toFixed(1)}x`
                                : val.reverseDcfImpliedGrowth != null
                                  ? `${(val.reverseDcfImpliedGrowth * 100).toFixed(1)}%`
                                  : "—"}
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                              {val.dualTerminal?.impliedPerpetualGrowthFromMultiple != null
                                ? `Mult implies g=${(val.dualTerminal.impliedPerpetualGrowthFromMultiple * 100).toFixed(1)}%`
                                : "Implied Exit EV/EBITDA"}
                            </div>
                          </div>
                        </div>

                        {val.equityBridge && val.tsmDilution && (
                          <div className="bg-white rounded-3xl p-5 shadow-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                              <h3 className="text-sm font-extrabold text-slate-900">
                                Institutional EV → Equity Bridge & Treasury Stock Method (TSM) Dilution
                              </h3>
                              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                                Dilution Overhang: +{(val.tsmDilution.dilutionPct * 100).toFixed(2)}% (ADR{" "}
                                {val.adrRatio}:1)
                              </span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs tabular-nums">
                              <div className="p-2.5 rounded-2xl bg-slate-50">
                                <div className="text-[10px] text-slate-400">Enterprise Val</div>
                                <div className="font-extrabold text-slate-900 mt-0.5">
                                  {fmtMoney(val.equityBridge.enterpriseValueReporting)}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-2xl bg-rose-50/60">
                                <div className="text-[10px] text-rose-600">− Debt & Leases</div>
                                <div className="font-bold text-rose-900 mt-0.5">
                                  {fmtMoney(val.equityBridge.totalDebtInclLeasesReporting)}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-2xl bg-rose-50/60">
                                <div className="text-[10px] text-rose-600">− Preferred</div>
                                <div className="font-bold text-rose-900 mt-0.5">
                                  {fmtMoney(val.equityBridge.preferredStockReporting)}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-2xl bg-rose-50/60">
                                <div className="text-[10px] text-rose-600">− Minority NCI</div>
                                <div className="font-bold text-rose-900 mt-0.5">
                                  {fmtMoney(val.equityBridge.minorityInterestReporting)}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-2xl bg-emerald-50/70">
                                <div className="text-[10px] text-emerald-700">+ Cash & Sec.</div>
                                <div className="font-bold text-emerald-900 mt-0.5">
                                  {fmtMoney(val.equityBridge.cashAndMarketableReporting)}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-2xl bg-[#dff2e3]/60">
                                <div className="text-[10px] text-slate-600">= Equity Val</div>
                                <div className="font-extrabold text-slate-900 mt-0.5">
                                  {fmtMoney(val.equityBridge.impliedEquityValueReporting)}
                                </div>
                              </div>
                              <div className="p-2.5 rounded-2xl bg-blue-50/60">
                                <div className="text-[10px] text-blue-700">÷ TSM Shares</div>
                                <div className="font-extrabold text-blue-900 mt-0.5">
                                  {(val.tsmDilution.dilutedTradedShares / 1e6).toFixed(1)}M
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                          {sens && (
                            <div className="bg-white rounded-3xl p-5 shadow-xs overflow-x-auto">
                              <h3 className="text-sm font-extrabold text-slate-900 mb-3">
                                Grid 1: WACC × Perpetuity Growth (g∞)
                              </h3>
                              <table className="w-full text-xs tabular-nums border-collapse">
                                <thead>
                                  <tr className="text-slate-400">
                                    <th className="text-left py-1 pr-2">WACC \ g</th>
                                    {sens.terminalGrowthValues.map((g, j) => (
                                      <th key={j} className="text-right py-1 px-1.5">
                                        {(g * 100).toFixed(1)}%
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {sens.waccValues.map((w, i) => (
                                    <tr key={i} className="border-t border-slate-100">
                                      <td className="py-1.5 pr-2 font-semibold text-slate-600">
                                        {(w * 100).toFixed(1)}%
                                      </td>
                                      {sens.matrix[i].map((cell, j) => {
                                        const isCenter = i === 2 && j === 2;
                                        const above = cell != null && cell > snap.price * 1.08;
                                        const below = cell != null && cell < snap.price * 0.92;
                                        return (
                                          <td
                                            key={j}
                                            className={`text-right py-1.5 px-1.5 rounded-lg font-semibold ${
                                              isCenter
                                                ? "ring-2 ring-slate-900 font-extrabold"
                                                : above
                                                  ? "bg-emerald-50 text-emerald-800"
                                                  : below
                                                    ? "bg-rose-50 text-rose-800"
                                                    : "text-slate-700"
                                            }`}
                                          >
                                            {cell != null ? `${sym}${cell.toFixed(0)}` : "—"}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {exitSens && val.modelType !== "excess_return" ? (
                            <div className="bg-white rounded-3xl p-5 shadow-xs overflow-x-auto">
                              <h3 className="text-sm font-extrabold text-slate-900 mb-3">
                                Grid 2: WACC × Exit EV/EBITDA Multiple
                              </h3>
                              <table className="w-full text-xs tabular-nums border-collapse">
                                <thead>
                                  <tr className="text-slate-400">
                                    <th className="text-left py-1 pr-2">WACC \ Mult</th>
                                    {exitSens.exitMultipleValues.map((m, j) => (
                                      <th key={j} className="text-right py-1 px-1.5">
                                        {m.toFixed(1)}x
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {exitSens.waccValues.map((w, i) => (
                                    <tr key={i} className="border-t border-slate-100">
                                      <td className="py-1.5 pr-2 font-semibold text-slate-600">
                                        {(w * 100).toFixed(1)}%
                                      </td>
                                      {exitSens.matrix[i].map((cell, j) => {
                                        const isCenter = i === 2 && j === 2;
                                        const above = cell != null && cell > snap.price * 1.08;
                                        const below = cell != null && cell < snap.price * 0.92;
                                        return (
                                          <td
                                            key={j}
                                            className={`text-right py-1.5 px-1.5 rounded-lg font-semibold ${
                                              isCenter
                                                ? "ring-2 ring-slate-900 font-extrabold"
                                                : above
                                                  ? "bg-emerald-50 text-emerald-800"
                                                  : below
                                                    ? "bg-rose-50 text-rose-800"
                                                    : "text-slate-700"
                                            }`}
                                          >
                                            {cell != null ? `${sym}${cell.toFixed(0)}` : "—"}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            mc && (
                              <div className="bg-white rounded-3xl p-5 shadow-xs">
                                <div className="flex items-center justify-between mb-2">
                                  <h3 className="text-sm font-extrabold text-slate-900">
                                    10,000-Path Monte Carlo Distribution
                                  </h3>
                                  <span className="text-xs font-bold text-emerald-700 bg-emerald-100 px-2.5 py-0.5 rounded-full tabular-nums">
                                    {(mc.probabilityAboveCurrentPrice * 100).toFixed(0)}% &gt; Spot
                                  </span>
                                </div>
                                <MonteCarloHistogramChart mc={mc} currentPrice={snap.price} currencySym={sym} />
                              </div>
                            )
                          )}
                        </div>

                        {/* Inline Blue-Editable 5–10Y Operating & Working-Capital Projection Table */}
                        <div className="bg-white rounded-3xl p-5 shadow-xs overflow-x-auto">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                            <div>
                              <h3 className="text-sm font-extrabold text-slate-900">
                                {val.projection.length}-Year Operating & Cash-Flow Schedule ({unitBadgeText})
                              </h3>
                              <p className="text-[11px] text-slate-400">
                                Edit any <span className="text-blue-700 font-bold">Blue Growth %</span> cell inline to
                                override that individual year in 0ms.
                              </p>
                            </div>
                            {mc && (
                              <span className="text-xs font-bold text-emerald-700 tabular-nums">
                                10k Monte Carlo Median P50: {sym}
                                {mc.p50.toFixed(2)} ({(mc.probabilityAboveCurrentPrice * 100).toFixed(0)}% &gt; Spot)
                              </span>
                            )}
                          </div>
                          <table className="w-full text-xs tabular-nums">
                            <thead>
                              <tr className="text-slate-400 border-b border-slate-100">
                                <th className="text-left py-2">Year</th>
                                <th className="text-right py-2">Growth %</th>
                                <th className="text-right py-2">
                                  {val.modelType === "excess_return" ? "Book Val" : "Revenue"}
                                </th>
                                {val.modelType !== "excess_return" && (
                                  <>
                                    <th className="text-right py-2">EBITDA</th>
                                    <th className="text-right py-2">NOPAT</th>
                                    <th className="text-right py-2">CapEx</th>
                                    <th className="text-right py-2">ΔNWC</th>
                                  </>
                                )}
                                <th className="text-right py-2">
                                  {val.modelType === "excess_return" ? "Excess ROE" : "FCFF"}
                                </th>
                                <th className="text-right py-2">PV</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-50">
                              {val.projection.map((row) => (
                                <tr key={row.year}>
                                  <td className="py-2 font-bold text-slate-700">Yr {row.year}</td>
                                  <td className="py-2 text-right">
                                    {val.modelType !== "excess_return" ? (
                                      <input
                                        type="number"
                                        step="0.5"
                                        value={(row.driverGrowth * 100).toFixed(1)}
                                        onChange={(e) => {
                                          const parsed = Number.parseFloat(e.target.value);
                                          if (Number.isFinite(parsed)) {
                                            updateYearDriverOverride(row.year, { revenueGrowth: parsed / 100 });
                                          }
                                        }}
                                        className="w-16 text-right rounded-lg bg-blue-50/60 border border-blue-100 px-1.5 py-0.5 font-bold text-blue-700 outline-none focus:border-blue-400"
                                      />
                                    ) : (
                                      <span className="text-blue-700 font-semibold">
                                        {(row.driverGrowth * 100).toFixed(1)}%
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 text-right font-medium text-slate-800">
                                    {fmtMoney(row.revenueOrBook)}
                                  </td>
                                  {val.modelType !== "excess_return" && (
                                    <>
                                      <td className="py-2 text-right text-slate-700">{fmtMoney(row.ebitda)}</td>
                                      <td className="py-2 text-right text-slate-700">{fmtMoney(row.nopat)}</td>
                                      <td className="py-2 text-right text-slate-500">{fmtMoney(row.capex)}</td>
                                      <td className="py-2 text-right text-slate-500">{fmtMoney(row.changeInNwc)}</td>
                                    </>
                                  )}
                                  <td className="py-2 text-right font-semibold text-slate-900">
                                    {fmtMoney(row.cashFlow)}
                                  </td>
                                  <td className="py-2 text-right font-bold text-emerald-700">
                                    {fmtMoney(row.presentValue)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    ) : (
                      <div className="bg-rose-50 text-rose-900 rounded-3xl p-6 text-sm font-medium">
                        {liveValuationBundle.valError}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ═══════════════════ TAB 3: RATIOS (ROCE, CCC, 5Y SPARKLINES & PEER MEDIANS), FORENSICS & CELL AUDIT ═══════════════════ */}
            {activeTab === "ratios" && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-[#101318] text-white rounded-3xl p-5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-400 font-semibold">Piotroski F-Score</span>
                      <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                        {data.forensics.piotroski.label}
                      </span>
                    </div>
                    <div className="text-3xl font-extrabold tabular-nums mt-2">
                      {data.forensics.piotroski.score} <span className="text-base text-slate-400">/ 9</span>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-1.5 text-[10px]">
                      {data.forensics.piotroski.criteria.map((c, idx) => (
                        <div
                          key={idx}
                          title={c.detail}
                          className={`px-2 py-1 rounded-lg truncate ${
                            c.passed ? "bg-emerald-500/15 text-emerald-300" : "bg-white/5 text-slate-400"
                          }`}
                        >
                          {c.passed ? "✓" : "○"} {c.name}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-white rounded-3xl p-5 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500 font-semibold">Altman Z-Score (Solvency)</span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          data.forensics.altmanZ.zone === "Safe"
                            ? "bg-emerald-100 text-emerald-800"
                            : data.forensics.altmanZ.zone === "Distress"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {data.forensics.altmanZ.zone}
                      </span>
                    </div>
                    <div className="text-3xl font-extrabold text-slate-900 tabular-nums mt-2">
                      {data.forensics.altmanZ.score != null ? data.forensics.altmanZ.score.toFixed(2) : "N/A"}
                    </div>
                    <p className="text-xs text-slate-500 mt-2">{data.forensics.altmanZ.summary}</p>
                  </div>

                  <div className="bg-white rounded-3xl p-5 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500 font-semibold">Beneish M-Score (Accruals)</span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          data.forensics.beneishM.flag === "Clean"
                            ? "bg-emerald-100 text-emerald-800"
                            : data.forensics.beneishM.flag === "Manipulation Risk"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {data.forensics.beneishM.flag}
                      </span>
                    </div>
                    <div className="text-3xl font-extrabold text-slate-900 tabular-nums mt-2">
                      {data.forensics.beneishM.score != null ? data.forensics.beneishM.score.toFixed(2) : "N/A"}
                    </div>
                    <p className="text-xs text-slate-500 mt-2">{data.forensics.beneishM.summary}</p>
                  </div>
                </div>

                {/* 5 Ratio Category Bento Cards with 5Y Sparklines & Peer Median Benchmarks */}
                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
                  {Object.entries(data.ratios).map(([group, metrics]) => (
                    <div key={group} className="bg-white rounded-3xl p-5 shadow-xs">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5f9ea2]">{group}</h3>
                        <span className="text-[10px] text-slate-400 font-semibold">5Y Trend · TTM · Peer Med</span>
                      </div>
                      <div className="space-y-2 text-xs">
                        {Object.entries(metrics).map(([k, v]) => {
                          const bench = benchmarkByKey.get(k);
                          return (
                            <div
                              key={k}
                              className="flex items-center justify-between gap-2 py-1 border-b border-slate-50 last:border-0"
                            >
                              <span className="text-slate-600 truncate pr-1">{k}</span>
                              <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                                {bench && bench.history5Y.length >= 2 && (
                                  <MiniRatioSparkline points={bench.history5Y} />
                                )}
                                <span className="font-bold text-slate-900">
                                  {k === "Market Cap" || k === "Enterprise Value"
                                    ? fmtMoney(v, snap.tradingCurrency)
                                    : formatRatioValue(k, v, sym)}
                                </span>
                                {bench?.peerMedian != null && (
                                  <span
                                    title={`Peer Median: ${formatRatioValue(k, bench.peerMedian, sym)} (${bench.statusVsPeer})`}
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                      bench.statusVsPeer === "Outperforming"
                                        ? "bg-emerald-50 text-emerald-700"
                                        : bench.statusVsPeer === "Lagging"
                                          ? "bg-rose-50 text-rose-700"
                                          : "bg-slate-100 text-slate-500"
                                    }`}
                                  >
                                    vs {formatRatioValue(k, bench.peerMedian, sym)}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Audited Historicals & Cell-Level Provenance */}
                <div className="bg-white rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900">
                        Audited Historical Financials & Cell-Level Provenance ({unitBadgeText})
                      </h3>
                      <p className="text-xs text-slate-400">
                        Click any blue value with an audit icon to inspect its exact SEC EDGAR XBRL tag or exchange
                        filing lineage.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-full text-xs">
                      <button
                        onClick={() => setUseCalendarizedStatements(false)}
                        className={`px-3 py-1 rounded-full font-semibold ${
                          !useCalendarizedStatements ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                        }`}
                      >
                        Reported Fiscal Year (FY)
                      </button>
                      <button
                        onClick={() => setUseCalendarizedStatements(true)}
                        className={`px-3 py-1 rounded-full font-semibold ${
                          useCalendarizedStatements ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                        }`}
                      >
                        Calendarized (Dec 31 CY)
                      </button>
                    </div>
                  </div>

                  {activeAuditCell && (
                    <div className="p-4 rounded-2xl bg-[#101318] text-white text-xs flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono text-[10px] font-bold">
                            {activeAuditCell.entry.provider}
                          </span>
                          <span className="font-bold">
                            {activeAuditCell.label} ({activeAuditCell.periodEnd})
                          </span>
                        </div>
                        <div className="text-slate-300 font-mono text-[11px]">
                          Tag: {activeAuditCell.entry.tagOrLine} · Form: {activeAuditCell.entry.formType} (Filed{" "}
                          {activeAuditCell.entry.filingDate}) · Raw:{" "}
                          {activeAuditCell.entry.rawReportedValue.toLocaleString()}{" "}
                          {activeAuditCell.entry.reportedUnit}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {activeAuditCell.entry.sourceUrl && (
                          <a
                            href={activeAuditCell.entry.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#5f9ea2] text-white font-bold hover:bg-[#528e92]"
                          >
                            Open Filing <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          onClick={() => setActiveAuditCell(null)}
                          className="p-1 rounded-full hover:bg-white/10 text-slate-400"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs tabular-nums">
                      <thead>
                        <tr className="text-slate-400 border-b border-slate-100">
                          <th className="text-left py-2">Line Item</th>
                          {displayedStatements.map((st) => (
                            <th key={st.periodEnd} className="text-right py-2">
                              {st.periodEnd.slice(0, 10)}
                              {st.calendarizationBasis && st.calendarizationBasis !== "reported" && (
                                <span className="ml-1 text-[9px] uppercase text-[#5f9ea2]">(CY)</span>
                              )}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {HISTORICAL_AUDIT_ROWS.map((row) => (
                          <tr key={row.key}>
                            <td className="py-2 font-medium text-slate-700">{row.label}</td>
                            {displayedStatements.map((st) => {
                              const v = st.items[row.key];
                              const prov = st.provenance?.[row.key];
                              return (
                                <td key={st.periodEnd} className="py-2 text-right">
                                  {v != null ? (
                                    prov ? (
                                      <button
                                        onClick={() =>
                                          setActiveAuditCell({
                                            label: row.label,
                                            periodEnd: st.periodEnd,
                                            entry: prov,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
                                        title={`${prov.provider} · ${prov.tagOrLine}`}
                                      >
                                        <span>{fmtMoney(v)}</span>
                                        <Info className="w-3 h-3 text-[#5f9ea2]" />
                                      </button>
                                    ) : (
                                      <span className="text-slate-800 font-medium">{fmtMoney(v)}</span>
                                    )
                                  ) : (
                                    <span className="text-slate-300">—</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ═══════════════════ TAB 4: EMA 20/50/200, VWAP & TREND / MOMENTUM / VOLATILITY SUB-SCORES ═══════════════════ */}
            {activeTab === "technicals" && (
              <div className="space-y-5">
                {/* 3 Institutional Sub-Score Bento Cards (Trend · Momentum · Volatility) */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {(
                    [
                      ["Trend Sub-Score", data.technicals.subScores.trend],
                      ["Momentum Sub-Score", data.technicals.subScores.momentum],
                      ["Volatility & Envelope", data.technicals.subScores.volatility],
                    ] as const
                  ).map(([title, group]) => (
                    <div key={title} className="bg-white rounded-3xl p-5 shadow-xs space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-slate-900">
                          {title} ({group.weightPct}% wt)
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${
                            group.label === "Bullish"
                              ? "bg-emerald-100 text-emerald-800"
                              : group.label === "Bearish"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {group.label} ({group.score >= 0 ? "+" : ""}
                          {group.score.toFixed(2)})
                        </span>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {group.items.map((sig, i) => (
                          <div key={i} className="flex items-start gap-2 text-slate-600">
                            <span
                              className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                                sig.vote > 0 ? "bg-emerald-500" : sig.vote < 0 ? "bg-rose-500" : "bg-slate-400"
                              }`}
                            />
                            <span>
                              <strong className="text-slate-800">{sig.name}:</strong> {sig.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  <div className="lg:col-span-8 bg-white rounded-3xl p-5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <h2 className="text-base font-extrabold text-slate-900">
                          Candlestick, {techOverlayMode} 20/50/200 & Institutional VWAP ({snap.symbol})
                        </h2>
                        <p className="text-xs text-slate-400">
                          Amber: {techOverlayMode} 20 · Blue: {techOverlayMode} 50 · Purple: {techOverlayMode} 200 ·
                          Teal Dashed: VWAP
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        <div className="flex bg-slate-100 p-1 rounded-full">
                          <button
                            onClick={() => setTechOverlayMode("SMA")}
                            className={`px-2.5 py-1 rounded-full font-semibold ${
                              techOverlayMode === "SMA" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                            }`}
                          >
                            SMA
                          </button>
                          <button
                            onClick={() => setTechOverlayMode("EMA")}
                            className={`px-2.5 py-1 rounded-full font-semibold ${
                              techOverlayMode === "EMA" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                            }`}
                          >
                            EMA
                          </button>
                        </div>

                        <div className="flex bg-slate-100 p-1 rounded-full">
                          {(
                            [
                              ["20D", "20D VWAP"],
                              ["63D", "Qtr VWAP"],
                              ["OFF", "No VWAP"],
                            ] as const
                          ).map(([vId, vLbl]) => (
                            <button
                              key={vId}
                              onClick={() => setTechVwapAnchor(vId)}
                              className={`px-2.5 py-1 rounded-full font-semibold ${
                                techVwapAnchor === vId ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
                              }`}
                            >
                              {vLbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <TradingViewCandlesChart
                      bars={data.enrichedHistory}
                      overlayMode={techOverlayMode}
                      vwapAnchor={techVwapAnchor}
                    />
                  </div>

                  <div className="lg:col-span-4 space-y-5">
                    <div className="bg-[#101318] text-white rounded-3xl p-5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold">Composite Regime</h3>
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold tabular-nums">
                          {data.technicals.label} ({data.technicals.score >= 0 ? "+" : ""}
                          {data.technicals.score.toFixed(2)})
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-white/10">
                        <span className="text-slate-400">20D Rolling VWAP</span>
                        <span className="font-bold tabular-nums">
                          {sym}
                          {data.technicals.vwap20Current.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-white/10">
                        <span className="text-slate-400">Quarter-Anchored (63D) VWAP</span>
                        <span className="font-bold tabular-nums">
                          {sym}
                          {data.technicals.anchoredVwapCurrent.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <span className="text-slate-400">Relative Volume (vs 20D Avg)</span>
                        <span className="font-bold tabular-nums">{data.technicals.volumeVs20dAvg.toFixed(2)}x</span>
                      </div>
                    </div>

                    <div className="bg-white rounded-3xl p-5 shadow-xs space-y-2.5 text-xs">
                      <h3 className="text-sm font-extrabold text-slate-900 mb-2">
                        Multi-Pivot Support, Resistance & Risk
                      </h3>
                      <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500">Pivot Support Levels</span>
                        <span className="font-bold text-emerald-700 tabular-nums">
                          {data.technicals.supportLevels.map((s) => `${sym}${s.toFixed(2)}`).join(" · ")}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500">Pivot Resistance Levels</span>
                        <span className="font-bold text-rose-700 tabular-nums">
                          {data.technicals.resistanceLevels.map((r) => `${sym}${r.toFixed(2)}`).join(" · ")}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500">Annualized Volatility</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {(data.technicals.annualizedVolatility * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-slate-50">
                        <span className="text-slate-500">Sharpe / Sortino (1Y)</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {data.technicals.sharpeRatio?.toFixed(2) ?? "—"} /{" "}
                          {data.technicals.sortinoRatio?.toFixed(2) ?? "—"}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <span className="text-slate-500">Max Drawdown ({period})</span>
                        <span className="font-bold text-rose-600 tabular-nums">
                          {(data.technicals.maxDrawdown * 100).toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ═══════════════════ TAB 5: GLOBAL NATURAL-LANGUAGE SCREENER ═══════════════════ */}
            {activeTab === "screener" && (
              <div className="space-y-5">
                <div className="bg-[#101318] text-white rounded-3xl p-5 shadow-lg space-y-3">
                  <div className="flex flex-col md:flex-row gap-3">
                    <input
                      value={screenerPrompt}
                      onChange={(e) => setScreenerPrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") executeScreener();
                      }}
                      placeholder="Ask in plain English: 'Undervalued Indian banks with Piotroski >= 7' or 'High ROIC US tech stocks'…"
                      className="flex-1 bg-white/10 rounded-full px-4 py-2.5 text-xs text-white placeholder:text-slate-400 outline-none focus:bg-white/15"
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={screenerCountry}
                        onChange={(e) => setScreenerCountry(e.target.value)}
                        className="bg-white/10 rounded-full px-3.5 py-2.5 text-xs font-semibold text-white outline-none"
                      >
                        <option value="ALL" className="text-slate-900">All Markets</option>
                        <option value="US" className="text-slate-900">United States</option>
                        <option value="IN" className="text-slate-900">India (NSE/BSE)</option>
                        <option value="TW" className="text-slate-900">Taiwan</option>
                        <option value="NL" className="text-slate-900">Europe</option>
                        <option value="JP" className="text-slate-900">Japan</option>
                      </select>
                      <select
                        value={screenerSector}
                        onChange={(e) => setScreenerSector(e.target.value)}
                        className="bg-white/10 rounded-full px-3.5 py-2.5 text-xs font-semibold text-white outline-none"
                      >
                        <option value="ALL" className="text-slate-900">All Sectors</option>
                        <option value="Technology" className="text-slate-900">Technology</option>
                        <option value="Financial" className="text-slate-900">Financials / Banks</option>
                        <option value="Real Estate" className="text-slate-900">REITs</option>
                        <option value="Healthcare" className="text-slate-900">Healthcare / Biotech</option>
                        <option value="Energy" className="text-slate-900">Energy & Cyclicals</option>
                      </select>
                      <button
                        onClick={() => executeScreener()}
                        className="px-5 py-2.5 rounded-full bg-[#5f9ea2] hover:bg-[#528e92] text-xs font-bold text-white"
                      >
                        Screen
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-emerald-300">
                    Active Filter: <strong>{screenerInterpreted}</strong> · Need any unlisted global small-cap? Press{" "}
                    <button onClick={() => setSearchOpen(true)} className="underline font-bold">
                      ⌘K Global Search
                    </button>{" "}
                    to analyze and index it live.
                  </div>
                </div>

                <div className="bg-white rounded-3xl p-5 shadow-xs overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-100">
                        <th className="text-left py-2.5">Symbol</th>
                        <th className="text-left py-2.5">Company</th>
                        <th className="text-left py-2.5">Market</th>
                        <th className="text-left py-2.5">Auto-Model</th>
                        <th className="text-right py-2.5">P/E</th>
                        <th className="text-right py-2.5">ROIC</th>
                        <th className="text-right py-2.5">Piotroski</th>
                        <th className="text-right py-2.5">Intrinsic Upside</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {screenerItems.map((row) => (
                        <tr
                          key={row.symbol}
                          onClick={() => {
                            setSymbol(row.symbol);
                            setActiveTab("dashboard");
                          }}
                          className="hover:bg-[#dff2e3]/45 cursor-pointer transition-colors"
                        >
                          <td className="py-3 font-extrabold text-slate-900">{row.symbol}</td>
                          <td className="py-3 text-slate-700 font-medium">{row.name}</td>
                          <td className="py-3 text-slate-500">
                            {row.exchange} ({row.tradingCurrency})
                          </td>
                          <td className="py-3">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold">
                              {MODEL_LABELS[(row.valuationModel as ValuationModelType) || "fcff_2stage"]}
                            </span>
                          </td>
                          <td className="py-3 text-right text-slate-700">
                            {row.peTtm != null ? `${row.peTtm.toFixed(1)}x` : "—"}
                          </td>
                          <td className="py-3 text-right text-slate-700">
                            {row.roic != null ? `${(row.roic * 100).toFixed(1)}%` : "—"}
                          </td>
                          <td className="py-3 text-right font-bold text-slate-800">
                            {row.piotroskiF != null ? `${row.piotroskiF}/9` : "—"}
                          </td>
                          <td
                            className={`py-3 text-right font-extrabold ${
                              (row.intrinsicUpside ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {row.intrinsicUpside != null
                              ? `${row.intrinsicUpside >= 0 ? "+" : ""}${(row.intrinsicUpside * 100).toFixed(1)}%`
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ═══════════════════ TAB 6: ADVERSARIAL AI INVESTMENT COMMITTEE & FILING RAG ═══════════════════ */}
            {activeTab === "committee" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-8 space-y-5">
                  <div className="bg-[#101318] text-white rounded-3xl p-5 sm:p-6 shadow-lg flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs text-emerald-400 font-bold uppercase tracking-wider">
                        Adversarial Multi-Agent Investment Committee
                      </div>
                      <h2 className="text-lg font-extrabold mt-0.5">
                        Bull Analyst vs. Forensic Short-Seller vs. Lead PM · {snap.name}
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Every scenario fair value is verified by FinSight&apos;s deterministic{" "}
                        {MODEL_LABELS[data.baseline.recommendedModel]} engine.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {icReport && (
                        <button
                          onClick={() => {
                            const md = `# ${icReport.companyName} (${icReport.symbol}) — FinSight IC Memo\n\n**Verdict:** ${icReport.verdict} (${icReport.conviction} Conviction)\n**Expected Fair Value:** ${sym}${icReport.probabilityWeightedFairValue.toFixed(2)} (${(icReport.expectedUpside * 100).toFixed(1)}% vs Spot ${sym}${icReport.currentPrice.toFixed(2)})\n\n## Thesis\n${icReport.oneLineThesis}\n\n## Bull Case (${sym}${icReport.bullCase.intrinsicValuePerShare.toFixed(2)})\n- ${icReport.bullCase.arguments.join("\n- ")}\n\n## Forensic Bear Case (${sym}${icReport.bearCase.intrinsicValuePerShare.toFixed(2)})\n- ${icReport.bearCase.arguments.join("\n- ")}\n\n## Falsifiable Triggers\n- ${icReport.whatChangesOurView.join("\n- ")}\n`;
                            const blob = new Blob([md], { type: "text/markdown" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `${snap.symbol}_FinSight_IC_Memo.md`;
                            a.click();
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold"
                        >
                          <Download className="w-3.5 h-3.5" /> Export Memo (.md)
                        </button>
                      )}
                      <button
                        onClick={handleRunInvestmentCommittee}
                        disabled={aiBusy === "committee"}
                        className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold"
                      >
                        <Bot className="w-4 h-4" />
                        {aiBusy === "committee" ? "Convening Committee…" : icReport ? "Re-Run Debate" : "Convene Committee"}
                      </button>
                    </div>
                  </div>

                  {icStreamSteps.length > 0 && (
                    <div className="bg-white rounded-3xl p-4 shadow-xs space-y-1.5">
                      {icStreamSteps.map((st, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs text-slate-600">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span className="font-mono text-[10px] uppercase bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">
                            {st.phase}
                          </span>
                          <span>{st.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {icReport ? (
                    <>
                      <div className="bg-white rounded-3xl p-6 shadow-xs space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`px-3.5 py-1 rounded-full text-xs font-extrabold ${
                                icReport.verdict.includes("Buy")
                                  ? "bg-emerald-100 text-emerald-800"
                                  : icReport.verdict === "Hold"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-rose-100 text-rose-800"
                              }`}
                            >
                              PM Verdict: {icReport.verdict} ({icReport.conviction} Conviction)
                            </span>
                            <span className="text-xs text-slate-400">{icReport.engine}</span>
                          </div>
                          <div className="text-right tabular-nums">
                            <span className="text-xs text-slate-500">Expected Fair Value: </span>
                            <strong className="text-lg font-extrabold text-slate-900">
                              {sym}
                              {icReport.probabilityWeightedFairValue.toFixed(2)}
                            </strong>{" "}
                            <span
                              className={`text-xs font-bold ${
                                icReport.expectedUpside >= 0 ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              ({icReport.expectedUpside >= 0 ? "+" : ""}
                              {(icReport.expectedUpside * 100).toFixed(1)}%)
                            </span>
                          </div>
                        </div>

                        <p className="text-sm font-medium text-slate-700 leading-relaxed">{icReport.oneLineThesis}</p>

                        <FootballFieldChart
                          currentPrice={snap.price}
                          currencySym={sym}
                          ranges={[
                            {
                              label: `IC Bear → Base → Bull (${Math.round(icReport.probabilities.bear * 100)}/${Math.round(icReport.probabilities.base * 100)}/${Math.round(icReport.probabilities.bull * 100)}%)`,
                              low: icReport.bearCase.intrinsicValuePerShare,
                              mid: icReport.probabilityWeightedFairValue,
                              high: icReport.bullCase.intrinsicValuePerShare,
                              color: "#16a34a",
                            },
                            ...(mc
                              ? [
                                  {
                                    label: "10,000-Path Monte Carlo (P10 – P90)",
                                    low: mc.p10,
                                    mid: mc.p50,
                                    high: mc.p90,
                                    color: "#3b82f6",
                                  },
                                ]
                              : []),
                            {
                              label: "60-Day Technical Support – Resistance",
                              low: data.technicals.support60d,
                              mid: snap.price,
                              high: data.technicals.resistance60d,
                              color: "#8b5cf6",
                            },
                          ]}
                        />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="bg-white rounded-3xl p-5 shadow-xs border-t-4 border-emerald-500 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-extrabold text-emerald-700 flex items-center gap-1.5">
                              <TrendingUp className="w-4 h-4" /> BULL ANALYST ({Math.round(icReport.probabilities.bull * 100)}% wt)
                            </span>
                            <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                              {sym}
                              {icReport.bullCase.intrinsicValuePerShare.toFixed(2)} (
                              {icReport.bullCase.upside >= 0 ? "+" : ""}
                              {(icReport.bullCase.upside * 100).toFixed(0)}%)
                            </span>
                          </div>
                          <h4 className="text-xs font-bold text-slate-900">{icReport.bullCase.headline}</h4>
                          <ul className="space-y-2 text-xs text-slate-600">
                            {icReport.bullCase.arguments.map((arg, i) => (
                              <li key={i} className="leading-relaxed">
                                • {arg}
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="bg-white rounded-3xl p-5 shadow-xs border-t-4 border-rose-500 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-extrabold text-rose-700 flex items-center gap-1.5">
                              <ShieldAlert className="w-4 h-4" /> FORENSIC SHORT-SELLER ({Math.round(icReport.probabilities.bear * 100)}% wt)
                            </span>
                            <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                              {sym}
                              {icReport.bearCase.intrinsicValuePerShare.toFixed(2)} (
                              {icReport.bearCase.upside >= 0 ? "+" : ""}
                              {(icReport.bearCase.upside * 100).toFixed(0)}%)
                            </span>
                          </div>
                          <h4 className="text-xs font-bold text-slate-900">{icReport.bearCase.headline}</h4>
                          <ul className="space-y-2 text-xs text-slate-600">
                            {icReport.bearCase.arguments.map((arg, i) => (
                              <li key={i} className="leading-relaxed">
                                • {arg}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="bg-white rounded-3xl p-10 text-center space-y-3 shadow-xs">
                      <Bot className="w-10 h-10 text-[#5f9ea2] mx-auto" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Ready to Convene the Investment Committee for {snap.name}
                      </h3>
                      <p className="text-xs text-slate-500 max-w-md mx-auto">
                        Press <strong>Convene Committee</strong> above to run Filing & News RAG retrieval, Bull vs.
                        Forensic Short-Seller scenario modeling, and probability-weighted Monte Carlo synthesis.
                      </p>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-4 bg-white rounded-3xl p-5 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-slate-900">Cited Filings & Evidence RAG</h3>
                    <span className="text-[11px] font-semibold text-[#5f9ea2]">
                      {(icReport?.citations ?? data.citations).length} chunks
                    </span>
                  </div>

                  <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                    {(icReport?.citations ?? data.citations).map((cit) => {
                      const selected = selectedCitationId === cit.citationId;
                      return (
                        <div
                          key={cit.citationId}
                          onClick={() => setSelectedCitationId(cit.citationId)}
                          className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
                            selected
                              ? "border-[#5f9ea2] bg-[#dff2e3]/35"
                              : "border-slate-100 bg-slate-50/70 hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-slate-900">
                              <span className="px-1.5 py-0.5 rounded bg-[#101318] text-white font-mono text-[10px]">
                                {cit.citationId}
                              </span>
                              <span>{cit.badge}</span>
                            </span>
                            {cit.url && (
                              <a
                                href={cit.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-[#5f9ea2] hover:text-slate-900"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                          <div className="text-xs font-bold text-slate-800 mb-1">{cit.title}</div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">{cit.excerpt}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* ═══════════════════ SIGNATURE FINOVA BOTTOM TEAL-SLATE STAT CAPSULES ═══════════════════ */}
      <footer className="grid grid-cols-1 md:grid-cols-12 gap-3 px-1">
        <button
          onClick={() => setActiveTab("screener")}
          className="md:col-span-3 flex items-center justify-between px-5 py-3 rounded-full bg-[#5f9ea2] hover:bg-[#528e92] text-white transition-colors shadow-md"
        >
          <div className="text-left">
            <div className="text-base font-extrabold tabular-nums leading-tight">60,000+</div>
            <div className="text-[11px] text-white/85">Global Equities Searchable</div>
          </div>
          <span className="w-8 h-8 rounded-full border border-white/35 flex items-center justify-center">
            <ArrowRight className="w-4 h-4" />
          </span>
        </button>

        <button
          onClick={() => setHealthOpen(true)}
          className="md:col-span-6 flex items-center justify-between px-6 py-3 rounded-full bg-[#5f9ea2] hover:bg-[#528e92] text-white transition-colors shadow-md"
        >
          <div className="flex items-center gap-3 text-left">
            <ShieldCheck className="w-6 h-6 text-white/90 shrink-0" />
            <div>
              <span className="text-base font-extrabold tabular-nums">
                {snap ? `${snap.dataHealth.completenessScore}% Data Health` : "US GAAP & Ind AS Normalized"}
              </span>
              <span className="text-xs text-white/85 ml-2 hidden sm:inline">
                {snap
                  ? `${snap.dataHealth.primaryProvider} · ${unitBadgeText} · Cell Audit Ready`
                  : "SEC EDGAR XBRL + Global Feeds"}
              </span>
            </div>
          </div>
          <span className="w-8 h-8 rounded-full border border-white/35 flex items-center justify-center shrink-0">
            <ArrowRight className="w-4 h-4" />
          </span>
        </button>

        <button
          onClick={handleDownloadWallStreetXlsx}
          className="md:col-span-3 flex items-center justify-between px-5 py-3 rounded-full bg-[#5f9ea2] hover:bg-[#528e92] text-white transition-colors shadow-md"
        >
          <div className="text-left">
            <div className="text-base font-extrabold tabular-nums leading-tight">Live .XLSX</div>
            <div className="text-[11px] text-white/85">5-Tab Wall Street Formula Model</div>
          </div>
          <span className="w-8 h-8 rounded-full border border-white/35 flex items-center justify-center">
            <Download className="w-4 h-4" />
          </span>
        </button>
      </footer>

      <GlobalCmdKSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectSymbol={(s) => setSymbol(s)}
        onAddToWatchlist={handleToggleWatchlist}
        watchlistSymbols={watchlist}
      />

      <AiSettingsAndApiModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        llmConfig={llmConfig}
        onSaveLlmConfig={(cfg) => {
          setLlmConfig(cfg);
          try {
            localStorage.setItem("finsight_llm_config", JSON.stringify(cfg));
          } catch {
            // Ignore
          }
        }}
        activeSymbol={symbol}
      />

      {snap && (
        <DataHealthModal
          open={healthOpen}
          onClose={() => setHealthOpen(false)}
          health={snap.dataHealth}
          symbol={snap.symbol}
          reportingCurrency={snap.reportingCurrency}
          tradingCurrency={snap.tradingCurrency}
          fxRate={snap.fxRateReportingToTrading}
          adrRatio={snap.adrRatio}
        />
      )}
    </div>
  );
}
