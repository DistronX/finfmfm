# FinSight AI v2.5 📈

A **100% Vercel-Native** bulge-bracket institutional equity valuation, cross-border accounting normalization, forensic accounting, and multi-agent AI research workstation. Search and analyze **60,000+ global stocks** (US NYSE/NASDAQ, India NSE/BSE, Europe, Taiwan, Japan, ADRs) inside an airy **Soft-Mint Bento Fintech UI** backed by strongly-typed **REST, SSE Streaming, Live-Formula `.xlsx` Export, and Model Context Protocol (MCP)** APIs.

## Institutional v2.5 Capabilities

- **US (`$M / $B`) & India (`₹ Crores / Lakhs`) Unit Scaling + Fiscal Calendarization:**
  - Toggle globally between `Auto`, `$M / $B`, and `₹ Cr / Lakhs` (`en-IN` grouping) with live spot FX conversion, plus LTM / Dec-31 Calendar-Year (`CY`) time-weighted blending aligning India's Apr–Mar fiscal calendar with variable US fiscal year-ends.
- **US GAAP (ASC 842) vs. Ind AS 116 Accounting Normalization Engine:**
  - Reconciles operating lease treatments across US GAAP and Ind AS / IFRS, alongside toggleable **SBC economic expensing**, **Damodaran multi-year R&D Capitalization & Amortization**, and **non-recurring / exceptional item stripping**.
- **5–10Y Driver-Based FCFF Schedule, Stub Discounting & Dual Terminal Value:**
  - Full bottom-up `Revenue → EBITDA → D&A → EBIT → NOL-aware Taxes → NOPAT → CapEx → DSO/DIO/DPO Working Capital (ΔNWC) → FCFF` schedule over 5–10 years.
  - Exact valuation-date **Stub-Period Mid-Year Discounting** and **Dual Terminal Value Cross-Check** (`Perpetuity Growth` vs. `Exit EV/EBITDA Multiple`) with dual `5×5` sensitivity heatmaps (`WACC × g∞` and `WACC × Exit Multiple`).
- **Sovereign-Spread WACC, Bottom-Up Peer Hamada Beta & TSM Equity Bridge:**
  - Strips sovereign default spread from local 10Y yields (e.g. India 10Y G-Sec minus sovereign spread + Country Risk Premium), unlevers/relevers **Bottom-Up Peer Hamada Beta**, bridges EV to Implied Equity (`Debt + Leases`, `Preferred Stock`, `Minority Interest`, `Cash`), and computes diluted shares via the **Treasury Stock Method (TSM)** + ADR conversion ratios.
- **Cell-Level Filing Audit Trail & Live-Formula Wall Street `.xlsx` Export (`/api/v1/export/xlsx`):**
  - Every historical statement figure links back to its exact SEC EDGAR XBRL tag / accession URL or exchange filing source, and exports to a **5-worksheet live-formula Excel model** (`Blue` = inputs, `Black` = same-sheet formulas, `Green` = cross-sheet links, zero hardcoded calculated cells).
- **5-Model Sector-Adaptive Valuation Router (`0ms` Isomorphic TypeScript Core):**
  1. **2-Stage FCFF DCF** (with Stock-Based Compensation cash-expense toggle)
  2. **Bank / Financial Excess Return Model** ($\text{BV}_0 + \sum \text{PV}[(\text{ROE}_t - K_e)\text{BV}_{t-1}]$ for `JPM`, `HDFCBANK.NS`, `BAJFINANCE.NS`)
  3. **REIT AFFO Cash Flow Model** (`PLD`, `O`)
  4. **10-Year High-Growth S-Curve & Cash-Burn Dilution DCF** (Biotech & pre-profit SaaS)
  5. **Through-the-Cycle Normalized Margin DCF** (Energy, Metals & Cyclicals like `XOM`, `TATASTEEL.NS`)
  - Includes **Brent's-Method Reverse DCF** (market-implied growth/ROE) and **10,000-Path `Float64Array` Monte Carlo** (`~4ms`).
- **Forensic Accounting Suite:** **Piotroski F-Score (0–9)**, **Altman Z-Score**, **Beneish M-Score** (8-ratio accrual manipulation check), and **5-Factor DuPont ROE**.
- **Adversarial AI Investment Committee + Cited Filing RAG:**
  - Streams a **Bull Analyst**, **Forensic Short-Seller**, and **Lead Portfolio Manager** debate grounded in primary **SEC EDGAR XBRL / 10-K / 10-Q filings** and material news (`[C1..Cn]` citations), where every fair-value target is verified deterministically by `@/lib/quant`.
  - Includes an interactive **Natural-Language "What-If" Scenario Shock Architect** and **Global NL Stock Screener**.
  - Runs with **Google Gemini, Anthropic Claude, OpenAI, or Groq** — and degrades gracefully to **Zero-Key Quant Mode** with no API keys required.

## Production API & MCP Surface

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/v1/stocks/search?q=...` | `GET` | `<10ms` global stock search across US SEC, NSE/BSE & Yahoo global exchanges |
| `/api/v1/stocks/[symbol]/snapshot` | `GET` | Multiplexed TTM snapshot, 35+ ratios, forensics, technicals, peers & auto-valuation |
| `/api/v1/stocks/[symbol]/ratios` | `GET` | Normalized financial ratios + Piotroski F, Altman Z & Beneish M |
| `/api/v1/stocks/[symbol]/peers` | `GET` | Comparable peer multiples & implied relative valuation |
| `/api/v1/stocks/[symbol]/technicals` | `GET` | Wilder RSI(14), MACD, SMA 20/50/200, Bollinger, ATR, Sharpe & Sortino |
| `/api/v1/valuation/calculate` | `POST` | Deterministic 5-model valuation, Reverse DCF, sensitivity & 10k Monte Carlo |
| `/api/v1/screener/query` | `POST` | Structured & Natural-Language global stock screener |
| `/api/v1/ai/committee` | `POST` | SSE streaming Adversarial AI Investment Committee + Filing RAG |
| `/api/v1/ai/scenario` | `POST` | Natural-language *"What-If"* macro & margin shock translator |
| `/api/v1/openapi` | `GET` | OpenAPI 3.1 JSON specification |
| `/api/mcp` | `POST/GET` | **Streamable HTTP Model Context Protocol (MCP)** server for Claude, Cursor & Antigravity |

## Quick Start (Local)

```bash
npm install
cp .env.example .env.local   # Optional: add GEMINI_API_KEY / GROQ_API_KEY / DATABASE_URL
npm run dev                  # Opens http://localhost:3000
```

Run tests & strict typechecking:

```bash
npm test
npm run typecheck
npm run build
```

## Deploy Free on Vercel (\$0/month Stack)

1. Push this repository to GitHub (`.github/workflows/universe-sync.yml` runs nightly to sync bulk SEC & NSE masters).
2. Import the repository into **Vercel** (`vercel.com/new`) — zero custom build flags needed.
3. *(Optional)* Connect **Neon / Supabase** (`DATABASE_URL`), **Upstash Redis** (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`), and any LLM key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY`) in Vercel Environment Variables.

---
*Educational & quantitative research workstation. Not investment advice.*
