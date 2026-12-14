"""GenAI features: DCF assumption suggestions, news sentiment, and a written research note."""
from __future__ import annotations

import json
from typing import Any

from .dcf import DCFAssumptions, heuristic_assumptions
from .llm import LLM

ANALYST_SYSTEM = (
    "You are a senior equity research analyst (CFA). You are careful, quantitative and conservative. "
    "You never invent data: you reason only from the facts provided."
)

# Hard bounds so a bad model reply can never produce an absurd valuation.
BOUNDS = {
    "growth_start": (-0.20, 0.60), "growth_end": (-0.05, 0.20), "fcf_margin": (-0.10, 0.60),
    "risk_free": (0.0, 0.15), "equity_risk_premium": (0.02, 0.12), "beta": (0.3, 3.0),
    "cost_of_debt": (0.0, 0.20), "tax_rate": (0.0, 0.40), "terminal_growth": (0.0, 0.05),
}


def suggest_assumptions(llm: LLM | None, base: dict[str, Any], ratios: dict, news: list[dict]) -> DCFAssumptions:
    fallback = heuristic_assumptions(base)
    if llm is None:
        return fallback
    facts = {k: v for k, v in base.items() if k not in ("revenue_history",)}
    prompt = f"""Propose base-case DCF assumptions for {base['name']} ({base.get('sector')}/{base.get('industry')}).
Model: 5-year revenue-driven two-stage FCFF DCF. Revenue growth fades linearly from growth_start (yr 1) to growth_end (yr 5);
FCFF margin moves linearly from the recent average to fcf_margin by yr 5; Gordon-growth terminal value; CAPM cost of equity.

COMPANY FACTS (currency {base['currency']}):
{json.dumps(facts, default=str, indent=1)}

KEY RATIOS:
{json.dumps(ratios, default=str, indent=1)}

RECENT HEADLINES:
{json.dumps([n['title'] for n in news[:10]])}

RULE-BASED STARTING POINT (you may deviate with reasons):
{json.dumps({k: v for k, v in fallback.to_dict().items() if k != 'rationale'})}

Rules: all rates are decimals (0.05 = 5%). terminal_growth must not exceed risk_free and should be <= 0.04.
Use a risk_free and equity_risk_premium appropriate to the {base['currency']} market.

Return JSON with exactly these keys:
{{"growth_start": float, "growth_end": float, "fcf_margin": float, "risk_free": float, "equity_risk_premium": float,
 "beta": float, "cost_of_debt": float, "tax_rate": float, "terminal_growth": float,
 "rationale": {{"growth": str, "margin": str, "discount_rate": str, "terminal": str, "key_risks": str}}}}"""
    try:
        data = llm.complete_json(ANALYST_SYSTEM, prompt, max_tokens=1200)
        vals = fallback.to_dict()
        for k, (lo, hi) in BOUNDS.items():
            if k in data:
                vals[k] = round(min(max(float(data[k]), lo), hi), 4)
        vals["terminal_growth"] = min(vals["terminal_growth"], vals["risk_free"])
        r = data.get("rationale") or {}
        vals["rationale"] = {str(k): str(v) for k, v in r.items()} | {"_source": f"AI ({llm.provider}: {llm.model})"}
        return DCFAssumptions(**vals)
    except Exception as e:  # never break the app because of the LLM
        fallback.rationale["_source"] += f" (AI call failed: {e})"
        return fallback


def analyze_sentiment(llm: LLM | None, company: str, news: list[dict]) -> dict[str, Any]:
    """Per-headline sentiment in [-1, 1] with labels; LLM if available, else VADER."""
    if not news:
        return {"items": [], "overall": 0.0, "label": "Neutral", "summary": "No recent news found.", "engine": "—"}
    items = news[:20]
    if llm is not None:
        listing = "\n".join(f"{i}. {n['title']} — {n['summary'][:200]}" for i, n in enumerate(items))
        prompt = f"""Classify the likely impact of each news item on the stock price of {company}.
Consider materiality: earnings beats/misses, guidance, regulation, litigation, M&A, management change > generic market commentary.

{listing}

Return JSON: {{"items": [{{"i": int, "score": float between -1 and 1, "label": "Positive"|"Negative"|"Neutral",
"materiality": "High"|"Medium"|"Low", "reason": str (max 15 words)}}],
"summary": str (2-3 sentences on the overall news narrative and what it means for investors)}}"""
        try:
            data = llm.complete_json(ANALYST_SYSTEM, prompt, max_tokens=2500)
            by_i = {int(x["i"]): x for x in data.get("items", []) if "i" in x}
            weights = {"High": 3, "Medium": 2, "Low": 1}
            rows, num, den = [], 0.0, 0.0
            for i, n in enumerate(items):
                x = by_i.get(i, {})
                s = max(-1.0, min(1.0, float(x.get("score", 0))))
                w = weights.get(x.get("materiality", "Low"), 1)
                num, den = num + s * w, den + w
                rows.append({**n, "score": s, "label": x.get("label", _label(s)),
                             "materiality": x.get("materiality", "Low"), "reason": x.get("reason", "")})
            overall = num / den if den else 0.0
            return {"items": rows, "overall": overall, "label": _label(overall),
                    "summary": data.get("summary", ""), "engine": f"{llm.provider}: {llm.model}"}
        except Exception as e:
            res = _vader(items)
            res["engine"] += f" (AI call failed: {e})"
            return res
    return _vader(items)


def _label(s: float) -> str:
    return "Positive" if s > 0.15 else "Negative" if s < -0.15 else "Neutral"


def _vader(items: list[dict]) -> dict[str, Any]:
    from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
    sia = SentimentIntensityAnalyzer()
    rows = []
    for n in items:
        s = sia.polarity_scores(f"{n['title']}. {n['summary']}")["compound"]
        rows.append({**n, "score": s, "label": _label(s), "materiality": "—", "reason": ""})
    overall = sum(r["score"] for r in rows) / len(rows)
    return {"items": rows, "overall": overall, "label": _label(overall),
            "summary": "Lexicon-based (VADER) scoring. Add an LLM API key for context-aware financial sentiment.",
            "engine": "VADER (offline)"}


def research_note(llm: LLM, payload: dict[str, Any]) -> str:
    prompt = f"""Write a concise equity research note in Markdown using ONLY the data below.
Sections: **Investment Summary** (with a Buy / Hold / Sell style view and a one-line thesis), **Business & Financial Quality**,
**Valuation (DCF)** — discuss intrinsic value vs price and how sensitive it is to the assumptions,
**Technical Picture**, **News & Sentiment**, **Key Risks**, **What Would Change Our View**.
Quote the numbers. Keep it under 600 words. End with a one-line disclaimer that this is not investment advice.

DATA:
{json.dumps(payload, default=str, indent=1)}"""
    return llm.complete(ANALYST_SYSTEM, prompt, max_tokens=2000, temperature=0.3)
