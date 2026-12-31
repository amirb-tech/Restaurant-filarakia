import http from "node:http";
import { pathToFileURL } from "node:url";

/** A stand-in for the Anthropic API, and for xAI's Responses API, that speaks their streaming protocols. For tests and offline UI work only: it does not think. */
export type MockBlock = { type: "text"; text: string } | { type: "tool_use"; id?: string; name: string; input: unknown };
export interface MockReply { content: MockBlock[]; stop?: string; delayMs?: number; status?: number }
export type MockRequest = { model: string; system: string; messages: { role: string; content: any }[]; tools?: { name: string }[]; output_config?: any };
export type Responder = (r: MockRequest) => MockReply | Promise<MockReply>;
let n = 0;

export function startMock(respond: Responder, port = 0): Promise<{ url: string; requests: MockRequest[]; close: () => void }> {
  const requests: MockRequest[] = [];
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization === "Bearer wrong-key") { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "invalid-argument", error: "Incorrect API key provided: wr***ey." })); }
    if (req.method === "GET" && req.url?.startsWith("/v1/models/")) {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ id: req.url.split("/").pop(), type: "model", display_name: "Mock model", created_at: "2026-01-01T00:00:00Z" }));
    }
    let raw = ""; for await (const c of req) raw += c;
    const body = JSON.parse(raw) as MockRequest; requests.push(body);
    const r = await respond(body);
    if (r.delayMs) await new Promise((s) => setTimeout(s, r.delayMs));
    if (r.status) { res.writeHead(r.status, { "content-type": "application/json", "x-should-retry": "false" }); return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "mock error" } })); }
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (req.url === "/v1/responses") {
      const ev = (type: string, d: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`), id = ++n;
      ev("response.created", { response: { id: `resp_${id}`, status: "in_progress", output: [] } });
      for (const b of r.content) if (b.type === "text") for (const delta of b.text.match(/[\s\S]{1,24}/g) ?? []) ev("response.output_text.delta", { delta });
      const searched = (body as any).tools?.some((t: any) => t.type === "web_search");
      ev("response.completed", { response: { id: `resp_${id}`, model: body.model, status: "completed", output: [
        { type: "reasoning", id: `rs_${id}`, summary: [], encrypted_content: `secret-${id}` },
        ...(searched ? [{ type: "web_search_call", id: `ws_${id}`, status: "completed", action: { type: "search", query: "mock query" } }] : []),
        ...r.content.map((b) => (b.type === "text" ? { type: "message", role: "assistant", content: [{ type: "output_text", text: b.text }] } : { type: "function_call", call_id: b.id ?? `call_${++n}`, name: b.name, arguments: JSON.stringify(b.input) })),
      ], usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 200, total_tokens: 1200, cost_in_usd_ticks: 50_000_000 } } });
      return res.end();
    }
    const send = (type: string, d: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    const usage = { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    send("message_start", { message: { id: `msg_${++n}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    for (const [index, b] of r.content.entries()) {
      if (b.type === "text") {
        send("content_block_start", { index, content_block: { type: "text", text: "" } });
        for (const part of b.text.match(/[\s\S]{1,24}/g) ?? []) { send("content_block_delta", { index, delta: { type: "text_delta", text: part } }); if (port) await new Promise((s) => setTimeout(s, 12)); }
      } else {
        send("content_block_start", { index, content_block: { type: "tool_use", id: b.id ?? `toolu_${++n}`, name: b.name, input: {} } });
        send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
      }
      send("content_block_stop", { index });
    }
    send("message_delta", { delta: { stop_reason: r.stop ?? (r.content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn"), stop_sequence: null }, usage: { output_tokens: 200 } });
    send("message_stop", {}); res.end();
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, requests, close: () => { server.closeAllConnections(); server.close(); } })));
}
export const lastText = (r: MockRequest): string => { if (!r.messages) { const i = (r as any).input.at(-1); return i.content ?? i.output; } const c = r.messages.at(-1)!.content; return typeof c === "string" ? c : c.map((b: any) => b.text ?? (typeof b.content === "string" ? b.content : "")).join("\n"); };
export const hasResults = (r: MockRequest) => (r.messages ? Array.isArray(r.messages.at(-1)!.content) && r.messages.at(-1)!.content.some((b: any) => b.type === "tool_result") : (r as any).input.at(-1).type === "function_call_output");
export const text = (t: string): MockReply => ({ content: [{ type: "text", text: t }] });
export const use = (name: string, input: unknown): MockReply => ({ content: [{ type: "tool_use", name, input }] });

/** Canned behaviour for `npm run mock-ai`: enough to click through every flow without an API key. Every reply says it is simulated. */
export const demo: Responder = (r) => {
  const t = lastText(r), tools = new Set((r.tools ?? []).map((x) => x.name));
  if (r.output_config?.format) {
    const s = r.output_config.format.schema;
    if (s.properties.agent_id) return text(JSON.stringify({ agent_id: s.properties.agent_id.enum[0], reason: "Simulated choice: first available agent." }));
    return text(JSON.stringify({ headline: "Simulated brief from the offline test model.", summary: "The measured sections below come from your database. This text is a placeholder until a real model is connected.", developments: [], problems: [], priorities: ["Connect Anthropic in Integrations"], recommendations: [{ action: "Add an API key", why: "Agents need a real model to do real work." }] }));
  }
  if (hasResults(r)) return { ...text(`[Simulated reply] The tool returned:\n\n${t.slice(0, 700)}`), delayMs: 600 };
  if (/marketing|sales|research/i.test(t) && tools.has("delegate_task")) return { content: [{ type: "text", text: "I'll give this to the right person. " }, { type: "tool_use", name: "delegate_task", input: { agent: /sales/i.test(t) ? "Lena" : "Rhea", title: t.replace(/<[^>]+>/g, "").slice(0, 80), description: t } }], delayMs: 500 };
  if (/pause/i.test(t) && tools.has("pause_organization")) return use("pause_organization", { reason: "Requested by the CEO" });
  if (tools.has("get_organization_overview") && /happening|status|attention|briefing/i.test(t)) return { ...use("get_organization_overview", {}), delayMs: 400 };
  if (/slack/i.test(t) && tools.has("slack_post_message")) return use("slack_post_message", { text: "Hello from the command center" });
  if (/decision/i.test(t) && tools.has("record_decision")) return use("record_decision", { title: "Example decision", decision: "Recorded by the offline test model." });
  return { ...text("[Simulated reply] The offline test model received your request and is working as expected. Connect Anthropic for real answers."), delayMs: 1500 };
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const m = await startMock(demo, Number(process.env.MOCK_PORT ?? 4010)); console.log("Offline test model on", m.url); }
