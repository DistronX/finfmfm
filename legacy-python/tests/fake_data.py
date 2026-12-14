"""Synthetic yfinance-shaped data so the app can be tested offline."""
from datetime import datetime, timezone

import numpy as np
import pandas as pd


def fake_company(ticker="TEST", currency="USD"):
    rng = np.random.default_rng(0)
    idx = pd.bdate_range(end="2026-12-04", periods=520)
    close = 150 * np.exp(np.cumsum(rng.normal(0.0006, 0.015, len(idx))))
    hist = pd.DataFrame({
        "Open": close * (1 + rng.normal(0, 0.004, len(idx))),
        "High": close * 1.01, "Low": close * 0.99, "Close": close,
        "Volume": rng.integers(2e7, 6e7, len(idx)), "Dividends": 0.0,
    }, index=idx)
    hist.loc[hist.index[-30], "Dividends"] = 0.26
    hist.loc[hist.index[-120], "Dividends"] = 0.25

    cols = pd.to_datetime(["2025-09-30", "2024-09-30", "2023-09-30", "2022-09-30"])  # newest first, like Yahoo
    rev = np.array([416e9, 391e9, 383e9, 394e9])
    income = pd.DataFrame({c: {
        "Total Revenue": r, "Gross Profit": r * 0.46, "Operating Income": r * 0.31, "EBITDA": r * 0.34,
        "Net Income": r * 0.25, "Pretax Income": r * 0.31, "Tax Provision": r * 0.31 * 0.16,
        "Interest Expense": 3.5e9} for c, r in zip(cols, rev)})
    balance = pd.DataFrame({c: {
        "Total Assets": 360e9, "Stockholders Equity": 70e9, "Total Debt": 100e9,
        "Cash Cash Equivalents And Short Term Investments": 55e9, "Current Assets": 150e9,
        "Current Liabilities": 170e9, "Inventory": 7e9, "Ordinary Shares Number": 14.8e9} for c in cols})
    cashflow = pd.DataFrame({c: {
        "Operating Cash Flow": r * 0.28, "Capital Expenditure": -r * 0.03, "Free Cash Flow": r * 0.25} for c, r in zip(cols, rev)})

    from finsight.data import _clean_stmt, _parse_news
    news_raw = [
        {"content": {"title": "Company beats quarterly earnings estimates, raises guidance", "summary": "Strong services growth.",
                     "provider": {"displayName": "Reuters"}, "pubDate": "2026-12-03T14:00:00Z",
                     "canonicalUrl": {"url": "https://example.com/a"}}},
        {"title": "Regulators open antitrust probe into app store", "publisher": "Bloomberg",
         "link": "https://example.com/b", "providerPublishTime": 1764900000},
        {"content": {"title": "Shares flat ahead of product event", "provider": {"displayName": "CNBC"}}},
    ]
    return {
        "ticker": ticker, "history": hist,
        "info": {"longName": "Test Corp", "sector": "Technology", "industry": "Consumer Electronics",
                 "currency": currency, "sharesOutstanding": 14.8e9, "marketCap": float(close[-1] * 14.8e9),
                 "beta": 1.2, "forwardPE": 28.0, "targetMeanPrice": float(close[-1] * 1.1), "exchange": "NMS"},
        "income": _clean_stmt(income), "balance": _clean_stmt(balance), "cashflow": _clean_stmt(cashflow),
        "news": _parse_news(news_raw), "fetched_at": datetime.now(timezone.utc),
    }
