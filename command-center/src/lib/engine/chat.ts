import { db, type Json } from "../db";
import { logActivity } from "../activity";
import { textOf, type Block, type Msg } from "../llm";
import { availableTools, callTool, requestApproval } from "../tools/gateway";
import { toolLabel } from "../tools/catalog";
import type { ToolContext } from "../tools/handlers";
import type { Agent, Organization } from "../types";
import { meteredCall } from "./metered";
import { buildSystemPrompt } from "./prompt";

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "tool"; agent: string; label: string; state: "running" | "done" | "error" }
  | { type: "approval"; id: string; summary: string }
  | { type: "done"; messageId: string; costUsd: number }
  | { type: "error"; message: string };

const HISTORY = 40;

/** One turn of conversation with an agent. The person's message is saved before the model is called, so nothing typed is lost on failure. */
export async function chatTurn(a: { org: Organization; agent: Agent; conversationId: string; message: string; voice: boolean; emit: (e: ChatEvent) => void; signal: AbortSignal }): Promise<void> {
  const { org, agent, conversationId, emit } = a, sql = db();
  await sql`insert into conversation_messages (organization_id, conversation_id, role, content) values (${org.id}, ${conversationId}, 'user', ${a.message})`;
  await sql`update agent_conversations set updated_at = now(), title = case when title = 'New conversation' then ${a.message.slice(0, 80)} else title end where id = ${conversationId}`;

  const stop = new AbortController();
  const signal = AbortSignal.any([a.signal, stop.signal, AbortSignal.timeout(agent.timeout_seconds * 1000)]);
  let paused = false;
  const watch = setInterval(async () => {
    const [r] = await sql`select o.paused_at, a.status from organizations o, agents a where o.id = ${org.id} and a.id = ${agent.id}`.catch(() => []);
    if (r && (r.paused_at || r.status !== "active")) { paused = true; stop.abort(); }
  }, 2000);

  const said: string[] = [], actions: { label: string; ok: boolean }[] = [], approvals: string[] = [];
  let cost = 0;
  try {
    if (org.paused_at) throw new Error("All agents are paused. Resume the organization to talk to them.");
    if (agent.status !== "active") throw new Error(`${agent.name} is ${agent.status}.`);
    const rows = await sql`select role, content, meta from (select * from conversation_messages where conversation_id = ${conversationId} order by created_at desc limit ${HISTORY}) x order by created_at`;
    const messages: Msg[] = rows.map((r) => ({
      role: r.role === "assistant" && (!r.meta?.agent_id || r.meta.agent_id === agent.id) ? "assistant" as const : "user" as const,
      content: r.meta?.task_id ? `<task_result agent=${JSON.stringify(r.meta.agent_name)} task=${JSON.stringify(r.meta.task_title)}>\n${r.content}\n</task_result>` : r.role === "system" ? `<system_note>${r.content}</system_note>` : r.content,
    }));
    while (messages[0]?.role === "assistant") messages.shift();
    const system = await buildSystemPrompt(agent, org, a.voice ? "voice" : "chat");
    const tools = await availableTools(agent, org, true);
    const ctx: ToolContext = { agent, org, conversationId, signal };
    let container: string | undefined;
    for (let i = 0; ; i++) {
      if (i >= agent.max_iterations) throw new Error(`Stopped after ${agent.max_iterations} steps.`);
      let spoke = false;
      const r = await meteredCall({ org, agent, source: "chat" }, { system, messages, tools: tools.specs, serverTools: tools.server, container, maxTokens: 16_000, signal,
        onText: (d) => { if (!spoke && said.length) emit({ type: "text", text: "\n\n" }); spoke = true; emit({ type: "text", text: d }); } });
      container = r.container ?? container; cost += r.costUsd;
      const text = textOf(r.content);
      if (text) said.push(text);
      if (r.stop === "refusal") throw new Error("The model declined to answer that.");
      if (r.stop === "invalid") throw new Error("The model sent an unexpected reply.");
      messages.push({ role: "assistant", content: r.content });
      for (const b of r.content) if (b.type === "server_tool_use") { actions.push({ label: toolLabel(b.name), ok: true }); emit({ type: "tool", agent: agent.name, label: toolLabel(b.name), state: "done" }); }
      if (r.stop === "pause") continue;
      if (r.stop !== "tool_use") break;
      const results: Block[] = [];
      for (const b of r.content) {
        if (b.type !== "tool_use") continue;
        const label = toolLabel(b.name);
        emit({ type: "tool", agent: agent.name, label, state: "running" });
        const g = await callTool(ctx, b.name, b.input);
        if (g.kind === "approval") {
          const id = await requestApproval(ctx, { tool: b.name, toolUseId: b.id, input: g.input, summary: g.summary, reason: g.reason });
          approvals.push(id);
          emit({ type: "approval", id, summary: g.summary });
          emit({ type: "tool", agent: agent.name, label, state: "done" });
          results.push({ type: "tool_result", tool_use_id: b.id, content: "Not done yet: the CEO has been asked to approve this and will see a button for it. If they approve, it runs automatically and the result appears here. Tell them it is waiting for them." });
          continue;
        }
        const ok = g.kind === "done" && !g.isError;
        actions.push({ label, ok });
        emit({ type: "tool", agent: agent.name, label, state: ok ? "done" : "error" });
        results.push({ type: "tool_result", tool_use_id: b.id, content: g.kind === "done" ? g.text || "(no output)" : "Started.", ...(ok ? {} : { is_error: true }) });
      }
      messages.push({ role: "user", content: results });
    }
    const [m] = await sql`insert into conversation_messages (organization_id, conversation_id, role, content, meta)
      values (${org.id}, ${conversationId}, 'assistant', ${said.join("\n\n") || "Done."}, ${sql.json({ agent_id: agent.id, agent_name: agent.name, actions, approvals, cost_usd: cost } as Json)}) returning id`;
    emit({ type: "done", messageId: m.id, costUsd: cost });
  } catch (e) {
    const gone = a.signal.aborted;
    const message = paused ? "Stopped: agents were paused." : gone ? "Stopped." : signal.aborted ? "That took too long and was stopped." : (e as Error).message;
    if (said.length) await sql`insert into conversation_messages (organization_id, conversation_id, role, content, meta) values (${org.id}, ${conversationId}, 'assistant', ${said.join("\n\n")}, ${sql.json({ agent_id: agent.id, agent_name: agent.name, actions, approvals, stopped: message } as Json)})`;
    if (!gone) await logActivity({ org: org.id, agent: agent.id, action: "chat.failed", message: `Conversation stopped: ${message}`, level: "error" });
    emit({ type: "error", message });
  } finally {
    clearInterval(watch);
    await sql`select rollup_performance(${agent.id}, (now() at time zone 'UTC')::date)`;
  }
}
