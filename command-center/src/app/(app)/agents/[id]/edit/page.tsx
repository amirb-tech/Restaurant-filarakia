import { notFound } from "next/navigation";
import { AgentForm, type FormValue } from "@/components/agent-form";
import { Empty, PageHead } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { formData } from "@/lib/agent-form-data";
import type { Agent } from "@/lib/types";
export const metadata = { title: "Edit agent" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession(), { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  if (!atLeast(s.role, "admin")) return <Empty title="Only an admin can edit agents" />;
  const [d, x] = await Promise.all([formData(s), asUser(s.user.id, async (q) => ({ a: (await q<Agent[]>`select * from agents where id = ${id} and organization_id = ${s.org.id}`)[0], tools: [...await q<FormValue["tools"]>`select tool_key, mode from agent_tools where agent_id = ${id}`], caps: (await q`select name from agent_capabilities where agent_id = ${id} order by created_at`).map((c) => c.name as string), mgr: (await q`select manager_id from agent_relationships where agent_id = ${id}`)[0]?.manager_id ?? null }))]);
  if (!x.a) notFound();
  const { organization_id: _o, kind, status: _s, created_at: _c, ...f } = x.a;
  delete (f as Record<string, unknown>).updated_at; delete (f as Record<string, unknown>).created_by;
  return <><PageHead title={`Edit ${x.a.name}`} /><AgentForm {...d} brain={kind === "brain"} initial={{ ...f, manager_id: x.mgr, capabilities: x.caps, tools: x.tools }} /></>;
}
