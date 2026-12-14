"""Revenue-driven, two-stage FCFF discounted cash flow model."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from .data import latest, row

# Editable defaults by currency (risk-free %, equity risk premium %). Override in the UI.
MARKET_DEFAULTS = {
    "USD": (4.2, 4.5),
    "INR": (6.6, 7.3),
    "EUR": (2.7, 5.5),
    "GBP": (4.5, 5.0),
    "JPY": (1.5, 5.5),
}


@dataclass
class DCFAssumptions:
    years: int = 5
    growth_start: float = 0.08      # revenue growth in year 1
    growth_end: float = 0.04        # revenue growth in final explicit year (linear fade)
    fcf_margin: float = 0.15        # target FCFF / revenue, reached linearly by final year
    risk_free: float = 0.042
    equity_risk_premium: float = 0.045
    beta: float = 1.0
    cost_of_debt: float = 0.05      # pre-tax
    tax_rate: float = 0.21
    terminal_growth: float = 0.025
    rationale: dict[str, str] = field(default_factory=dict)

    @property
    def cost_of_equity(self) -> float:
        return self.risk_free + self.beta * self.equity_risk_premium

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def company_baseline(d: dict[str, Any]) -> dict[str, Any]:
    """Facts the DCF (and the LLM) start from."""
    inc, bal, cf, info = d["income"], d["balance"], d["cashflow"], d["info"]
    rev_s = row(inc, "Total Revenue", "Operating Revenue").dropna()
    ocf_s = row(cf, "Operating Cash Flow").dropna()
    capex_s = row(cf, "Capital Expenditure").dropna()
    int_s = row(inc, "Interest Expense", "Interest Expense Non Operating").dropna()

    pretax, tax = latest(inc, "Pretax Income"), latest(inc, "Tax Provision")
    eff_tax = tax / pretax if pretax and tax is not None and pretax > 0 else None
    eff_tax = eff_tax if eff_tax is not None and 0 <= eff_tax <= 0.45 else None
    t = eff_tax if eff_tax is not None else 0.25

    # FCFF = OCF + after-tax interest - capex  (yfinance capex is negative)
    fcff = None
    if not ocf_s.empty and not capex_s.empty:
        idx = ocf_s.index.intersection(capex_s.index)
        intr = int_s.reindex(idx).fillna(0).abs()
        fcff = (ocf_s[idx] + intr * (1 - t) + capex_s[idx])
    fcff_margins = (fcff / rev_s.reindex(fcff.index)).dropna() if fcff is not None and not rev_s.empty else pd.Series(dtype=float)

    growth = rev_s.pct_change().dropna()
    debt = latest(bal, "Total Debt") or 0.0
    cash = latest(bal, "Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents") or 0.0
    interest = abs(int_s.iloc[-1]) if not int_s.empty else None
    price = float(d["history"]["Close"].iloc[-1])
    shares = info.get("sharesOutstanding") or latest(bal, "Ordinary Shares Number", "Share Issued")

    return {
        "name": info.get("longName") or info.get("shortName") or d["ticker"],
        "sector": info.get("sector"),
        "industry": info.get("industry"),
        "currency": info.get("currency") or "USD",
        "price": price,
        "shares": shares,
        "market_cap": info.get("marketCap") or (price * shares if shares else None),
        "revenue": float(rev_s.iloc[-1]) if not rev_s.empty else None,
        "revenue_history": {str(k)[:10]: float(v) for k, v in rev_s.items()},
        "revenue_growth_history": {str(k)[:10]: round(float(v), 4) for k, v in growth.items()},
        "fcff_margin_history": {str(k)[:10]: round(float(v), 4) for k, v in fcff_margins.items()},
        "avg_fcff_margin": float(fcff_margins.tail(3).mean()) if not fcff_margins.empty else None,
        "last_fcff": float(fcff.iloc[-1]) if fcff is not None and not fcff.empty else None,
        "debt": debt,
        "cash": cash,
        "net_debt": debt - cash,
        "beta": info.get("beta"),
        "effective_tax_rate": eff_tax,
        "implied_cost_of_debt": (interest / debt) if interest and debt > 0 else None,
        "analyst_growth_estimate": info.get("revenueGrowth"),
        "analyst_target_mean": info.get("targetMeanPrice"),
    }


def heuristic_assumptions(base: dict[str, Any]) -> DCFAssumptions:
    """Rule-based defaults used when no LLM key is configured."""
    rf, erp = MARKET_DEFAULTS.get(base["currency"], (4.2, 5.0))
    hist_g = list(base["revenue_growth_history"].values())
    g_hist = float(np.median(hist_g)) if hist_g else 0.05
    g_start = float(np.clip(g_hist, -0.05, 0.30))
    tg = min(rf / 100 * 0.6, 0.04)
    margin = base["avg_fcff_margin"]
    margin = float(np.clip(margin, 0.02, 0.45)) if margin is not None else 0.10
    beta = base["beta"] if base["beta"] and 0.3 < base["beta"] < 3 else 1.0
    kd = base["implied_cost_of_debt"]
    kd = float(np.clip(kd, rf / 100, rf / 100 + 0.08)) if kd else rf / 100 + 0.015
    return DCFAssumptions(
        growth_start=round(g_start, 4),
        growth_end=round(max(min(g_start, 0.06), tg), 4),
        fcf_margin=round(margin, 4),
        risk_free=rf / 100,
        equity_risk_premium=erp / 100,
        beta=round(beta, 2),
        cost_of_debt=round(kd, 4),
        tax_rate=round(base["effective_tax_rate"] or 0.25, 4),
        terminal_growth=round(tg, 4),
        rationale={"_source": "Heuristic: median historical growth, 3-yr avg FCFF margin, Yahoo beta, market defaults."},
    )


def wacc(a: DCFAssumptions, market_cap: float | None, debt: float) -> tuple[float, float]:
    """Returns (WACC, equity weight)."""
    e = market_cap or 0.0
    total = e + debt
    we = e / total if total > 0 else 1.0
    return we * a.cost_of_equity + (1 - we) * a.cost_of_debt * (1 - a.tax_rate), we


def run_dcf(base: dict[str, Any], a: DCFAssumptions, wacc_override: float | None = None) -> dict[str, Any]:
    if not base.get("revenue") or not base.get("shares"):
        raise ValueError("Revenue or share count unavailable — DCF cannot be run for this ticker.")
    r, we = wacc(a, base["market_cap"], base["debt"])
    if wacc_override is not None:
        r = wacc_override
    if r <= a.terminal_growth:
        raise ValueError("WACC must exceed terminal growth.")

    n = a.years
    growths = np.linspace(a.growth_start, a.growth_end, n)
    start_margin = base["avg_fcff_margin"] if base["avg_fcff_margin"] is not None else a.fcf_margin
    margins = np.linspace(start_margin, a.fcf_margin, n + 1)[1:]

    rev, rows = base["revenue"], []
    for i in range(n):
        rev *= 1 + growths[i]
        fcf = rev * margins[i]
        df_ = 1 / (1 + r) ** (i + 0.5)  # mid-year convention
        rows.append({"Year": i + 1, "Revenue Growth": growths[i], "Revenue": rev,
                     "FCFF Margin": margins[i], "FCFF": fcf, "Discount Factor": df_, "PV of FCFF": fcf * df_})
    proj = pd.DataFrame(rows)

    tv = proj["FCFF"].iloc[-1] * (1 + a.terminal_growth) / (r - a.terminal_growth)
    pv_tv = tv / (1 + r) ** (n - 0.5)
    ev = proj["PV of FCFF"].sum() + pv_tv
    equity = ev - base["net_debt"]
    per_share = equity / base["shares"]
    return {
        "projection": proj,
        "wacc": r,
        "equity_weight": we,
        "cost_of_equity": a.cost_of_equity,
        "terminal_value": tv,
        "pv_terminal": pv_tv,
        "enterprise_value": ev,
        "equity_value": equity,
        "intrinsic_value": per_share,
        "upside": per_share / base["price"] - 1,
        "tv_share_of_ev": pv_tv / ev if ev else None,
    }


def sensitivity(base: dict[str, Any], a: DCFAssumptions, center_wacc: float,
                wacc_step: float = 0.01, g_step: float = 0.005, size: int = 5) -> pd.DataFrame:
    half = size // 2
    waccs = [center_wacc + (i - half) * wacc_step for i in range(size)]
    gs = [a.terminal_growth + (j - half) * g_step for j in range(size)]
    grid = {}
    for g in gs:
        col = []
        for w in waccs:
            if w <= g:
                col.append(np.nan)
                continue
            b = DCFAssumptions(**{**a.to_dict(), "terminal_growth": g})
            col.append(run_dcf(base, b, wacc_override=w)["intrinsic_value"])
        grid[f"g={g * 100:.1f}%"] = col
    return pd.DataFrame(grid, index=[f"WACC={w * 100:.1f}%" for w in waccs])
