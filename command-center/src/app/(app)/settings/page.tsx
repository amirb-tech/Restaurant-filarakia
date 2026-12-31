import { Feed } from "@/components/lists";
import { Members, OrgForm, PolicyForm, Profile } from "@/components/settings";
import { PageHead, Panel, PanelHead } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { ANTHROPIC_MODELS } from "@/lib/llm/models";
import type { ActivityRow } from "@/lib/queries";
export const metadata = { title: "Settings" };
export default async function Page() {
  const s = await requireSession(), can = atLeast(s.role, "admin"), org = s.org.id;
  const d = await asUser(s.user.id, async (q) => ({ members: [...await q`select m.id, m.user_id, m.role, u.email, u.full_name from organization_members m join users u on u.id = m.user_id where m.organization_id = ${org} order by m.created_at`], invites: can ? [...await q`select id, email, role from organization_invites where organization_id = ${org} order by created_at`] : [],
    me: (await q`select full_name from users where id = ${s.user.id}`)[0]?.full_name ?? "", audit: [...await q<ActivityRow[]>`select l.id, l.message, l.level, l.created_at, l.task_id, null as agent_id, null as agent, null as avatar_url, null as agent_kind, coalesce(nullif(u.full_name,''), u.email) as person from activity_logs l join users u on u.id = l.user_id where l.organization_id = ${org} order by l.created_at desc limit 50`] }));
  return <><PageHead title="Settings" /><div className="grid items-start gap-5 xl:grid-cols-2"><div className="min-w-0 space-y-5"><OrgForm org={s.org} models={ANTHROPIC_MODELS.map(({ id, label }) => ({ id, label }))} zones={Intl.supportedValuesOf("timeZone")} can={can} /><PolicyForm org={s.org} can={can} /></div>
    <div className="min-w-0 space-y-5"><Members members={d.members as never} invites={d.invites as never} me={s.user.id} role={s.role} /><Profile name={d.me} email={s.user.email} /><Panel><PanelHead title="Audit trail" note="Changes and decisions made by people. Entries cannot be edited or deleted." /><Feed rows={d.audit} className="max-h-96 overflow-y-auto" /></Panel></div></div></>;
}
