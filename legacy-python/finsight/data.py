"""Live market & fundamental data via yfinance (Yahoo Finance)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pandas as pd
import yfinance as yf


def _clean_stmt(df: pd.DataFrame | None) -> pd.DataFrame:
    """Return statement with columns sorted oldest -> newest and all-NaN columns dropped."""
    if df is None or not isinstance(df, pd.DataFrame) or df.empty:
        return pd.DataFrame()
    df = df.copy()
    df = df.loc[:, df.notna().sum() > 0]
    try:
        df = df.reindex(sorted(df.columns), axis=1)
    except TypeError:
        pass
    return df


def _parse_news(raw: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Normalise yfinance news (handles both the old flat and the newer nested 'content' format)."""
    out = []
    for item in raw or []:
        c = item.get("content", item) if isinstance(item, dict) else {}
        title = c.get("title") or item.get("title")
        if not title:
            continue
        provider = c.get("provider") or {}
        publisher = provider.get("displayName") if isinstance(provider, dict) else None
        publisher = publisher or item.get("publisher") or ""
        url = None
        for key in ("canonicalUrl", "clickThroughUrl"):
            v = c.get(key)
            if isinstance(v, dict) and v.get("url"):
                url = v["url"]
                break
        url = url or item.get("link")
        ts = c.get("pubDate") or c.get("displayTime")
        if ts:
            try:
                published = pd.to_datetime(ts, utc=True).to_pydatetime()
            except Exception:
                published = None
        elif item.get("providerPublishTime"):
            published = datetime.fromtimestamp(item["providerPublishTime"], tz=timezone.utc)
        else:
            published = None
        out.append({
            "title": title.strip(),
            "summary": (c.get("summary") or c.get("description") or "").strip(),
            "publisher": publisher,
            "url": url,
            "published": published,
        })
    return out


def fetch_company(ticker: str, period: str = "2y") -> dict[str, Any]:
    """Fetch everything the app needs for one ticker. Raises ValueError if the ticker is unknown."""
    tk = yf.Ticker(ticker)
    history = tk.history(period=period, auto_adjust=True)
    if history is None or history.empty:
        raise ValueError(f"No price data for '{ticker}'. Check the symbol (e.g. AAPL, RELIANCE.NS, TCS.NS).")
    history.index = pd.to_datetime(history.index).tz_localize(None)

    try:
        info = tk.get_info() or {}
    except Exception:
        info = {}

    def safe(fn):
        try:
            return fn()
        except Exception:
            return None

    try:
        news = _parse_news(tk.get_news(count=20))
    except Exception:
        news = _parse_news(safe(lambda: tk.news))

    return {
        "ticker": ticker.upper(),
        "info": info,
        "history": history,
        "income": _clean_stmt(safe(lambda: tk.income_stmt)),
        "balance": _clean_stmt(safe(lambda: tk.balance_sheet)),
        "cashflow": _clean_stmt(safe(lambda: tk.cashflow)),
        "news": news,
        "fetched_at": datetime.now(timezone.utc),
    }


def row(df: pd.DataFrame, *names: str) -> pd.Series:
    """First matching line item from a statement (oldest -> newest), or an empty Series."""
    if df is None or df.empty:
        return pd.Series(dtype=float)
    for n in names:
        if n in df.index:
            return pd.to_numeric(df.loc[n], errors="coerce")
    return pd.Series(dtype=float)


def latest(df: pd.DataFrame, *names: str) -> float | None:
    s = row(df, *names).dropna()
    return float(s.iloc[-1]) if not s.empty else None
