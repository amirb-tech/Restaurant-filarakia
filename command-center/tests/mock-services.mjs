// Loaded into the test server in place of the outside services, so browser tests never leave this machine.
const real = globalThis.fetch, json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const apps = new Map(); // organization -> connected apps
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(typeof input === "string" ? input : input.url ?? input.href), h = new Headers(init.headers);
  if (u.hostname === "api.telegram.org") return json({ ok: true, result: u.pathname.endsWith("getMe") ? { id: 1, username: "kingsley_test_bot" } : true });
  if (u.hostname === "api.vercel.com") return h.get("authorization") === "Bearer vercel-good" ? json({ projects: [{ id: "p1", name: "shop" }, { id: "p2", name: "blog" }] }) : json({ error: { message: "Not authorized" } }, 403);
  if (u.hostname === "api.supabase.com") return json([{ ref: "abcdefghijklmnopqrst", name: "Shop", status: "ACTIVE_HEALTHY" }]);
  if (u.hostname === "mcp.lovable.dev") return json({ error: "invalid key" }, 401);
  if (u.hostname === "backend.composio.dev") {
    const p = u.pathname.replace("/api/v3.1", ""), body = init.body ? JSON.parse(init.body) : {};
    if (h.get("x-api-key") !== "ak_good") return json({ error: { message: "Invalid API key" } }, 401);
    if (p === "/auth_configs") return json(init.method === "POST" ? { auth_config: { id: `ac_${body.toolkit.slug}` } } : { items: [] });
    if (p === "/connected_accounts/link") { const app = body.auth_config_id.slice(3); apps.set(body.user_id, [{ id: "ca_1", user_id: body.user_id, status: "ACTIVE", toolkit: { slug: app } }]); return json({ redirect_url: `https://connect.composio.dev/${app}?back=${encodeURIComponent(body.callback_url)}` }); }
    if (p === "/toolkits") return json({ items: [{ slug: "trello", name: "Trello", composio_managed_auth_schemes: ["OAUTH1"] }, { slug: "vercel", name: "Vercel", composio_managed_auth_schemes: [] }] });
    if (init.method === "DELETE") { for (const k of apps.keys()) apps.set(k, []); return json({ success: true }); }
    return json({ items: apps.get(u.searchParams.get("user_ids")) ?? [] });
  }
  return real(input, init);
};
