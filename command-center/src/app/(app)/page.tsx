import Link from "next/link";
import { Feed, ApprovalCard, TaskList } from "@/components/lists";
import { Avatar, Live } from "@/components/bits";
import { TimeChart } from "@/components/charts";
import { NewTask } from "@/components/task-form";
import { Button, Empty, PageHead, Panel, PanelHead } from "@/components/ui/core";
import { cn } from "@/lib/cn";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { env } from "@/lib/env";
import { workerState } from "@/lib/engine/health";
import { findIssues } from "@/lib/engine/insights";
import { plural, usd } from "@/lib/format";
import { activity, agentOptions, approvals, departments, liveAgents, taskRow, type TaskRow } from "@/lib/queries";
import type { ReactNode } from "react";

export const metadata = { title: "Command Center" };
export default async function Page() {
  const s = await requireSession(), org = s.org.id;
  const [d, worker, issues] = await Promise.all([asUser(s.user.id, async (q) => ({
    agents: await liveAgents(q, org), options: await agentOptions(q, org), depts: await departments(q, org), feed: await activity(q, org, 14), approvals: await approvals(q, org, { pending: true, limit: 3 }),
    n: (await q`select count(*) filter (where status = 'completed' and completed_at > now() - interval '7 days')::int as done, count(*) filter (where status = 'failed' and completed_at > now() - interval '7 days')::int as failed, count(*) filter (where status in ('pending','assigned','running','waiting_approval'))::int as open,
      (select count(*)::int from approvals where organization_id = ${org} and status = 'pending') as waiting, (select coalesce(sum(cost_usd),0) from usage_events where organization_id = ${org} and created_at > date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') as spend,
      (select count(*)::int from integrations where organization_id = ${org} and provider in ('anthropic','openai','xai') and status in ('connected','error')) as providers from tasks where organization_id = ${org}`)[0],
    health: [...await q`select distinct on (component) component, status from health_checks where organization_id = ${org} order by component, created_at desc`],
    current: [...await q<TaskRow[]>`select ${taskRow(q)} where t.organization_id = ${org} and t.status in ('running','waiting_approval','assigned','pending') order by array_position(array['running','waiting_approval','assigned','pending'], t.status::text), t.created_at limit 6`],
    trend: [...await q`select g::date::text as day, count(t.id) filter (where t.status = 'completed')::int as completed, count(t.id) filter (where t.status = 'failed')::int as failed from generate_series((now() at time zone ${s.org.timezone})::date - 13, (now() at time zone ${s.org.timezone})::date, '1 day') g left join tasks t on t.organization_id = ${org} and (t.completed_at at time zone ${s.org.timezone})::date = g::date group by g order by g`],
    perDept: [...await q`select d.id, d.name, d.color, count(t.id) filter (where t.status in ('pending','assigned','running','waiting_approval'))::int as open, count(t.id) filter (where t.status = 'completed' and t.completed_at > now() - interval '30 days')::int as done, count(t.id) filter (where t.status = 'failed' and t.completed_at > now() - interval '30 days')::int as failed from departments d left join tasks t on t.department_id = d.id where d.organization_id = ${org} group by d.id order by d.name`],
  })), workerState(), findIssues(org)]);
  const can = atLeast(s.role, "operator"), hasModel = d.n.providers > 0 || Boolean(env().ANTHROPIC_API_KEY), ready = worker.alive && hasModel && !s.org.paused_at;
  const enabled = d.agents.filter((a) => a.status === "active").length, working = d.agents.filter((a) => a.state === "working");
  const down = d.health.filter((h) => h.status === "down"), slow = d.health.filter((h) => h.status === "degraded");
  const sys = !worker.alive ? ["Down", "Worker is not running", "text-bad"] : !hasModel ? ["Not ready", "No AI provider", "text-warn"] : down.length ? ["Down", down.map((h) => h.component).join(", "), "text-bad"] : slow.length ? ["Degraded", slow.map((h) => h.component).join(", "), "text-warn"] : d.health.length ? ["Healthy", plural(d.health.length, "check"), "text-good"] : ["Unknown", "First check is pending", "text-muted"];
  const busiest = d.agents.filter((a) => a.open_tasks).sort((a, b) => b.open_tasks - a.open_tasks).slice(0, 6), max = Math.max(1, ...busiest.map((a) => a.open_tasks));
  return <><PageHead title="Command Center" note={s.org.mission || undefined}>{can && <NewTask agents={d.options} departments={d.depts} />}</PageHead>
    <Panel className="mb-5 grid grid-cols-2 gap-px overflow-hidden bg-line sm:grid-cols-4 xl:grid-cols-8">
      <Stat href="/agents" label="Agents" value={d.agents.length} note={plural(d.depts.length, "department")} />
      <Stat href="/agents" label="Active" value={ready ? enabled : 0} note={ready ? "Ready for work" : s.org.paused_at ? "All paused" : !worker.alive ? "Worker offline" : "No AI provider"} tone={ready ? "" : "text-warn"} />
      <Stat href="/agents?state=working" label="Working now" value={working.length} tone={working.length ? "text-accent" : ""} note={plural(d.n.open, "open task")} />
      <Stat href="/approvals" label="Approvals" value={d.n.waiting} tone={d.n.waiting ? "text-warn" : ""} note="Waiting for you" />
      <Stat href="/tasks?status=completed" label="Completed" value={d.n.done} note="Last 7 days" />
      <Stat href="/tasks?status=failed" label="Failed" value={d.n.failed} tone={d.n.failed ? "text-bad" : ""} note="Last 7 days" />
      <Stat href="/performance" label="AI spend today" value={usd(d.n.spend)} note={`Limit ${usd(s.org.daily_spend_limit_usd)}`} />
      <Stat href="/health" label="System" value={sys[0]} tone={sys[2]} note={sys[1]} small /></Panel>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]"><div className="min-w-0 space-y-5">
      {d.approvals.length > 0 && <div className="space-y-3">{d.approvals.map((a) => <ApprovalCard key={a.id} a={a} can={can} />)}{d.n.waiting > 3 && <Button asChild variant="ghost"><Link href="/approvals">See all {d.n.waiting}</Link></Button>}</div>}
      <Panel><PanelHead title="Current work" action={<More href="/tasks" />} />{d.current.length ? <TaskList rows={d.current} /> : <Empty title="No open work">Create a task, or tell The Brain what you need.</Empty>}</Panel>
      <Panel><PanelHead title="Finished tasks" note={`Per day, last 14 days, ${s.org.timezone}`} action={<More href="/performance" />} /><TimeChart data={d.trend} label="Tasks completed and failed per day" series={[{ key: "completed", label: "Completed", color: "#338ced" }, { key: "failed", label: "Failed", color: "#dc3c3d" }]} /></Panel>
      <Panel><PanelHead title="Departments" note="Results from the last 30 days" action={<More href="/departments" />} />{d.perDept.length ? <ul className="divide-y">{d.perDept.map((x) => { const t = x.done + x.failed; return <li key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_6rem_7rem_7rem]"><span className="flex min-w-0 items-center gap-2.5"><i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: x.color }} /><span className="truncate font-medium">{x.name}</span></span><span className="text-right text-muted">{x.open} open</span><span className="text-right text-muted max-sm:hidden">{x.done} completed</span><span className={cn("text-right", t ? "text-ink" : "text-faint")}>{t ? `${Math.round((100 * x.done) / t)}% success` : "No results yet"}</span></li>; })}</ul> : <Empty title="No departments yet" action={<Button asChild><Link href="/departments">Add one</Link></Button>} />}</Panel>
    </div><div className="min-w-0 space-y-5">
      <Panel><PanelHead title="Needs attention" action={issues.length > 5 ? <More href="/brain" /> : undefined} />{issues.length ? <ul className="divide-y">{issues.slice(0, 5).map((i) => <li key={i.key}><Link href={i.link} className="block px-4 py-2.5 hover:bg-hover"><span className={cn("block font-medium break-words", i.level === "error" ? "text-bad" : "text-warn")}>{i.title}</span><span className="line-clamp-2 text-[13px] text-muted">{i.detail}</span></Link></li>)}</ul> : <p className="px-4 py-5 text-muted">Nothing is stuck, late or duplicated.</p>}</Panel>
      <Panel><PanelHead title="Workload" note="Open tasks per agent" />{busiest.length ? <ul className="space-y-3 p-4">{busiest.map((a) => <li key={a.id}><Link href={`/agents/${a.id}`} className="group flex items-center gap-3"><Avatar name={a.name} url={a.avatar_url} brain={a.kind === "brain"} size={28} /><span className="min-w-0 flex-1"><span className="flex justify-between gap-2"><span className="truncate font-medium group-hover:text-accent">{a.name}</span><span className="text-muted">{a.open_tasks}</span></span><span className="mt-1 block h-1.5 rounded-full bg-raised"><span className="block h-full rounded-full bg-[#338ced]" style={{ width: `${(100 * a.open_tasks) / max}%` }} /></span>{a.state !== "idle" && <Live state={a.state} task={a.task_title} className="mt-1 max-w-full" />}</span></Link></li>)}</ul> : <p className="px-4 py-5 text-muted">No agent has open tasks.</p>}</Panel>
      <Panel><PanelHead title="Live activity" />{d.feed.length ? <Feed rows={d.feed} /> : <p className="px-4 py-5 text-muted">Activity appears here as it happens.</p>}</Panel>
    </div></div></>;
}
const More = ({ href }: { href: string }) => <Link href={href} className="text-[13px] text-muted hover:text-ink">View all</Link>;
const Stat = ({ href, label, value, note, tone, small }: { href: string; label: string; value: ReactNode; note?: string; tone?: string; small?: boolean }) => <Link href={href} className="min-w-0 bg-surface px-4 py-3.5 transition-colors hover:bg-hover"><p className="truncate text-[13px] text-muted">{label}</p><p className={cn("mt-1 truncate font-semibold tracking-tight", small ? "text-lg leading-8" : "text-2xl", tone)}>{value}</p><p className="truncate text-xs text-faint">{note}</p></Link>;
