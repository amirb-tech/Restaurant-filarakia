import { z } from "zod";
import { atLeast, getSession } from "@/lib/auth";
import { asUser, db } from "@/lib/db";
import { kick } from "@/lib/action";
import { chatTurn, type ChatEvent } from "@/lib/engine/chat";
import type { Agent } from "@/lib/types";

export const maxDuration = 300;
const Body = z.object({ agentId: z.uuid(), conversationId: z.uuid().nullish(), message: z.string().trim().min(1).max(20_000), voice: z.boolean().default(false) });
const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Streams one conversation turn as newline-delimited JSON events. */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return fail(401, "Please sign in again.");
  if (!atLeast(s.role, "operator")) return fail(403, "Viewers cannot give instructions to agents.");
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail(400, "That message could not be read.");
  const [{ ok }] = await db()`select hit_rate_limit(${`chat:${s.user.id}`}, 30, 60) as ok`;
  if (!ok) return fail(429, "Too many messages. Wait a minute and try again.");
  const b = p.data;
  const found = await asUser(s.user.id, async (q) => {
    const [agent] = await q<Agent[]>`select * from agents where id = ${b.agentId} and organization_id = ${s.org.id}`;
    if (!agent) return null;
    if (b.conversationId) { const [c] = await q`select id from agent_conversations where id = ${b.conversationId} and agent_id = ${agent.id}`; return c ? { agent, id: c.id as string } : null; }
    const [c] = await q`insert into agent_conversations (organization_id, agent_id, user_id, channel) values (${s.org.id}, ${agent.id}, ${s.user.id}, ${b.voice ? "voice" : "chat"}) returning id`;
    return { agent, id: c.id as string };
  });
  if (!found) return fail(404, "That conversation no longer exists.");
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctl) {
      let open = true;
      const emit = (e: ChatEvent | { type: "start"; conversationId: string }) => { if (open) try { ctl.enqueue(enc.encode(JSON.stringify(e) + "\n")); } catch { open = false; } };
      emit({ type: "start", conversationId: found.id });
      try { await chatTurn({ org: s.org, agent: found.agent, conversationId: found.id, message: b.message, voice: b.voice, emit, signal: req.signal }); }
      catch (e) { console.error("[chat]", e); emit({ type: "error", message: "Something went wrong. Please try again." }); }
      if (open) try { ctl.close(); } catch { /* the browser has gone */ }
    },
  });
  kick(s.org.id);
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
