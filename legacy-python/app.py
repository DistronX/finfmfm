"""FinSight AI — GenAI-powered equity analysis & DCF valuation.  Run:  streamlit run app.py"""
from __future__ import annotations

import os

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import streamlit as st
from dotenv import load_dotenv
from plotly.subplots import make_subplots

from finsight.ai import analyze_sentiment, research_note, suggest_assumptions
from finsight.data import fetch_company
from finsight.dcf import DCFAssumptions, company_baseline, heuristic_assumptions, run_dcf, sensitivity, wacc
from finsight.llm import LLM, PROVIDERS
from finsight.ratios import compute_ratios, fmt_big, fmt_ratio
from finsight.technicals import add_indicators, signals

load_dotenv()
st.set_page_config(page_title="FinSight AI", page_icon="📈", layout="wide")
SYMBOLS = {"USD": "$", "INR": "₹", "EUR": "€", "GBP": "£", "JPY": "¥"}
GREEN, RED, GREY, BLUE = "#16a34a", "#dc2626", "#94a3b8", "#3b82f6"


def secret(name: str) -> str:
    try:
        return st.secrets.get(name, "") or os.getenv(name, "")
    except Exception:
        return os.getenv(name, "")


@st.cache_data(ttl=900, show_spinner=False)
def load(ticker: str, period: str):
    return fetch_company(ticker, period)


# ───────────────────────── Sidebar ─────────────────────────
with st.sidebar:
    st.title("📈 FinSight AI")
    st.caption("GenAI equity analysis & DCF valuation")
    ticker = st.text_input("Ticker", value=st.session_state.get("ticker", "AAPL"),
                           help="Yahoo Finance symbol: AAPL, MSFT, RELIANCE.NS, TCS.NS, INFY.NS, HDFCBANK.NS …").strip().upper()
    period = st.selectbox("Price history", ["1y", "2y", "5y", "10y"], index=1)
    go_btn = st.button("Analyze", type="primary", width="stretch")

    st.divider()
    st.subheader("🤖 AI engine")
    provider = st.selectbox("Provider", list(PROVIDERS) + ["None (offline mode)"])
    llm = None
    if provider in PROVIDERS:
        default_model, _, env = PROVIDERS[provider]
        key = st.text_input(f"API key ({env})", value=secret(env), type="password")
        model = st.text_input("Model", value=default_model)
        if key:
            llm = LLM(provider, key, model)
        else:
            st.info("No key → heuristic assumptions + VADER sentiment.")
    st.caption("Data: Yahoo Finance via yfinance (may be delayed). Not investment advice.")

if go_btn and ticker:
    st.session_state.ticker = ticker
    for k in ("sent", "note", "dcf_ticker"):
        st.session_state.pop(k, None)

if "ticker" not in st.session_state:
    st.markdown("## 👋 Welcome to FinSight AI")
    st.markdown("Enter a ticker in the sidebar and press **Analyze**. Try `AAPL`, `NVDA`, `RELIANCE.NS` or `TCS.NS`.\n\n"
                "**What you get:** live fundamentals · 25+ ratios · AI-assisted DCF with sensitivity grid · "
                "technical indicators & signals · LLM news sentiment · a generated research note.")
    st.stop()

try:
    with st.spinner(f"Fetching live data for {st.session_state.ticker}…"):
        d = load(st.session_state.ticker, period)
except Exception as e:
    st.error(f"Could not load data: {e}")
    st.stop()

base = company_baseline(d)
ratios = compute_ratios(d)
tech_df = add_indicators(d["history"])
tech = signals(tech_df)
cur = base["currency"]
sym = SYMBOLS.get(cur, cur + " ")
info = d["info"]

# ───────────────────────── Header ─────────────────────────
st.markdown(f"## {base['name']}  ·  `{d['ticker']}`")
st.caption(" · ".join(x for x in [base.get("sector"), base.get("industry"), info.get("exchange"), cur] if x))
prev = float(d["history"]["Close"].iloc[-2]) if len(d["history"]) > 1 else base["price"]
c1, c2, c3, c4, c5 = st.columns(5)
c1.metric("Price", f"{sym}{base['price']:,.2f}", f"{(base['price'] / prev - 1) * 100:+.2f}%")
c2.metric("Market Cap", fmt_big(base["market_cap"], sym))
c3.metric("P/E (TTM)", fmt_ratio("P/E", ratios["Valuation"]["P/E (TTM)"]))
c4.metric("1Y Return", f"{tech['return_1y'] * 100:+.1f}%" if tech["return_1y"] is not None else "—")
c5.metric("Technical Bias", tech["label"])

tabs = st.tabs(["📊 Overview", "🧮 Ratios", "💰 DCF Valuation", "📉 Technicals", "📰 News Sentiment", "📝 AI Research Note"])

# ───────────────────────── Overview ─────────────────────────
with tabs[0]:
    left, right = st.columns([2, 1])
    with left:
        fig = go.Figure(go.Scatter(x=d["history"].index, y=d["history"]["Close"], line=dict(color=BLUE, width=2), name="Close"))
        fig.update_layout(height=380, margin=dict(l=0, r=0, t=30, b=0), title="Price (adjusted close)")
        st.plotly_chart(fig, width="stretch")
        rev = pd.Series(base["revenue_history"])
        if not rev.empty:
            from finsight.data import row
            ni = row(d["income"], "Net Income")
            fin = go.Figure()
            fin.add_bar(x=rev.index, y=rev.values, name="Revenue", marker_color=BLUE)
            if not ni.empty:
                fin.add_bar(x=[str(i)[:10] for i in ni.index], y=ni.values, name="Net income", marker_color=GREEN)
            fin.update_layout(height=300, barmode="group", margin=dict(l=0, r=0, t=30, b=0), title=f"Annual revenue & net income ({cur})")
            st.plotly_chart(fin, width="stretch")
    with right:
        st.markdown("**About**")
        st.write((info.get("longBusinessSummary") or "No description available.")[:900])
        if info.get("targetMeanPrice"):
            st.metric("Analyst mean target", f"{sym}{info['targetMeanPrice']:,.2f}",
                      f"{(info['targetMeanPrice'] / base['price'] - 1) * 100:+.1f}% vs price")
        st.metric("52-wk range", f"{sym}{d['history']['Low'].tail(252).min():,.2f} – {sym}{d['history']['High'].tail(252).max():,.2f}")

# ───────────────────────── Ratios ─────────────────────────
with tabs[1]:
    cols = st.columns(4)
    for col, (group, vals) in zip(cols, ratios.items()):
        with col:
            st.markdown(f"**{group}**")
            st.dataframe(pd.DataFrame({"Metric": list(vals), "Value": [fmt_ratio(k, v, sym) for k, v in vals.items()]}),
                         hide_index=True, width="stretch")
    st.caption("Computed from the latest annual statements (yfinance). Growth figures use the available 4-year history.")
    with st.expander("Raw financial statements"):
        for label, key in (("Income statement", "income"), ("Balance sheet", "balance"), ("Cash flow", "cashflow")):
            st.markdown(f"**{label}**")
            st.dataframe(d[key], width="stretch")

# ───────────────────────── DCF ─────────────────────────
FIELDS = [  # key, label, min, max, step (in %, except beta)
    ("growth_start", "Revenue growth — year 1 (%)", -20.0, 60.0, 0.5),
    ("growth_end", "Revenue growth — year 5 (%)", -5.0, 20.0, 0.5),
    ("fcf_margin", "Target FCFF margin — year 5 (%)", -10.0, 60.0, 0.5),
    ("risk_free", "Risk-free rate (%)", 0.0, 15.0, 0.1),
    ("equity_risk_premium", "Equity risk premium (%)", 2.0, 12.0, 0.1),
    ("beta", "Beta", 0.3, 3.0, 0.05),
    ("cost_of_debt", "Pre-tax cost of debt (%)", 0.0, 20.0, 0.1),
    ("tax_rate", "Tax rate (%)", 0.0, 40.0, 0.5),
    ("terminal_growth", "Terminal growth (%)", 0.0, 5.0, 0.1),
]


def apply_assumptions(a: DCFAssumptions):
    for k, *_ in FIELDS:
        v = getattr(a, k)
        st.session_state[f"dcf_{k}"] = float(round(v if k == "beta" else v * 100, 2))
    st.session_state.dcf_rationale = a.rationale


def ai_suggest():
    with st.spinner("Asking the AI analyst for assumptions…"):
        apply_assumptions(suggest_assumptions(llm, base, ratios, d["news"]))


if st.session_state.get("dcf_ticker") != d["ticker"]:
    apply_assumptions(heuristic_assumptions(base))
    st.session_state.dcf_ticker = d["ticker"]

with tabs[2]:
    if base.get("sector") == "Financial Services":
        st.warning("Banks/insurers are poorly served by FCFF DCF (debt is operating capital). Treat this output with caution; P/B and ROE matter more.")
    a_col, r_col = st.columns([1, 2])
    with a_col:
        b1, b2 = st.columns(2)
        b1.button("✨ Suggest with AI", on_click=ai_suggest, width="stretch", disabled=llm is None,
                  help=None if llm else "Add an API key in the sidebar")
        b2.button("↺ Reset", on_click=lambda: apply_assumptions(heuristic_assumptions(base)), width="stretch")
        for k, label, lo, hi, step in FIELDS:
            key = f"dcf_{k}"
            st.session_state[key] = float(min(max(st.session_state[key], lo), hi))
            st.slider(label, lo, hi, step=step, key=key)
    vals = {k: (st.session_state[f"dcf_{k}"] if k == "beta" else st.session_state[f"dcf_{k}"] / 100) for k, *_ in FIELDS}
    a = DCFAssumptions(**vals)
    with r_col:
        try:
            res = run_dcf(base, a)
            m1, m2, m3, m4 = st.columns(4)
            m1.metric("Intrinsic value / share", f"{sym}{res['intrinsic_value']:,.2f}")
            m2.metric("Current price", f"{sym}{base['price']:,.2f}")
            m3.metric("Upside / downside", f"{res['upside'] * 100:+.1f}%")
            m4.metric("WACC", f"{res['wacc'] * 100:.2f}%", f"Ke {res['cost_of_equity'] * 100:.1f}%", delta_color="off")
            verdict = "Undervalued" if res["upside"] > 0.15 else "Overvalued" if res["upside"] < -0.15 else "Fairly valued"
            (st.success if verdict == "Undervalued" else st.error if verdict == "Overvalued" else st.info)(
                f"**{verdict}** on these assumptions. Terminal value is {res['tv_share_of_ev'] * 100:.0f}% of enterprise value.")

            p = res["projection"]
            fig = go.Figure()
            fig.add_bar(x=p["Year"], y=p["FCFF"], name="Projected FCFF", marker_color=BLUE)
            fig.add_bar(x=p["Year"], y=p["PV of FCFF"], name="Present value", marker_color=GREEN)
            fig.update_layout(height=280, barmode="group", margin=dict(l=0, r=0, t=30, b=0), title=f"Free cash flow to firm ({cur})")
            st.plotly_chart(fig, width="stretch")

            wf = go.Figure(go.Waterfall(
                measure=["relative", "relative", "total", "relative", "total"],
                x=["PV of FCFF", "PV of terminal", "Enterprise value", "Less net debt", "Equity value"],
                y=[p["PV of FCFF"].sum(), res["pv_terminal"], 0, -base["net_debt"], 0],
                connector={"line": {"color": GREY}}))
            wf.update_layout(height=280, margin=dict(l=0, r=0, t=30, b=0), title="Enterprise → equity bridge")
            st.plotly_chart(wf, width="stretch")

            show = p.copy()
            for c in ("Revenue", "FCFF", "PV of FCFF"):
                show[c] = show[c].map(lambda v: fmt_big(v, sym))
            for c in ("Revenue Growth", "FCFF Margin"):
                show[c] = show[c].map(lambda v: f"{v * 100:.1f}%")
            show["Discount Factor"] = show["Discount Factor"].map(lambda v: f"{v:.3f}")
            st.dataframe(show, hide_index=True, width="stretch")

            st.markdown("**Sensitivity — intrinsic value per share (WACC × terminal growth)**")
            sens = sensitivity(base, a, res["wacc"])
            st.dataframe(sens.style.format(lambda v: "—" if pd.isna(v) else f"{sym}{v:,.0f}")
                         .background_gradient(cmap="RdYlGn", axis=None), width="stretch")
        except ValueError as e:
            st.error(str(e))

        rat = st.session_state.get("dcf_rationale", {})
        if rat:
            with st.expander(f"Assumption rationale — {rat.get('_source', '')}", expanded=rat.get("_source", "").startswith("AI")):
                for k, v in rat.items():
                    if k != "_source":
                        st.markdown(f"**{k.replace('_', ' ').title()}:** {v}")
        st.caption(f"Base year: revenue {fmt_big(base['revenue'], sym)}, recent FCFF margin "
                   f"{(base['avg_fcff_margin'] or 0) * 100:.1f}%, net debt {fmt_big(base['net_debt'], sym)}, "
                   f"shares {fmt_big(base['shares'])}. Mid-year discounting.")

# ───────────────────────── Technicals ─────────────────────────
with tabs[3]:
    t = tech_df.tail(260)
    fig = make_subplots(rows=4, cols=1, shared_xaxes=True, row_heights=[0.5, 0.15, 0.17, 0.18], vertical_spacing=0.02)
    fig.add_trace(go.Candlestick(x=t.index, open=t["Open"], high=t["High"], low=t["Low"], close=t["Close"], name="Price"), 1, 1)
    for n, colr in (("SMA20", "#f59e0b"), ("SMA50", BLUE), ("SMA200", "#a855f7")):
        fig.add_trace(go.Scatter(x=t.index, y=t[n], name=n, line=dict(width=1.3, color=colr)), 1, 1)
    fig.add_trace(go.Scatter(x=t.index, y=t["BB_upper"], name="BB upper", line=dict(width=0.8, color=GREY, dash="dot")), 1, 1)
    fig.add_trace(go.Scatter(x=t.index, y=t["BB_lower"], name="BB lower", line=dict(width=0.8, color=GREY, dash="dot")), 1, 1)
    vol_c = np.where(t["Close"] >= t["Open"], GREEN, RED)
    fig.add_trace(go.Bar(x=t.index, y=t["Volume"], marker_color=vol_c, name="Volume", showlegend=False), 2, 1)
    fig.add_trace(go.Scatter(x=t.index, y=t["RSI"], name="RSI(14)", line=dict(color="#0ea5e9")), 3, 1)
    fig.add_hline(y=70, line_dash="dash", line_color=RED, row=3, col=1)
    fig.add_hline(y=30, line_dash="dash", line_color=GREEN, row=3, col=1)
    fig.add_trace(go.Bar(x=t.index, y=t["MACD_hist"], marker_color=np.where(t["MACD_hist"] >= 0, GREEN, RED), name="MACD hist", showlegend=False), 4, 1)
    fig.add_trace(go.Scatter(x=t.index, y=t["MACD"], name="MACD", line=dict(color=BLUE, width=1.2)), 4, 1)
    fig.add_trace(go.Scatter(x=t.index, y=t["MACD_signal"], name="Signal", line=dict(color="#f59e0b", width=1.2)), 4, 1)
    fig.update_layout(height=820, xaxis_rangeslider_visible=False, margin=dict(l=0, r=0, t=10, b=0), legend=dict(orientation="h"))
    st.plotly_chart(fig, width="stretch")

    s1, s2 = st.columns([1, 1])
    with s1:
        st.markdown(f"**Signal summary: {tech['label']}** (score {tech['score']:+.2f})")
        for name, text, vote in tech["items"]:
            st.markdown(f"{'🟢' if vote > 0 else '🔴' if vote < 0 else '⚪'} **{name}** — {text}")
    with s2:
        st.metric("60-day support / resistance", f"{sym}{tech['support']:,.2f} / {sym}{tech['resistance']:,.2f}")
        st.metric("Annualised volatility", f"{tech['volatility_ann'] * 100:.1f}%")
        st.metric("Max drawdown (period)", f"{tech['max_drawdown'] * 100:.1f}%")
        st.metric("ATR(14) as % of price", f"{tech['atr_pct'] * 100:.2f}%")

# ───────────────────────── News sentiment ─────────────────────────
with tabs[4]:
    if st.button("Run sentiment analysis", type="primary") or "sent" in st.session_state:
        if "sent" not in st.session_state:
            with st.spinner("Reading the news…"):
                st.session_state.sent = analyze_sentiment(llm, base["name"], d["news"])
        s = st.session_state.sent
        if not s["items"]:
            st.info(s["summary"])
        else:
            g1, g2 = st.columns([1, 2])
            with g1:
                gauge = go.Figure(go.Indicator(mode="gauge+number", value=s["overall"], number={"valueformat": "+.2f"},
                                               title={"text": f"Overall: {s['label']}"},
                                               gauge={"axis": {"range": [-1, 1]}, "bar": {"color": "#0f172a"},
                                                      "steps": [{"range": [-1, -0.15], "color": "#fecaca"},
                                                                {"range": [-0.15, 0.15], "color": "#e2e8f0"},
                                                                {"range": [0.15, 1], "color": "#bbf7d0"}]}))
                gauge.update_layout(height=260, margin=dict(l=20, r=20, t=50, b=0))
                st.plotly_chart(gauge, width="stretch")
                st.caption(f"Engine: {s['engine']}")
            with g2:
                st.markdown("**Narrative**")
                st.write(s["summary"])
                counts = pd.Series([i["label"] for i in s["items"]]).value_counts()
                st.write(" · ".join(f"{k}: {v}" for k, v in counts.items()))
            for it in s["items"]:
                icon = "🟢" if it["label"] == "Positive" else "🔴" if it["label"] == "Negative" else "⚪"
                when = it["published"].strftime("%d %b %Y") if it.get("published") else ""
                title = f"[{it['title']}]({it['url']})" if it.get("url") else it["title"]
                extra = f" — _{it['reason']}_" if it.get("reason") else ""
                st.markdown(f"{icon} **{it['score']:+.2f}** {title}  \n<small>{it['publisher']} · {when} · materiality {it['materiality']}</small>{extra}",
                            unsafe_allow_html=True)
    else:
        st.caption(f"{len(d['news'])} recent headlines available. Uses the selected LLM (or VADER offline).")

# ───────────────────────── AI research note ─────────────────────────
with tabs[5]:
    if llm is None:
        st.info("Add an LLM API key in the sidebar to generate a written research note.")
    elif st.button("Generate research note", type="primary"):
        try:
            dres = run_dcf(base, a)
            dcf_summary = {"intrinsic_value": dres["intrinsic_value"], "price": base["price"], "upside": dres["upside"],
                           "wacc": dres["wacc"], "tv_share_of_ev": dres["tv_share_of_ev"], "assumptions": a.to_dict()}
        except ValueError as e:
            dcf_summary = {"error": str(e)}
        sent = st.session_state.get("sent") or analyze_sentiment(llm, base["name"], d["news"])
        payload = {
            "company": {k: base[k] for k in ("name", "sector", "industry", "currency", "price", "market_cap")},
            "ratios": ratios, "dcf": dcf_summary,
            "technicals": {k: v for k, v in tech.items() if k != "items"} | {"signals": [f"{n}: {t_}" for n, t_, _ in tech["items"]]},
            "news_sentiment": {"overall": sent["overall"], "label": sent["label"], "summary": sent["summary"],
                               "headlines": [f"{i['label']}: {i['title']}" for i in sent["items"][:10]]},
            "analyst_target_mean": base["analyst_target_mean"],
        }
        with st.spinner("Writing the note…"):
            try:
                st.session_state.note = research_note(llm, payload)
            except Exception as e:
                st.error(f"LLM error: {e}")
    if st.session_state.get("note"):
        st.markdown(st.session_state.note)
        st.download_button("Download (.md)", st.session_state.note, file_name=f"{d['ticker']}_FinSight_note.md")
