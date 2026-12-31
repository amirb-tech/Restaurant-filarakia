import { z } from "zod";
import { asAgent, db, type Tx } from "../db";
import { logActivity, notify } from "../activity";
import { decrypt } from "../crypto";
import { saveAgentMemory, searchMemory } from "../memory";
import { google } from "../integrations/google";
import { n8nTrigger, slackPost, whatsappSend } from "../integrations/messaging";
import { hostAllowed, safeFetch } from "../integrations/safe-fetch";
import { composio, lovable, lovableLink, ownSupabaseProject, supabase, vercel } from "../integrations/services";
import { loadIntegration } from "../integrations/store";
import type { Agent, Organization, Task } from "../types";

export interface ToolContext { agent: Agent; org: Organization; task?: Task; conversationId?: string; signal?: AbortSignal }
/** `waitFor` parks the current task until the listed tasks end. */
export type ToolOutput = { text: string; waitFor?: string[] };
/** `ask` returns a reason when this particular call needs a person's approval, whatever the agent's settings are. */
export interface Handler<S extends z.ZodType = z.ZodType> { description: string; input: S; ask?(input: z.infer<S>): string | null; run(input: z.infer<S>, ctx: ToolContext): Promise<ToolOutput> }
const tool = <S extends z.ZodType>(description: string, input: S, run: (i: z.infer<S>, ctx: ToolContext) => Promise<ToolOutput>, ask?: (i: z.infer<S>) => string | null): Handler => ({ description, input, run, ask }) as unknown as Handler;
const json = (v: unknown): ToolOutput => ({ text: JSON.stringify(v, null, 1) });
export class ToolError extends Error {}

const priority = z.enum(["low", "normal", "high", "urgent"]).default("normal");
const appCall = z.object({ action: z.string().regex(/^[A-Za-z0-9_-]{3,150}$/).describe("The action from app_find"), arguments_json: z.string().max(100_000).default("{}").describe("Its input as a JSON object string") });
const args = (s: string): Record<string, unknown> => {
  let v: unknown; try { v = JSON.parse(s || "{}"); } catch { throw new ToolError("arguments_json is not valid JSON."); }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ToolError("arguments_json must be a JSON object.");
  return v as Record<string, unknown>;
};
const agentRef = z.string().min(1).describe("The agent's name or id, from list_colleagues");

async function findAgent(ctx: ToolContext, ref: string, scope: "any" | "reports"): Promise<Agent> {
  const uuid = /^[0-9a-f-]{36}$/i.test(ref);
  const rows = await db()<Agent[]>`select * from agents where organization_id = ${ctx.org.id} and kind = 'worker' and ${uuid ? db()`id = ${ref}` : db()`lower(name) = lower(${ref.trim()})`}`;
  if (!rows.length) throw new ToolError(`No agent called "${ref}". Use list_colleagues to see who exists.`);
  if (rows.length > 1) throw new ToolError(`Several agents are called "${ref}". Use the id: ${rows.map((r) => `${r.id} (${r.job_title})`).join(", ")}`);
  const a = rows[0];
  if (a.id === ctx.agent.id) throw new ToolError("You cannot assign work to yourself.");
  if (a.status !== "active") throw new ToolError(`${a.name} is ${a.status} and cannot take work.`);
  if (scope === "reports" && ctx.agent.kind !== "brain") {
    const [ok] = await db()`with recursive down as (select agent_id from agent_relationships where manager_id = ${ctx.agent.id}
      union select r.agent_id from agent_relationships r join down d on r.manager_id = d.agent_id) select 1 from down where agent_id = ${a.id}`;
    if (!ok) throw new ToolError(`${a.name} does not report to you. Use request_assistance to ask a colleague outside your team.`);
  }
  return a;
}

const taskInput = z.object({ title: z.string().min(3).max(300), description: z.string().min(1).max(20_000).describe("Everything the agent needs: goal, context, constraints and what to return"), priority, deadline: z.iso.datetime({ offset: true }).optional() });

/** Creates work on behalf of an agent, refusing near-duplicates of open work and runaway delegation chains. */
export async function createAgentTask(sql: Tx, ctx: ToolContext, to: Agent, t: z.infer<typeof taskInput>, key?: string): Promise<string> {
  const depth = ctx.task ? ctx.task.depth + 1 : 0;
  if (depth > ctx.org.max_delegation_depth) throw new ToolError("The delegation chain is too long. Finish this part yourself or escalate.");
  if (ctx.task) {
    const [{ n }] = await sql`select count(*)::int as n from tasks where parent_task_id = ${ctx.task.id}`;
    if (n >= 20) throw new ToolError("This task has already created 20 sub-tasks. Finish or escalate.");
  }
  if (key) {
    const [same] = await sql`select id from tasks where organization_id = ${ctx.org.id} and idempotency_key = ${key}`;
    if (same) return same.id;
  }
  const [dup] = await sql`select id, title from tasks where organization_id = ${ctx.org.id} and assignee_agent_id = ${to.id} and status in ('pending','assigned','running','waiting_approval')
    and extensions.similarity(title, ${t.title}) > 0.75 order by extensions.similarity(title, ${t.title}) desc limit 1`;
  if (dup) throw new ToolError(`${to.name} already has an open task that looks the same: "${dup.title}" (${dup.id}). Not created.`);
  const guarded = Boolean(ctx.task?.external_requires_approval) || (ctx.agent.kind !== "brain" && ctx.agent.autonomy_level < 3);
  const [row] = await sql`insert into tasks (organization_id, title, description, status, priority, routing, department_id, assignee_agent_id, created_by_agent, parent_task_id, depth, deadline, external_requires_approval, conversation_id, idempotency_key)
    values (${ctx.org.id}, ${t.title}, ${t.description}, 'assigned', ${t.priority}, 'direct', ${to.department_id}, ${to.id}, ${ctx.agent.id}, ${ctx.task?.id ?? null}, ${depth}, ${t.deadline ?? null}, ${guarded}, ${ctx.conversationId ?? null}, ${key ?? null}) returning id`;
  await logActivity({ org: ctx.org.id, agent: ctx.agent.id, task: row.id, action: "task.delegated", message: `Assigned "${t.title}" to ${to.name}` }, sql);
  return row.id;
}

async function requireHost(ctx: ToolContext, url: string) {
  const i = await loadIntegration(ctx.org.id, "http");
  const hosts = (i?.config.allowed_hosts as string[] | undefined) ?? [];
  const host = new URL(url).hostname;
  if (!hostAllowed(host, hosts)) throw new ToolError(`${host} is not on the organization's list of allowed hosts.`);
}
const show = (r: { status: number; body: string }) => ({ text: `HTTP ${r.status}\n${r.body.slice(0, 30_000)}` });

export const HANDLERS: Record<string, Handler> = {
  search_memory: tool("Search your own memory, memory shared by colleagues, your department's memory, organization memory and the knowledge base. Search before you ask for or research something the organization may already know.",
    z.object({ query: z.string().min(2).max(300) }), async (i, ctx) => {
      const r = await searchMemory(ctx.agent, i.query);
      return r.length ? json(r.map((x) => ({ from: x.layer, title: x.title, content: x.content, updated: x.updated_at }))) : { text: "Nothing found." };
    }),
  save_memory: tool("Save something durable to your private memory: a lasting fact, preference or lesson that will help with future work. Saving with an existing title replaces that entry. Do not save secrets or passing details.",
    z.object({ title: z.string().min(2).max(120), content: z.string().min(2).max(5000), importance: z.number().int().min(1).max(5).default(3) }), async (i, ctx) => {
      if (!ctx.agent.memory_enabled || !ctx.agent.auto_memory) throw new ToolError("Memory is switched off for you.");
      const [{ n }] = await db()`select count(*)::int as n from agent_memory where agent_id = ${ctx.agent.id}`;
      if (n >= 1000) throw new ToolError("Your memory is full.");
      await saveAgentMemory(ctx.agent, { ...i, taskId: ctx.task?.id });
      return { text: "Saved." };
    }),
  list_colleagues: tool("List the agents in the organization with their role, department, manager, responsibilities, autonomy level, tools and current state.",
    z.object({}), async (_i, ctx) => json(await db()`
      select a.id, a.name, a.job_title, d.name as department, m.name as manager, a.responsibilities, a.autonomy_level, l.state, l.open_tasks,
        coalesce((select array_agg(tool_key order by tool_key) from agent_tools where agent_id = a.id), '{}') as tools
      from agents a join agent_live l on l.agent_id = a.id left join departments d on d.id = a.department_id
      left join agent_relationships r on r.agent_id = a.id left join agents m on m.id = r.manager_id
      where a.organization_id = ${ctx.org.id} and a.kind = 'worker' and a.status <> 'disabled' order by d.name nulls first, a.name limit 200`)),
  list_tasks: tool("List tasks, most recent first. Use it to check progress and to avoid duplicating work.",
    z.object({ status: z.enum(["pending", "assigned", "running", "waiting_approval", "completed", "failed", "cancelled"]).optional(), search: z.string().max(200).optional(), include_results: z.boolean().default(false) }), async (i, ctx) => json(await db()`
      select t.id, t.title, t.status, t.priority, a.name as assignee, t.deadline, t.attention, t.error, t.created_at, t.completed_at ${i.include_results ? db()`, left(t.result, 3000) as result` : db()``}
      from tasks t left join agents a on a.id = t.assignee_agent_id where t.organization_id = ${ctx.org.id}
      ${i.status ? db()`and t.status = ${i.status}` : db()``} ${i.search ? db()`and t.title ilike ${"%" + i.search.replace(/[%_\\]/g, "\\$&") + "%"}` : db()``} order by t.created_at desc limit 25`)),
  add_task_note: tool("Add a note to the current task's shared context. Later attempts and reviewers will see it.",
    z.object({ note: z.string().min(2).max(5000) }), async (i, ctx) => {
      if (!ctx.task) throw new ToolError("There is no current task in this conversation.");
      await asAgent(ctx.agent.id, (sql) => sql`insert into task_context (organization_id, task_id, agent_id, content) values (${ctx.org.id}, ${ctx.task!.id}, ${ctx.agent.id}, ${i.note})`);
      return { text: "Noted." };
    }),
  request_assistance: tool("Ask another agent to do part of your current task and wait for the result. Choose someone whose responsibilities or tools fit.",
    taskInput.extend({ agent: agentRef }), async ({ agent, ...t }, ctx) => {
      if (!ctx.task) throw new ToolError("You can only wait for a colleague while working on a task.");
      const to = await findAgent(ctx, agent, "any");
      const id = await asAgent(ctx.agent.id, (sql) => createAgentTask(sql, ctx, to, t));
      return { text: "", waitFor: [id] };
    }),
  delegate_task: tool("Assign a task to an agent. Set wait_for_result when you need the outcome to finish your own task.",
    taskInput.extend({ agent: agentRef, wait_for_result: z.boolean().default(false) }), async ({ agent, wait_for_result, ...t }, ctx) => {
      const to = await findAgent(ctx, agent, "reports");
      const id = await asAgent(ctx.agent.id, (sql) => createAgentTask(sql, ctx, to, t));
      if (wait_for_result && ctx.task) return { text: "", waitFor: [id] };
      return { text: `Assigned to ${to.name}. Task id ${id}.${ctx.conversationId ? " The result will be posted in this conversation when it is ready." : ""}` };
    }),
  plan_workflow: tool("Create several tasks at once, with dependencies between them. A step starts only after the steps it depends on have completed, and receives their results.",
    z.object({ steps: z.array(taskInput.extend({ key: z.string().min(1).max(40), agent: agentRef, depends_on: z.array(z.string()).default([]).describe("Keys of earlier steps") })).min(2).max(15) }), async (i, ctx) => {
      const keys = new Set<string>();
      for (const s of i.steps) {
        if (keys.has(s.key)) throw new ToolError(`Step key "${s.key}" is used twice.`);
        for (const d of s.depends_on) if (!keys.has(d)) throw new ToolError(`Step "${s.key}" depends on "${d}", which must come earlier in the list.`);
        keys.add(s.key);
      }
      const people = await Promise.all(i.steps.map((s) => findAgent(ctx, s.agent, "reports")));
      const made = await asAgent(ctx.agent.id, async (sql) => {
        const ids = new Map<string, string>();
        for (const [n, { key, agent: _a, depends_on, ...t }] of i.steps.entries()) {
          const id = await createAgentTask(sql, ctx, people[n], t);
          ids.set(key, id);
          for (const d of depends_on) await sql`insert into task_dependencies (organization_id, task_id, depends_on_id) values (${ctx.org.id}, ${id}, ${ids.get(d)!})`;
        }
        return [...ids].map(([key, id], n) => ({ step: key, task_id: id, agent: people[n].name }));
      });
      return json(made);
    }),
  escalate_to_ceo: tool("Tell the CEO about a problem or a decision that needs a person. Use it when you are blocked, when instructions conflict, or when the risk is beyond your role.",
    z.object({ title: z.string().min(3).max(200), details: z.string().min(3).max(4000) }), async (i, ctx) => {
      await asAgent(ctx.agent.id, async (sql) => {
        await notify(ctx.org.id, { level: "warning", title: `${ctx.agent.name}: ${i.title}`, body: i.details, link: ctx.task ? `/tasks/${ctx.task.id}` : `/agents/${ctx.agent.id}` }, sql);
        await logActivity({ org: ctx.org.id, agent: ctx.agent.id, task: ctx.task?.id, action: "agent.escalated", message: `Escalated: ${i.title}`, level: "warning" }, sql);
      });
      return { text: "The CEO has been notified." };
    }),
  share_knowledge: tool("Publish something useful to your department's memory, or to everyone. Only share verified, non-private information.",
    z.object({ scope: z.enum(["department", "organization"]), title: z.string().min(2).max(200), content: z.string().min(2).max(20_000), importance: z.number().int().min(1).max(5).default(3) }), async (i, ctx) => {
      if (i.scope === "department" && !ctx.agent.department_id) throw new ToolError("You are not in a department.");
      await asAgent(ctx.agent.id, async (sql) => {
        await sql`insert into organizational_memory (organization_id, scope, department_id, title, content, importance, created_by_agent)
          values (${ctx.org.id}, ${i.scope}, ${i.scope === "department" ? ctx.agent.department_id : null}, ${i.title}, ${i.content}, ${i.importance}, ${ctx.agent.id})`;
        await logActivity({ org: ctx.org.id, agent: ctx.agent.id, task: ctx.task?.id, action: "memory.shared", message: `Shared "${i.title}" with the ${i.scope}` }, sql);
      });
      return { text: "Published." };
    }),
  record_decision: tool("Record an important decision and the reasoning behind it in organization memory.",
    z.object({ title: z.string().min(3).max(200), decision: z.string().min(3).max(5000), reasoning: z.string().max(5000).default("") }), async (i, ctx) => {
      await asAgent(ctx.agent.id, async (sql) => {
        await sql`insert into organizational_memory (organization_id, scope, kind, title, content, importance, created_by_agent)
          values (${ctx.org.id}, 'organization', 'decision', ${i.title}, ${i.decision + (i.reasoning ? `\n\nWhy: ${i.reasoning}` : "")}, 4, ${ctx.agent.id})`;
        await logActivity({ org: ctx.org.id, agent: ctx.agent.id, task: ctx.task?.id, action: "decision.recorded", message: `Recorded a decision: ${i.title}` }, sql);
      });
      return { text: "Recorded." };
    }),
  get_performance_report: tool("Measured results per agent for the last N days: completed, failed, average time and cost.",
    z.object({ days: z.number().int().min(1).max(365).default(7) }), async (i, ctx) => json(await db()`
      select a.name, d.name as department, coalesce(sum(p.tasks_completed),0)::int as completed, coalesce(sum(p.tasks_failed),0)::int as failed,
        round(coalesce(sum(p.avg_execution_ms * p.executions) / nullif(sum(p.executions),0),0) / 1000) as avg_seconds, coalesce(sum(p.cost_usd),0) as cost_usd
      from agents a left join departments d on d.id = a.department_id left join performance_metrics p on p.agent_id = a.id and p.day > current_date - ${i.days}::int
      where a.organization_id = ${ctx.org.id} group by a.id, d.name order by completed desc`)),
  get_business_metrics: tool("Read business figures that the organization's own systems have reported. If a figure is not here, it is unknown: say so, never estimate it.",
    z.object({ days: z.number().int().min(1).max(730).default(30), metric: z.string().max(100).optional() }), async (i, ctx) => {
      const r = await db()`select source, metric, value, unit, period_date from business_metrics where organization_id = ${ctx.org.id} and period_date > current_date - ${i.days}::int
        ${i.metric ? db()`and metric = ${i.metric}` : db()``} order by period_date desc limit 500`;
      return r.length ? json(r) : { text: "No figures have been reported for this period." };
    }),
  gmail_search: tool("Search the connected Gmail mailbox. Uses Gmail search syntax.", z.object({ query: z.string().min(1).max(500), max_results: z.number().int().min(1).max(20).default(10) }),
    async (i, ctx) => json(await google.searchMail(ctx.org.id, i.query, i.max_results))),
  gmail_send: tool("Send a plain-text email from the connected Gmail account.", z.object({ to: z.email(), subject: z.string().min(1).max(300), body: z.string().min(1).max(50_000) }),
    async (i, ctx) => ({ text: `Sent. Message id ${(await google.sendMail(ctx.org.id, i)).id}` })),
  calendar_list: tool("List events on the connected Google Calendar between two times.", z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }),
    async (i, ctx) => json(await google.events(ctx.org.id, i.from, i.to))),
  calendar_create_event: tool("Create an event on the connected Google Calendar. Attendees receive an invitation.",
    z.object({ title: z.string().min(1).max(300), start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }), description: z.string().max(5000).optional(), attendees: z.array(z.email()).max(50).optional() }),
    async (i, ctx) => ({ text: `Created. ${(await google.createEvent(ctx.org.id, i)).htmlLink}` })),
  slack_post_message: tool("Post a message to a Slack channel. Leave channel out to use the default.", z.object({ channel: z.string().max(100).optional(), text: z.string().min(1).max(20_000) }),
    async (i, ctx) => json(await slackPost(ctx.org.id, i.channel, i.text))),
  whatsapp_send_message: tool("Send a WhatsApp text message to a phone number in international format.", z.object({ to: z.string().regex(/^\+?[\d\s()-]{8,20}$/), text: z.string().min(1).max(4000) }),
    async (i, ctx) => json(await whatsappSend(ctx.org.id, i.to, i.text))),
  http_get: tool("GET a URL on one of the organization's allowed hosts.", z.object({ url: z.url() }), async (i, ctx) => { await requireHost(ctx, i.url); return show(await safeFetch(i.url, { signal: ctx.signal })); }),
  http_request: tool("Send a POST, PUT, PATCH or DELETE request to one of the organization's allowed hosts.",
    z.object({ method: z.enum(["POST", "PUT", "PATCH", "DELETE"]), url: z.url(), json_body: z.string().max(100_000).optional().describe("Request body as a JSON string") }), async (i, ctx) => {
      await requireHost(ctx, i.url);
      if (i.json_body) JSON.parse(i.json_body);
      return show(await safeFetch(i.url, { method: i.method, signal: ctx.signal, ...(i.json_body ? { body: i.json_body, headers: { "Content-Type": "application/json" } } : {}) }));
    }),
  n8n_trigger: tool("Start the organization's n8n workflow with a JSON payload.", z.object({ payload_json: z.string().max(100_000).describe("Payload as a JSON string") }),
    async (i, ctx) => json(await n8nTrigger(ctx.org.id, { agent: ctx.agent.name, task_id: ctx.task?.id ?? null, data: JSON.parse(i.payload_json) }, ctx.signal))),
  app_find: tool("Find actions in the apps connected through Composio, such as Outlook. Without need, lists the connected apps. Each result says whether it changes something and what input it takes: run it with app_read or app_action.",
    z.object({ need: z.string().max(300).optional().describe("What you want to do, such as: search mail"), app: z.string().max(80).optional().describe("App name from the list, such as outlook") }),
    async (i, ctx) => json(i.need ? await composio.find(ctx.org.id, i.need, i.app) : (await composio.apps(ctx.org.id)).map(({ app, status }) => ({ app, status })))),
  app_read: tool("Run a read-only action found with app_find.", appCall, async (i, ctx) => json(await composio.run(ctx.org.id, i.action, args(i.arguments_json), "read"))),
  app_action: tool("Run an action found with app_find that sends, creates, changes or deletes something.", appCall, async (i, ctx) => json(await composio.run(ctx.org.id, i.action, args(i.arguments_json), "change"))),
  vercel_status: tool("Look at Vercel. show=projects lists projects with their latest deployment, show=deployments lists recent ones, show=build_log reads the log of one deployment.",
    z.object({ show: z.enum(["projects", "deployments", "build_log"]), project: z.string().max(200).optional().describe("Project id, to filter deployments"), deployment_id: z.string().max(200).optional().describe("Needed for build_log") }), async (i, ctx) => {
      if (i.show === "projects") return json(await vercel.projects(ctx.org.id));
      if (i.show === "deployments") return json(await vercel.deployments(ctx.org.id, i.project, 20));
      if (!i.deployment_id) throw new ToolError("Give the deployment_id.");
      return { text: (await vercel.buildLog(ctx.org.id, i.deployment_id)).slice(-20_000) || "The log is empty." };
    }),
  vercel_redeploy: tool("Build and release an existing Vercel deployment again, to the same target.", z.object({ deployment_id: z.string().min(1).max(200), project: z.string().max(200).describe("The project's name, shown to the person who approves"), reason: z.string().min(3).max(300) }),
    async (i, ctx) => json(await vercel.redeploy(ctx.org.id, i.deployment_id))),
  supabase_projects: tool("List the organization's Supabase projects.", z.object({}), async (_i, ctx) => json(await supabase.projects(ctx.org.id))),
  supabase_query: tool("Run a read-only SQL query on a Supabase project. Write schema-qualified names, such as public.orders, and add a limit. Only looking up is possible.",
    z.object({ project_ref: z.string().regex(/^[a-z0-9]{10,40}$/).describe("ref from supabase_projects"), sql: z.string().min(6).max(10_000), reason: z.string().min(3).max(300).describe("What this is for, in plain words") }), async (i, ctx) => {
      if (i.project_ref === ownSupabaseProject() && /command_center|vault|auth\s*"?\s*\./i.test(i.sql)) throw new ToolError("The command center's own data, accounts and secrets cannot be queried.");
      return { text: JSON.stringify(await supabase.query(ctx.org.id, i.project_ref, i.sql)).slice(0, 40_000) };
    }, (i) => (i.project_ref === ownSupabaseProject() ? "This database also holds the command center's own records, so every query on it needs approval." : null)),
  lovable_status: tool("Look at Lovable. Without project_id, lists projects. With message_id, tells how that build is going.",
    z.object({ project_id: z.string().max(100).optional(), message_id: z.string().max(200).optional(), search: z.string().max(200).optional() }),
    async (i, ctx) => json(i.project_id ? await lovable.status(ctx.org.id, i.project_id, i.message_id) : await lovable.projects(ctx.org.id, i.search))),
  lovable_build: tool("Ask Lovable to build a new app, or to change an existing one when project_id is given. It uses the workspace's Lovable credits and runs in the background: follow it with lovable_status. Never send it twice for the same request.",
    z.object({ project_id: z.string().max(100).optional(), workspace_id: z.string().max(100).optional(), name: z.string().max(80).optional(), instructions: z.string().min(10).max(50_000) }), async (i, ctx) => json(await lovable.build(ctx.org.id, i))),
  lovable_publish: tool("Publish a Lovable project. It takes a while: check with lovable_status whether it is live before you say so.", z.object({ project_id: z.string().min(1).max(100), reason: z.string().min(3).max(300) }), async (i, ctx) => json(await lovable.publish(ctx.org.id, i.project_id))),
  lovable_link: tool("Make a link that opens Lovable with a description filled in. The CEO opens it and presses send. Nothing is built until then.", z.object({ instructions: z.string().min(10).max(6000), project_id: z.string().max(100).optional() }),
    async (i) => ({ text: lovableLink(i.instructions, i.project_id) })),
  get_organization_overview: tool("Live state of the organization: agents, workload, items waiting on the CEO, failures, overdue work and spend. Use it for status questions.",
    z.object({}), async (_i, ctx) => { const { snapshot } = await import("../engine/insights"); return json(await snapshot(ctx.org.id)); }),
  pause_organization: tool("Emergency stop for every agent. Only when the CEO asks for it. The CEO must confirm.", z.object({ reason: z.string().min(3).max(300) }),
    async (i, ctx) => {
      // Runs only after a person approved it, so it is executed as the system rather than as the agent.
      await db()`update organizations set paused_at = coalesce(paused_at, now()), paused_reason = ${i.reason} where id = ${ctx.org.id}`;
      await logActivity({ org: ctx.org.id, agent: ctx.agent.id, action: "organization.paused", message: `All agents paused: ${i.reason}`, level: "warning" });
      return { text: "All agents are paused." };
    }),
};

/** Turns an organization's custom tool into a handler. The secret is added here and is never visible to the agent. */
export async function customHandler(orgId: string, name: string) {
  const [t] = await db()`select c.*, s.ciphertext from custom_tools c left join custom_tool_secrets s on s.custom_tool_id = c.id
    where c.organization_id = ${orgId} and c.name = ${name} and c.enabled`;
  if (!t) return null;
  return {
    risk: t.risk as "read" | "external", description: t.description as string, schema: t.input_schema as Record<string, unknown>,
    run: async (input: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput> => {
      const headers: Record<string, string> = t.ciphertext ? { Authorization: decrypt(t.ciphertext, t.id) } : {};
      if (t.method === "GET") {
        const u = new URL(t.url);
        for (const [k, v] of Object.entries(input)) u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
        return show(await safeFetch(u.toString(), { headers, signal: ctx.signal }));
      }
      return show(await safeFetch(t.url, { method: t.method, headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(input), signal: ctx.signal }));
    },
  };
}
