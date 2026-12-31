import { Plus } from "lucide-react";
import Link from "next/link";
import { AgentActions } from "@/components/agent-actions";
import { Avatar, Live } from "@/components/bits";
import { Filters } from "@/components/filters";
import { Button, Empty, PageHead, Panel } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { departments, liveAgents } from "@/lib/queries";
import { AUTONOMY, LIVE_LABEL } from "@/lib/types";
export const metadata = { title: "Agents" };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession(), p = await searchParams, admin = atLeast(s.role, "admin"), operate = atLeast(s.role, "operator");
  const [all, depts] = await asUser(s.user.id, async (q) => [await liveAgents(q, s.org.id), await departments(q, s.org.id)] as const);
  const text = p.q?.toLowerCase(), rows = all.filter((a) => (!text || `${a.name} ${a.job_title}`.toLowerCase().includes(text)) && (!p.state || a.state === p.state) && (!p.department || a.department_id === p.department));
  return <><PageHead title="Agents" note={`${all.length} in the organization`}>{admin && <Button asChild variant="primary"><Link href="/agents/new"><Plus />New agent</Link></Button>}</PageHead>
    <Filters search="Search by name or title" selects={[{ name: "state", label: "Any state", options: Object.entries(LIVE_LABEL) }, { name: "department", label: "Any department", options: depts.map((d) => [d.id, d.name]) }]} />
    <Panel>{rows.length ? <ul className="divide-y">{rows.map((a) => <li key={a.id} className="flex items-center gap-2 pr-3 transition-colors hover:bg-hover"><Link href={`/agents/${a.id}`} className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-3 md:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,.8fr)_6rem_minmax(0,1fr)_5rem]">
      <Avatar name={a.name} url={a.avatar_url} brain={a.kind === "brain"} size={36} /><span className="min-w-0"><span className="block truncate font-medium">{a.name}</span><span className="block truncate text-[13px] text-muted">{a.job_title || "No title"}</span></span>
      <span className="flex min-w-0 items-center gap-2 text-muted max-md:hidden">{a.color && <i className="size-2 shrink-0 rounded-[2px]" style={{ background: a.color }} />}<span className="truncate">{a.department ?? (a.kind === "brain" ? "Coordinates everyone" : "No department")}</span></span><span className="text-muted max-md:hidden">{AUTONOMY[a.autonomy_level].name}</span><Live state={a.state} task={a.task_title} className="max-md:col-start-2" /><span className="text-right text-[13px] text-faint max-md:hidden">{a.open_tasks} open</span></Link><AgentActions agent={a} admin={admin} operate={operate} /></li>)}</ul> : <Empty title="No agents match" action={<Button asChild><Link href="/agents">Clear filters</Link></Button>} />}</Panel></>;
}
