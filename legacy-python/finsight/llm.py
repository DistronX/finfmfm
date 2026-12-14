"""Thin multi-provider LLM client. Anthropic natively; OpenAI, Gemini and Groq via the OpenAI SDK."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass

PROVIDERS = {
    # name: (default model, base_url or None, env var)
    "Anthropic (Claude)": ("claude-sonnet-5-5", None, "ANTHROPIC_API_KEY"),
    "OpenAI": ("gpt-4o-mini", None, "OPENAI_API_KEY"),
    "Google Gemini": ("gemini-2.5-flash", "https://generativelanguage.googleapis.com/v1beta/openai/", "GEMINI_API_KEY"),
    "Groq (free tier)": ("llama-3.3-70b-versatile", "https://api.groq.com/openai/v1", "GROQ_API_KEY"),
}


@dataclass
class LLM:
    provider: str
    api_key: str
    model: str

    def complete(self, system: str, user: str, max_tokens: int = 1500, temperature: float = 0.2) -> str:
        if self.provider.startswith("Anthropic"):
            import anthropic
            client = anthropic.Anthropic(api_key=self.api_key)
            msg = client.messages.create(
                model=self.model, max_tokens=max_tokens, temperature=temperature,
                system=system, messages=[{"role": "user", "content": user}],
            )
            return "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")

        from openai import OpenAI
        _, base_url, _ = PROVIDERS[self.provider]
        client = OpenAI(api_key=self.api_key, base_url=base_url) if base_url else OpenAI(api_key=self.api_key)
        resp = client.chat.completions.create(
            model=self.model, max_tokens=max_tokens, temperature=temperature,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        )
        return resp.choices[0].message.content or ""

    def complete_json(self, system: str, user: str, max_tokens: int = 1500) -> dict | list:
        text = self.complete(system + "\nRespond with valid JSON only — no prose, no markdown fences.", user, max_tokens)
        return extract_json(text)


def extract_json(text: str):
    """Parse the first JSON object/array in an LLM response (tolerates ```json fences and chatter)."""
    text = re.sub(r"```(?:json)?", "", text).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    for open_c, close_c in (("{", "}"), ("[", "]")):
        start = text.find(open_c)
        end = text.rfind(close_c)
        if start != -1 and end > start:
            try:
                return json.loads(text[start:end + 1])
            except json.JSONDecodeError:
                continue
    raise ValueError("Model did not return parseable JSON.")
