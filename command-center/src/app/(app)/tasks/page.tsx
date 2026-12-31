import Link from "next/link";
import { TaskList } from "@/components/lists";
import { Filters } from "@/components/filters";
import { NewTask } from "@/components/task-form";
import { Recurring } from "@/components/recurring";
import { Button, Empty, PageHead, Panel } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { agentOptions, departments, taskRow, type TaskRow } from "@/lib/queries";
import { TASK_STATUS_LABEL } from "@/lib/types";
export const metadata = { title: "Tasks" };
const SIZE = 50, isId = (x?: string) => (x && /^[0-9a-f-]{36}$/.test(x) ? x : undefined);
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession(), p = await searchParams, org = s.org.id, page = Math.max(1, Number(p.page) || 1);
  const status = p.status && (p.status in TASK_STATUS_LABEL || p.status === "open") ? p.status : undefined, agent = isId(p.agent), dept = isId(p.department), text = p.q?.trim().slice(0, 100);
  const d = await asUser(s.user.id, async (q) => ({
    agents: await agentOptions(q, org), depts: await departments(q, org), open: [...await q<{ id: string; title: string }[]>`select id, title from tasks where organization_id = ${org} and status in ('pending','assigned','running','waiting_approval') order by created_at desc limit 100`],
    jobs: [...await q`select j.id, j.name, j.cron, j.timezone, j.enabled, j.next_run_at, j.last_run_at, j.last_status, j.last_error, coalesce(a.name, d.name, 'The Brain decides') as target from scheduled_jobs j left join agents a on a.id::text = j.payload->>'assignee_agent_id' left join departments d on d.id::text = j.payload->>'department_id' where j.organization_id = ${org} and j.kind = 'recurring_task' order by j.created_at`],
    rows: [...await q<TaskRow[]>`select ${taskRow(q)} where t.organization_id = ${org} ${status === "open" ? q`and t.status in ('pending','assigned','running','waiting_approval')` : status ? q`and t.status = ${status}` : q``} ${agent ? q`and t.assignee_agent_id = ${agent}` : q``} ${dept ? q`and t.department_id = ${dept}` : q``} ${text ? q`and (t.title ilike ${`%${text.replace(/[%_\\]/g, "\\$&")}%`} or t.description ilike ${`%${text.replace(/[%_\\]/g, "\\$&")}%`})` : q``}
      order by (t.status in ('completed','failed','cancelled')), case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end * (t.status not in ('completed','failed','cancelled'))::int, t.updated_at desc limit ${SIZE + 1} offset ${(page - 1) * SIZE}`],
  }));
  const can = atLeast(s.role, "operator"), filtered = Boolean(status || agent || dept || text), more = d.rows.length > SIZE;
  const link = (n: number) => `/tasks?${new URLSearchParams(Object.entries({ ...p, page: String(n) }).filter((e): e is [string, string] => Boolean(e[1])))}`;
  return <><PageHead title="Tasks">{can && <NewTask agents={d.agents} departments={d.depts} open={d.open} />}</PageHead>
    <Filters search="Search tasks" selects={[{ name: "status", label: "Any status", options: [["open", "Open"], ...Object.entries(TASK_STATUS_LABEL) as [string, string][]] }, { name: "agent", label: "Any agent", options: d.agents.map((a) => [a.id, a.name]) }, { name: "department", label: "Any department", options: d.depts.map((x) => [x.id, x.name]) }]} />
    <Panel>{d.rows.length ? <TaskList rows={d.rows.slice(0, SIZE)} /> : filtered ? <Empty title="No tasks match" action={<Button asChild><Link href="/tasks">Clear filters</Link></Button>} /> : <Empty title="No tasks yet">Give an agent something to do, or let The Brain choose who does it.</Empty>}</Panel>
    {(page > 1 || more) && <div className="mt-3 flex justify-end gap-2">{page > 1 && <Button asChild><Link href={link(page - 1)}>Newer</Link></Button>}{more && <Button asChild><Link href={link(page + 1)}>Older</Link></Button>}</div>}
    <Recurring jobs={d.jobs as never} agents={d.agents} departments={d.depts} can={atLeast(s.role, "admin")} timezone={s.org.timezone} /></>;
}
