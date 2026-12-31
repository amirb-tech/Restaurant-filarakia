import { cookies } from "next/headers";
import { Shell, type Note } from "@/components/shell";
import type { ChatAgent } from "@/components/chat";
import { requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { env } from "@/lib/env";
import { workerState } from "@/lib/engine/health";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const s = await requireSession(), slim = (await cookies()).get("sidebar")?.value === "slim";
  const [d, worker] = await Promise.all([asUser(s.user.id, async (q) => ({
    brain: (await q<ChatAgent[]>`select id, name, kind, avatar_url from agents where organization_id = ${s.org.id} and kind = 'brain'`)[0],
    approvals: (await q`select count(*)::int as n from approvals where organization_id = ${s.org.id} and status = 'pending'`)[0].n as number,
    notes: await q<Note[]>`select id, level, title, body, link, read_at, created_at from notifications where organization_id = ${s.org.id} order by created_at desc limit 30`,
    models: (await q`select count(*)::int as n from integrations where organization_id = ${s.org.id} and provider in ('anthropic','openai','xai') and status in ('connected','error')`)[0].n as number,
  })), workerState()]);
  const { id, name, paused_at, paused_reason } = s.org;
  return <Shell org={{ id, name, paused_at, paused_reason }} orgs={s.orgs} user={s.user} role={s.role} brain={d.brain} approvals={d.approvals} notes={[...d.notes]} slim={slim} workerAlive={worker.alive} hasModel={d.models > 0 || Boolean(env().ANTHROPIC_API_KEY)}>{children}</Shell>;
}
