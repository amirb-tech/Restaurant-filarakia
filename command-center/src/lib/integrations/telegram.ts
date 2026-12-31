import { createHash, randomBytes } from "node:crypto";
import { db } from "../db";
import { env } from "../env";
import { loadIntegration, saveIntegration } from "./store";

export class TelegramError extends Error { constructor(message: string, readonly code: number) { super(message); } }
export async function tg(token: string, method: string, body: object = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let j: any;
    try {
      const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", signal: AbortSignal.timeout(20_000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      j = await r.json();
    } catch { throw new TelegramError("Telegram could not be reached", 0); } // the address holds the token, so the original error is not passed on
    if (j.ok) return j.result;
    const wait = Number(j.parameters?.retry_after ?? 0);
    if (j.error_code === 429 && wait <= 15 && attempt < 2) { await new Promise((s) => setTimeout(s, (wait || 1) * 1000)); continue; }
    throw new TelegramError(j.error_code === 401 || j.error_code === 404 ? "Telegram does not know this bot token" : `Telegram error: ${j.description ?? j.error_code}`, j.error_code ?? 0);
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The few Markdown marks agents use, as the HTML Telegram accepts. */
export function toTelegramHtml(md: string): string {
  const keep: string[] = [], hold = (h: string) => `\u0000${keep.push(h) - 1}\u0000`;
  const s = esc(md.replace(/\u0000/g, "")).replace(/```\w*\n?([\s\S]*?)```/g, (_, c) => hold(`<pre>${c}</pre>`)).replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${c}</code>`))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => hold(`<a href="${u.replace(/"/g, "&quot;")}">${t}</a>`))
    .replace(/^#{1,6}\s+(.+)$/gm, (_, t) => `<b>${t.replace(/\*\*/g, "")}</b>`).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/^(\s*)[-*]\s+/gm, "$1• ");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
}
/** Telegram takes 4096 characters at a time. Cuts at a paragraph, line or space where there is one. */
export function splitText(text: string, max = 3500): string[] {
  const out: string[] = []; let rest = text.trim();
  while (rest.length > max) {
    const part = rest.slice(0, max), at = [part.lastIndexOf("\n\n"), part.lastIndexOf("\n"), part.lastIndexOf(" ")].find((i) => i > max / 2) ?? max;
    out.push(rest.slice(0, at).trimEnd()); rest = rest.slice(at).trimStart();
  }
  return rest ? [...out, rest] : out;
}
const LONGEST = 5;
export async function tgSend(token: string, chat: number | string, text: string, extra: object = {}, plain = false) {
  let parts = splitText(text);
  if (parts.length > LONGEST) parts = [...parts.slice(0, LONGEST), "The rest is too long for Telegram. Open the app to read all of it."];
  for (const [i, p] of parts.entries()) {
    const m = { chat_id: chat, link_preview_options: { is_disabled: true }, ...(i === parts.length - 1 ? extra : {}) };
    if (plain) { await tg(token, "sendMessage", { ...m, text: p }); continue; }
    try { await tg(token, "sendMessage", { ...m, text: toTelegramHtml(p), parse_mode: "HTML" }); }
    catch (e) { if (!(e instanceof TelegramError) || e.code !== 400) throw e; await tg(token, "sendMessage", { ...m, text: p }); }
  }
}

/** Checks the token, then tells Telegram where to deliver messages. Telegram repeats the secret with each one. */
export async function connectTelegram(orgId: string, token: string): Promise<string> {
  const app = env().APP_URL;
  if (!app.startsWith("https://")) throw new Error("Telegram can only reach the app at a public https:// address.");
  if (!/^\d+:[\w-]{20,}$/.test(token)) throw new Error("That does not look like a bot token. It has numbers, a colon, then letters.");
  const me = await tg(token, "getMe");
  const old = await loadIntegration(orgId, "telegram");
  if (old?.secrets?.bot_token && old.secrets.bot_token !== token) await tg(old.secrets.bot_token, "deleteWebhook").catch(() => {});
  const secret = randomBytes(32).toString("base64url"), label = `@${me.username}`;
  await saveIntegration(orgId, "telegram", { status: "configured", secrets: { bot_token: token, webhook_secret: secret }, config: { bot_username: me.username, bot_id: me.id }, account_label: label });
  const i = await loadIntegration(orgId, "telegram");
  try {
    await tg(token, "setWebhook", { url: `${app}/api/telegram/${i!.id}`, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
  } catch (e) {
    await db()`update integrations set status = 'error', last_error = ${(e as Error).message} where id = ${i!.id}`;
    throw e;
  }
  await db()`update integrations set status = 'connected', last_error = null, last_checked_at = now() where id = ${i!.id}`;
  await tg(token, "setMyCommands", { commands: [{ command: "help", description: "What you can do here" }, { command: "agents", description: "Who you can talk to" }, { command: "new", description: "Start a fresh conversation" }, { command: "pause", description: "Stop all agents" }, { command: "resume", description: "Let agents work again" }] }).catch(() => {});
  return label;
}
export async function disconnectTelegram(orgId: string) {
  const i = await loadIntegration(orgId, "telegram");
  if (i?.secrets?.bot_token) await tg(i.secrets.bot_token, "deleteWebhook", { drop_pending_updates: true }).catch(() => {});
  await db()`delete from telegram_links where organization_id = ${orgId}`;
}
export async function telegramCheck(orgId: string): Promise<string> {
  const i = await loadIntegration(orgId, "telegram");
  if (!i?.secrets) throw new Error("Telegram is not connected");
  const w = await tg(i.secrets.bot_token, "getWebhookInfo");
  if (w.url !== `${env().APP_URL}/api/telegram/${i.id}`) throw new Error("Telegram no longer delivers messages here. Press Change and save again.");
  if (w.last_error_date && Date.now() / 1000 - w.last_error_date < 600 && w.pending_update_count > 0) throw new Error(`Telegram could not deliver messages: ${w.last_error_message}`);
  const [{ n }] = await db()`select count(*)::int as n from telegram_links where organization_id = ${orgId} and chat_id is not null`;
  return `${i.account_label}, ${n} linked ${n === 1 ? "person" : "people"}`;
}

const hash = (code: string) => createHash("sha256").update(code).digest("hex");
/** A one-time link that ties the Telegram account that opens it to this member. */
export async function startLink(orgId: string, userId: string): Promise<string> {
  const i = await loadIntegration(orgId, "telegram");
  if (!i || i.status === "error") throw new Error("Connect the Telegram bot first.");
  const code = randomBytes(24).toString("base64url");
  await db()`insert into telegram_links (organization_id, user_id, code_hash, code_expires_at) values (${orgId}, ${userId}, ${hash(code)}, now() + interval '15 minutes')
    on conflict (organization_id, user_id) do update set code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at`;
  return `https://t.me/${i.config.bot_username}?start=${code}`;
}
export async function finishLink(orgId: string, code: string, from: { id: number; chat: number; name: string }): Promise<boolean> {
  return db().begin(async (q) => {
    const [l] = await q`select id from telegram_links where organization_id = ${orgId} and code_hash = ${hash(code)} and code_expires_at > now() for update`;
    if (!l) return false;
    await q`delete from telegram_links where organization_id = ${orgId} and telegram_user_id = ${from.id} and id <> ${l.id}`;
    await q`update telegram_links set telegram_user_id = ${from.id}, chat_id = ${from.chat}, telegram_name = ${from.name.slice(0, 100)}, linked_at = now(), code_hash = null, code_expires_at = null where id = ${l.id}`;
    return true;
  });
}
/** Sends to every linked member. */
export async function telegramAll(orgId: string, text: string) {
  const i = await loadIntegration(orgId, "telegram");
  if (!i?.secrets) throw new Error("Telegram is not connected");
  const to = await db()`select chat_id from telegram_links where organization_id = ${orgId} and chat_id is not null`;
  if (!to.length) throw new Error("Nobody has linked their Telegram account yet");
  for (const l of to) await tgSend(i.secrets.bot_token, l.chat_id, text);
}
/** True the first time a key is seen. */
export const firstTime = async (key: string) => (await db()`insert into telegram_seen (key) values (${key}) on conflict do nothing returning key`).length > 0;
export const forget = (key: string) => db()`delete from telegram_seen where key = ${key}`;
