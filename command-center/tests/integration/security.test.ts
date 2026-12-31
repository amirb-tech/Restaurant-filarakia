import { afterAll, describe, expect, it } from "vitest";
import { asAgent, asUser, db } from "@/lib/db";
import { searchMemory } from "@/lib/memory";
import { admin, decideAs, makeAgent, makeOrg, makeTask, makeUser, member } from "./helpers";
afterAll(() => db().end());

describe("tenant isolation", () => {
  it("hides every table of another organization", async () => {
    const a = await makeOrg("A"), b = await makeOrg("B"); await makeAgent(b.org, "Spy target"); await makeTask(b.org, null, "Secret");
    const tables = (await db()`select distinct c.table_name as t from information_schema.columns c join information_schema.tables x using (table_schema, table_name) where c.table_schema = 'command_center' and c.column_name = 'organization_id' and x.table_type in ('BASE TABLE','VIEW')`).map((r) => r.t as string);
    expect(tables.length).toBeGreaterThan(25);
    for (const t of tables) expect((await asUser(a.user, (s) => s`select count(*)::int as n from ${s(t)} where organization_id = ${b.org}`))[0].n, t).toBe(0);
    expect(await asUser(a.user, (s) => s`select id from organizations where id = ${b.org}`)).toHaveLength(0);
  });
  it("rejects writes into another organization", async () => {
    const a = await makeOrg("A"), b = await makeOrg("B");
    await expect(asUser(a.user, (s) => s`insert into agents (organization_id, name) values (${b.org}, 'x')`)).rejects.toThrow(/row-level security/);
    await expect(asUser(a.user, (s) => s`insert into tasks (organization_id, title, created_by_user) values (${b.org}, 'x', ${a.user})`)).rejects.toThrow(/row-level security/);
  });
  it("never exposes secrets or transcripts, even to an owner", async () => {
    const { user } = await makeOrg();
    for (const q of ["select * from integration_secrets", "select * from custom_tool_secrets", "select state from task_executions", "select * from rate_limits"]) await expect(asUser(user, (s) => s.unsafe(q)), q).rejects.toThrow(/permission denied/);
    await expect(asUser(user, (s) => s`select * from claim_task(10)`)).rejects.toThrow(/permission denied/);
  });
});
describe("sharing a project with other apps", () => {
  it("keeps the app's login out of other schemas, accounts and the vault", async () => {
    const t = `other_app_${Date.now()}`;
    await admin.unsafe(`create table public.${t} (id int); insert into public.${t} values (1); grant all on public.${t} to authenticated, service_role`);
    try {
      for (const q of [`select * from public.${t}`, `insert into public.${t} values (2)`, "select * from auth.users", "select * from vault.decrypted_secrets", "create table public.nope (id int)", "set role service_role", "set role postgres"]) await expect(db().unsafe(q), q).rejects.toThrow(/permission denied/);
    } finally { await admin.unsafe(`drop table public.${t}`); }
  });
  it("adds nothing to the public schema", async () => {
    expect((await admin`select relname from pg_class where relnamespace = 'public'::regnamespace and relname in ('agents','tasks','integrations','notifications','users')`)).toHaveLength(0);
  });
});
describe("roles", () => {
  it("viewer reads, operator works, admin configures, only an owner grants ownership", async () => {
    const { org, user } = await makeOrg(); const v = await member(org, "viewer"), o = await member(org, "operator"), ad = await member(org, "admin");
    const agent = (u: string) => asUser(u, (s) => s`insert into agents (organization_id, name) values (${org}, 'n')`), task = (u: string) => asUser(u, (s) => s`insert into tasks (organization_id, title, created_by_user) values (${org}, 't', ${u})`);
    await expect(task(v)).rejects.toThrow(); await task(o); await expect(agent(o)).rejects.toThrow(); await agent(ad);
    await expect(asUser(ad, (s) => s`update organization_members set role = 'owner' where user_id = ${ad}`)).rejects.toThrow();
    await expect(asUser(user, (s) => s`update organization_members set role = 'viewer' where user_id = ${user} and organization_id = ${org}`)).rejects.toThrow(/at least one owner/);
    await asUser(o, (s) => s`select set_organization_paused(${org}, true, 'stop')`);
    await expect(asUser(o, (s) => s`select set_organization_paused(${org}, false)`)).rejects.toThrow(/only an admin/);
    await expect(asUser(v, (s) => s`select set_organization_paused(${org}, true)`)).rejects.toThrow();
  });
  it("operators cannot forge engine results or edit the audit trail", async () => {
    const { org } = await makeOrg(); const o = await member(org, "operator"); const t = await makeTask(org, null, "x");
    await expect(asUser(o, (s) => s`update tasks set result = 'fake' where id = ${t}`)).rejects.toThrow(/permission denied/);
    await expect(asUser(o, (s) => s`update tasks set status = 'completed' where id = ${t}`)).rejects.toThrow();
    await expect(asUser(o, (s) => s`delete from activity_logs where organization_id = ${org}`)).rejects.toThrow(/permission denied/);
  });
});
describe("agent boundaries", () => {
  it("blocks every write to permission tables made on behalf of an agent", async () => {
    const { org, brain } = await makeOrg(); const a = await makeAgent(org, "Ann");
    await expect(asAgent(a, (s) => s`update agents set autonomy_level = 4 where id = ${a}`)).rejects.toThrow(/permission boundaries/);
    await expect(asAgent(a, (s) => s`insert into agent_tools (organization_id, agent_id, tool_key, mode) values (${org}, ${a}, 'gmail_send', 'auto')`)).rejects.toThrow(/permission boundaries/);
    await expect(asAgent(brain, (s) => s`update organizations set daily_spend_limit_usd = 9999 where id = ${org}`)).rejects.toThrow(/permission boundaries/);
  });
  it("lets only a signed-in operator decide, once, without changing the contents", async () => {
    const { org, user } = await makeOrg(); const a = await makeAgent(org, "Ann"), v = await member(org, "viewer");
    const mk = async () => (await asAgent(a, (s) => s`insert into approvals (organization_id, kind, agent_id, tool_key, summary) values (${org}, 'tool', ${a}, 'n8n_trigger', 's') returning id`))[0].id as string;
    const id = await mk();
    await expect(asAgent(a, (s) => s`update approvals set status = 'approved' where id = ${id}`)).rejects.toThrow(/only a signed-in operator/);
    await expect(db()`update approvals set status = 'approved', decided_by = ${user} where id = ${id}`).rejects.toThrow(/only a signed-in operator/);
    await asUser(v, (s) => s`update approvals set status = 'approved', decided_by = ${v} where id = ${id}`); // RLS: matches nothing
    expect((await db()`select status from approvals where id = ${id}`)[0].status).toBe("pending");
    await expect(db()`update approvals set payload = '{"to":"evil"}' where id = ${id}`).rejects.toThrow(/immutable/);
    await expect(asAgent(a, (s) => s`insert into approvals (organization_id, kind, agent_id, summary, status) values (${org}, 'tool', ${a}, 's', 'approved')`)).rejects.toThrow(/created as pending/);
    await asUser(user, (s) => s`update approvals set status = 'rejected', decided_by = ${user}, decided_at = now() where id = ${id}`);
    expect(await asUser(user, (s) => s`update approvals set status = 'approved', decided_by = ${user} where id = ${id} returning id`)).toHaveLength(0);
    void decideAs;
  });
  it("prevents reporting and dependency loops", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "A"), b = await makeAgent(org, "B", { manager: a }), c = await makeAgent(org, "C", { manager: b });
    await expect(db()`insert into agent_relationships (organization_id, agent_id, manager_id) values (${org}, ${a}, ${c})`).rejects.toThrow(/own subordinate/);
    const x = await makeTask(org, null, "x"), y = await makeTask(org, null, "y"); await db()`insert into task_dependencies (organization_id, task_id, depends_on_id) values (${org}, ${x}, ${y})`;
    await expect(db()`insert into task_dependencies (organization_id, task_id, depends_on_id) values (${org}, ${y}, ${x})`).rejects.toThrow(/loop/);
  });
});
describe("memory layers", () => {
  it("shares only what is meant to be shared", async () => {
    const { org } = await makeOrg(); const [d1] = await db()`insert into departments (organization_id, name) values (${org}, 'D1') returning id`, [d2] = await db()`insert into departments (organization_id, name) values (${org}, 'D2') returning id`;
    const a = await makeAgent(org, "Ann", { department: d1.id }), b = await makeAgent(org, "Bob", { department: d2.id });
    await db()`insert into agent_memory (organization_id, agent_id, visibility, title, content) values (${org}, ${b}, 'private', 'p', 'zebra private'), (${org}, ${b}, 'shared', 's', 'zebra shared')`;
    await db()`insert into organizational_memory (organization_id, scope, department_id, title, content) values (${org}, 'department', ${d1.id}, 'one', 'zebra dept one'), (${org}, 'department', ${d2.id}, 'two', 'zebra dept two'), (${org}, 'organization', null, 'org', 'zebra org')`;
    const [ann] = await db()`select * from agents where id = ${a}`;
    expect((await searchMemory(ann as any, "zebra", 20)).map((m) => m.content).sort()).toEqual(["zebra dept one", "zebra org", "zebra shared"]);
    const v = await member(org, "viewer");
    expect((await asUser(v, (s) => s`select content from agent_memory where organization_id = ${org}`)).map((r) => r.content)).toEqual(["zebra shared"]);
  });
  it("turns an invitation into a membership only for the invited address", async () => {
    const { org } = await makeOrg(); const u = await makeUser(), other = await makeUser();
    await db()`insert into organization_invites (organization_id, email, role) values (${org}, ${u + "@test.local"}, 'operator')`;
    expect((await asUser(other, (s) => s`select accept_invites() as n`))[0].n).toBe(0); expect((await asUser(u, (s) => s`select accept_invites() as n`))[0].n).toBe(1);
  });
});
