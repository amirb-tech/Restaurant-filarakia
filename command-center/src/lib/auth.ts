import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { asUser } from "./db";
import { supabaseServer } from "./supabase/server";
import type { Organization, OrgRole } from "./types";

export interface Session { user: { id: string; email: string; name: string }; org: Organization; role: OrgRole; orgs: { id: string; name: string }[] }

export const getUser = cache(async () => {
  const { data } = await (await supabaseServer()).auth.getUser();
  return data.user ? { id: data.user.id, email: data.user.email ?? "", name: (data.user.user_metadata?.full_name as string) || "" } : null;
});

export const getSession = cache(async (): Promise<Session | null> => {
  const user = await getUser();
  if (!user) return null;
  const want = (await cookies()).get("org")?.value ?? "";
  return asUser(user.id, async (sql) => {
    let rows = await sql`select o.*, m.role from organizations o join organization_members m on m.organization_id = o.id and m.user_id = ${user.id} order by o.created_at`;
    if (!rows.length) {
      await sql`select accept_invites()`;
      rows = await sql`select o.*, m.role from organizations o join organization_members m on m.organization_id = o.id and m.user_id = ${user.id} order by o.created_at`;
    }
    if (!rows.length) return null;
    const { role, ...org } = rows.find((r) => r.id === want) ?? rows[0];
    return { user, org: org as unknown as Organization, role, orgs: rows.map((r) => ({ id: r.id, name: r.name })) };
  });
});

/** For pages: redirects when signed out or when the person has no organization yet. */
export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (s) return s;
  redirect((await getUser()) ? "/onboarding" : "/login");
}
const RANK: Record<OrgRole, number> = { viewer: 0, operator: 1, admin: 2, owner: 3 };
export const atLeast = (role: OrgRole, need: OrgRole) => RANK[role] >= RANK[need];
