import { db } from "../db";
import { logActivity, notify } from "../activity";
import { nextRun } from "../schedule";
import { createBriefing, type Delivery } from "./briefing";
import { evaluateAlerts, runHealthChecks } from "./health";
import { findIssues } from "./insights";
import { routeTask } from "./route";
import { deliverTelegram } from "./telegram";
import { LEASE_SECONDS, runTask } from "./run-task";

type Job = { id: string; organization_id: string; kind: string; name: string; cron: string; timezone: string; payload: Record<string, unknown>; next_run_at: Date | null };

async function runJob(j: Job) {
  const sql = db();
  if (j.kind === "health_check") return runHealthChecks(j.organization_id);
  if (j.kind === "briefing") { await createBriefing(j.organization_id, "scheduled", (j.payload.deliver as Delivery[]) ?? []); return; }
  if (j.kind === "brain_review") {
    const [org] = await sql`select paused_at from organizations where id = ${j.organization_id}`;
    if (org.paused_at) return;
    const issues = await findIssues(j.organization_id);
    for (const i of issues.slice(0, 10)) {
      // One notification per issue, ever: the open list on The Brain page is the running view.
      const [seen] = await sql`select 1 from notifications where organization_id = ${j.organization_id} and dedupe_key = ${`issue:${i.key}`} limit 1`;
      if (!seen && i.kind !== "failed") await notify(j.organization_id, { level: i.level, title: i.title, body: i.detail, link: i.link, key: `issue:${i.key}` });
    }
    return evaluateAlerts(j.organization_id);
  }
  if (j.kind === "recurring_task") {
    const p = j.payload as { title: string; description?: string; assignee_agent_id?: string; department_id?: string; priority?: string; review_required?: boolean };
    const key = `job:${j.id}:${j.next_run_at?.toISOString()}`;
    const made = await sql`insert into tasks (organization_id, title, description, status, priority, routing, department_id, assignee_agent_id, review_required, idempotency_key)
      values (${j.organization_id}, ${p.title}, ${p.description ?? ""}, ${p.assignee_agent_id ? "assigned" : "pending"}, ${p.priority ?? "normal"}, ${p.assignee_agent_id ? "direct" : "brain"}, ${p.department_id ?? null}, ${p.assignee_agent_id ?? null}, ${p.review_required ?? false}, ${key})
      on conflict do nothing returning id`;
    if (made.length) await logActivity({ org: j.organization_id, task: made[0].id, action: "task.created", message: `Created scheduled task "${p.title}"` });
  }
}

async function runDueJobs(onlyOrg?: string) {
  const sql = db();
  for (const j of await sql<Job[]>`select * from scheduled_jobs where enabled and next_run_at is null ${onlyOrg ? sql`and organization_id = ${onlyOrg}` : sql``}`)
    await sql`update scheduled_jobs set next_run_at = ${nextRun(j.cron, j.timezone)} where id = ${j.id} and next_run_at is null`;
  const due = await sql<Job[]>`update scheduled_jobs set locked_until = now() + interval '10 minutes' where id in (
    select id from scheduled_jobs where enabled and next_run_at <= now() and (locked_until is null or locked_until < now()) ${onlyOrg ? sql`and organization_id = ${onlyOrg}` : sql``} order by next_run_at limit 10 for update skip locked) returning *`;
  for (const j of due) {
    let error: string | null = null;
    try { await runJob(j); } catch (e) {
      error = (e as Error).message; console.error("[worker] job failed", j.kind, j.id, e);
      await notify(j.organization_id, { level: "error", title: `"${j.name}" failed`, body: error, link: "/health", key: `job:${j.id}` });
    }
    // Missed runs are skipped, not replayed: the next run is always in the future.
    await sql`update scheduled_jobs set locked_until = null, last_run_at = now(), last_status = ${error ? "failed" : "success"}, last_error = ${error}, next_run_at = ${nextRun(j.cron, j.timezone)} where id = ${j.id}`;
  }
  return due.length;
}

async function reap() {
  for (const r of await db()`select * from reap_stale_tasks()`) {
    await logActivity({ org: r.organization_id, agent: r.agent_id, task: r.task_id, action: "task.recovered", message: r.gave_up ? `Gave up on "${r.title}" after the worker stopped` : `Recovered "${r.title}" after the worker stopped`, level: r.gave_up ? "error" : "warning" });
    if (r.gave_up) await notify(r.organization_id, { level: "error", title: `"${r.title}" could not be finished`, body: "The worker stopped several times while running it.", link: `/tasks/${r.task_id}` });
  }
}

export async function beat(id: string) {
  await db()`insert into worker_heartbeats (id) values (${id}) on conflict (id) do update set last_seen_at = now()`;
}

/** Housekeeping: recover lost work, run due jobs, let The Brain route. */
export async function housekeeping(onlyOrg?: string) {
  await reap();
  let n = await runDueJobs(onlyOrg);
  for (let i = 0; i < 10; i++) {
    const [{ id }] = await db()`select claim_routing(120, ${onlyOrg ?? null}) as id`;
    if (!id) break;
    await routeTask(id); n++;
  }
  await deliverTelegram(onlyOrg).catch((e) => console.error("[telegram]", (e as Error).message));
  return n;
}
export async function claimTask(onlyOrg?: string) {
  const [c] = await db()`select * from claim_task(${LEASE_SECONDS}, ${onlyOrg ?? null})`;
  return (c as unknown as { task_id: string; execution_id: string; token: string } | undefined) ?? null;
}

/** Bounded pass for serverless hosting: does what it can in the time given, then returns. */
export async function drain(budgetMs: number, onlyOrg?: string, concurrency = 4) {
  const end = Date.now() + budgetMs; let ran = 0;
  while (Date.now() < end) {
    await housekeeping(onlyOrg);
    const batch = [];
    while (batch.length < concurrency) { const c = await claimTask(onlyOrg); if (!c) break; batch.push(runTask(c)); }
    if (!batch.length) break;
    ran += batch.length;
    await Promise.all(batch);
  }
  return ran;
}
