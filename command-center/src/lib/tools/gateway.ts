import { z } from "zod";
import { asAgent, db, type Json } from "../db";
import { logActivity } from "../activity";
import type { ToolSpec } from "../llm";
import type { Agent, Organization } from "../types";
import { TOOLS, toolLabel, toolMeta, type ToolMeta } from "./catalog";
import { customHandler, HANDLERS, ToolError, type ToolContext, type ToolOutput } from "./handlers";
import { decide } from "./policy";

const SERVER_SIDE = ["web_search", "web_fetch"] as const;
type Grant = { tool_key: string; mode: "auto" | "approval" };
const grantsOf = (agentId: string) => db()<Grant[]>`select tool_key, mode from agent_tools where agent_id = ${agentId} order by tool_key`;

function applicable(m: ToolMeta, agent: Agent, grants: Map<string, Grant["mode"]>): Grant["mode"] | null {
  if (m.brainOnly) return agent.kind === "brain" ? "auto" : null;
  // The Brain coordinates by default: these internal tools come with the role.
  if (agent.kind === "brain" && ["delegate_task", "record_decision", "share_knowledge", "get_performance_report", "get_business_metrics", "lovable_link"].includes(m.key)) return "auto";
  return grants.get(m.key) ?? null;
}

/** The tools an agent sees: what it was granted, minus what its level or a missing integration rules out. Order is stable for prompt caching. */
export async function availableTools(agent: Agent, org: Organization, chat: boolean): Promise<{ specs: ToolSpec[]; server: ("web_search" | "web_fetch")[] }> {
  const grants = new Map((await grantsOf(agent.id)).map((g) => [g.tool_key, g.mode]));
  const live = new Set((await db()`select provider from integrations where organization_id = ${org.id} and status in ('connected','configured')`).map((r) => r.provider));
  const specs: ToolSpec[] = [], server: ("web_search" | "web_fetch")[] = [];
  for (const m of TOOLS) {
    const mode = applicable(m, agent, grants);
    if (decide({ risk: m.risk, level: agent.autonomy_level, mode, core: m.core, alwaysApprove: m.alwaysApprove, minLevel: m.minLevel, orgRequiresApproval: org.external_always_requires_approval, taskRequiresApproval: false }).action === "deny") continue;
    if (m.key === "save_memory" && !(agent.memory_enabled && agent.auto_memory)) continue;
    if (chat && (m.key === "request_assistance" || m.key === "add_task_note")) continue;
    if ((SERVER_SIDE as readonly string[]).includes(m.key)) { if (agent.provider === "anthropic" || (agent.provider === "xai" && m.key === "web_search")) server.push(m.key as "web_search"); continue; }
    if (m.integration && !live.has(m.integration)) continue;
    const h = HANDLERS[m.key];
    const { $schema: _s, ...schema } = z.toJSONSchema(h.input, { io: "input" }) as Record<string, unknown>;
    specs.push({ name: m.key, description: h.description, input_schema: schema });
  }
  for (const key of [...grants.keys()].filter((k) => k.startsWith("custom_"))) {
    const c = await customHandler(org.id, key.slice(7));
    if (c && !(c.risk === "external" && agent.autonomy_level === 1)) specs.push({ name: key, description: c.description, input_schema: c.schema });
  }
  return { specs, server };
}

export type GateResult = { kind: "done"; text: string; isError: boolean } | { kind: "wait"; taskIds: string[] } | { kind: "approval"; reason: string; summary: string; input: unknown };

export function summarize(agent: string, tool: string, input: Record<string, unknown>): string {
  const pick = ["to", "channel", "title", "subject", "url", "action", "project", "name", "reason", "agent"].filter((k) => typeof input[k] === "string").map((k) => `${k}: ${String(input[k]).slice(0, 120)}`);
  return `${agent} wants to use ${toolLabel(tool)}${pick.length ? ` (${pick.join(", ")})` : ""}`;
}

/**
 * Every tool call goes through here. Permissions are read fresh each time, so a change by an admin applies to running work.
 * `approved` is set only by the code path that has already claimed a decided approval.
 */
export async function callTool(ctx: ToolContext, name: string, rawInput: unknown, opts: { approved?: boolean; executionId?: string } = {}): Promise<GateResult> {
  const started = Date.now();
  const record = async (output: string, isError: boolean) => {
    if (opts.executionId) await db()`insert into execution_steps (organization_id, execution_id, kind, tool_key, input, output, is_error, duration_ms)
      values (${ctx.org.id}, ${opts.executionId}, 'tool', ${name}, ${db().json((rawInput ?? {}) as Json)}, ${output.slice(0, 20_000)}, ${isError}, ${Date.now() - started})`;
  };
  const fail = async (text: string): Promise<GateResult> => { await record(text, true); return { kind: "done", text, isError: true }; };

  const [agent] = await db()<Agent[]>`select * from agents where id = ${ctx.agent.id} and organization_id = ${ctx.org.id}`;
  const [org] = await db()<Organization[]>`select * from organizations where id = ${ctx.org.id}`;
  if (!agent || agent.status !== "active") return fail("You have been paused.");
  if (org.paused_at) return fail("The organization is paused.");

  const meta = toolMeta(name);
  const custom = name.startsWith("custom_") ? await customHandler(org.id, name.slice(7)) : null;
  if (!custom && (!meta || !HANDLERS[name])) return fail(`There is no tool called ${name}.`);
  const grants = new Map((await grantsOf(agent.id)).map((g) => [g.tool_key, g.mode]));
  const risk = custom?.risk ?? meta!.risk;
  const mode = custom ? grants.get(name) ?? null : applicable(meta!, agent, grants);
  const decision = decide({ risk, level: agent.autonomy_level, mode, core: meta?.core, alwaysApprove: meta?.alwaysApprove, minLevel: meta?.minLevel,
    orgRequiresApproval: org.external_always_requires_approval, taskRequiresApproval: Boolean(ctx.task?.external_requires_approval) });
  if (decision.action === "deny") {
    await logActivity({ org: org.id, agent: agent.id, task: ctx.task?.id, action: "tool.denied", message: `Blocked from using ${toolLabel(name)}: ${decision.reason}`, level: "warning" });
    return fail(decision.reason);
  }

  let input: Record<string, unknown>;
  if (custom) {
    if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) return fail("The input must be a JSON object.");
    const missing = ((custom.schema.required as string[] | undefined) ?? []).filter((k) => !(k in rawInput));
    if (missing.length) return fail(`Missing: ${missing.join(", ")}`);
    input = rawInput as Record<string, unknown>;
  } else {
    const r = HANDLERS[name].input.safeParse(rawInput);
    if (!r.success) return fail(`Invalid input. ${z.prettifyError(r.error)}`);
    input = r.data as Record<string, unknown>;
  }

  const ask = decision.action === "approval" ? decision.reason : custom ? null : HANDLERS[name].ask?.(input as never) ?? null;
  if (ask && !opts.approved) return { kind: "approval", reason: ask, summary: summarize(agent.name, name, input), input };

  if (risk === "external") {
    const [{ ok }] = await db()`select hit_rate_limit(${`ext:${agent.id}`}, ${agent.max_external_actions_per_hour}, 3600) as ok`;
    if (!ok) return fail(`Your limit of ${agent.max_external_actions_per_hour} external actions per hour is used up.`);
  }
  let out: ToolOutput;
  try {
    const run = custom ? custom.run(input, { ...ctx, agent, org }) : HANDLERS[name].run(input, { ...ctx, agent, org });
    let timer: NodeJS.Timeout | undefined;
    out = await Promise.race([run, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("The tool took longer than 60 seconds")), 60_000); })]).finally(() => clearTimeout(timer));
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    if (!(e instanceof ToolError)) await logActivity({ org: org.id, agent: agent.id, task: ctx.task?.id, action: "tool.failed", message: `${toolLabel(name)} failed: ${text}`, level: "error" });
    return fail(`Tool failed: ${text}`);
  }
  if (risk === "external") await logActivity({ org: org.id, agent: agent.id, task: ctx.task?.id, action: "tool.external", message: `Used ${toolLabel(name)}`, level: "success", meta: { tool: name } });
  await record(out.waitFor ? `Waiting for ${out.waitFor.length} task(s)` : out.text, false);
  return out.waitFor ? { kind: "wait", taskIds: out.waitFor } : { kind: "done", text: out.text.slice(0, 60_000), isError: false };
}

/** Files an approval request. Runs as the agent, so the database would reject anything but a pending one. */
export async function requestApproval(ctx: ToolContext, a: { tool: string; toolUseId: string; input: unknown; summary: string; reason: string; executionId?: string }, sql?: Parameters<Parameters<typeof asAgent>[1]>[0]) {
  const go = async (s: NonNullable<typeof sql>) => {
    const [row] = await s`insert into approvals (organization_id, kind, agent_id, task_id, execution_id, conversation_id, tool_key, tool_use_id, payload, summary, reason)
      values (${ctx.org.id}, 'tool', ${ctx.agent.id}, ${ctx.task?.id ?? null}, ${a.executionId ?? null}, ${ctx.task ? null : ctx.conversationId ?? null}, ${a.tool}, ${a.toolUseId}, ${s.json(a.input as Json)}, ${a.summary}, ${a.reason}) returning id`;
    await logActivity({ org: ctx.org.id, agent: ctx.agent.id, task: ctx.task?.id, action: "approval.requested", message: `Waiting for approval to use ${toolLabel(a.tool)}`, level: "warning" }, s);
    return row.id as string;
  };
  return sql ? go(sql) : asAgent(ctx.agent.id, go);
}
