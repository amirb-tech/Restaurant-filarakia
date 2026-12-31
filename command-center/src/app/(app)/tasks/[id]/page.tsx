import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar, DateTime, Md, PriorityMark, StatusBadge, Ago } from "@/components/bits";
import { ApprovalCard, Feed } from "@/components/lists";
import { Dependencies, NoteForm, TaskActions } from "@/components/task-detail";
import { Badge, Panel, PanelHead } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { duration, num, usd } from "@/lib/format";
import { activity, agentOptions, approvals, departments } from "@/lib/queries";
import { toolLabel } from "@/lib/tools/catalog";
import type { Task, TaskStatus } from "@/lib/types";
import type { ReactNode } from "react";
export const metadata = { title: "Task" };
type Exec = { id: string; attempt: number; status: string; model: string; iterations: number; input_tokens: number; output_tokens: number; cost_usd: number; active_ms: number; error: string | null; started_at: Date; finished_at: Date | null; agent: string | null };
type Step = { id: string; execution_id: string; kind: string; tool_key: string | null; input: unknown; output: string | null; is_error: boolean; duration_ms: number | null; created_at: Date };
type Rel = { id: string; dep_id: string; title: string; status: TaskStatus; kind: string };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession(), { id } = await params, org = s.org.id;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await asUser(s.user.id, async (q) => {
    const [t] = await q<(Task & { agent: string | null; avatar_url: string | null; agent_kind: string | null; department: string | null; by_agent: string | null; by_user: string | null; parent: string | null; live: boolean })[]>`select t.*, a.name as agent, a.avatar_url, a.kind as agent_kind, d.name as department, c.name as by_agent, coalesce(nullif(u.full_name,''), u.email) as by_user, p.title as parent, (t.status = 'running' and t.locked_until > now()) as live
      from tasks t left join agents a on a.id = t.assignee_agent_id left join departments d on d.id = t.department_id left join agents c on c.id = t.created_by_agent left join users u on u.id = t.created_by_user left join tasks p on p.id = t.parent_task_id where t.id = ${id} and t.organization_id = ${org}`;
    if (!t) return null;
    return { t, agents: await agentOptions(q, org), depts: await departments(q, org), approvals: await approvals(q, org, { pending: true, task: id }), past: await approvals(q, org, { pending: false, task: id }),
      deps: [...await q<Rel[]>`select x.id, x.depends_on_id as dep_id, t.title, t.status, x.kind from task_dependencies x join tasks t on t.id = x.depends_on_id where x.task_id = ${id} order by x.created_at`],
      kids: [...await q<{ id: string; title: string; status: TaskStatus; agent: string | null }[]>`select t.id, t.title, t.status, a.name as agent from tasks t left join agents a on a.id = t.assignee_agent_id where t.parent_task_id = ${id} order by t.created_at`],
      others: [...await q<{ id: string; title: string }[]>`select id, title from tasks where organization_id = ${org} and id <> ${id} and status in ('pending','assigned','running','waiting_approval') order by created_at desc limit 100`],
      notes: [...await q<{ id: string; content: string; created_at: Date; who: string | null }[]>`select n.id, n.content, n.created_at, coalesce(a.name, nullif(u.full_name,''), u.email) as who from task_context n left join agents a on a.id = n.agent_id left join users u on u.id = n.user_id where n.task_id = ${id} order by n.created_at`],
      execs: [...await q<Exec[]>`select e.id, e.attempt, e.status, e.model, e.iterations, e.input_tokens, e.output_tokens, e.cost_usd, e.active_ms, e.error, e.started_at, e.finished_at, a.name as agent from task_executions e left join agents a on a.id = e.agent_id where e.task_id = ${id} order by e.started_at desc`],
      steps: [...await q<Step[]>`select x.id, x.execution_id, x.kind, x.tool_key, x.input, x.output, x.is_error, x.duration_ms, x.created_at from execution_steps x join task_executions e on e.id = x.execution_id where e.task_id = ${id} order by x.created_at, x.id limit 500`],
      log: await activity(q, org, 60, undefined, id) };
  });
  if (!d) notFound();
  const { t } = d, can = atLeast(s.role, "operator"), editable = t.status === "pending" || t.status === "assigned";
  return <><header className="mb-6"><Link href="/tasks" className="text-[13px] text-muted hover:text-ink">Tasks</Link>
      <div className="mt-1.5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3"><h1 className="min-w-0 max-w-[60ch] text-2xl font-semibold tracking-tight break-words">{t.title}</h1>{can && <TaskActions task={t} agents={d.agents} departments={d.depts} />}</div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5"><StatusBadge status={t.status} /><PriorityMark p={t.priority} />{t.status === "running" && !t.live && <Badge tone="warn">Interrupted, restarting shortly</Badge>}{t.attention && <span className="text-warn">{t.attention}</span>}</div></header>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]"><div className="min-w-0 space-y-5">
      {d.approvals.map((a) => <ApprovalCard key={a.id} a={a} can={can} />)}
      {t.error && t.status === "failed" && <Panel className="border-bad/40 p-4"><h2 className="font-semibold text-bad">This task failed</h2><p className="mt-1 break-words">{t.error}</p></Panel>}
      {t.result && !d.approvals.some((a) => a.kind === "deliverable") && <Panel><PanelHead title="Result" /><Md className="p-4">{t.result}</Md></Panel>}
      <Panel><PanelHead title="Instructions" />{t.description ? <Md className="p-4">{t.description}</Md> : <p className="p-4 text-muted">No instructions beyond the title.</p>}</Panel>
      {d.kids.length > 0 && <Panel><PanelHead title="Delegated work" /><ul className="divide-y">{d.kids.map((k) => <li key={k.id}><Link href={`/tasks/${k.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-hover"><span className="min-w-0 flex-1 truncate">{k.title}</span><span className="text-muted">{k.agent ?? "Unassigned"}</span><StatusBadge status={k.status} /></Link></li>)}</ul></Panel>}
      <Panel><PanelHead title="Executions" note={d.execs.length ? undefined : "This task has not run yet"} />{d.execs.map((e, i) => { const steps = d.steps.filter((x) => x.execution_id === e.id); return <details key={e.id} open={i === 0} className="border-b last:border-0"><summary className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-hover"><span className="font-medium">Attempt {e.attempt}</span><Badge tone={e.status === "completed" ? "good" : e.status === "failed" ? "bad" : e.status === "running" ? "accent" : "warn"}>{e.status === "suspended" ? "Waiting" : e.status[0].toUpperCase() + e.status.slice(1)}</Badge><span className="text-[13px] text-muted">{e.agent}, {e.model}, {duration(e.active_ms)}, {num(e.input_tokens + e.output_tokens)} tokens, {usd(e.cost_usd)}</span><span className="ml-auto text-xs"><Ago at={e.started_at} /></span></summary>
        <div className="space-y-3 px-4 pb-4">{e.error && <p className="text-bad">{e.error}</p>}{steps.length ? <ol className="space-y-2.5">{steps.map((x) => <li key={x.id} className="rounded-md border bg-bg">{x.kind === "tool" ? <details><summary className="flex items-center gap-3 px-3 py-2 text-[13px]"><span className={x.is_error ? "text-bad" : "text-accent"}>{toolLabel(x.tool_key)}</span><span className="min-w-0 flex-1 truncate text-faint">{x.output}</span>{x.duration_ms != null && <span className="text-xs text-faint">{duration(x.duration_ms)}</span>}</summary><div className="space-y-2 border-t p-3 font-mono text-xs"><pre className="max-h-48 overflow-auto break-words whitespace-pre-wrap text-muted">{JSON.stringify(x.input, null, 2)}</pre><pre className="max-h-72 overflow-auto break-words whitespace-pre-wrap">{x.output}</pre></div></details> : <div className={x.kind === "system" ? "px-3 py-2 text-[13px] text-muted" : "px-3 py-2.5"}>{x.kind === "system" ? x.output : <Md>{x.output ?? ""}</Md>}</div>}</li>)}</ol> : <p className="text-muted">No steps recorded yet.</p>}</div></details>; })}</Panel>
      {d.past.map((a) => <ApprovalCard key={a.id} a={a} can={false} />)}
      <Panel><PanelHead title="Notes" note="The agent reads these when it works on the task" />{d.notes.length > 0 && <ul className="divide-y">{d.notes.map((n) => <li key={n.id} className="px-4 py-3"><p className="mb-1 text-[13px] text-muted">{n.who ?? "Someone"} <Ago at={n.created_at} /></p><Md>{n.content}</Md></li>)}</ul>}{can && <NoteForm taskId={id} />}</Panel>
    </div><aside className="min-w-0 space-y-5">
      <Panel><dl className="divide-y text-[13px]">
        <Row k="Agent">{t.agent ? <Link href={`/agents/${t.assignee_agent_id}`} className="inline-flex items-center gap-2 hover:text-accent"><Avatar name={t.agent} url={t.avatar_url} brain={t.agent_kind === "brain"} size={20} />{t.agent}</Link> : t.routing === "brain" ? "The Brain is choosing" : "Unassigned"}</Row>
        {t.department && <Row k="Department">{t.department}</Row>}<Row k="Requested by">{t.by_agent ?? t.by_user ?? "Schedule"}</Row>{t.parent && <Row k="Part of"><Link href={`/tasks/${t.parent_task_id}`} className="hover:text-accent">{t.parent}</Link></Row>}
        <Row k="Created"><DateTime at={t.created_at} /></Row>{t.deadline && <Row k="Deadline"><DateTime at={t.deadline} /></Row>}{t.started_at && <Row k="Started"><DateTime at={t.started_at} /></Row>}{t.completed_at && <Row k="Finished"><DateTime at={t.completed_at} /></Row>}
        <Row k="Attempts">{t.attempts} of {t.max_attempts}</Row><Row k="Review">{t.review_required ? "You accept the result" : "Not required"}</Row></dl></Panel>
      <Dependencies taskId={id} deps={d.deps} others={d.others.filter((o) => !d.deps.some((x) => x.dep_id === o.id))} editable={can && editable} />
      <Panel><PanelHead title="History" /><Feed rows={d.log} /></Panel></aside></div></>;
}
const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="flex items-start justify-between gap-4 px-4 py-2.5"><dt className="shrink-0 text-faint">{k}</dt><dd className="min-w-0 text-right break-words">{children}</dd></div>;
