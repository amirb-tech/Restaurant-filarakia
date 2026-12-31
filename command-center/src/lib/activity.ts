import { db, type Json, type Tx } from "./db";

type Entry = { org: string; agent?: string | null; task?: string | null; action: string; message: string; level?: "info" | "success" | "warning" | "error"; meta?: Record<string, unknown> };
export async function logActivity(e: Entry, sql: Tx | ReturnType<typeof db> = db()) {
  await sql`insert into activity_logs (organization_id, agent_id, task_id, action, message, level, meta)
    values (${e.org}, ${e.agent ?? null}, ${e.task ?? null}, ${e.action}, ${e.message.slice(0, 1000)}, ${e.level ?? "info"}, ${sql.json((e.meta ?? {}) as Json)})`;
}
/** An unread notification with the same key is refreshed instead of repeated. */
export async function notify(org: string, n: { level: "info" | "success" | "warning" | "error"; title: string; body?: string; link?: string; key?: string }, sql: Tx | ReturnType<typeof db> = db()) {
  await sql`insert into notifications (organization_id, level, title, body, link, dedupe_key) values (${org}, ${n.level}, ${n.title}, ${n.body ?? ""}, ${n.link ?? null}, ${n.key ?? null})
    on conflict (organization_id, dedupe_key) where read_at is null and dedupe_key is not null do update set title = excluded.title, body = excluded.body, level = excluded.level`;
}
