"use server";
import { z } from "zod";
import { action, UserError } from "@/lib/action";
import { asUser } from "@/lib/db";
import { createBriefing } from "@/lib/engine/briefing";
import { runHealthChecks } from "@/lib/engine/health";
import { dailyCron, nextRun, validTimezone } from "@/lib/schedule";
const uuid = z.uuid();

export const saveOrgMemory = action("operator", z.object({ id: uuid.optional(), scope: z.enum(["organization", "department", "knowledge"]), department_id: uuid.nullable(), kind: z.enum(["fact", "decision", "policy", "document"]), title: z.string().trim().min(1).max(200), content: z.string().trim().min(1).max(100_000), importance: z.coerce.number().int().min(1).max(5) }), ({ id, ...v }, s) => asUser(s.user.id, async (q) => {
  if (v.scope === "department" && !v.department_id) throw new UserError("Choose a department.");
  const row = { ...v, department_id: v.scope === "department" ? v.department_id : null };
  if (id) await q`update organizational_memory set ${q(row)} where id = ${id} and organization_id = ${s.org.id}`; else await q`insert into organizational_memory ${q({ ...row, organization_id: s.org.id, created_by_user: s.user.id })}`;
}), "Memory saved");
export const deleteOrgMemory = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => { await q`delete from organizational_memory where id = ${id} and organization_id = ${s.org.id}`; }), "Memory deleted");
export const saveAgentMemoryEntry = action("admin", z.object({ id: uuid.optional(), agent_id: uuid, visibility: z.enum(["private", "shared"]), title: z.string().trim().max(200), content: z.string().trim().min(1).max(20_000), importance: z.coerce.number().int().min(1).max(5) }), ({ id, ...v }, s) => asUser(s.user.id, async (q) => {
  if (id) await q`update agent_memory set ${q(v)} where id = ${id} and organization_id = ${s.org.id}`; else await q`insert into agent_memory ${q({ ...v, organization_id: s.org.id, source: "user" })}`;
}), "Memory saved");
export const deleteAgentMemoryEntry = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => { await q`delete from agent_memory where id = ${id} and organization_id = ${s.org.id}`; }), "Memory deleted");

export const generateBriefing = action("operator", z.null(), (_v, s) => createBriefing(s.org.id, "manual"), "Brief ready");
export const saveBriefingSchedule = action("admin", z.object({ enabled: z.boolean(), time: z.string(), days: z.array(z.number().int().min(0).max(6)), timezone: z.string().refine(validTimezone, "Unknown time zone"),
  deliver: z.array(z.object({ channel: z.enum(["email", "slack", "whatsapp", "telegram"]), to: z.string().trim().max(200).optional() })).max(4) }), async (v, s) => {
  for (const d of v.deliver) { if (d.channel === "email" && !z.email().safeParse(d.to).success) throw new UserError("Enter a valid email address for the brief."); if (d.channel === "whatsapp" && !/^\+?[\d\s()-]{8,20}$/.test(d.to ?? "")) throw new UserError("Enter the WhatsApp number with its country code."); }
  let cron: string; try { cron = dailyCron(v.time, v.days); } catch (e) { throw new UserError((e as Error).message); }
  await asUser(s.user.id, async (q) => {
    await q`update scheduled_jobs set enabled = ${v.enabled}, cron = ${cron}, timezone = ${v.timezone}, payload = ${q.json({ deliver: v.deliver.map((d) => ({ channel: d.channel, ...(d.to ? { to: d.to } : {}) })) })}, next_run_at = ${nextRun(cron, v.timezone)} where organization_id = ${s.org.id} and kind = 'briefing'`;
  });
}, "Schedule saved");
export const checkHealthNow = action("operator", z.null(), async (_v, s) => { await runHealthChecks(s.org.id); }, "Checks finished");
