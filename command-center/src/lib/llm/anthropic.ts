import Anthropic from "@anthropic-ai/sdk";
import { ANTHROPIC_MODELS, anthropicCost } from "./models";
import { LlmError, type Block, type LlmProvider, type LlmResponse } from "./types";

type Param = Anthropic.Beta.BetaContentBlockParam;

/** After a mid-reply model fallback, reasoning and tool calls from before the switch must not be sent back. */
export function replayable(content: Anthropic.Beta.BetaContentBlock[]): Param[] {
  const cut = content.findLastIndex((b) => b.type === "fallback");
  if (cut < 0) return content as Param[];
  const answered = new Set(content.flatMap((b) => ("tool_use_id" in b ? [b.tool_use_id] : [])));
  return content.filter((b, i) => i >= cut || b.type === "text" || b.type === "fallback" ||
    (b.type === "server_tool_use" && answered.has(b.id)) || ("tool_use_id" in b && b.type !== "mcp_tool_result")) as Param[];
}

export function toLlmError(e: unknown): LlmError {
  if (e instanceof LlmError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new LlmError("Request stopped", "aborted", false);
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new LlmError("Anthropic rejected the API key", "auth", false);
  if (e instanceof Anthropic.RateLimitError) return new LlmError("Anthropic rate limit reached", "rate_limit", true);
  if (e instanceof Anthropic.APIConnectionError) return new LlmError("Could not reach Anthropic", "network", true);
  if (e instanceof Anthropic.APIError) {
    const s = e.status ?? 0;
    return s >= 500 ? new LlmError(`Anthropic is unavailable (${s})`, "overloaded", true) : new LlmError(`Anthropic rejected the request: ${e.message}`.slice(0, 500), "bad_request", false);
  }
  return new LlmError(e instanceof Error ? e.message : String(e), "unknown", true);
}

export function anthropicProvider(apiKey: string, baseURL?: string): LlmProvider {
  // authToken:null stops the SDK picking up unrelated credentials from the host environment.
  const client = new Anthropic({ apiKey, authToken: null, baseURL: baseURL || "https://api.anthropic.com", maxRetries: 2 });
  return {
    id: "anthropic",
    cost: anthropicCost,
    async check(model) {
      try {
        const m = await client.models.retrieve(model ?? "claude-opus-5-6", undefined, { timeout: 15_000, maxRetries: 0 });
        return { detail: `${m.display_name} is available` };
      } catch (e) { throw toLlmError(e); }
    },
    async run(req): Promise<LlmResponse> {
      const info = ANTHROPIC_MODELS.find((m) => m.id === req.model);
      const tools: Anthropic.Beta.BetaToolUnion[] = [
        ...(req.tools ?? []).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as Anthropic.Beta.BetaTool.InputSchema })),
        ...(req.serverTools?.includes("web_search") ? [{ type: "web_search_20260318" as const, name: "web_search" as const, max_uses: 8 }] : []),
        ...(req.serverTools?.includes("web_fetch") ? [{ type: "web_fetch_20260318" as const, name: "web_fetch" as const, max_uses: 8 }] : []),
      ];
      try {
        const stream = client.beta.messages.stream({
          model: req.model, max_tokens: req.maxTokens ?? 32_000, system: req.system, messages: req.messages,
          cache_control: { type: "ephemeral" },
          output_config: { effort: req.effort ?? "medium", ...(req.jsonSchema ? { format: { type: "json_schema" as const, schema: req.jsonSchema } } : {}) },
          ...(tools.length ? { tools } : {}),
          ...(req.container ? { container: req.container } : {}),
          ...(info?.fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        }, { signal: req.signal });
        if (req.onText) stream.on("text", (d) => req.onText!(d));
        const m = await stream.finalMessage();
        const u = m.usage;
        const stop = ({ end_turn: "end", stop_sequence: "end", tool_use: "tool_use", pause_turn: "pause", max_tokens: "max_tokens", refusal: "refusal" } as Record<string, LlmResponse["stop"]>)[m.stop_reason ?? ""] ?? "invalid";
        return {
          content: replayable(m.content) as Block[], stop, stopDetail: m.stop_details && "category" in m.stop_details ? String(m.stop_details.category ?? "") : m.stop_reason ?? undefined,
          model: m.model, container: m.container?.id ?? undefined,
          usage: { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, webSearches: u.server_tool_use?.web_search_requests ?? 0 },
        };
      } catch (e) { throw toLlmError(e); }
    },
  };
}
