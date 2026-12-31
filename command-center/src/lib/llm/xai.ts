import { xaiCost } from "./models";
import { LlmError, type Block, type LlmProvider, type LlmRequest, type LlmResponse, type Msg } from "./types";

type Item = Record<string, any>;

/** Converts the engine's transcript to Responses API input. Grok's own reasoning and search items were kept as opaque blocks and go back unchanged. */
export function toXai(system: string, messages: Msg[]): Item[] {
  const out: Item[] = [{ role: "system", content: system }];
  for (const { role, content } of messages) {
    if (typeof content === "string") { if (content) out.push({ role, content }); continue; }
    for (const b of content ?? []) {
      if (b.type === "text") { if (b.text) out.push({ role, content: b.text }); }
      else if (b.type === "redacted_thinking") { if (b.data.startsWith(OPAQUE)) out.push(JSON.parse(b.data.slice(OPAQUE.length))); }
      else if (b.type === "tool_use") out.push({ type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input) });
      else if (b.type === "tool_result") {
        const text = typeof b.content === "string" ? b.content : (b.content ?? []).flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
        out.push({ type: "function_call_output", call_id: b.tool_use_id, output: (b.is_error ? "ERROR: " : "") + text });
      }
    }
  }
  return out;
}
const OPAQUE = "xai:";

export function fromXai(r: Item): LlmResponse {
  const content: Block[] = []; let calls = 0, searches = 0, refusal: string | undefined;
  for (const o of (r.output ?? []) as Item[]) {
    if (o.type === "message") for (const c of o.content ?? []) { if (c.type === "output_text" && c.text) content.push({ type: "text", text: c.text }); else if (c.type === "refusal") refusal = c.refusal; }
    else if (o.type === "function_call") {
      let input: unknown;
      try { input = JSON.parse(o.arguments || "{}"); } catch { input = { _unparseable: String(o.arguments).slice(0, 2000) }; }
      content.push({ type: "tool_use", id: o.call_id, name: o.name, input }); calls++;
    } else {
      content.push({ type: "redacted_thinking", data: OPAQUE + JSON.stringify(o) });
      if (o.type === "web_search_call") { searches++; content.push({ type: "server_tool_use", id: String(o.id ?? `search_${searches}`), name: "web_search", input: { query: o.action?.query ?? o.action?.url ?? "" } }); }
    }
  }
  const why = r.incomplete_details?.reason as string | undefined, u = r.usage ?? {}, cached = u.input_tokens_details?.cached_tokens ?? 0;
  return {
    content, model: r.model, stopDetail: refusal ?? why ?? r.status,
    stop: refusal || why === "content_filter" ? "refusal" : r.status === "incomplete" ? (why === "max_output_tokens" ? "max_tokens" : "invalid") : r.status !== "completed" ? "invalid" : calls ? "tool_use" : "end",
    usage: { input: (u.input_tokens ?? 0) - cached, cacheRead: cached, cacheWrite: 0, output: Math.max(u.output_tokens ?? 0, (u.total_tokens ?? 0) - (u.input_tokens ?? 0)), // whether output_tokens already counts the thinking has varied
      webSearches: u.server_side_tool_usage_details?.web_search_calls ?? searches,
      ...(typeof u.cost_in_usd_ticks === "number" ? { usd: u.cost_in_usd_ticks / 1e10 } : {}) }, // xAI reports the exact charge: 10^10 ticks are one dollar
  };
}

/** xAI has no "max", and Grok 4.3 stops at "medium". */
export const xaiEffort = (model: string, e: LlmRequest["effort"] = "medium") => (e === "low" || e === "medium" ? e : model.startsWith("grok-4.3") ? "medium" : e === "max" ? "xhigh" : e);

export function xaiProvider(apiKey: string, baseURL?: string): LlmProvider {
  const base = (baseURL || "https://api.grok.com") + "/v1";
  const call = async (path: string, init: RequestInit) => {
    let res: Response;
    try { res = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" } }); }
    catch (e) { throw netError(e, init.signal); }
    if (res.ok) return res;
    const body = await res.json().catch(() => null), msg = String(body?.error?.message ?? body?.error ?? res.statusText);
    if (res.status === 401 || /incorrect api key|invalid api key/i.test(msg)) throw new LlmError("xAI rejected the API key", "auth", false);
    if (res.status === 403) throw new LlmError(`xAI refused the request: ${msg}`.slice(0, 500), "auth", false);
    if (res.status === 429) throw new LlmError("xAI rate limit or credit limit reached", "rate_limit", true);
    throw new LlmError(`xAI error ${res.status}: ${msg}`.slice(0, 500), res.status >= 500 ? "overloaded" : "bad_request", res.status >= 500);
  };
  return {
    id: "xai",
    cost: xaiCost,
    async check(model) {
      const m = await (await call(`/models/${encodeURIComponent(model ?? "grok-4.7")}`, { signal: AbortSignal.timeout(15_000) })).json();
      return { detail: `${m.id} is available` };
    },
    async run(req) {
      const tools = [
        ...(req.tools ?? []).map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema })),
        ...(req.serverTools?.includes("web_search") ? [{ type: "web_search" }] : []),
      ];
      const res = await call("/responses", {
        method: "POST", signal: req.signal,
        body: JSON.stringify({
          model: req.model, input: toXai(req.system, req.messages), max_output_tokens: req.maxTokens ?? 32_000, stream: true,
          store: false, include: ["reasoning.encrypted_content"], reasoning: { effort: xaiEffort(req.model, req.effort) },
          ...(tools.length ? { tools } : {}),
          ...(req.jsonSchema ? { text: { format: { type: "json_schema", name: "output", schema: req.jsonSchema, strict: true } } } : {}),
        }),
      });
      try {
        for await (const e of events(res.body!)) {
          if (e.type === "response.output_text.delta") req.onText?.(e.delta);
          else if (e.type === "response.completed" || e.type === "response.incomplete") return fromXai(e.response);
          else if (e.type === "response.failed" || e.type === "error") throw new LlmError(`xAI error: ${e.response?.error?.message ?? e.message ?? e.error?.message ?? "the reply failed"}`.slice(0, 500), "overloaded", true);
        }
      } catch (e) { throw e instanceof LlmError ? e : netError(e, req.signal); }
      throw new LlmError("The connection to xAI closed before the reply was complete", "network", true);
    },
  };
}
const netError = (e: unknown, signal?: AbortSignal | null) => (signal?.aborted ? new LlmError("Request stopped", "aborted", false) : new LlmError(`Could not reach xAI: ${(e as Error).message}`, "network", true));

/** Reads server-sent events. A chunk can end anywhere, also inside a character. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Item> {
  const dec = new TextDecoder(); let buf = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split(/\r?\n/); buf = lines.pop()!;
    for (const l of lines) { const d = l.startsWith("data:") ? l.slice(5).trim() : ""; if (d && d !== "[DONE]") yield JSON.parse(d); }
  }
}
