import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV1 } from "ai";

export type AiProviderId = "gemini" | "anthropic" | "openai" | "groq" | "offline";

export interface RuntimeLlmConfig {
  provider?: AiProviderId;
  apiKey?: string;
  model?: string;
}

export const AI_PROVIDER_CATALOG: Record<
  Exclude<AiProviderId, "offline">,
  { label: string; defaultModel: string; envKey: string }
> = {
  gemini: {
    label: "Google Gemini",
    defaultModel: "gemini-2.5-flash",
    envKey: "GEMINI_API_KEY",
  },
  anthropic: {
    label: "Anthropic Claude",
    defaultModel: "claude-sonnet-4-5",
    envKey: "ANTHROPIC_API_KEY",
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    envKey: "OPENAI_API_KEY",
  },
  groq: {
    label: "Groq (Llama 3.3)",
    defaultModel: "llama-3.3-70b-versatile",
    envKey: "GROQ_API_KEY",
  },
};

export interface ResolvedModelHandle {
  model: LanguageModelV1;
  provider: Exclude<AiProviderId, "offline">;
  modelId: string;
  label: string;
}

/**
 * Resolves a Vercel AI SDK LanguageModelV1 from either explicit runtime config (sidebar/modal)
 * or server environment variables. Returns `null` cleanly when running in zero-key offline mode.
 */
export function resolveLanguageModel(config?: RuntimeLlmConfig): ResolvedModelHandle | null {
  if (config?.provider === "offline") return null;

  const candidates: Exclude<AiProviderId, "offline">[] = config?.provider
    ? [config.provider]
    : ["gemini", "anthropic", "openai", "groq"];

  for (const prov of candidates) {
    const meta = AI_PROVIDER_CATALOG[prov];
    const key = (config?.provider === prov ? config?.apiKey : undefined) || process.env[meta.envKey];
    if (!key || !key.trim()) continue;

    const modelId = (config?.provider === prov && config?.model?.trim()) || meta.defaultModel;

    if (prov === "gemini") {
      const google = createGoogleGenerativeAI({ apiKey: key.trim() });
      return { model: google(modelId), provider: prov, modelId, label: `${meta.label} (${modelId})` };
    }
    if (prov === "anthropic") {
      const anthropic = createAnthropic({ apiKey: key.trim() });
      return { model: anthropic(modelId), provider: prov, modelId, label: `${meta.label} (${modelId})` };
    }
    if (prov === "openai") {
      const openai = createOpenAI({ apiKey: key.trim() });
      return { model: openai(modelId), provider: prov, modelId, label: `${meta.label} (${modelId})` };
    }
    if (prov === "groq") {
      const groq = createOpenAI({
        apiKey: key.trim(),
        baseURL: "https://api.groq.com/openai/v1",
      });
      return { model: groq(modelId), provider: prov, modelId, label: `${meta.label} (${modelId})` };
    }
  }

  return null;
}
