"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action, explain, type Result, UserError } from "@/lib/action";
import { getUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { validTimezone } from "@/lib/schedule";
import { seedExample } from "@/lib/seed";
import { ANTHROPIC_MODELS } from "@/lib/llm/models";

const uuid = z.uuid(), tz = z.string().refine(validTimezone, "Unknown time zone");
const setOrg = async (id: string) => (await cookies()).set("org", id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 31536000, secure: process.env.NODE_ENV === "production" && process.env.APP_URL?.startsWith("https") });

export async function createOrganization(raw: { name: string; mission: string; timezone: string; example: boolean }): Promise<Result<string>> {
  try {
    const user = await getUser();
    if (!user) return { ok: false, error: "Please sign in again." };
    const v = z.object({ name: z.string().trim().min(1).max(120), mission: z.string().max(2000), timezone: tz, example: z.boolean() }).parse(raw);
    const id = await asUser(user.id, async (s) => (await s`select create_organization(${v.name}, ${v.mission}, ${v.timezone}) as id`)[0].id as string);
    if (v.example) await seedExample(user.id, id);
    await setOrg(id);
    revalidatePath("/", "layout");
    return { ok: true, data: id };
  } catch (e) { return { ok: false, error: explain(e) }; }
}
export const switchOrganization = action("viewer", uuid, async (id, s) => { if (!s.orgs.some((o) => o.id === id)) throw new UserError("You are not a member of that organization."); await setOrg(id); });
export const updateOrganization = action("admin", z.object({
  name: z.string().trim().min(1).max(120), mission: z.string().max(2000), timezone: tz, default_model: z.enum(ANTHROPIC_MODELS.map((m) => m.id) as [string, ...string[]]),
}), (v, s) => asUser(s.user.id, async (q) => { await q`update organizations set ${q(v)} where id = ${s.org.id}`; }), "Saved");
export const updatePolicy = action("admin", z.object({
  external_always_requires_approval: z.boolean(), daily_spend_limit_usd: z.coerce.number().min(0).max(1e6), monthly_spend_limit_usd: z.coerce.number().min(0).max(1e7),
  max_concurrent_executions: z.coerce.number().int().min(1).max(50), max_delegation_depth: z.coerce.number().int().min(0).max(10),
}), (v, s) => asUser(s.user.id, async (q) => { await q`update organizations set ${q(v)} where id = ${s.org.id}`; await q`insert into activity_logs (organization_id, user_id, action, message) values (${s.org.id}, ${s.user.id}, 'policy.updated', 'Changed the safety policy')`; }), "Policy saved");
export const setPaused = action("operator", z.object({ paused: z.boolean(), reason: z.string().max(300).optional() }), (v, s) =>
  asUser(s.user.id, async (q) => { await q`select set_organization_paused(${s.org.id}, ${v.paused}, ${v.reason ?? null})`; }));

export const inviteMember = action("admin", z.object({ email: z.email(), role: z.enum(["admin", "operator", "viewer"]) }), (v, s) =>
  asUser(s.user.id, async (q) => { await q`insert into organization_invites (organization_id, email, role, invited_by) values (${s.org.id}, ${v.email.toLowerCase()}, ${v.role}, ${s.user.id})`; }), "Invitation saved");
export const cancelInvite = action("admin", uuid, (id, s) => asUser(s.user.id, async (q) => { await q`delete from organization_invites where id = ${id}`; }), "Invitation removed");
export const setMemberRole = action("admin", z.object({ id: uuid, role: z.enum(["owner", "admin", "operator", "viewer"]) }), (v, s) =>
  asUser(s.user.id, async (q) => { if (!(await q`update organization_members set role = ${v.role} where id = ${v.id} and organization_id = ${s.org.id} returning id`).length) throw new UserError("Only an owner can change an owner."); }), "Role changed");
export const removeMember = action("admin", uuid, (id, s) =>
  asUser(s.user.id, async (q) => { if (!(await q`delete from organization_members where id = ${id} and organization_id = ${s.org.id} returning id`).length) throw new UserError("Only an owner can remove an owner."); }), "Member removed");
export const updateAlert = action("admin", z.object({ id: uuid, threshold: z.coerce.number().min(0).max(1e6), enabled: z.boolean() }), (v, s) =>
  asUser(s.user.id, async (q) => { await q`update alert_rules set threshold = ${v.threshold}, enabled = ${v.enabled}, last_triggered_at = null where id = ${v.id} and organization_id = ${s.org.id}`; }), "Alert saved");
export const markNotificationsRead = action("viewer", z.array(uuid).max(200), (ids, s) =>
  asUser(s.user.id, async (q) => { await q`update notifications set read_at = now() where organization_id = ${s.org.id} and read_at is null and id = any(${ids})`; }));
export const updateProfile = action("viewer", z.object({ full_name: z.string().trim().max(120) }), (v, s) =>
  asUser(s.user.id, async (q) => { await q`update users set full_name = ${v.full_name} where id = ${s.user.id}`; }), "Saved");
