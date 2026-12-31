import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll } from "vitest";
import { asUser, db } from "@/lib/db";
import { startMock, type Responder } from "../mock-anthropic";

/** The local administrator. The app's own login cannot touch accounts or other schemas. */
export const admin = postgres("postgresql://postgres:postgres@127.0.0.1:54322/postgres", { max: 2, idle_timeout: 1, onnotice: () => {} });
export async function makeUser() {
  const id = randomUUID();
  await admin`insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${id + "@test.local"}, now())`;
  return id;
}
export async function makeOrg(name = "Test org") {
  const user = await makeUser();
  const org = await asUser(user, async (s) => (await s`select create_organization(${name}) as id`)[0].id as string);
  const brain = (await db()`select id from agents where organization_id = ${org} and kind = 'brain'`)[0].id as string;
  await db()`update scheduled_jobs set enabled = false where organization_id = ${org}`; // a dev worker may be running on the same database
  return { user, org, brain };
}
export async function member(org: string, role: string) {
  const user = await makeUser();
  await db()`insert into organization_members (organization_id, user_id, role) values (${org}, ${user}, ${role})`;
  return user;
}
export async function makeAgent(org: string, name: string, v: { level?: number; tools?: [string, "auto" | "approval"][]; manager?: string; department?: string } = {}) {
  const [a] = await db()`insert into agents (organization_id, name, job_title, autonomy_level, department_id) values (${org}, ${name}, ${name + " role"}, ${v.level ?? 1}, ${v.department ?? null}) returning id`;
  for (const [k, m] of v.tools ?? []) await db()`insert into agent_tools (organization_id, agent_id, tool_key, mode) values (${org}, ${a.id}, ${k}, ${m})`;
  if (v.manager) await db()`insert into agent_relationships (organization_id, agent_id, manager_id) values (${org}, ${a.id}, ${v.manager})`;
  return a.id as string;
}
export async function makeTask(org: string, agent: string | null, title: string, v: { review?: boolean; routing?: string; maxAttempts?: number; department?: string } = {}) {
  const [t] = await db()`insert into tasks (organization_id, title, description, status, routing, assignee_agent_id, review_required, max_attempts, department_id)
    values (${org}, ${title}, 'Do it', ${agent ? "assigned" : "pending"}, ${v.routing ?? (agent ? "direct" : "brain")}, ${agent}, ${v.review ?? false}, ${v.maxAttempts ?? 3}, ${v.department ?? null}) returning id`;
  return t.id as string;
}
export const getTask = async (id: string) => (await db()`select * from tasks where id = ${id}`)[0];
export async function decideAs(user: string, approval: string, yes: boolean, note?: string) {
  const { afterDecision } = await import("@/lib/engine/approvals");
  await asUser(user, (s) => s`update approvals set status = ${yes ? "approved" : "rejected"}, decided_by = ${user}, decided_at = now(), decision_note = ${note ?? null} where id = ${approval}`);
  await afterDecision(approval);
}
export async function useMock(respond: Responder) {
  const m = await startMock(respond);
  process.env.ANTHROPIC_BASE_URL = process.env.XAI_BASE_URL = m.url;
  afterAll(async () => { m.close(); await db().end(); });
  return m;
}
