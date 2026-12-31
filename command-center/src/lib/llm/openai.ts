import { LlmError, type Block, type LlmProvider, type Msg } from "./types";

type OaiMsg = Record<string, unknown>;

/** Converts the engine's transcript to Chat Completions messages. Reasoning and server-tool blocks have no equivalent and are dropped. */
export function toOpenAi(system: string, messages: Msg[]): OaiMsg[] {
  const out: OaiMsg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (!m.content) continue;
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      const text = m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
      const calls = m.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input) } }] : []));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of m.content) {
        if (b.type === "tool_result") {
          const text = typeof b.content === "string" ? b.content : (b.content ?? []).flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
          out.push({ role: "tool", tool_call_id: b.tool_use_id, content: (b.is_error ? "ERROR: " : "") + text });
        } else if (b.type === "text") out.push({ role: m.role, content: b.text });
      }
    }
  }
  return out;
}

export interface OpenAiConfig { apiKey: string; inputPrice: number; outputPrice: number; defaultModel: string }

export function openAiProvider(cfg: OpenAiConfig): LlmProvider {
  const base = "https://api.openai.com/v1";
  const call = async (path: string, init: RequestInit) => {
    let res: Response;
    try { res = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" } }); }
    catch (e) { throw init.signal?.aborted ? new LlmError("Request stopped", "aborted", false) : new LlmError(`Could not reach OpenAI: ${(e as Error).message}`, "network", true); }
    if (res.ok) return res.json();
    const msg = (await res.json().catch(() => null))?.error?.message ?? res.statusText;
    if (res.status === 401 || res.status === 403) throw new LlmError("OpenAI rejected the API key", "auth", false);
    if (res.status === 429) throw new LlmError("OpenAI rate limit or quota reached", "rate_limit", true);
    throw new LlmError(`OpenAI error ${res.status}: ${msg}`.slice(0, 500), res.status >= 500 ? "overloaded" : "bad_request", res.status >= 500);
  };
  return {
    id: "openai",
    cost: (_m, u) => ((u.input + u.cacheRead) * cfg.inputPrice + u.output * cfg.outputPrice) / 1e6,
    async check(model) {
      const m = await call(`/models/${encodeURIComponent(model ?? cfg.defaultModel)}`, { signal: AbortSignal.timeout(15_000) });
      return { detail: `${m.id} is available` };
    },
    async run(req) {
      const r = await call("/chat/completions", {
        method: "POST", signal: req.signal,
        body: JSON.stringify({
          model: req.model, messages: toOpenAi(req.system, req.messages), max_completion_tokens: req.maxTokens ?? 16_000,
          ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
          ...(req.jsonSchema ? { response_format: { type: "json_schema", json_schema: { name: "output", schema: req.jsonSchema, strict: true } } } : {}),
        }),
      });
      const c = r.choices[0], content: Block[] = [];
      if (c.message.content) { content.push({ type: "text", text: c.message.content }); req.onText?.(c.message.content); }
      for (const t of c.message.tool_calls ?? []) {
        let input: unknown;
        try { input = JSON.parse(t.function.arguments || "{}"); } catch { input = { _unparseable: String(t.function.arguments).slice(0, 2000) }; }
        content.push({ type: "tool_use", id: t.id, name: t.function.name, input });
      }
      const cached = r.usage?.prompt_tokens_details?.cached_tokens ?? 0;
      return {
        content, model: r.model, stop: c.message.refusal ? "refusal" : c.finish_reason === "tool_calls" ? "tool_use" : c.finish_reason === "length" ? "max_tokens" : c.finish_reason === "content_filter" ? "refusal" : "end",
        stopDetail: c.message.refusal ?? c.finish_reason,
        usage: { input: (r.usage?.prompt_tokens ?? 0) - cached, cacheRead: cached, cacheWrite: 0, output: r.usage?.completion_tokens ?? 0, webSearches: 0 },
      };
    },
  };
}
