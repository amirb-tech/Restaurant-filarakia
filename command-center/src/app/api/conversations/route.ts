import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
export async function GET(r: NextRequest) {
  const s = await getSession(), agent = r.nextUrl.searchParams.get("agent") ?? "";
  if (!s || !/^[0-9a-f-]{36}$/.test(agent)) return Response.json([], { status: s ? 400 : 401 });
  return Response.json(await asUser(s.user.id, (q) => q`select id, title, channel, updated_at from agent_conversations where agent_id = ${agent} and organization_id = ${s.org.id} order by updated_at desc limit 50`));
}
