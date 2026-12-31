import { getSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
export async function GET(_r: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getSession(), { id } = await params;
  if (!s || !/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(await asUser(s.user.id, async (q) => ({
    messages: await q`select id, role, content, meta, created_at from (select * from conversation_messages where conversation_id = ${id} order by created_at desc limit 200) x order by created_at`,
    approvals: await q`select id, summary, reason, status, payload, tool_key from approvals where conversation_id = ${id} and exists (select 1 from agent_conversations c where c.id = ${id}) order by created_at`,
    tasks: await q`select t.id, t.title, t.status, a.name as agent, a.avatar_url from tasks t left join agents a on a.id = t.assignee_agent_id where t.conversation_id = ${id} and exists (select 1 from agent_conversations c where c.id = ${id}) order by t.created_at desc limit 12`,
  })));
}
