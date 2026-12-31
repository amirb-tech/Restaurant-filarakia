import { env } from "../env";
import { loadIntegration } from "../integrations/store";
import { anthropicProvider } from "./anthropic";
import { openAiProvider } from "./openai";
import type { Provider } from "../types";
import type { LlmProvider } from "./types";
import { xaiProvider } from "./xai";

/** Resolves an organization's provider. A key saved in the app wins over the server-wide environment key. Null means not configured. */
export async function getProvider(orgId: string, id: Provider): Promise<LlmProvider | null> {
  const i = await loadIntegration(orgId, id);
  if (id === "anthropic") {
    const key = i?.secrets?.api_key ?? env().ANTHROPIC_API_KEY;
    return key ? anthropicProvider(key, env().ANTHROPIC_BASE_URL) : null;
  }
  if (!i?.secrets?.api_key) return null;
  if (id === "xai") return xaiProvider(i.secrets.api_key, env().XAI_BASE_URL);
  return openAiProvider({ apiKey: i.secrets.api_key, inputPrice: Number(i.config.input_price), outputPrice: Number(i.config.output_price), defaultModel: String(i.config.model) });
}
export * from "./types";
