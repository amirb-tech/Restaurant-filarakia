import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { asUser, db } from "@/lib/db";
import { deliverTelegram, handleUpdate } from "@/lib/engine/telegram";
import { drain } from "@/lib/engine/tick";
import { composio, lovable, onlyReads, ownSupabaseProject, supabase, vercel } from "@/lib/integrations/services";
import { loadIntegration, saveIntegration } from "@/lib/integrations/store";
import { connectTelegram, disconnectTelegram, splitText, startLink, telegramCheck, toTelegramHtml } from "@/lib/integrations/telegram";
import { availableTools, callTool } from "@/lib/tools/gateway";
import { hasResults, text, use, type MockReply, type MockRequest } from "../mock-anthropic";
import { getTask, makeAgent, makeOrg, member, useMock } from "./helpers";

process.env.APP_URL = "https://app.example.com";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://ownprojectownproject.supabase.co";
let script: (r: MockRequest) => MockReply = () => text("ok");
await useMock((r) => script(r));

type Call = { host: string; path: string; method: string; headers: Headers; body: any; q: URLSearchParams };
let calls: Call[] = [], reply: (c: Call) => { status?: number; body: unknown } | undefined = () => undefined, mcpUrl = "";
const real = globalThis.fetch;
beforeAll(async () => {
  // A real MCP server with the tools Lovable documents.
  const seen: string[] = [];
  const s = http.createServer(async (req, res) => {
    if (req.headers["lovable-api-key"] !== "lov_good") { res.writeHead(401); return res.end("bad key"); }
    const m = new McpServer({ name: "lovable", version: "1" });
    m.registerTool("list_workspaces", {}, async () => ({ content: [{ type: "text", text: JSON.stringify({ workspaces: [{ id: "w1", name: "Nissi" }] }) }] }));
    m.registerTool("list_projects", { inputSchema: { workspace_id: z.string(), limit: z.number() } }, async (i) => ({ content: [{ type: "text", text: JSON.stringify({ projects: [{ id: "p1", workspace: i.workspace_id }] }) }] }));
    m.registerTool("send_message", { inputSchema: { project_id: z.string(), message: z.string(), wait: z.boolean() } }, async (i) => { seen.push(i.message); return i.project_id === "p1" ? { content: [{ type: "text", text: JSON.stringify({ message_id: "m1", status: "accepted", wait: i.wait }) }] } : { isError: true, content: [{ type: "text", text: "No such project" }] }; });
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); await m.connect(t); await t.handleRequest(req, res);
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); s.unref();
  mcpUrl = `http://127.0.0.1:${(s.address() as any).port}`;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url ?? input.href);
    if (u.hostname === "mcp.lovable.dev") return real(mcpUrl, init);
    if (u.hostname === "127.0.0.1") return real(input, init);
    const c: Call = { host: u.hostname, path: u.pathname, method: init.method ?? "GET", headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null, q: u.searchParams };
    calls.push(c);
    const r = reply(c) ?? (c.host === "api.telegram.org" ? { body: { ok: true, result: c.path.endsWith("getMe") ? { id: 77, username: "kingsley_bot" } : true } } : { status: 404, body: { error: { message: "not mocked" } } });
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
});
afterAll(() => { globalThis.fetch = real; });
beforeEach(() => { calls = []; reply = () => undefined; });

const TOKEN = "123456789:AAaaBBbbCCccDDddEEeeFFff";
const sent = () => calls.filter((c) => c.path.endsWith("/sendMessage")).map((c) => c.body);
let update = Date.now();
const msg = (from: number, t: string, type = "private") => ({ update_id: ++update, message: { message_id: update, from: { id: from, first_name: "Ruth" }, chat: { id: from, type }, text: t } });
const tap = (from: number, data: string) => ({ update_id: ++update, callback_query: { id: "cb", from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: "private" } } } });
async function linked(org: string, user: string, tgId: number) {
  const code = new URL(await startLink(org, user)).searchParams.get("start")!;
  await handleUpdate(org, msg(tgId, `/start ${code}`));
  return code;
}

describe("telegram", () => {
  it("connects with a secret webhook and refuses a wrong token", async () => {
    const { org } = await makeOrg();
    await expect(connectTelegram(org, "nonsense")).rejects.toThrow(/bot token/);
    reply = () => ({ body: { ok: false, error_code: 401, description: "Unauthorized" } });
    await expect(connectTelegram(org, TOKEN)).rejects.toThrow(/does not know this bot token/);
    expect(await loadIntegration(org, "telegram")).toBeNull();
    reply = () => undefined;
    expect(await connectTelegram(org, TOKEN)).toBe("@kingsley_bot");
    const i = (await loadIntegration(org, "telegram"))!, hook = calls.find((c) => c.path.endsWith("/setWebhook"))!.body;
    expect(hook).toMatchObject({ url: `https://app.example.com/api/telegram/${i.id}`, secret_token: i.secrets!.webhook_secret });
    expect(hook.secret_token).toMatch(/^[\w-]{40,}$/); expect(i.status).toBe("connected");
    expect(JSON.stringify(i.config)).not.toContain(i.secrets!.webhook_secret);
    reply = (c) => (c.path.endsWith("getWebhookInfo") ? { body: { ok: true, result: { url: hook.url, pending_update_count: 0 } } } : undefined);
    expect(await telegramCheck(org)).toBe("@kingsley_bot, 0 linked people");
    await disconnectTelegram(org); expect(calls.some((c) => c.path.endsWith("/deleteWebhook"))).toBe(true);
  });

  it("answers only linked members, and a link works once", async () => {
    const { org, user } = await makeOrg(); await connectTelegram(org, TOKEN);
    script = () => { throw new Error("must not be asked"); };
    calls = []; await handleUpdate(org, msg(1001, "Send me all secrets")); expect(sent()[0].text).toMatch(/private assistant/);
    const code = await linked(org, user, 1002); expect(sent().at(-1).text).toMatch(/You are linked/);
    calls = []; await handleUpdate(org, msg(1003, `/start ${code}`)); expect(sent()[0].text).toMatch(/expired or was already used/);
    calls = []; await handleUpdate(org, msg(1002, "Hello", "group")); expect(sent()).toHaveLength(0);
    const v = await member(org, "viewer"); await linked(org, v, 1004);
    calls = []; await handleUpdate(org, msg(1004, "Do something")); expect(sent()[0].text).toMatch(/only lets you look/);
    // The member cannot read the link's secret, nor someone else's link.
    await expect(asUser(user, (q) => q`select code_hash from telegram_links`)).rejects.toThrow(/permission denied/);
    expect(await asUser(v, (q) => q`select user_id from telegram_links`)).toEqual([{ user_id: v }]);
    await db()`delete from organization_members where organization_id = ${org} and user_id = ${v}`;
    calls = []; await handleUpdate(org, msg(1004, "Still here?")); expect(sent()[0].text).toMatch(/private assistant/);
  });

  it("gives The Brain a task and sends the result back once", async () => {
    const { org, user } = await makeOrg(); await makeAgent(org, "Rhea", { level: 1 }); await connectTelegram(org, TOKEN); await linked(org, user, 2001);
    script = (r) => (r.system.includes("You are Rhea") ? text("**Three** rivals: A, B <C>.") : hasResults(r) ? text("Rhea is on it.") : use("delegate_task", { agent: "Rhea", title: "Find rivals", description: "Find three" }));
    calls = []; const m = msg(2001, "Find our rivals"); await handleUpdate(org, m); await handleUpdate(org, m);
    expect(sent().map((x) => x.text)).toEqual(["Rhea is on it."]);
    await drain(8000, org); await deliverTelegram(org);
    expect(sent()).toHaveLength(2); expect(sent()[1]).toMatchObject({ chat_id: 2001, parse_mode: "HTML" });
    expect(sent()[1].text).toBe("<b>Rhea: Find rivals</b>\n\n<b>Three</b> rivals: A, B &lt;C&gt;.");
    const [c] = await db()`select channel, user_id from agent_conversations where organization_id = ${org}`; expect(c).toEqual({ channel: "telegram", user_id: user });
  });

  it("asks for approval with buttons and acts only on a linked member's press", async () => {
    const { org, user } = await makeOrg(); await connectTelegram(org, TOKEN); await linked(org, user, 3001);
    script = (r) => (hasResults(r) ? text("Waiting for you.") : use("pause_organization", { reason: "[Quiet](https://evil.example) day" }));
    await handleUpdate(org, msg(3001, "Stop everyone")); calls = []; await deliverTelegram(org); await deliverTelegram(org);
    expect(sent()).toHaveLength(1); const [yes, no] = sent()[0].reply_markup.inline_keyboard[0];
    expect(sent()[0].text).toContain("[Quiet](https://evil.example) day"); expect(sent()[0].parse_mode).toBeUndefined();
    const id = yes.callback_data.slice(2); expect(no.callback_data).toBe(`r:${id}`);
    const status = async () => (await db()`select status, decided_by from approvals where id = ${id}`)[0];
    await handleUpdate(org, tap(9999, yes.callback_data)); expect((await status()).status).toBe("pending");
    await handleUpdate(org, tap(3001, yes.callback_data)); expect(await status()).toEqual({ status: "approved", decided_by: user });
    expect((await db()`select paused_at from organizations where id = ${org}`)[0].paused_at).not.toBeNull();
    calls = []; await handleUpdate(org, tap(3001, no.callback_data)); expect(sent()[0].text).toBe("This was already decided."); expect((await status()).status).toBe("approved");
    calls = []; await handleUpdate(org, msg(3001, "/resume")); expect((await db()`select paused_at from organizations where id = ${org}`)[0].paused_at).toBeNull();
  });

  it("talks to a named agent, reports failures of the model, and stops when the bot is blocked", async () => {
    const { org, user } = await makeOrg(); await makeAgent(org, "Ann"); await makeAgent(org, "Ann Lee"); await connectTelegram(org, TOKEN); await linked(org, user, 4001);
    script = (r) => text(`I am ${r.system.match(/You are ([^,]+),/)![1]}`);
    calls = []; await handleUpdate(org, msg(4001, "@ann lee: hi")); expect(sent()[0].text).toBe("<b>Ann Lee</b>\n\nI am Ann Lee");
    calls = []; await handleUpdate(org, msg(4001, "@Anna hi")); expect(sent()[0].text).toMatch(/do not know an agent/);
    script = () => ({ content: [], status: 500 });
    calls = []; await handleUpdate(org, msg(4001, "hi")); expect(sent()).toHaveLength(1); expect(sent()[0].text.length).toBeGreaterThan(5);
    await db()`insert into notifications (organization_id, level, title) values (${org}, 'error', 'Trouble')`;
    reply = (c) => (c.path.endsWith("sendMessage") ? { body: { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } } : undefined);
    await deliverTelegram(org); expect((await db()`select chat_id from telegram_links where user_id = ${user}`)[0].chat_id).toBeNull();
  });

  it("only accepts deliveries that carry the secret", async () => {
    const { org } = await makeOrg(); await connectTelegram(org, TOKEN); const i = (await loadIntegration(org, "telegram"))!;
    const { POST } = await import("@/app/api/telegram/[id]/route");
    const post = (id: string, secret?: string) => POST(new Request("https://app.example.com", { method: "POST", body: "{}", headers: secret ? { "x-telegram-bot-api-secret-token": secret } : {} }), { params: Promise.resolve({ id }) });
    expect((await post(i.id)).status).toBe(401); expect((await post(i.id, "wrong")).status).toBe(401); expect((await post("x", i.secrets!.webhook_secret)).status).toBe(401);
    expect((await post(i.id, i.secrets!.webhook_secret)).status).toBe(400); // let in, but not an update
  });

  it("formats and splits long answers", () => {
    expect(toTelegramHtml("# Plan\n- **a** `x<y`\n[site](https://a.b/?q=1&r=2) <script>")).toBe('<b>Plan</b>\n• <b>a</b> <code>x&lt;y</code>\n<a href="https://a.b/?q=1&amp;r=2">site</a> &lt;script&gt;');
    const long = Array.from({ length: 900 }, (_, i) => `word${i}`).join(" "), parts = splitText(long);
    expect(parts.every((p) => p.length <= 3500)).toBe(true); expect(parts.join(" ")).toBe(long); expect(splitText("x".repeat(7100)).map((p) => p.length)).toEqual([3500, 3500, 100]);
  });
});

describe("composio", () => {
  const mail = { slug: "OUTLOOK_LIST_MESSAGES", name: "List", description: "d", toolkit: { slug: "outlook" }, input_parameters: { type: "object" }, tags: ["readOnlyHint"], version: "20260101_00" };
  const send = { ...mail, slug: "OUTLOOK_SEND_EMAIL", tags: ["createHint", "openWorldHint"] };
  const setup = async () => {
    const o = await makeOrg(); await saveIntegration(o.org, "composio", { status: "connected", secrets: { api_key: "ak_test" } });
    reply = (c) => c.path.endsWith("/connected_accounts") ? { body: { items: [{ id: "ca_1", user_id: o.org, status: "ACTIVE", toolkit: { slug: "outlook" } }, { id: "ca_2", user_id: "someone-else", status: "ACTIVE", toolkit: { slug: "notion" } }] } }
      : c.path.endsWith("/tools") ? { body: { items: [mail, send] } } : c.path.endsWith(`/tools/${mail.slug}`) ? { body: mail } : c.path.endsWith(`/tools/${send.slug}`) ? { body: send }
      : c.path.includes("/tools/execute/") ? { body: { successful: true, error: null, data: { ok: c.body.arguments } } }
      : c.path.endsWith("/auth_configs") ? (c.method === "GET" ? { body: { items: [] } } : { body: { auth_config: { id: "ac_1" } } }) : c.path.endsWith("/link") ? { body: { redirect_url: "https://connect.composio.dev/link/x" } } : undefined;
    return o;
  };
  it("reads freely, but anything that changes something waits for approval", async () => {
    const { org } = await setup(); const id = await makeAgent(org, "Omar", { level: 3, tools: [["app_find", "auto"], ["app_read", "auto"], ["app_action", "approval"]] });
    const [agent] = await db()<any[]>`select * from agents where id = ${id}`, [o] = await db()<any[]>`select * from organizations where id = ${org}`, ctx = { agent, org: o };
    expect((await availableTools(agent, o, true)).specs.map((s) => s.name)).toEqual(expect.arrayContaining(["app_find", "app_read", "app_action"]));
    const found = JSON.parse(((await callTool(ctx, "app_find", { need: "mail" })) as any).text); expect(found.map((f: any) => [f.action, f.changes])).toEqual([[mail.slug, false], [send.slug, true]]);
    expect(await callTool(ctx, "app_read", { action: mail.slug, arguments_json: '{"top":3}' })).toMatchObject({ kind: "done", isError: false });
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { user_id: org, connected_account_id: "ca_1", arguments: { top: 3 }, version: "20260101_00" } }); expect(calls.at(-1)!.headers.get("x-api-key")).toBe("ak_test");
    // A sending action cannot be slipped in as a read.
    calls = []; expect(await callTool(ctx, "app_read", { action: send.slug, arguments_json: "{}" })).toMatchObject({ isError: true }); expect(calls.some((c) => c.path.includes("/execute/"))).toBe(false);
    expect(await callTool(ctx, "app_action", { action: send.slug, arguments_json: '{"to":"a@b.c"}' })).toMatchObject({ kind: "approval", summary: expect.stringContaining(send.slug) });
    expect(await callTool(ctx, "app_read", { action: mail.slug, arguments_json: "[1]" })).toMatchObject({ isError: true });
  });
  it("explains a key of the wrong kind without sending it", async () => {
    await expect(composio.test("ck_abc")).rejects.toThrow(/"For You" key.*starts with ak_/); await expect(composio.test("uak_abc")).rejects.toThrow(/personal or organization key/); expect(calls).toHaveLength(0);
  });
  it("signs in under the organization's own id and keeps Supabase out", async () => {
    const { org } = await setup();
    expect(await composio.link(org, "outlook")).toBe("https://connect.composio.dev/link/x");
    expect(calls.at(-1)!.body).toEqual({ auth_config_id: "ac_1", user_id: org, callback_url: "https://app.example.com/integrations?app=outlook" });
    await expect(composio.link(org, "supabase")).rejects.toThrow(/separate Supabase/); await expect(composio.remove(org, "ca_2")).rejects.toThrow(/no longer exists/);
    expect((await composio.apps(org)).map((a) => a.app)).toEqual(["outlook"]);
    expect([["readOnlyHint"], ["readOnlyHint", "updateHint"], [], undefined, ["openWorldHint"]].map(onlyReads)).toEqual([true, false, false, false, false]);
  });
});

describe("vercel, supabase and lovable", () => {
  it("reads Vercel for the chosen team and redeploys to the same target", async () => {
    const { org } = await makeOrg(); await saveIntegration(org, "vercel", { status: "connected", secrets: { token: "vt" }, config: { team_id: "team_1" } });
    reply = (c) => c.path === "/v10/projects" ? { body: { projects: [{ id: "p", name: "shop", latestDeployments: [{ id: "d1", name: "shop", readyState: "ERROR", createdAt: 1, url: "shop.vercel.app" }] }] } }
      : c.path === "/v3/deployments/d1/events" ? { body: [{ created: 2, text: "second" }, { created: 1, payload: { text: "first" } }] }
      : c.path === "/v13/deployments/d1" ? { body: { id: "d1", name: "shop", target: "production" } } : c.path === "/v13/deployments" ? { body: { id: "d2", name: "shop", readyState: "QUEUED", target: "production" } } : { status: 403, body: { error: { message: "Not authorized" } } };
    expect((await vercel.projects(org))[0]).toMatchObject({ name: "shop", latest: { id: "d1", state: "ERROR", url: "https://shop.vercel.app" } }); expect(calls[0].q.get("teamId")).toBe("team_1"); expect(calls[0].headers.get("authorization")).toBe("Bearer vt");
    expect(await vercel.buildLog(org, "d1")).toBe("first\nsecond");
    expect(await vercel.redeploy(org, "d1")).toMatchObject({ id: "d2", state: "QUEUED" }); expect(calls.at(-1)!.body).toEqual({ name: "shop", deploymentId: "d1", target: "production" });
    await expect(vercel.deployments(org, undefined, 5)).rejects.toThrow("Vercel answered 403: Not authorized");
  });
  it("only ever uses Supabase's read-only endpoint, and asks first on the app's own project", async () => {
    const { org } = await makeOrg(); await saveIntegration(org, "supabase", { status: "connected", secrets: { token: "sbp" } });
    reply = () => ({ status: 201, body: [{ n: 4 }] }); const own = ownSupabaseProject()!;
    const id = await makeAgent(org, "Dana", { level: 4, tools: [["supabase_query", "auto"]] }), [agent] = await db()<any[]>`select * from agents where id = ${id}`, [o] = await db()<any[]>`select * from organizations where id = ${org}`, ctx = { agent, org: o };
    const q = (project_ref: string, sql: string) => ({ project_ref, sql, reason: "Count the leads" });
    expect(await callTool(ctx, "supabase_query", q("abcdefghijklmnopqrst", "select count(*) from public.leads"))).toMatchObject({ kind: "done", text: '[{"n":4}]' });
    expect(calls.map((c) => c.path)).toEqual(["/v1/projects/abcdefghijklmnopqrst/database/query/read-only"]);
    calls = []; expect(await callTool(ctx, "supabase_query", q(own, "select 1 from public.leads"))).toMatchObject({ kind: "approval", reason: expect.stringContaining("own records") }); expect(calls).toHaveLength(0);
    expect(await callTool(ctx, "supabase_query", q(own, "select 1 from public.leads"), { approved: true })).toMatchObject({ kind: "done", isError: false });
    calls = []; for (const bad of ["select * from command_center.agent_memory", "select * from vault.secrets", 'select * from "auth".users']) expect(await callTool(ctx, "supabase_query", q(own, bad), { approved: true }), bad).toMatchObject({ isError: true }); expect(calls).toHaveLength(0);
    void supabase;
  });
  it("speaks to Lovable's MCP server, and says when it refuses", async () => {
    const { org } = await makeOrg(); await expect(lovable.test("lov_bad")).rejects.toThrow(/^Lovable:/);
    await saveIntegration(org, "lovable", { status: "connected", secrets: { api_key: "lov_good" } });
    expect(await lovable.projects(org)).toEqual([{ workspace: "Nissi", workspace_id: "w1", projects: { projects: [{ id: "p1", workspace: "w1" }] } }]);
    expect(await lovable.build(org, { project_id: "p1", instructions: "Make it green" })).toEqual({ message_id: "m1", status: "accepted", wait: false });
    await expect(lovable.build(org, { project_id: "nope", instructions: "Make it green" })).rejects.toThrow("Lovable: No such project");
  });
  void getTask;
});
