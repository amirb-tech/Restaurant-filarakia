import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { env } from "../env";
import { loadIntegration } from "./store";

type Any = Record<string, any>;
async function call(name: string, url: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000), headers: { "Content-Type": "application/json", ...(init.headers as Record<string, string>) } });
  const text = await r.text();
  let j: any = null; try { j = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!r.ok) {
    const e = j?.error?.message ?? j?.message ?? (typeof j?.error === "string" ? j.error : null) ?? r.statusText;
    throw new Error(`${name} answered ${r.status}: ${String(e).slice(0, 400)}`);
  }
  return j;
}
async function secretsOf(org: string, provider: string, name: string) {
  const i = await loadIntegration(org, provider);
  if (!i?.secrets) throw new Error(`${name} is not connected`);
  return i;
}
const query = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter((x): x is [string, string] => Boolean(x[1]))).toString();

// ---------- Vercel ----------
type VercelAuth = { token: string; team: string };
const vercelCall = (a: VercelAuth, path: string, q: Record<string, string | undefined> = {}, body?: object) =>
  call("Vercel", `https://api.vercel.com${path}?${query({ ...q, teamId: a.team })}`, { headers: { Authorization: `Bearer ${a.token}` }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
const vercelAuth = async (org: string): Promise<VercelAuth> => { const i = await secretsOf(org, "vercel", "Vercel"); return { token: i.secrets!.token, team: String(i.config.team_id ?? "") }; };
const listOf = (r: any, key: string): Any[] => (Array.isArray(r) ? r : r?.[key] ?? []);
const iso = (t: unknown) => (typeof t === "number" ? new Date(t).toISOString() : null);
const deployment = (d: Any) => ({ id: d.uid ?? d.id, project: d.name, state: d.readyState ?? d.state, target: d.target ?? "preview", created: iso(d.createdAt ?? d.created), url: d.url && `https://${d.url}`, commit: d.meta?.githubCommitMessage?.split("\n")[0], branch: d.meta?.githubCommitRef, error: d.errorMessage ?? undefined });

export const vercel = {
  test: async (a: VercelAuth) => listOf(await vercelCall(a, "/v10/projects", { limit: "100" }), "projects").length,
  check: async (org: string) => vercel.test(await vercelAuth(org)),
  projects: async (org: string) => listOf(await vercelCall(await vercelAuth(org), "/v10/projects", { limit: "100" }), "projects")
    .map((p) => ({ id: p.id, name: p.name, framework: p.framework, latest: p.latestDeployments?.[0] && deployment(p.latestDeployments[0]) })),
  deployments: async (org: string, project: string | undefined, limit: number) =>
    listOf(await vercelCall(await vercelAuth(org), "/v7/deployments", { projectId: project, limit: String(limit) }), "deployments").map(deployment),
  async buildLog(org: string, id: string) {
    const events = listOf(await vercelCall(await vercelAuth(org), `/v3/deployments/${encodeURIComponent(id)}/events`, { builds: "1", limit: "300", direction: "backward" }), "events");
    return events.map((e) => ({ at: Number(e.created ?? e.payload?.created ?? 0), text: e.text ?? e.payload?.text })).filter((e) => e.text).sort((x, y) => x.at - y.at).map((e) => e.text).join("\n");
  },
  /** Builds an existing deployment again, for the same target it had. */
  async redeploy(org: string, id: string) {
    const a = await vercelAuth(org), d = await vercelCall(a, `/v13/deployments/${encodeURIComponent(id)}`);
    return deployment(await vercelCall(a, "/v13/deployments", { forceNew: "1" }, { name: d.name, deploymentId: d.id ?? d.uid ?? id, ...(d.target ? { target: d.target } : {}) }));
  },
};

// ---------- Supabase ----------
const supabaseCall = (token: string, path: string, body?: object) => call("Supabase", `https://api.supabase.com${path}`, { headers: { Authorization: `Bearer ${token}` }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
const supabaseToken = async (org: string) => (await secretsOf(org, "supabase", "Supabase")).secrets!.token;
/** The project this app itself lives in, when it is hosted on Supabase. */
export const ownSupabaseProject = () => { const h = new URL(env().NEXT_PUBLIC_SUPABASE_URL).hostname; return h.endsWith(".supabase.co") ? h.split(".")[0] : null; };
export const supabase = {
  test: async (token: string) => listOf(await supabaseCall(token, "/v1/projects"), "projects").length,
  check: async (org: string) => supabase.test(await supabaseToken(org)),
  projects: async (org: string) => listOf(await supabaseCall(await supabaseToken(org), "/v1/projects"), "projects").map((p) => ({ ref: p.ref ?? p.id, name: p.name, region: p.region, status: p.status })),
  /** Uses Supabase's read-only endpoint, so the database itself refuses any change. */
  query: async (org: string, ref: string, sql: string) => supabaseCall(await supabaseToken(org), `/v1/projects/${encodeURIComponent(ref)}/database/query/read-only`, { query: sql }),
};

// ---------- Lovable (its MCP server) ----------
async function lovableCall(key: string, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const client = new Client({ name: "ai-command-center", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL("https://mcp.lovable.dev"), { requestInit: { headers: { "Lovable-API-Key": key } } });
  try {
    await client.connect(transport, { timeout: 20_000 });
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 45_000 });
    const text = ((r.content ?? []) as { type: string; text?: string }[]).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    if (r.isError) throw new Error(text.slice(0, 500) || "the request failed");
    if (r.structuredContent) return r.structuredContent;
    try { return JSON.parse(text); } catch { return text; }
  } catch (e) { throw new Error(`Lovable: ${(e as Error).message}`); }
  finally { await client.close().catch(() => {}); }
}
const lovableKey = async (org: string) => (await secretsOf(org, "lovable", "Lovable")).secrets!.api_key;
export const lovable = {
  test: (key: string) => lovableCall(key, "list_workspaces"),
  check: async (org: string) => lovable.test(await lovableKey(org)),
  async projects(org: string, search?: string) {
    const key = await lovableKey(org), w = await lovableCall(key, "list_workspaces");
    const spaces = listOf(w, "workspaces");
    if (!spaces.length) return w;
    return Promise.all(spaces.slice(0, 5).map(async (x) => ({ workspace: x.name ?? x.id, workspace_id: x.id ?? x.workspace_id, projects: await lovableCall(key, "list_projects", { workspace_id: x.id ?? x.workspace_id, limit: 50, ...(search ? { query: search } : {}) }) })));
  },
  async status(org: string, project: string, message?: string) {
    const key = await lovableKey(org);
    return message ? lovableCall(key, "get_message", { project_id: project, message_id: message, wait_seconds: 20 }) : lovableCall(key, "get_project", { project_id: project });
  },
  build: async (org: string, i: { project_id?: string; workspace_id?: string; name?: string; instructions: string }) => {
    const key = await lovableKey(org);
    return i.project_id ? lovableCall(key, "send_message", { project_id: i.project_id, message: i.instructions, wait: false })
      : lovableCall(key, "create_project", { initial_message: i.instructions, wait: false, ...(i.name ? { project_name: i.name } : {}), ...(i.workspace_id ? { workspace_id: i.workspace_id } : {}) });
  },
  publish: async (org: string, project: string) => lovableCall(await lovableKey(org), "deploy_project", { project_id: project }),
};
/** Opens Lovable with the description filled in. Works on every plan; the person presses send. */
export const lovableLink = (text: string, project?: string) => (project ? `https://lovable.dev/projects/${encodeURIComponent(project)}?prompt=${encodeURIComponent(text)}` : `https://lovable.dev/#prompt=${encodeURIComponent(text)}`);

// ---------- Composio ----------
const composioCall = (key: string, path: string, init: RequestInit = {}) => call("Composio", `https://backend.composio.dev/api/v3.1${path}`, { ...init, headers: { "x-api-key": key } });
const composioKey = async (org: string) => (await secretsOf(org, "composio", "Composio")).secrets!.api_key;
/** Supabase is reached only through the direct, read-only connection above. Composio's own tools could change what is connected. */
const blocked = (app: string) => app === "supabase" || app.startsWith("composio");
export interface ConnectedApp { id: string; app: string; status: string }
export interface AppAction { action: string; app: string; name: string; description: string; changes: boolean; input: unknown; version?: string }
/** Only what Composio marks as read-only, and nothing else, counts as reading. */
export const onlyReads = (tags: unknown) => Array.isArray(tags) && tags.includes("readOnlyHint") && !tags.some((t) => ["createHint", "updateHint", "destructiveHint"].includes(t));
const toAction = (t: Any): AppAction => ({ action: t.slug, app: t.toolkit?.slug, name: t.name, description: String(t.description ?? "").slice(0, 600), changes: !onlyReads(t.tags), input: t.input_parameters, version: t.version });

export const composio = {
  async test(key: string) {
    // Composio only says "invalid" for these, although the key itself is fine.
    const kind = key.match(/^(ck|uak|oak)_/)?.[1];
    if (kind) throw new Error(`This is ${kind === "ck" ? 'a "For You" key, made for connecting assistants such as Claude' : "a personal or organization key"}. The app needs a project key, which starts with ak_. In Composio, switch to Platform, choose your project, then Settings, API Keys, Create API Key.`);
    return composioCall(key, "/connected_accounts?limit=1");
  },
  /** Every connection is filed under the organization's id, so one organization never sees another's. */
  async apps(org: string, onlyActive = false): Promise<ConnectedApp[]> {
    const r = await composioCall(await composioKey(org), `/connected_accounts?${query({ user_ids: org, limit: "200", ...(onlyActive ? { statuses: "ACTIVE" } : {}) })}`);
    return listOf(r, "items").filter((x) => x.user_id === org && !blocked(x.toolkit.slug)).map((x) => ({ id: x.id, app: x.toolkit.slug, status: x.status }));
  },
  async search(org: string, text: string) {
    const r = await composioCall(await composioKey(org), `/toolkits?${query({ search: text, limit: "12", sort_by: "usage" })}`);
    return listOf(r, "items").filter((t) => !t.no_auth && !blocked(t.slug)).map((t) => ({ app: t.slug as string, name: t.name as string, easy: (t.composio_managed_auth_schemes ?? []).length > 0 }));
  },
  /** Returns the address where the person signs in to the app. The password never passes through here. */
  async link(org: string, app: string) {
    if (blocked(app)) throw new Error("Use the separate Supabase connection for this.");
    const key = await composioKey(org);
    const have = listOf(await composioCall(key, `/auth_configs?${query({ toolkit_slug: app, limit: "50" })}`), "items").find((c) => c.toolkit?.slug === app && c.status === "ENABLED");
    let id = have?.id as string | undefined;
    if (!id) try {
      id = (await composioCall(key, "/auth_configs", { method: "POST", body: JSON.stringify({ toolkit: { slug: app }, auth_config: { type: "use_composio_managed_auth" } }) })).auth_config.id;
    } catch (e) { throw new Error(`This app needs its own setup in the Composio dashboard first (Auth configs). ${(e as Error).message}`); }
    const r = await composioCall(key, "/connected_accounts/link", { method: "POST", body: JSON.stringify({ auth_config_id: id, user_id: org, callback_url: `${env().APP_URL}/integrations?app=${encodeURIComponent(app)}` }) });
    const url = new URL(r.redirect_url);
    if (url.protocol !== "https:") throw new Error("Composio returned an unexpected address.");
    return url.toString();
  },
  async remove(org: string, id: string) {
    if (!(await composio.apps(org)).some((a) => a.id === id)) throw new Error("That connection no longer exists.");
    await composioCall(await composioKey(org), `/connected_accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  async find(org: string, need: string, app?: string): Promise<AppAction[]> {
    const on = [...new Set((await composio.apps(org, true)).map((a) => a.app))].filter((a) => !app || a === app.toLowerCase());
    if (!on.length) throw new Error(app ? `${app} is not connected.` : "No apps are connected yet.");
    const key = await composioKey(org);
    const lists = await Promise.all(on.slice(0, 8).map(async (a) => listOf(await composioCall(key, `/tools?${query({ toolkit_slug: a, query: need, limit: String(on.length > 2 ? 4 : 8) })}`), "items").map(toAction)));
    return lists.flat();
  },
  async run(org: string, action: string, args: Record<string, unknown>, mode: "read" | "change") {
    const key = await composioKey(org), t = toAction(await composioCall(key, `/tools/${encodeURIComponent(action)}`));
    if (mode === "read" && t.changes) throw new Error(`${action} can change something. Use app_action for it.`);
    const account = (await composio.apps(org, true)).find((a) => a.app === t.app);
    if (!account) throw new Error(`${t.app} is not connected.`);
    const r = await composioCall(key, `/tools/execute/${encodeURIComponent(t.action)}`, { method: "POST", body: JSON.stringify({ user_id: org, connected_account_id: account.id, arguments: args, ...(t.version ? { version: t.version } : {}) }) });
    if (!r.successful) throw new Error(`${t.app}: ${String(r.error ?? "the action failed").slice(0, 500)}`);
    return r.data;
  },
};
