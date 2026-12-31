"use server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { action, UserError } from "@/lib/action";
import { encrypt } from "@/lib/crypto";
import { asUser, db } from "@/lib/db";
import { anthropicProvider } from "@/lib/llm/anthropic";
import { openAiProvider } from "@/lib/llm/openai";
import { xaiProvider } from "@/lib/llm/xai";
import { env } from "@/lib/env";
import { integrationDef } from "@/lib/integrations/catalog";
import { slackTest, whatsappTest } from "@/lib/integrations/messaging";
import { loadIntegration, saveIntegration } from "@/lib/integrations/store";
import type { Session } from "@/lib/auth";

const audit = (s: Session, message: string) => asUser(s.user.id, async (q) => { await q`insert into activity_logs (organization_id, user_id, action, message) values (${s.org.id}, ${s.user.id}, 'integration.changed', ${message})`; });

/** Credentials are tried against the real service before they are stored. "connected" is only ever set after that succeeds. */
export const connectIntegration = action("admin", z.object({ provider: z.string(), values: z.record(z.string(), z.string().max(5000)) }), async ({ provider, values }, s) => {
  const def = integrationDef(provider);
  if (!def || def.kind !== "form") throw new UserError("This integration is not set up with a form.");
  const old = await loadIntegration(s.org.id, provider);
  const v: Record<string, string> = {};
  for (const f of def.fields) {
    const x = (values[f.name] ?? "").trim() || (f.secret ? old?.secrets?.[f.name] ?? "" : "");
    if (!x && !f.optional) throw new UserError(`${f.label} is required.`);
    v[f.name] = x;
  }
  const secrets = Object.fromEntries(def.fields.filter((f) => f.secret && v[f.name]).map((f) => [f.name, v[f.name]]));
  let config: Record<string, unknown> = Object.fromEntries(def.fields.filter((f) => !f.secret).map((f) => [f.name, f.type === "number" ? Number(v[f.name]) : v[f.name]]));
  let status = "configured", label: string | null = null;
  try {
    if (provider === "anthropic") { await anthropicProvider(v.api_key, env().ANTHROPIC_BASE_URL).check(s.org.default_model); status = "connected"; label = `Key ending ${v.api_key.slice(-4)}`; }
    else if (provider === "openai") {
      if (!(Number(config.input_price) >= 0) || !(Number(config.output_price) >= 0)) throw new Error("Enter both prices as numbers.");
      await openAiProvider({ apiKey: v.api_key, defaultModel: v.model, inputPrice: 0, outputPrice: 0 }).check(); status = "connected"; label = v.model;
    } else if (provider === "xai") { await xaiProvider(v.api_key, env().XAI_BASE_URL).check(); status = "connected"; label = `Key ending ${v.api_key.slice(-4)}`; }
    else if (provider === "slack") { const r = await slackTest(v.bot_token); status = "connected"; label = r.team; }
    else if (provider === "whatsapp") { const r = await whatsappTest(v.access_token, v.phone_number_id); status = "connected"; label = r.display_phone_number ?? null; }
    else if (provider === "http") {
      const hosts = v.allowed_hosts.split(/[\s,]+/).filter(Boolean);
      const bad = hosts.find((h) => !/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h));
      if (bad) throw new Error(`"${bad}" is not a host name.`);
      config = { allowed_hosts: hosts }; label = `${hosts.length} host${hosts.length === 1 ? "" : "s"}`;
    } else if (provider === "n8n") { const u = new URL(v.webhook_url); if (u.protocol !== "https:" && env().ALLOW_PRIVATE_NETWORK !== "true") throw new Error("The webhook must use https://"); label = u.hostname; }
  } catch (e) { throw new UserError(`Not saved. ${(e as Error).message}`); }
  await saveIntegration(s.org.id, provider, { status, config, secrets, account_label: label });
  await audit(s, `Connected ${def.name}`);
}, "Saved");
export const disconnectIntegration = action("admin", z.string(), async (provider, s) => {
  await db().begin(async (q) => {
    const [i] = await q`update integrations set status = 'disconnected', config = '{}', scopes = '{}', account_label = null, last_error = null where organization_id = ${s.org.id} and provider = ${provider} returning id`;
    if (i) await q`delete from integration_secrets where integration_id = ${i.id}`;
  });
  await audit(s, `Disconnected ${integrationDef(provider)?.name ?? provider}`);
}, "Disconnected. The stored credentials were deleted.");
/** The token is returned once. It is stored encrypted and compared in constant time. */
export const createIngestToken = action("admin", z.null(), async (_v, s) => {
  const token = `cc_${s.org.id}_${randomBytes(24).toString("base64url")}`;
  await saveIntegration(s.org.id, "business_data", { status: "configured", secrets: { token }, account_label: "Waiting for the first figures" });
  await audit(s, "Created a business data token");
  return token;
});

export const saveCustomTool = action("admin", z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/, "Use lowercase letters, numbers and underscores"), description: z.string().trim().min(10, "Describe what it does and when to use it").max(2000), method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), url: z.url().startsWith("https://", "Must start with https://"), input_schema: z.string().max(20_000), risk: z.enum(["read", "external"]), auth: z.string().max(5000) }), async (v, s) => {
  let schema: any; try { schema = JSON.parse(v.input_schema); } catch { throw new UserError("The input schema is not valid JSON."); }
  if (schema?.type !== "object" || typeof schema.properties !== "object") throw new UserError('The input schema must be a JSON Schema with "type": "object" and "properties".');
  if (v.risk === "read" && v.method !== "GET") throw new UserError("Only GET tools can be marked as read-only.");
  const id = await asUser(s.user.id, async (q) => (await q`insert into custom_tools (organization_id, name, description, method, url, input_schema, risk, has_secret) values (${s.org.id}, ${v.name}, ${v.description}, ${v.method}, ${v.url}, ${q.json(schema)}, ${v.risk}, ${Boolean(v.auth)}) returning id`)[0].id as string);
  if (v.auth) await db()`insert into custom_tool_secrets (custom_tool_id, ciphertext) values (${id}, ${encrypt(v.auth, id)})`;
}, "Tool added. Grant it to agents in their settings.");
export const deleteCustomTool = action("admin", z.uuid(), (id, s) => asUser(s.user.id, async (q) => {
  const [t] = await q`delete from custom_tools where id = ${id} and organization_id = ${s.org.id} returning name`;
  if (t) await q`delete from agent_tools where organization_id = ${s.org.id} and tool_key = ${`custom_${t.name}`}`;
}), "Tool deleted");
