import { CustomTools, IntegrationCard, type IntegrationState } from "@/components/integrations";
import { PageHead } from "@/components/ui/core";
import { cn } from "@/lib/cn";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { env } from "@/lib/env";
import { googleConfigured } from "@/lib/integrations/google";
import { INTEGRATIONS } from "@/lib/integrations/catalog";
export const metadata = { title: "Integrations" };
export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string }> }) {
  const s = await requireSession(), p = await searchParams, admin = atLeast(s.role, "admin");
  const d = await asUser(s.user.id, async (q) => ({ rows: [...await q`select provider, status, account_label, last_error, last_checked_at, config, scopes from integrations where organization_id = ${s.org.id}`], tools: [...await q`select t.id, t.name, t.description, t.method, t.url, t.risk, t.has_secret, (select count(*)::int from agent_tools a where a.organization_id = t.organization_id and a.tool_key = 'custom_' || t.name) as used from custom_tools t where t.organization_id = ${s.org.id} order by t.name`] }));
  const none: IntegrationState = { status: "disconnected", label: null, error: null, checked: null, config: {}, scopes: [] };
  const state = (id: string): IntegrationState => {
    const r = d.rows.find((x) => x.provider === id);
    if (r && r.status !== "disconnected") return { status: r.status, label: r.account_label, error: r.last_error, checked: r.last_checked_at, config: r.config, scopes: r.scopes };
    if (id === "anthropic" && env().ANTHROPIC_API_KEY) return { ...none, status: "configured", label: "Using the server's key", server: true };
    if (id === "web_search") { const on = [["anthropic", "a Claude"], ["xai", "a Grok"]].map(([p, name]) => ({ name, ...state(p) })).filter((x) => x.status !== "disconnected"); return { ...none, status: on.length ? (on.find((x) => x.status !== "error") ?? on[0]).status : "disconnected", label: on.length ? `Available to agents on ${on.map((x) => x.name).join(" or ")} model` : "Connect Anthropic or Grok to turn it on" }; }
    return none;
  };
  return <><PageHead title="Integrations" note="A service shows as connected only after a real request to it succeeded. Credentials are encrypted and never sent to the browser." />
    {(p.error || p.connected) && <p role="status" className={cn("mb-5 rounded-lg border px-4 py-3", p.error ? "border-bad/40 text-bad" : "border-good/40 text-good")}>{(p.error ?? `${p.connected} is connected.`).slice(0, 300)}</p>}
    <div className="mb-8 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{INTEGRATIONS.map((i) => <IntegrationCard key={i.id} def={i} state={state(i.id)} admin={admin} googleReady={googleConfigured()} appUrl={env().APP_URL} />)}</div><CustomTools tools={d.tools as never} admin={admin} /></>;
}
