import Link from "next/link";
import { Live } from "@/components/bits";
import { Chat } from "@/components/chat";
import { Filters } from "@/components/filters";
import { AgentMemory, OrgMemory, type AgentMem, type OrgMem } from "@/components/memory";
import { UrlTabs } from "@/components/url-tabs";
import { Feed } from "@/components/lists";
import { Button, PageHead, Panel, PanelHead } from "@/components/ui/core";
import { cn } from "@/lib/cn";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { findIssues } from "@/lib/engine/insights";
import { activity, agentOptions, departments } from "@/lib/queries";
import type { Agent, LiveState } from "@/lib/types";
export const metadata = { title: "The Brain" };
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string; memory?: string }> }) {
  const s = await requireSession(), p = await searchParams, org = s.org.id, text = p.q?.trim().slice(0, 200), like = `%${(text ?? "").replace(/[%_\\]/g, "\\$&")}%`, admin = atLeast(s.role, "admin"), can = atLeast(s.role, "operator");
  const [d, issues] = await Promise.all([asUser(s.user.id, async (q) => {
    const [brain] = await q<(Agent & { state: LiveState; task_title: string | null })[]>`select a.*, l.state, l.task_title from agents a join agent_live l on l.agent_id = a.id where a.organization_id = ${org} and a.kind = 'brain'`;
    return { brain, depts: await departments(q, org), agents: (await agentOptions(q, org)).map(({ id, name }) => ({ id, name })), feed: await activity(q, org, 12, brain.id),
      org: [...await q<OrgMem[]>`select m.id, m.scope, m.department_id, d.name as department, m.kind, m.title, m.content, m.importance, m.updated_at, coalesce(a.name, nullif(u.full_name,''), u.email) as author from organizational_memory m left join departments d on d.id = m.department_id left join agents a on a.id = m.created_by_agent left join users u on u.id = m.created_by_user
        where m.organization_id = ${org} ${text ? q`and (m.title ilike ${like} or m.content ilike ${like} or m.search @@ websearch_to_tsquery('simple', ${text}))` : q``} order by m.importance desc, m.updated_at desc limit 500`],
      mem: [...await q<AgentMem[]>`select m.id, m.agent_id, a.name as agent, m.visibility, m.title, m.content, m.importance, m.source, m.updated_at from agent_memory m join agents a on a.id = m.agent_id where m.organization_id = ${org} ${text ? q`and (m.title ilike ${like} or m.content ilike ${like} or m.search @@ websearch_to_tsquery('simple', ${text}))` : q``} order by m.updated_at desc limit 300`] };
  }), findIssues(org)]);
  const scope = (x: OrgMem["scope"]) => d.org.filter((m) => m.scope === x), dec = d.org.filter((m) => m.kind === "decision");
  const tab = (id: string, label: string, n: number, content: React.ReactNode) => ({ id, label: <>{label} <span className="ml-1 text-xs text-faint">{n}</span></>, content: <Panel>{content}</Panel> });
  const mem = (x: OrgMem["scope"], rows = scope(x)) => <OrgMemory scope={x} rows={rows} departments={d.depts} canWrite={can} canDelete={admin} />;
  return <><PageHead title="The Brain" note="It knows the structure, routes work that has no owner, watches for conflicts and keeps what the organization has learned."><Live state={d.brain.state} task={d.brain.task_title} />{admin && <Button asChild><Link href={`/agents/${d.brain.id}/edit`}>Configure</Link></Button>}<Button asChild variant="ghost"><Link href={`/agents/${d.brain.id}`}>Profile</Link></Button></PageHead>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]"><Panel className="min-w-0 overflow-hidden"><Chat agent={d.brain} canSend={can} className="h-[min(68dvh,38rem)]" suggestions={["What needs my attention today?", "Plan the launch of a new service and assign the work.", "Is anyone doing the same work twice?"]} /></Panel>
      <div className="min-w-0 space-y-5"><Panel><PanelHead title="Conflicts and stuck work" />{issues.length ? <ul className="max-h-72 divide-y overflow-y-auto">{issues.map((i) => <li key={i.key}><Link href={i.link} className="block px-4 py-2.5 hover:bg-hover"><span className={cn("block font-medium break-words", i.level === "error" ? "text-bad" : "text-warn")}>{i.title}</span><span className="line-clamp-2 text-[13px] text-muted">{i.detail}</span></Link></li>)}</ul> : <p className="px-4 py-5 text-muted">Nothing is stuck, late or duplicated.</p>}</Panel>
        <Panel><PanelHead title="Recent coordination" />{d.feed.length ? <Feed rows={d.feed} className="max-h-72 overflow-y-auto" /> : <p className="px-4 py-5 text-muted">Routing and planning decisions appear here.</p>}</Panel></div></div>
    <section className="mt-8"><h2 className="mb-3 text-lg font-semibold">Memory</h2><Filters search="Search all memory" />
      <UrlTabs name="memory" initial={p.memory} items={[tab("organization", "Organization", scope("organization").length, mem("organization")), tab("departments", "Departments", scope("department").length, mem("department")), tab("knowledge", "Knowledge base", scope("knowledge").length, mem("knowledge")), tab("decisions", "Decisions", dec.length, mem("organization", dec)), tab("agents", "Agents", d.mem.length, <AgentMemory rows={d.mem} admin={admin} agents={d.agents} />)]} />
      <p className="mt-3 text-[13px] text-faint">Task memory (notes and results) is kept on each task. Private agent memory is shown to admins only and is never given to other agents.</p></section></>;
}
