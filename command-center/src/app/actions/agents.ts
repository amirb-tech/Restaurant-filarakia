"use server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { action, UserError } from "@/lib/action";
import { asUser, type Tx } from "@/lib/db";
import { supabaseServer } from "@/lib/supabase/server";
import { GRANTABLE } from "@/lib/tools/catalog";
import { ANTHROPIC_MODELS } from "@/lib/llm/models";
import type { Session } from "@/lib/auth";

const uuid = z.uuid(), lines = z.array(z.string().trim().min(1).max(300)).max(30), pct = z.coerce.number().int().min(0).max(100);
const AgentInput = z.object({
  id: uuid.optional(), name: z.string().trim().min(1, "Give the agent a name").max(80), avatar_url: z.string().max(500).nullable(), job_title: z.string().trim().max(120), department_id: uuid.nullable(), manager_id: uuid.nullable(),
  description: z.string().max(2000), personality: z.string().max(2000), communication_style: z.string().max(1000), responsibilities: lines, objectives: lines, capabilities: lines,
  system_instructions: z.string().max(20_000), decision_rules: z.string().max(10_000), creativity: pct, analytical: pct, risk_tolerance: pct,
  provider: z.enum(["anthropic", "openai", "xai"]), model: z.string().trim().min(1).max(120), effort: z.enum(["low", "medium", "high", "xhigh", "max"]),
  memory_enabled: z.boolean(), auto_memory: z.boolean(), memory_limit: pct, autonomy_level: z.coerce.number().int().min(1).max(4),
  max_iterations: z.coerce.number().int().min(1).max(50), timeout_seconds: z.coerce.number().int().min(30).max(3600), daily_spend_limit_usd: z.coerce.number().min(0).max(100_000), max_external_actions_per_hour: z.coerce.number().int().min(0).max(1000),
  tools: z.array(z.object({ tool_key: z.string().max(60), mode: z.enum(["auto", "approval"]) })).max(100),
}).refine((v) => v.provider !== "anthropic" || ANTHROPIC_MODELS.some((m) => m.id === v.model), "Choose a model from the list");
export type AgentInput = z.input<typeof AgentInput>;
const log = (q: Tx, s: Session, act: string, message: string, meta = {}) => q`insert into activity_logs (organization_id, user_id, action, message, meta) values (${s.org.id}, ${s.user.id}, ${act}, ${message}, ${q.json(meta)})`;

export const saveAgent = action("admin", AgentInput, (v, s) => asUser(s.user.id, async (q) => {
  const { id, manager_id, capabilities, tools, ...f } = v;
  const custom = new Set((await q`select name from custom_tools where organization_id = ${s.org.id}`).map((r) => `custom_${r.name}`));
  for (const t of tools) if (!GRANTABLE.some((g) => g.key === t.tool_key) && !custom.has(t.tool_key)) throw new UserError(`Unknown tool ${t.tool_key}`);
  let agentId = id, before: Record<string, unknown> | undefined;
  if (id) {
    [before] = await q`select kind, autonomy_level, (select array_agg(tool_key || ':' || mode order by tool_key) from agent_tools where agent_id = agents.id) as tools from agents where id = ${id} and organization_id = ${s.org.id}`;
    if (!before) throw new UserError("That agent no longer exists.");
    if (before.kind === "brain" && (manager_id || f.department_id)) throw new UserError("The Brain reports directly to you.");
    await q`update agents set ${q(f)} where id = ${id}`;
  } else [{ id: agentId }] = await q`insert into agents ${q({ ...f, organization_id: s.org.id, created_by: s.user.id })} returning id`;
  await q`delete from agent_capabilities where agent_id = ${agentId!}`;
  for (const name of new Set(capabilities)) await q`insert into agent_capabilities (organization_id, agent_id, name) values (${s.org.id}, ${agentId!}, ${name})`;
  await q`delete from agent_tools where agent_id = ${agentId!}`;
  for (const t of tools) await q`insert into agent_tools (organization_id, agent_id, tool_key, mode) values (${s.org.id}, ${agentId!}, ${t.tool_key}, ${t.mode})`;
  await relate(q, s.org.id, agentId!, manager_id);
  const after = tools.map((t) => `${t.tool_key}:${t.mode}`).sort();
  if (!id) await log(q, s, "agent.created", `Created ${v.name}`, { agent: agentId });
  else if (before!.autonomy_level !== v.autonomy_level || JSON.stringify(before!.tools ?? []) !== JSON.stringify(after)) await log(q, s, "agent.permissions", `Changed permissions of ${v.name}`, { agent: agentId!, before: { level: before!.autonomy_level as number, tools: (before!.tools ?? []) as string[] }, after: { level: v.autonomy_level, tools: after } });
  else await log(q, s, "agent.updated", `Updated ${v.name}`, { agent: agentId! });
  return agentId!;
}), "Agent saved");

async function relate(q: Tx, org: string, agent: string, manager: string | null) {
  if (!manager) { await q`delete from agent_relationships where agent_id = ${agent} and organization_id = ${org}`; return; }
  const [m] = await q`select kind from agents where id = ${manager} and organization_id = ${org}`;
  if (!m || m.kind === "brain") throw new UserError("Choose another agent as manager.");
  await q`insert into agent_relationships (organization_id, agent_id, manager_id) values (${org}, ${agent}, ${manager}) on conflict (agent_id) do update set manager_id = excluded.manager_id`;
}
export const setManager = action("admin", z.object({ agent_id: uuid, manager_id: uuid.nullable(), department_id: uuid.nullable().optional() }), (v, s) => asUser(s.user.id, async (q) => {
  const [a] = await q`select name, kind from agents where id = ${v.agent_id} and organization_id = ${s.org.id}`;
  if (!a || a.kind === "brain") throw new UserError("The Brain always reports to you.");
  await relate(q, s.org.id, v.agent_id, v.manager_id);
  if (v.department_id !== undefined) await q`update agents set department_id = ${v.department_id} where id = ${v.agent_id}`;
  const [m] = v.manager_id ? await q`select name from agents where id = ${v.manager_id}` : [];
  await log(q, s, "agent.moved", `${a.name} now reports to ${m?.name ?? "the CEO"}`);
}), "Reporting line changed");

export const setAgentStatus = action("operator", z.object({ id: uuid, status: z.enum(["active", "paused", "disabled"]) }), async (v, s) => {
  // Operators may stop an agent in a hurry; changing anything else about it takes an admin.
  if (s.role === "operator" && v.status !== "paused") throw new UserError("Only an admin can activate or disable an agent.");
  const { db } = await import("@/lib/db");
  await db().begin(async (q) => {
    const [a] = await q`update agents set status = ${v.status} where id = ${v.id} and organization_id = ${s.org.id} returning name`;
    if (!a) throw new UserError("That agent no longer exists.");
    await q`insert into activity_logs (organization_id, user_id, action, message, level) values (${s.org.id}, ${s.user.id}, 'agent.status', ${`${v.status === "active" ? "Activated" : v.status === "paused" ? "Paused" : "Disabled"} ${a.name}`}, ${v.status === "active" ? "success" : "warning"})`;
  });
});
export const duplicateAgent = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => {
  const [a] = await q`select * from agents where id = ${id} and organization_id = ${s.org.id} and kind = 'worker'`;
  if (!a) throw new UserError("The Brain cannot be duplicated.");
  const { id: _i, created_at: _c, updated_at: _u, ...f } = a;
  // Memory is not copied: it belongs to the original. The copy starts paused so it can be reviewed first.
  const [n] = await q`insert into agents ${q({ ...f, name: `${a.name} (copy)`.slice(0, 80), status: "paused", created_by: s.user.id } as unknown as Record<string, never>)} returning id`;
  await q`insert into agent_tools (organization_id, agent_id, tool_key, mode) select organization_id, ${n.id}, tool_key, mode from agent_tools where agent_id = ${id}`;
  await q`insert into agent_capabilities (organization_id, agent_id, name) select organization_id, ${n.id}, name from agent_capabilities where agent_id = ${id}`;
  await q`insert into agent_relationships (organization_id, agent_id, manager_id) select organization_id, ${n.id}, manager_id from agent_relationships where agent_id = ${id}`;
  await log(q, s, "agent.created", `Duplicated ${a.name}`);
  return n.id as string;
}), "Copy created. It is paused until you activate it.");
export const deleteAgent = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => {
  const [a] = await q`select a.name, a.kind, l.state from agents a join agent_live l on l.agent_id = a.id where a.id = ${id} and a.organization_id = ${s.org.id}`;
  if (!a) return;
  if ((await q`select 1 from tasks where assignee_agent_id = ${id} and status = 'running'`).length) throw new UserError(`${a.name} is working on a task. Pause the agent first.`);
  const [r] = await q`select manager_id from agent_relationships where agent_id = ${id}`;
  if (r) await q`update agent_relationships set manager_id = ${r.manager_id} where manager_id = ${id}`;
  await q`update tasks set status = 'pending', routing = 'manual', assignee_agent_id = null, attention = ${`${a.name} was deleted. Assign this to someone else.`} where assignee_agent_id = ${id} and status in ('assigned','waiting_approval')`;
  await q`delete from agents where id = ${id}`;
  await log(q, s, "agent.deleted", `Deleted ${a.name}`);
}), "Agent deleted");

const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const uploadAvatar = action("admin", z.instanceof(FormData), async (form, s) => {
  const f = form.get("file");
  if (!(f instanceof File) || !TYPES[f.type]) throw new UserError("Use a PNG, JPEG or WebP image.");
  if (f.size > 2 * 1024 * 1024) throw new UserError("The image must be smaller than 2 MB.");
  const sb = await supabaseServer(), path = `${s.org.id}/${randomUUID()}.${TYPES[f.type]}`;
  const { error } = await sb.storage.from("command-center-avatars").upload(path, f, { contentType: f.type });
  if (error) throw new UserError(`Upload failed: ${error.message}`);
  return sb.storage.from("command-center-avatars").getPublicUrl(path).data.publicUrl;
});

export const saveDepartment = action("admin", z.object({ id: uuid.optional(), name: z.string().trim().min(1).max(80), description: z.string().max(500), color: z.string().regex(/^#[0-9a-f]{6}$/i) }), ({ id, ...v }, s) => asUser(s.user.id, async (q) => {
  if (id) await q`update departments set ${q(v)} where id = ${id} and organization_id = ${s.org.id}`; else await q`insert into departments ${q({ ...v, organization_id: s.org.id })}`;
}), "Department saved");
export const deleteDepartment = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => { await q`delete from departments where id = ${id} and organization_id = ${s.org.id}`; }), "Department deleted");
