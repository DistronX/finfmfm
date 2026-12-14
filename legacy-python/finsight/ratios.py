"""Key financial ratios computed from raw statements (with Yahoo 'info' as fallback)."""
from __future__ import annotations

import math
from typing import Any

import pandas as pd

from .data import latest, row


def _div(a, b):
    if a is None or b is None or b == 0 or (isinstance(a, float) and math.isnan(a)) or (isinstance(b, float) and math.isnan(b)):
        return None
    return a / b


def _cagr(series: pd.Series) -> float | None:
    s = series.dropna()
    if len(s) < 2 or s.iloc[0] <= 0 or s.iloc[-1] <= 0:
        return None
    years = len(s) - 1
    return (s.iloc[-1] / s.iloc[0]) ** (1 / years) - 1


def compute_ratios(d: dict[str, Any]) -> dict[str, dict[str, float | None]]:
    inc, bal, cf, info = d["income"], d["balance"], d["cashflow"], d["info"]
    price = float(d["history"]["Close"].iloc[-1])

    revenue = latest(inc, "Total Revenue", "Operating Revenue")
    gross = latest(inc, "Gross Profit")
    ebit = latest(inc, "Operating Income", "EBIT")
    ebitda = latest(inc, "EBITDA", "Normalized EBITDA")
    net = latest(inc, "Net Income", "Net Income Common Stockholders")
    interest = latest(inc, "Interest Expense", "Interest Expense Non Operating")
    pretax = latest(inc, "Pretax Income")
    tax = latest(inc, "Tax Provision")

    assets = latest(bal, "Total Assets")
    equity = latest(bal, "Stockholders Equity", "Common Stock Equity", "Total Equity Gross Minority Interest")
    debt = latest(bal, "Total Debt") or 0.0
    cash = latest(bal, "Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents") or 0.0
    cur_assets = latest(bal, "Current Assets")
    cur_liab = latest(bal, "Current Liabilities")
    inventory = latest(bal, "Inventory") or 0.0

    ocf = latest(cf, "Operating Cash Flow")
    capex = latest(cf, "Capital Expenditure")
    fcf = latest(cf, "Free Cash Flow")
    if fcf is None and ocf is not None and capex is not None:
        fcf = ocf + capex  # capex is negative in yfinance

    shares = info.get("sharesOutstanding") or latest(bal, "Ordinary Shares Number", "Share Issued")
    mcap = info.get("marketCap") or (price * shares if shares else None)
    ev = (mcap + debt - cash) if mcap else None
    eps = _div(net, shares)

    tax_rate = _div(tax, pretax)
    invested_capital = (equity or 0) + debt - cash
    nopat = ebit * (1 - (tax_rate if tax_rate is not None and 0 <= tax_rate <= 0.5 else 0.25)) if ebit is not None else None

    return {
        "Valuation": {
            "Market Cap": mcap,
            "Enterprise Value": ev,
            "P/E (TTM)": _div(price, eps) if eps and eps > 0 else info.get("trailingPE"),
            "Forward P/E": info.get("forwardPE"),
            "P/B": _div(mcap, equity) if equity and equity > 0 else info.get("priceToBook"),
            "P/S": _div(mcap, revenue),
            "EV/EBITDA": _div(ev, ebitda) if ebitda and ebitda > 0 else None,
            "FCF Yield": _div(fcf, mcap),
            "Dividend Yield": _div_yield(d["history"], price, info),
        },
        "Profitability": {
            "Gross Margin": _div(gross, revenue),
            "Operating Margin": _div(ebit, revenue),
            "EBITDA Margin": _div(ebitda, revenue),
            "Net Margin": _div(net, revenue),
            "FCF Margin": _div(fcf, revenue),
            "ROE": _div(net, equity) if equity and equity > 0 else None,
            "ROA": _div(net, assets),
            "ROIC": _div(nopat, invested_capital) if invested_capital > 0 else None,
        },
        "Liquidity & Leverage": {
            "Current Ratio": _div(cur_assets, cur_liab),
            "Quick Ratio": _div((cur_assets or 0) - inventory, cur_liab) if cur_assets else None,
            "Debt/Equity": _div(debt, equity) if equity and equity > 0 else None,
            "Net Debt/EBITDA": _div(debt - cash, ebitda) if ebitda and ebitda > 0 else None,
            "Interest Coverage": _div(ebit, abs(interest)) if interest else None,
        },
        "Growth": {
            "Revenue CAGR": _cagr(row(inc, "Total Revenue", "Operating Revenue")),
            "Net Income CAGR": _cagr(row(inc, "Net Income")),
            "FCF CAGR": _cagr(row(cf, "Free Cash Flow")),
            "Revenue YoY": _yoy(row(inc, "Total Revenue", "Operating Revenue")),
        },
    }


def _div_yield(hist: pd.DataFrame, price: float, info: dict) -> float | None:
    if "Dividends" in hist.columns and len(hist):
        cutoff = hist.index[-1] - pd.Timedelta(days=365)
        ttm = float(hist.loc[hist.index > cutoff, "Dividends"].sum())
        if ttm > 0 and price > 0:
            return ttm / price
    v = info.get("trailingAnnualDividendYield")
    return float(v) if v else None


def _yoy(s: pd.Series) -> float | None:
    s = s.dropna()
    if len(s) < 2 or s.iloc[-2] == 0:
        return None
    return s.iloc[-1] / s.iloc[-2] - 1


PERCENT_KEYS = {
    "FCF Yield", "Dividend Yield", "Gross Margin", "Operating Margin", "EBITDA Margin", "Net Margin",
    "FCF Margin", "ROE", "ROA", "ROIC", "Revenue CAGR", "Net Income CAGR", "FCF CAGR", "Revenue YoY",
}
MONEY_KEYS = {"Market Cap", "Enterprise Value"}


def fmt_big(v: float | None, currency: str = "") -> str:
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return "—"
    sign = "-" if v < 0 else ""
    v = abs(v)
    for unit, div in (("T", 1e12), ("B", 1e9), ("M", 1e6), ("K", 1e3)):
        if v >= div:
            return f"{sign}{currency}{v / div:,.2f}{unit}"
    return f"{sign}{currency}{v:,.2f}"


def fmt_ratio(key: str, v: float | None, currency: str = "") -> str:
    if v is None or (isinstance(v, float) and math.isnan(v)):
        return "—"
    if key in PERCENT_KEYS:
        return f"{v * 100:.1f}%"
    if key in MONEY_KEYS:
        return fmt_big(v, currency)
    return f"{v:.2f}x" if "/" in key or "Coverage" in key or "Ratio" in key else f"{v:.2f}"
