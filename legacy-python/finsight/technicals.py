"""Technical indicators implemented with pandas (no TA-Lib dependency)."""
from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


def add_indicators(hist: pd.DataFrame) -> pd.DataFrame:
    df = hist.copy()
    c, h, l = df["Close"], df["High"], df["Low"]
    for n in (20, 50, 200):
        df[f"SMA{n}"] = c.rolling(n).mean()
    df["EMA12"] = c.ewm(span=12, adjust=False).mean()
    df["EMA26"] = c.ewm(span=26, adjust=False).mean()
    df["MACD"] = df["EMA12"] - df["EMA26"]
    df["MACD_signal"] = df["MACD"].ewm(span=9, adjust=False).mean()
    df["MACD_hist"] = df["MACD"] - df["MACD_signal"]

    delta = c.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    rs = gain / loss.replace(0, np.nan)
    df["RSI"] = (100 - 100 / (1 + rs)).fillna(100)

    std = c.rolling(20).std()
    df["BB_upper"] = df["SMA20"] + 2 * std
    df["BB_lower"] = df["SMA20"] - 2 * std

    tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
    df["ATR"] = tr.ewm(alpha=1 / 14, adjust=False).mean()
    return df


def signals(df: pd.DataFrame) -> dict[str, Any]:
    """Rule-based read of the latest bar. Score in [-1, 1]."""
    last = df.iloc[-1]
    c = last["Close"]
    out: list[tuple[str, str, int]] = []

    def add(name, text, vote):
        out.append((name, text, vote))

    if not np.isnan(last["SMA200"]):
        add("Trend (200-DMA)", f"Price {'above' if c > last['SMA200'] else 'below'} 200-day average", 1 if c > last["SMA200"] else -1)
    if not np.isnan(last["SMA50"]) and not np.isnan(last["SMA200"]):
        golden = last["SMA50"] > last["SMA200"]
        add("50/200 Cross", "Golden-cross regime (50 > 200)" if golden else "Death-cross regime (50 < 200)", 1 if golden else -1)
    rsi = last["RSI"]
    if rsi > 70:
        add("RSI(14)", f"{rsi:.0f} — overbought", -1)
    elif rsi < 30:
        add("RSI(14)", f"{rsi:.0f} — oversold", 1)
    else:
        add("RSI(14)", f"{rsi:.0f} — neutral", 0)
    add("MACD", "MACD above signal (bullish momentum)" if last["MACD"] > last["MACD_signal"] else "MACD below signal (bearish momentum)",
        1 if last["MACD"] > last["MACD_signal"] else -1)
    if not np.isnan(last["BB_upper"]):
        if c > last["BB_upper"]:
            add("Bollinger", "Closed above upper band (stretched)", -1)
        elif c < last["BB_lower"]:
            add("Bollinger", "Closed below lower band (stretched)", 1)
        else:
            add("Bollinger", "Inside bands", 0)

    score = sum(v for *_, v in out) / max(len(out), 1)
    label = "Bullish" if score > 0.25 else "Bearish" if score < -0.25 else "Neutral"

    window = df.tail(60)
    rets = df["Close"].pct_change().dropna()
    return {
        "items": out,
        "score": score,
        "label": label,
        "support": float(window["Low"].min()),
        "resistance": float(window["High"].max()),
        "atr_pct": float(last["ATR"] / c),
        "volatility_ann": float(rets.tail(252).std() * np.sqrt(252)),
        "return_1m": float(c / df["Close"].iloc[-22] - 1) if len(df) > 22 else None,
        "return_1y": float(c / df["Close"].iloc[-252] - 1) if len(df) > 252 else None,
        "max_drawdown": float((df["Close"] / df["Close"].cummax() - 1).min()),
    }
