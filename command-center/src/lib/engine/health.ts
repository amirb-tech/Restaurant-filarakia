import { db } from "../db";
import { env } from "../env";
import { notify } from "../activity";
import { getProvider } from "../llm";
import { google, googleConfigured } from "../integrations/google";
import { composio, lovable, supabase, vercel } from "../integrations/services";
import { telegramCheck } from "../integrations/telegram";
import { slackTest, whatsappTest } from "../integrations/messaging";
import { loadIntegration, markIntegration } from "../integrations/store";
import { spend } from "./metered";

type Status = "healthy" | "degraded" | "down" | "not_configured";
/** A worker process beats every few seconds; in cron mode the tick arrives once a minute, so a late one is tolerated. */
const staleAfter = () => (env().WORKER_MODE === "cron" ? 180 : 60);

export async function workerState() {
  const [w] = await db()`select max(last_seen_at) as seen, extract(epoch from now() - max(last_seen_at))::float as age from worker_heartbeats`;
  return { seen: (w.seen as Date | null) ?? null, alive: w.age !== null && w.age < staleAfter() };
}

export async function runHealthChecks(orgId: string): Promise<void> {
  const sql = db();
  const put = (component: string, status: Status, detail: string, ms?: number) => sql`insert into health_checks (organization_id, component, status, detail, latency_ms) values (${orgId}, ${component}, ${status}, ${detail.slice(0, 500)}, ${ms ?? null})`;
  const probe = async (component: string, fn: () => Promise<string>, mark?: string) => {
    const t = Date.now();
    try { const d = await fn(); await put(component, "healthy", d, Date.now() - t); if (mark) await markIntegration(orgId, mark, true); }
    catch (e) { const m = (e as Error).message; await put(component, "down", m, Date.now() - t); if (mark) await markIntegration(orgId, mark, false, m); }
  };
  await probe("database", async () => { await sql`select 1`; return "Responding"; });
  const w = await workerState();
  await put("worker", w.alive ? "healthy" : "down", w.alive ? "Processing jobs" : w.seen ? `No sign of life since ${w.seen.toISOString()}` : "Never started");

  const [brain] = await sql`select provider, model from agents where organization_id = ${orgId} and kind = 'brain'`;
  const used = await sql`select provider, min(model) as model from agents where organization_id = ${orgId} and status = 'active' group by provider`;
  for (const id of ["anthropic", "openai", "xai"] as const) {
    const need = used.find((u) => u.provider === id);
    const p = await getProvider(orgId, id);
    if (!p) { if (id === "anthropic" || need) await put(id, "not_configured", need ? "Agents use this provider, but it is not connected" : "Not connected"); continue; }
    await probe(id, async () => (await p.check(brain.provider === id ? brain.model : need?.model)).detail, id);
  }
  const g = await loadIntegration(orgId, "google");
  if (g) await probe("google", async () => { if (!googleConfigured()) throw new Error("Google sign-in is not set up on the server"); return `Signed in as ${(await google.profile(orgId)).emailAddress}`; }, "google");
  const s = await loadIntegration(orgId, "slack");
  if (s?.secrets) await probe("slack", async () => `Connected to ${(await slackTest(s.secrets!.bot_token)).team}`, "slack");
  const wa = await loadIntegration(orgId, "whatsapp");
  if (wa?.secrets) await probe("whatsapp", async () => `Number ${(await whatsappTest(wa.secrets!.access_token, String(wa.config.phone_number_id))).display_phone_number ?? "verified"}`, "whatsapp");
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const others: [string, () => Promise<string>][] = [
    ["telegram", () => telegramCheck(orgId)],
    ["composio", async () => { const a = (await composio.apps(orgId, true)).map((x) => x.app); return a.length ? `Signed in to ${a.join(", ")}` : "The key works. No apps signed in yet"; }],
    ["vercel", async () => n(await vercel.check(orgId), "project")],
    ["supabase", async () => n(await supabase.check(orgId), "project")],
    ["lovable", async () => { await lovable.check(orgId); return "The key works"; }],
  ];
  await Promise.all(others.map(async ([id, check]) => { if (await loadIntegration(orgId, id)) await probe(id, check, id); }));
  const [jobs] = await sql`select count(*) filter (where last_status = 'failed')::int as bad, count(*)::int as n, min(last_error) filter (where last_status = 'failed') as err from scheduled_jobs where organization_id = ${orgId} and enabled`;
  await put("scheduled jobs", jobs.bad ? "degraded" : "healthy", jobs.bad ? `${jobs.bad} of ${jobs.n} failed on their last run: ${jobs.err}` : `${jobs.n} scheduled`);
  await sql`delete from health_checks where organization_id = ${orgId} and created_at < now() - interval '30 days'`;
  await evaluateAlerts(orgId);
}

export async function alertValues(orgId: string): Promise<Record<string, number>> {
  const sql = db();
  const [e] = await sql`select count(*) filter (where status = 'failed' and error_kind not in ('cancelled','reassigned'))::int as bad, count(*) filter (where status = 'completed')::int as good from task_executions where organization_id = ${orgId} and finished_at > now() - interval '24 hours'`;
  const [t] = await sql`select count(*) filter (where status = 'failed' and completed_at > now() - interval '24 hours')::int as failed, count(*) filter (where deadline < now() and status not in ('completed','failed','cancelled'))::int as overdue from tasks where organization_id = ${orgId}`;
  const [a] = await sql`select count(*)::int as n from approvals where organization_id = ${orgId} and status = 'pending'`;
  return { failure_rate_24h: e.bad + e.good >= 3 ? Math.round((100 * e.bad) / (e.bad + e.good)) : 0, failed_tasks_24h: t.failed, overdue_tasks: t.overdue, pending_approvals: a.n, spend_today_usd: (await spend(orgId)).today };
}
export const ALERT_LABEL: Record<string, { name: string; unit: string; link: string }> = {
  failure_rate_24h: { name: "Failure rate, last 24 hours", unit: "%", link: "/health" }, failed_tasks_24h: { name: "Failed tasks, last 24 hours", unit: "tasks", link: "/tasks?status=failed" },
  spend_today_usd: { name: "AI spend today", unit: "USD", link: "/performance" }, pending_approvals: { name: "Approvals waiting", unit: "requests", link: "/approvals" },
  overdue_tasks: { name: "Overdue tasks", unit: "tasks", link: "/tasks" },
};
export async function evaluateAlerts(orgId: string) {
  const sql = db(), values = await alertValues(orgId);
  for (const r of await sql`select * from alert_rules where organization_id = ${orgId} and enabled`) {
    const v = values[r.metric], l = ALERT_LABEL[r.metric];
    if (v < r.threshold || r.threshold === 0) continue;
    if (r.last_triggered_at && Date.now() - r.last_triggered_at.getTime() < 6 * 3600_000) continue;
    await sql`update alert_rules set last_triggered_at = now() where id = ${r.id}`;
    await notify(orgId, { level: "error", title: `Alert: ${l.name}`, body: `Now ${Math.round(v * 100) / 100} ${l.unit}. Your threshold is ${r.threshold}.`, link: l.link, key: `alert:${r.metric}` });
  }
}
