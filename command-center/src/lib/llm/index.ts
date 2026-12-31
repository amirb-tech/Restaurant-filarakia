import { env } from "../env";
import { loadIntegration } from "../integrations/store";
import { anthropicProvider } from "./anthropic";
import { openAiProvider } from "./openai";
import type { LlmProvider } from "./types";

/** Resolves an organization's provider. A key saved in the app wins over the server-wide environment key. Null means not configured. */
export async function getProvider(orgId: string, id: "anthropic" | "openai"): Promise<LlmProvider | null> {
  const i = await loadIntegration(orgId, id);
  if (id === "anthropic") {
    const key = i?.secrets?.api_key ?? env().ANTHROPIC_API_KEY;
    return key ? anthropicProvider(key, env().ANTHROPIC_BASE_URL) : null;
  }
  if (!i?.secrets?.api_key) return null;
  return openAiProvider({ apiKey: i.secrets.api_key, inputPrice: Number(i.config.input_price), outputPrice: Number(i.config.output_price), defaultModel: String(i.config.model) });
}
export * from "./types";
