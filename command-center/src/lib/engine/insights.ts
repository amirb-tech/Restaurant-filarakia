import { db } from "../db";
import { spend } from "./metered";

export interface Issue { key: string; kind: "overdue" | "blocked" | "duplicate" | "unassigned" | "overloaded" | "stale_approval" | "failed"; level: "warning" | "error"; title: string; detail: string; link: string }

/** Conflicts and stuck work, found with plain queries so the answer is the same with or without an AI provider. */
export async function findIssues(orgId: string): Promise<Issue[]> {
  const sql = db(), out: Issue[] = [];
  for (const t of await sql`select id, title, deadline from tasks where organization_id = ${orgId} and deadline < now() and status not in ('completed','cancelled','failed') order by deadline limit 20`)
    out.push({ key: `overdue:${t.id}`, kind: "overdue", level: "error", title: `"${t.title}" is past its deadline`, detail: `It was due ${t.deadline.toISOString().slice(0, 16).replace("T", " ")} UTC.`, link: `/tasks/${t.id}` });
  for (const t of await sql`select t.id, t.title, p.title as dep, p.status from task_dependencies d join tasks t on t.id = d.task_id join tasks p on p.id = d.depends_on_id
      where t.organization_id = ${orgId} and d.kind = 'blocks' and t.status in ('pending','assigned') and p.status in ('failed','cancelled') limit 20`)
    out.push({ key: `blocked:${t.id}`, kind: "blocked", level: "error", title: `"${t.title}" cannot start`, detail: `It depends on "${t.dep}", which was ${t.status === "failed" ? "not finished" : "cancelled"}. Retry that task or remove the dependency.`, link: `/tasks/${t.id}` });
  for (const t of await sql`select a.id, a.title, b.title as other, x.name as one, y.name as two from tasks a join tasks b on a.organization_id = b.organization_id and a.created_at > b.created_at and extensions.similarity(a.title, b.title) > 0.6
      left join agents x on x.id = a.assignee_agent_id left join agents y on y.id = b.assignee_agent_id
      where a.organization_id = ${orgId} and a.status in ('pending','assigned','running','waiting_approval') and b.status in ('pending','assigned','running','waiting_approval') and a.parent_task_id is distinct from b.id limit 10`)
    out.push({ key: `duplicate:${t.id}`, kind: "duplicate", level: "warning", title: `"${t.title}" looks like duplicate work`, detail: `"${t.other}" is also open${t.one && t.two ? ` (${t.one} and ${t.two})` : ""}.`, link: `/tasks/${t.id}` });
  for (const t of await sql`select id, title, attention from tasks where organization_id = ${orgId} and status = 'pending' and (routing = 'manual' or created_at < now() - interval '15 minutes') order by created_at limit 20`)
    out.push({ key: `unassigned:${t.id}`, kind: "unassigned", level: "warning", title: `"${t.title}" has no owner`, detail: t.attention ?? "Assign it to an agent or hand it to The Brain.", link: `/tasks/${t.id}` });
  for (const a of await sql`select a.id, a.name, l.open_tasks from agents a join agent_live l on l.agent_id = a.id where a.organization_id = ${orgId} and l.open_tasks >= 8`)
    out.push({ key: `overloaded:${a.id}`, kind: "overloaded", level: "warning", title: `${a.name} has ${a.open_tasks} open tasks`, detail: "Move some to a colleague or add an agent.", link: `/agents/${a.id}` });
  for (const p of await sql`select id, summary, created_at from approvals where organization_id = ${orgId} and status = 'pending' and created_at < now() - interval '4 hours' order by created_at limit 10`)
    out.push({ key: `approval:${p.id}`, kind: "stale_approval", level: "warning", title: "An approval has been waiting for more than four hours", detail: p.summary, link: "/approvals" });
  for (const t of await sql`select t.id, t.title, t.error, a.name from tasks t left join agents a on a.id = t.assignee_agent_id where t.organization_id = ${orgId} and t.status = 'failed' and t.completed_at > now() - interval '24 hours' order by t.completed_at desc limit 10`)
    out.push({ key: `failed:${t.id}`, kind: "failed", level: "error", title: `${t.name ?? "An agent"} could not finish "${t.title}"`, detail: t.error ?? "", link: `/tasks/${t.id}` });
  return out;
}

export async function snapshot(orgId: string) {
  const sql = db();
  const [org] = await sql`select name, paused_at, paused_reason, timezone from organizations where id = ${orgId}`;
  const agents = await sql`select a.name, a.job_title, d.name as department, l.state, l.task_title as current_task, l.open_tasks from agents a join agent_live l on l.agent_id = a.id left join departments d on d.id = a.department_id where a.organization_id = ${orgId} and a.kind = 'worker' order by a.name limit 200`;
  const counts = await sql`select status, count(*)::int as n from tasks where organization_id = ${orgId} group by status`;
  const recent = await sql`select t.title, t.status, a.name as agent, t.completed_at from tasks t left join agents a on a.id = t.assignee_agent_id where t.organization_id = ${orgId} and t.completed_at > now() - interval '24 hours' order by t.completed_at desc limit 20`;
  const approvals = await sql`select summary, created_at from approvals where organization_id = ${orgId} and status = 'pending' order by created_at limit 20`;
  const s = await spend(orgId);
  return { organization: org.name, now: new Date().toISOString(), timezone: org.timezone, paused: org.paused_at ? org.paused_reason || true : false, agents, tasks_by_status: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    finished_last_24h: recent, waiting_for_ceo: approvals, issues: (await findIssues(orgId)).map(({ title, detail }) => ({ title, detail })), ai_spend_usd: { today: s.today, this_month: s.month } };
}
