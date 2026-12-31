import { loadIntegration } from "./store";
import { safeFetch } from "./safe-fetch";

async function slackCall(token: string, method: string, body: object) {
  const r = await fetch(`https://slack.com/api/${method}`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!j.ok) throw new Error(`Slack error: ${j.error}`);
  return j;
}
export const slackTest = (token: string) => slackCall(token, "auth.test", {});
export async function slackPost(org: string, channel: string | undefined, text: string) {
  const i = await loadIntegration(org, "slack");
  if (!i?.secrets?.bot_token) throw new Error("Slack is not connected");
  const target = channel || String(i.config.default_channel ?? "");
  if (!target) throw new Error("No channel given and no default channel is set");
  const r = await slackCall(i.secrets.bot_token, "chat.postMessage", { channel: target, text });
  return { channel: r.channel, ts: r.ts };
}

const GRAPH = "https://graph.facebook.com/v23.0";
async function graph(token: string, path: string, body?: object) {
  const r = await fetch(`${GRAPH}/${path}`, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`WhatsApp error: ${j.error?.message ?? r.status}`);
  return j;
}
export const whatsappTest = (token: string, phoneId: string) => graph(token, encodeURIComponent(phoneId));
export async function whatsappSend(org: string, to: string, text: string) {
  const i = await loadIntegration(org, "whatsapp");
  if (!i?.secrets?.access_token) throw new Error("WhatsApp is not connected");
  const r = await graph(i.secrets.access_token, `${encodeURIComponent(String(i.config.phone_number_id))}/messages`, { messaging_product: "whatsapp", to: to.replace(/[^\d]/g, ""), type: "text", text: { body: text } });
  return { message_id: r.messages?.[0]?.id };
}

export async function n8nTrigger(org: string, payload: unknown, signal?: AbortSignal) {
  const i = await loadIntegration(org, "n8n");
  if (!i) throw new Error("n8n is not configured");
  const r = await safeFetch(String(i.config.webhook_url), { method: "POST", signal, headers: { "Content-Type": "application/json", ...(i.secrets?.auth_header ? { Authorization: i.secrets.auth_header } : {}) }, body: JSON.stringify(payload) });
  if (r.status >= 400) throw new Error(`n8n answered ${r.status}: ${r.body.slice(0, 300)}`);
  return { status: r.status, body: r.body.slice(0, 5000) };
}
