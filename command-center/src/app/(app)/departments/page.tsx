import Link from "next/link";
import { Avatar, Live } from "@/components/bits";
import { DepartmentButton } from "@/components/departments";
import { NewTask } from "@/components/task-form";
import { Button, Empty, PageHead, Panel } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { usd } from "@/lib/format";
import { agentOptions, departments, liveAgents } from "@/lib/queries";
export const metadata = { title: "Departments" };
export default async function Page() {
  const s = await requireSession(), org = s.org.id, admin = atLeast(s.role, "admin"), can = atLeast(s.role, "operator");
  const d = await asUser(s.user.id, async (q) => ({ depts: await departments(q, org), agents: await liveAgents(q, org), options: await agentOptions(q, org),
    stats: new Map((await q`select d.id, count(t.id) filter (where t.status in ('pending','assigned','running','waiting_approval'))::int as open, count(t.id) filter (where t.status = 'completed' and t.completed_at > now() - interval '30 days')::int as done, count(t.id) filter (where t.status = 'failed' and t.completed_at > now() - interval '30 days')::int as failed,
      (select coalesce(sum(u.cost_usd),0)::float from usage_events u join agents a on a.id = u.agent_id where a.department_id = d.id and u.created_at > now() - interval '30 days') as cost from departments d left join tasks t on t.department_id = d.id where d.organization_id = ${org} group by d.id`).map((r) => [r.id as string, r])) }));
  return <><PageHead title="Departments" note="Give work to a department and The Brain chooses the right person in it.">{admin && <DepartmentButton />}</PageHead>
    {d.depts.length ? <div className="grid gap-5 lg:grid-cols-2">{d.depts.map((x) => { const team = d.agents.filter((a) => a.department_id === x.id), st = d.stats.get(x.id)!, n = st.done + st.failed; return <Panel key={x.id} className="flex flex-col"><div className="flex items-start gap-3 p-4"><i className="mt-1 h-8 w-1.5 shrink-0 rounded-full" style={{ background: x.color }} /><div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{x.name}</h2><p className="text-muted">{x.description}</p></div>{admin && <DepartmentButton dept={x} />}</div>
      <dl className="grid grid-cols-4 gap-px border-y bg-line text-center">{[["Open", st.open], ["Completed", st.done], ["Success", n ? `${Math.round((100 * st.done) / n)}%` : "None yet"], ["AI cost", usd(st.cost)]].map(([k, v]) => <div key={k as string} className="bg-surface px-2 py-2.5"><dt className="text-xs text-faint">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
      {team.length ? <ul className="flex-1 divide-y">{team.map((a) => <li key={a.id}><Link href={`/agents/${a.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-hover"><Avatar name={a.name} url={a.avatar_url} size={26} /><span className="min-w-0 flex-1 truncate"><span className="font-medium">{a.name}</span> <span className="text-muted">{a.job_title}</span></span><Live state={a.state} /></Link></li>)}</ul> : <p className="flex-1 px-4 py-5 text-muted">No agents yet.</p>}
      <div className="flex items-center justify-between gap-2 border-t p-3"><span className="text-xs text-faint">Results from the last 30 days</span><div className="flex gap-2">{admin && <Button asChild size="md" variant="ghost"><Link href={`/agents/new?department=${x.id}`}>Add agent</Link></Button>}{can && <NewTask agents={d.options} departments={d.depts} assign={`department:${x.id}`} label="Assign work" variant="secondary" />}</div></div></Panel>; })}</div> : <Panel><Empty title="No departments yet">Departments group agents, share memory and can receive work as a team.</Empty></Panel>}</>;
}
