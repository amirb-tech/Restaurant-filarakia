import { asUser, db } from "../db";
import { env } from "../env";
import { finishLink, firstTime, forget, tg, TelegramError, tgSend } from "../integrations/telegram";
import { loadIntegration } from "../integrations/store";
import type { Agent, Organization, OrgRole } from "../types";
import { chatTurn } from "./chat";
import { decideAs } from "./decide";

interface From { id: number; first_name?: string; last_name?: string; username?: string }
export interface Update {
  update_id: number;
  message?: { message_id: number; from?: From; chat: { id: number; type: string }; text?: string; caption?: string };
  callback_query?: { id: string; from: From; data?: string; message?: { message_id: number; chat: { id: number; type: string } } };
}
type Bot = { orgId: string; token: string };
type Member = { id: string; user_id: string; role: OrgRole; chat_id: string };

const canWork = (r: OrgRole) => r !== "viewer";
/** Role and membership are read again for every message, so removing someone in the app takes effect at once. */
const memberOf = async (bot: Bot, telegramId: number) => (await db()<Member[]>`select l.id, l.user_id, l.chat_id, m.role from telegram_links l join organization_members m on m.organization_id = l.organization_id and m.user_id = l.user_id
  where l.organization_id = ${bot.orgId} and l.telegram_user_id = ${telegramId} and l.chat_id is not null`)[0];

const HELP = `Write what you need, like you would to a colleague. The Brain gives the work to the right agent and the result comes back here.

**Talk to one agent:** start with @ and the name, for example: @Rhea compare our three main competitors
**Approvals** arrive here with buttons.

/agents who you can talk to
/new start a fresh conversation
/pause stop all agents
/resume let them work again`;

/** Handles one delivery from Telegram. The caller has already checked that it really comes from Telegram. */
export async function handleUpdate(orgId: string, u: Update): Promise<void> {
  const i = await loadIntegration(orgId, "telegram");
  if (!i?.secrets?.bot_token) return;
  const bot: Bot = { orgId, token: i.secrets.bot_token };
  if (!(await firstTime(`in:${i.config.bot_id}:${u.update_id}`))) return;
  if (u.callback_query) return onButton(bot, u.callback_query);
  const m = u.message;
  if (!m?.from || m.chat.type !== "private") return; // a group would show private work to everyone in it
  const say = (t: string) => tgSend(bot.token, m.chat.id, t);
  const text = (m.text ?? m.caption ?? "").trim();

  const [{ ok }] = await db()`select hit_rate_limit(${`telegram:${orgId}:${m.from.id}`}, 30, 60) as ok`;
  if (!ok) return;
  const code = text.match(/^\/start\s+([\w-]{20,64})$/)?.[1];
  if (code) {
    const done = await finishLink(orgId, code, { id: m.from.id, chat: m.chat.id, name: [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || m.from.username || "Telegram" });
    return say(done ? `You are linked. ${HELP}` : "That link has expired or was already used. Make a new one in the app under Integrations, Telegram.");
  }
  const who = await memberOf(bot, m.from.id);
  if (!who) return say(`This is a private assistant. If it is yours, open the app, go to Integrations, Telegram, and press "Link my Telegram".`);
  if (!canWork(who.role)) return say("Your role only lets you look, so you cannot give instructions here.");
  if (!m.text) return say("I can only read text messages for now.");
  await onText(bot, who, text, say);
}

async function onText(bot: Bot, who: Member, text: string, say: (t: string) => Promise<void>) {
  const sql = db(), command = text.match(/^\/(\w+)(?:@\w+)?(?:\s|$)/)?.[1]?.toLowerCase();
  const agents = await sql<Agent[]>`select * from agents where organization_id = ${bot.orgId} order by kind = 'brain' desc, name`;
  const brain = agents.find((a) => a.kind === "brain")!;
  if (command === "start" || command === "help") return say(HELP);
  if (command === "agents") return say(agents.filter((a) => a.status !== "disabled").map((a) => `**${a.name}**, ${a.job_title}${a.status === "paused" ? " (paused)" : ""}`).join("\n"));
  if (command === "pause" || command === "resume") {
    try { await asUser(who.user_id, (q) => q`select set_organization_paused(${bot.orgId}, ${command === "pause"}, 'From Telegram')`); }
    catch { return say("Only an admin can do that."); }
    return say(command === "pause" ? "All agents are paused. Send /resume when they may continue." : "Agents can work again.");
  }
  let agent = brain, message = text;
  if (text.startsWith("@")) {
    const rest = text.slice(1).toLowerCase();
    // The longest name first, so "Ann Lee" is not taken for "Ann".
    const hit = [...agents].sort((a, b) => b.name.length - a.name.length).find((a) => rest.startsWith(a.name.toLowerCase()) && !/[\p{L}\p{N}]/u.test(rest[a.name.length] ?? " "));
    if (!hit) return say("I do not know an agent with that name. Send /agents to see who there is.");
    agent = hit; message = text.slice(1 + hit.name.length).replace(/^[\s,:]+/, "");
    if (!message) return say(`What should ${agent.name} do? Write it after the name.`);
  }
  if (command === "new") {
    await asUser(who.user_id, (q) => q`insert into agent_conversations (organization_id, agent_id, user_id, channel) values (${bot.orgId}, ${brain.id}, ${who.user_id}, 'telegram')`);
    return say(`Fresh start. What can ${brain.name} do for you?`);
  }
  if (command) return say("I do not know that command. Send /help to see what works.");

  const conversationId = await asUser(who.user_id, async (q) => {
    const [c] = await q`select id from agent_conversations where organization_id = ${bot.orgId} and agent_id = ${agent.id} and user_id = ${who.user_id} and channel = 'telegram' order by updated_at desc, created_at desc limit 1`;
    return (c ?? (await q`insert into agent_conversations (organization_id, agent_id, user_id, channel) values (${bot.orgId}, ${agent.id}, ${who.user_id}, 'telegram') returning id`)[0]).id as string;
  });
  const [org] = await sql<Organization[]>`select * from organizations where id = ${bot.orgId}`;
  const typing = () => void tg(bot.token, "sendChatAction", { chat_id: who.chat_id, action: "typing" }).catch(() => {});
  typing(); const timer = setInterval(typing, 4500);
  let answer = "", problem = "";
  try {
    await chatTurn({ org, agent, conversationId, message: message.slice(0, 20_000), voice: false, signal: new AbortController().signal, emit: (e) => { if (e.type === "text") answer += e.text; if (e.type === "error") problem = e.message; } });
  } finally { clearInterval(timer); }
  await say([agent.id === brain.id ? "" : `**${agent.name}**`, answer.trim() || (problem ? "" : "Done."), problem].filter(Boolean).join("\n\n"));
}

async function onButton(bot: Bot, c: NonNullable<Update["callback_query"]>) {
  const answer = (text: string) => tg(bot.token, "answerCallbackQuery", { callback_query_id: c.id, text }).catch(() => {});
  const who = await memberOf(bot, c.from.id), [, verb, id] = c.data?.match(/^([ar]):([0-9a-f-]{36})$/) ?? [];
  if (!who || !canWork(who.role) || !id) return void (await answer("You cannot decide this."));
  await answer(verb === "a" ? "Approved" : "Rejected");
  const done = await decideAs(bot.orgId, who.user_id, { id, approve: verb === "a" });
  if (c.message) await tg(bot.token, "editMessageReplyMarkup", { chat_id: c.message.chat.id, message_id: c.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  await tgSend(bot.token, who.chat_id, done ? (verb === "a" ? "Approved. It continues now." : "Rejected. It will not happen.") : "This was already decided.");
}

const SHOWN = 2800;
function approvalText(a: Record<string, any>): string {
  const body = a.kind === "deliverable" ? String(a.payload?.result ?? "") : Object.entries(a.payload ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
  return `Needs your approval\n${a.summary}${a.task_title ? `\nFor: ${a.task_title}` : ""}\n\n${body.slice(0, SHOWN)}${body.length > SHOWN ? "\n\n(Cut short. Open the app to read all of it before you approve.)" : ""}`;
}

/** Sends linked people what happened since: finished work they asked for here, requests for approval, and problems. */
export async function deliverTelegram(onlyOrg?: string): Promise<void> {
  const sql = db();
  const links = await sql`select l.id, l.organization_id, l.user_id, l.chat_id, l.linked_at from telegram_links l join integrations i on i.organization_id = l.organization_id and i.provider = 'telegram' and i.status in ('connected', 'error')
    join organization_members m on m.organization_id = l.organization_id and m.user_id = l.user_id and m.role <> 'viewer' where l.chat_id is not null ${onlyOrg ? sql`and l.organization_id = ${onlyOrg}` : sql``}`;
  if (!links.length) return;
  const tokens = new Map<string, string>();
  for (const l of links) {
    const org = l.organization_id as string;
    const since = sql`greatest(${l.linked_at}::timestamptz, now() - interval '1 day')`;
    const unseen = (kind: string, id: ReturnType<typeof sql>) => sql`not exists (select 1 from telegram_seen s where s.key = ${`out:${l.id}:${kind}:`} || ${id})`;
    const items: { key: string; text: string; extra?: object; plain?: boolean }[] = [];
    for (const m of await sql`select m.id, m.role, m.content, m.meta from conversation_messages m join agent_conversations c on c.id = m.conversation_id
      where c.organization_id = ${org} and c.user_id = ${l.user_id} and c.channel = 'telegram' and (m.role = 'system' or m.meta ? 'task_id') and m.created_at > ${since} and ${unseen("m", sql`m.id::text`)} order by m.created_at limit 10`)
      items.push({ key: `m:${m.id}`, text: m.meta?.task_id ? `**${m.meta.agent_name}: ${m.meta.task_title}**\n\n${m.content}` : m.content });
    for (const a of await sql`select a.id, a.kind, a.summary, a.payload, t.title as task_title from approvals a left join tasks t on t.id = a.task_id
      where a.organization_id = ${org} and a.status = 'pending' and a.created_at > ${since} and ${unseen("a", sql`a.id::text`)} order by a.created_at limit 10`) {
      const cut = approvalText(a).endsWith("before you approve.)");
      // Shown exactly as it is: formatting could hide where a link goes.
      items.push({ key: `a:${a.id}`, text: approvalText(a), plain: true, extra: { reply_markup: { inline_keyboard: [
        ...(cut ? [] : [[{ text: "Approve", callback_data: `a:${a.id}` }, ...(a.kind === "deliverable" ? [] : [{ text: "Reject", callback_data: `r:${a.id}` }])]]),
        ...(cut || a.kind === "deliverable" ? [[{ text: "Open in the app", url: `${env().APP_URL}/approvals` }]] : [])] } } });
    }
    // A failed task that was asked for here has already been reported above.
    for (const n of await sql`select n.id, n.title, n.body from notifications n where n.organization_id = ${org} and n.level in ('warning', 'error') and n.read_at is null and coalesce(n.dedupe_key, '') not like 'approval:%' and n.created_at > ${since}
      and not exists (select 1 from tasks t join agent_conversations c on c.id = t.conversation_id where n.link = '/tasks/' || t.id and t.status = 'failed' and c.user_id = ${l.user_id} and c.channel = 'telegram') and ${unseen("n", sql`n.id::text`)} order by n.created_at limit 5`)
      items.push({ key: `n:${n.id}`, text: `**${n.title}**${n.body ? `\n${n.body}` : ""}` });
    if (!items.length) continue;
    if (!tokens.has(org)) tokens.set(org, (await loadIntegration(org, "telegram"))?.secrets?.bot_token ?? "");
    const token = tokens.get(org);
    if (!token) continue;
    for (const it of items) {
      const key = `out:${l.id}:${it.key}`;
      if (!(await firstTime(key))) continue; // another worker has it
      try { await tgSend(token, l.chat_id, it.text, it.extra, it.plain); }
      catch (e) {
        if (e instanceof TelegramError && e.code === 403) { await sql`update telegram_links set chat_id = null, telegram_user_id = null where id = ${l.id}`; break; } // the person blocked the bot
        if (!(e instanceof TelegramError && e.code === 400)) await forget(key); // tried again on the next round
        console.error("[telegram]", (e as Error).message); break;
      }
    }
  }
  if (Math.random() < 0.01) await sql`delete from telegram_seen where created_at < now() - interval '7 days'`;
}
