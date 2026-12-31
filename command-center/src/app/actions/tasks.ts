"use server";
import { z } from "zod";
import { action, kick, UserError } from "@/lib/action";
import { asUser, db } from "@/lib/db";
import { afterDecision } from "@/lib/engine/approvals";
import { nextRun } from "@/lib/schedule";

const uuid = z.uuid();
const Base = z.object({
  title: z.string().trim().min(1, "Give the task a title").max(300), description: z.string().max(20_000), priority: z.enum(["low", "normal", "high", "urgent"]),
  /** agent:<id>, department:<id>, brain, or none */
  assign: z.string().regex(/^(brain|none|(agent|department):[0-9a-f-]{36})$/), deadline: z.iso.datetime().nullable(), review_required: z.boolean(),
});
function target(assign: string) {
  const [kind, id] = assign.split(":");
  if (kind === "agent") return { assignee_agent_id: id, department_id: null as string | null, status: "assigned", routing: "direct" };
  if (kind === "department") return { assignee_agent_id: null, department_id: id, status: "pending", routing: "brain" };
  return { assignee_agent_id: null, department_id: null, status: "pending", routing: kind === "brain" ? "brain" : "manual" };
}
export const createTask = action("operator", Base.extend({ depends_on: z.array(uuid).max(20).default([]), request_id: uuid }), async ({ assign, depends_on, request_id, ...v }, s) => {
  const id = await asUser(s.user.id, async (q) => {
    const t = target(assign);
    if (t.assignee_agent_id) { const [a] = await q`select department_id from agents where id = ${t.assignee_agent_id} and organization_id = ${s.org.id}`; if (!a) throw new UserError("That agent no longer exists."); t.department_id = a.department_id; }
    // request_id comes from the form, so a double click creates one task
    const [r] = await q`insert into tasks ${q({ ...v, ...t, organization_id: s.org.id, created_by_user: s.user.id, idempotency_key: request_id })} on conflict do nothing returning id`;
    if (!r) return (await q`select id from tasks where organization_id = ${s.org.id} and idempotency_key = ${request_id}`)[0].id as string;
    for (const d of depends_on) await q`insert into task_dependencies (organization_id, task_id, depends_on_id) values (${s.org.id}, ${r.id}, ${d})`;
    await q`insert into activity_logs (organization_id, user_id, task_id, action, message) values (${s.org.id}, ${s.user.id}, ${r.id}, 'task.created', ${`Created "${v.title}"`})`;
    return r.id as string;
  });
  kick(s.org.id);
  return id;
}, "Task created");
export const updateTask = action("operator", Base.extend({ id: uuid }), async ({ id, assign, ...v }, s) => {
  await asUser(s.user.id, async (q) => {
    const [t] = await q`select status, assignee_agent_id, department_id from tasks where id = ${id} and organization_id = ${s.org.id} for update`;
    if (!t || !["pending", "assigned"].includes(t.status)) throw new UserError("This task can no longer be edited.");
    const same = assign === (t.assignee_agent_id ? `agent:${t.assignee_agent_id}` : "");
    await q`update tasks set ${q({ ...v, ...(same ? {} : { ...target(assign), attention: null }), run_after: new Date() } as unknown as Record<string, never>)} where id = ${id}`;
  });
  kick(s.org.id);
}, "Task saved");
/** Changes only who does the task, so it cannot overwrite an edit made elsewhere. */
export const assignTask = action("operator", z.object({ id: uuid, assign: Base.shape.assign.refine((x) => x !== "none", "Choose who should do this") }), async ({ id, assign }, s) => {
  await asUser(s.user.id, async (q) => {
    const [t] = await q`select status, title from tasks where id = ${id} and organization_id = ${s.org.id} for update`;
    if (!t || !["pending", "assigned"].includes(t.status)) throw new UserError("This task can no longer be reassigned.");
    const to = target(assign); let name = "The Brain";
    if (to.assignee_agent_id) { const [a] = await q`select name, department_id from agents where id = ${to.assignee_agent_id} and organization_id = ${s.org.id}`; if (!a) throw new UserError("That agent no longer exists."); name = a.name; to.department_id = a.department_id; }
    else if (to.department_id) { const [d] = await q`select name from departments where id = ${to.department_id} and organization_id = ${s.org.id}`; if (!d) throw new UserError("That department no longer exists."); name = d.name; }
    await q`update tasks set ${q({ ...to, attention: null, run_after: new Date() } as unknown as Record<string, never>)} where id = ${id}`;
    await q`insert into activity_logs (organization_id, user_id, task_id, action, message) values (${s.org.id}, ${s.user.id}, ${id}, 'task.assigned', ${`Assigned "${t.title}" to ${name}`})`;
  });
  kick(s.org.id);
}, "Task assigned");
export const cancelTask = action("operator", uuid, async (id, s) => {
  const r = await asUser(s.user.id, async (q) => {
    const x = await q`update tasks set status = 'cancelled', attention = null, completed_at = now() where id = ${id} and organization_id = ${s.org.id} and status in ('pending','assigned','running','waiting_approval') returning title`;
    if (x.length) await q`insert into activity_logs (organization_id, user_id, task_id, action, message, level) values (${s.org.id}, ${s.user.id}, ${id}, 'task.cancelled', ${`Cancelled "${x[0].title}"`}, 'warning')`;
    return x;
  });
  if (!r.length) throw new UserError("This task has already finished.");
}, "Task cancelled");
export const retryTask = action("operator", uuid, async (id, s) => {
  await asUser(s.user.id, async (q) => {
    const [t] = await q`select assignee_agent_id, title from tasks where id = ${id} and organization_id = ${s.org.id} and status in ('failed','cancelled') for update`;
    if (!t) throw new UserError("Only failed or cancelled tasks can be retried.");
    await q`update tasks set status = ${t.assignee_agent_id ? "assigned" : "pending"}, routing = ${t.assignee_agent_id ? "direct" : "brain"}, attempts = 0, error = null, attention = null, completed_at = null, run_after = now() where id = ${id}`;
    await q`insert into activity_logs (organization_id, user_id, task_id, action, message) values (${s.org.id}, ${s.user.id}, ${id}, 'task.retried', ${`Retrying "${t.title}"`})`;
  });
  kick(s.org.id);
}, "Task queued again");
export const addTaskNote = action("operator", z.object({ task_id: uuid, content: z.string().trim().min(1).max(5000) }), (v, s) =>
  asUser(s.user.id, async (q) => { await q`insert into task_context (organization_id, task_id, user_id, content) values (${s.org.id}, ${v.task_id}, ${s.user.id}, ${v.content})`; }), "Note added");
export const addDependency = action("operator", z.object({ task_id: uuid, depends_on_id: uuid }), (v, s) => asUser(s.user.id, async (q) => {
  await q`insert into task_dependencies (organization_id, task_id, depends_on_id) values (${s.org.id}, ${v.task_id}, ${v.depends_on_id})`; }), "Dependency added");
export const removeDependency = action("operator", uuid, async (id, s) => { await asUser(s.user.id, async (q) => { await q`delete from task_dependencies where id = ${id} and organization_id = ${s.org.id}`; }); kick(s.org.id); }, "Dependency removed");

export const decideApproval = action("operator", z.object({ id: uuid, approve: z.boolean(), note: z.string().max(2000).optional() }), async (v, s) => {
  const r = await asUser(s.user.id, async (q) => {
    const x = await q`update approvals set status = ${v.approve ? "approved" : "rejected"}, decided_by = ${s.user.id}, decided_at = now(), decision_note = ${v.note || null} where id = ${v.id} and organization_id = ${s.org.id} and status = 'pending' returning summary, task_id`;
    if (x.length) await q`insert into activity_logs (organization_id, user_id, task_id, action, message, level) values (${s.org.id}, ${s.user.id}, ${x[0].task_id}, ${v.approve ? "approval.approved" : "approval.rejected"}, ${`${v.approve ? "Approved" : "Rejected"}: ${x[0].summary}`}, ${v.approve ? "success" : "warning"})`;
    return x;
  });
  if (!r.length) throw new UserError("This was already decided.");
  await afterDecision(v.id);
  await db()`update notifications set read_at = now() where organization_id = ${s.org.id} and dedupe_key = ${`approval:${r[0].task_id}`} and read_at is null`;
  kick(s.org.id);
});

export const saveRecurring = action("admin", z.object({ title: z.string().trim().min(1).max(300), description: z.string().max(20_000), assign: Base.shape.assign, cron: z.string().max(100), review_required: z.boolean() }), async (v, s) => {
  if (v.cron.trim().split(/\s+/).length !== 5) throw new UserError("Use five cron fields: minute hour day month weekday");
  let next: Date; try { next = nextRun(v.cron, s.org.timezone); } catch { throw new UserError("That schedule is not valid."); }
  const t = target(v.assign === "none" ? "brain" : v.assign);
  const payload = Object.fromEntries(Object.entries({ title: v.title, description: v.description, assignee_agent_id: t.assignee_agent_id, department_id: t.department_id, review_required: v.review_required }).filter(([, x]) => x !== null));
  await asUser(s.user.id, async (q) => { await q`insert into scheduled_jobs (organization_id, kind, name, cron, timezone, payload, next_run_at) values (${s.org.id}, 'recurring_task', ${v.title}, ${v.cron.trim()}, ${s.org.timezone}, ${q.json(payload)}, ${next})`; });
}, "Schedule saved");
export const toggleRecurring = action("admin", z.object({ id: uuid, enabled: z.boolean() }), (v, s) => asUser(s.user.id, async (q) => { await q`update scheduled_jobs set enabled = ${v.enabled}, next_run_at = null where id = ${v.id} and organization_id = ${s.org.id} and kind = 'recurring_task'`; }));
export const deleteRecurring = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => { await q`delete from scheduled_jobs where id = ${id} and organization_id = ${s.org.id} and kind = 'recurring_task'`; }), "Schedule deleted");
