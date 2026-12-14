import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from fake_data import fake_company  # noqa: E402
from finsight import ai  # noqa: E402
from finsight.dcf import DCFAssumptions, company_baseline, heuristic_assumptions, run_dcf, sensitivity  # noqa: E402
from finsight.llm import extract_json  # noqa: E402
from finsight.ratios import compute_ratios  # noqa: E402
from finsight.technicals import add_indicators, signals  # noqa: E402


@pytest.fixture
def d():
    return fake_company()


def test_news_parsing_both_formats(d):
    assert len(d["news"]) == 3
    assert d["news"][0]["publisher"] == "Reuters" and d["news"][0]["url"] == "https://example.com/a"
    assert d["news"][1]["publisher"] == "Bloomberg" and d["news"][1]["published"] is not None


def test_ratios(d):
    r = compute_ratios(d)
    assert r["Profitability"]["Gross Margin"] == pytest.approx(0.46)
    assert r["Profitability"]["Net Margin"] == pytest.approx(0.25)
    assert r["Liquidity & Leverage"]["Debt/Equity"] == pytest.approx(100 / 70)
    assert r["Growth"]["Revenue YoY"] == pytest.approx(416 / 391 - 1)
    assert 0 < r["Valuation"]["Dividend Yield"] < 0.05


def test_dcf_hand_check(d):
    base = company_baseline(d)
    a = DCFAssumptions(growth_start=0.05, growth_end=0.05, fcf_margin=0.25, risk_free=0.04,
                       equity_risk_premium=0.05, beta=1.0, cost_of_debt=0.05, tax_rate=0.2, terminal_growth=0.02)
    base["avg_fcff_margin"] = 0.25  # flat margin for a closed-form check
    r = 0.09
    res = run_dcf(base, a, wacc_override=r)
    fcfs = [base["revenue"] * 1.05 ** t * 0.25 for t in range(1, 6)]
    pv = sum(f / (1 + r) ** (t - 0.5) for t, f in enumerate(fcfs, 1))
    tv = fcfs[-1] * 1.02 / (r - 0.02) / (1 + r) ** 4.5
    expected = (pv + tv - base["net_debt"]) / base["shares"]
    assert res["intrinsic_value"] == pytest.approx(expected, rel=1e-9)


def test_heuristic_and_sensitivity(d):
    base = company_baseline(d)
    a = heuristic_assumptions(base)
    assert 0 < a.terminal_growth < a.risk_free
    res = run_dcf(base, a)
    assert res["intrinsic_value"] > 0
    grid = sensitivity(base, a, res["wacc"])
    assert grid.shape == (5, 5)
    assert grid.iloc[0, 2] > grid.iloc[-1, 2]  # higher WACC -> lower value


def test_technicals(d):
    df = add_indicators(d["history"])
    assert df["RSI"].between(0, 100).all()
    s = signals(df)
    assert s["label"] in {"Bullish", "Bearish", "Neutral"} and -1 <= s["score"] <= 1


def test_extract_json():
    assert extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert extract_json('Sure! Here you go: {"a": [1,2]} hope it helps') == {"a": [1, 2]}


class FakeLLM:
    provider, model = "Fake", "fake-1"

    def __init__(self, reply):
        self.reply = reply

    def complete_json(self, *_a, **_k):
        return extract_json(self.reply)


def test_ai_assumptions_are_clamped(d):
    base = company_baseline(d)
    reply = json.dumps({"growth_start": 5.0, "growth_end": 0.04, "fcf_margin": 0.27, "risk_free": 0.043,
                        "equity_risk_premium": 0.05, "beta": 1.1, "cost_of_debt": 0.05, "tax_rate": 0.16,
                        "terminal_growth": 0.09, "rationale": {"growth": "x"}})
    a = ai.suggest_assumptions(FakeLLM(reply), base, compute_ratios(d), d["news"])
    assert a.growth_start == 0.60 and a.terminal_growth == 0.043 and a.rationale["_source"].startswith("AI")


def test_ai_failure_falls_back(d):
    base = company_baseline(d)
    a = ai.suggest_assumptions(FakeLLM("not json at all"), base, compute_ratios(d), d["news"])
    assert "Heuristic" in a.rationale["_source"]


def test_sentiment_llm_and_vader(d):
    reply = json.dumps({"items": [{"i": 0, "score": 0.8, "label": "Positive", "materiality": "High", "reason": "beat"},
                                  {"i": 1, "score": -0.6, "label": "Negative", "materiality": "Medium", "reason": "probe"}],
                        "summary": "Mixed."})
    s = ai.analyze_sentiment(FakeLLM(reply), "Test", d["news"])
    assert s["items"][0]["label"] == "Positive" and s["overall"] == pytest.approx((0.8 * 3 - 0.6 * 2) / 6)
    v = ai.analyze_sentiment(None, "Test", d["news"])
    assert v["engine"].startswith("VADER") and v["items"][0]["score"] > 0
