"use client";
import { Activity, Bell, Blocks, Bot, BrainCircuit, Building2, ChartNoAxesColumn, Check, ChevronsUpDown, Gauge, ListTodo, LogOut, Menu as MenuIcon, Mic, Network, OctagonPause, PanelLeftClose, PanelLeftOpen, Play, Plus, Settings, ShieldCheck, Sunrise, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { markNotificationsRead, setPaused, switchOrganization } from "@/app/actions/org";
import { cn } from "@/lib/cn";
import { subscribe, supabaseBrowser } from "@/lib/supabase/client";
import { Ago } from "./bits";
import { Chat, type ChatAgent } from "./chat";
import { Logo } from "./logo";
import { Button, Field, Input } from "./ui/core";
import { Dialog, Menu, MenuContent, MenuItem, MenuTrigger } from "./ui/overlay";
import { useAction } from "./use-action";

const NAV = [["/", "Command Center", Gauge], ["/brain", "The Brain", BrainCircuit], ["/organization", "Organization", Network], ["/agents", "Agents", Bot], ["/tasks", "Tasks", ListTodo], ["/departments", "Departments", Building2], ["/health", "Health", Activity], ["/brief", "Morning Brief", Sunrise], ["/performance", "Performance", ChartNoAxesColumn], ["/integrations", "Integrations", Blocks], ["/settings", "Settings", Settings]] as const;
export interface Note { id: string; level: string; title: string; body: string; link: string | null; read_at: Date | null; created_at: Date }
export interface ShellProps { org: { id: string; name: string; paused_at: Date | null; paused_reason: string | null }; orgs: { id: string; name: string }[]; user: { email: string; name: string }; role: string; brain: ChatAgent; approvals: number; notes: Note[]; workerAlive: boolean; hasModel: boolean; slim: boolean; children: ReactNode }

export function Shell(p: ShellProps) {
  const path = usePathname(), [nav, setNav] = useState(false), [talk, setTalk] = useState(false), [stop, setStop] = useState(false), [slim, setSlim] = useState(p.slim);
  const canOperate = p.role !== "viewer", canAdmin = p.role === "owner" || p.role === "admin";
  const active = (h: string) => (h === "/" ? path === "/" : path.startsWith(h));
  useLive(p.org.id);
  useEffect(() => { const f = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); setTalk((t) => !t); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  const fold = () => { const next = !slim; setSlim(next); document.cookie = `sidebar=${next ? "slim" : "full"}; path=/; max-age=31536000; samesite=lax`; };
  const [resume, resuming] = useAction(setPaused);
  return <div className="flex min-h-dvh">
    {nav && <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setNav(false)} />}
    <aside className={cn("fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r bg-surface transition-[transform,width] duration-200 ease-out lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0", nav ? "translate-x-0" : "invisible -translate-x-full lg:visible", slim && "lg:w-14")}>
      <OrgMenu {...p} slim={slim} />
      <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-x-hidden overflow-y-auto p-2">{NAV.map(([h, l, I]) => <Link key={h} href={h} onClick={() => setNav(false)} title={slim ? l : undefined} aria-current={active(h) ? "page" : undefined} className={cn("flex h-9 items-center gap-3 rounded-md px-3 text-muted transition-colors hover:bg-hover hover:text-ink", active(h) && "bg-raised font-medium text-ink [&_svg]:text-accent")}><I className="size-4 shrink-0" /><span className={cn("whitespace-nowrap", slim && "lg:sr-only")}>{l}</span></Link>)}</nav>
      <div className="flex items-center gap-2 border-t p-3"><div className={cn("min-w-0 flex-1", slim && "lg:hidden")}><p className="truncate font-medium">{p.user.name || p.user.email}</p><p className="text-xs text-faint capitalize">{p.role === "owner" ? "CEO" : p.role}</p></div>
        <Button variant="ghost" size="iconSm" aria-label="Sign out" title="Sign out" onClick={async () => { await supabaseBrowser().auth.signOut({ scope: "local" }); window.location.assign("/login"); }}><LogOut /></Button></div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-bg/95 px-4 lg:px-6">
        <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" aria-label="Open menu" onClick={() => setNav(true)}><MenuIcon /></Button>
        <Button variant="ghost" size="icon" className="-ml-2 max-lg:hidden" aria-expanded={!slim} aria-label={slim ? "Expand sidebar" : "Collapse sidebar"} title={slim ? "Expand sidebar" : "Collapse sidebar"} onClick={fold}>{slim ? <PanelLeftOpen /> : <PanelLeftClose />}</Button>
        <button onClick={() => setTalk(true)} className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md border bg-surface px-3 text-left text-faint transition-colors hover:border-line-strong hover:text-muted sm:max-w-md"><Mic className="size-4 shrink-0 text-accent" /><span className="truncate">Talk to The Brain</span><kbd className="ml-auto hidden font-mono text-xs sm:block">Ctrl K</kbd></button>
        <div className="ml-auto flex items-center gap-2">
          <Button asChild variant="ghost" className="px-2.5"><Link href="/approvals" aria-label={`${p.approvals} approvals waiting`}><ShieldCheck className={p.approvals ? "text-warn" : ""} /><span className="hidden md:inline">Approvals</span>{p.approvals > 0 && <b className="font-semibold text-warn">{p.approvals}</b>}</Link></Button>
          <Notes notes={p.notes} />
          {canOperate && (p.org.paused_at ? <Button variant="primary" aria-label="Resume agents" disabled={!canAdmin || resuming} title={canAdmin ? undefined : "Only an admin can resume"} onClick={() => resume({ paused: false })}><Play /><span className="hidden sm:inline">Resume agents</span></Button>
            : <Button variant="danger" aria-label="Pause all agents" onClick={() => setStop(true)}><OctagonPause /><span className="hidden sm:inline">Pause all agents</span></Button>)}
        </div>
      </header>
      {p.org.paused_at && <Banner tone="warn">All agents are paused{p.org.paused_reason ? `: ${p.org.paused_reason}` : ""}. Work in progress was stopped and will continue when you resume.</Banner>}
      {!p.workerAlive && <Banner tone="bad">The background worker is not running, so agents cannot start tasks. Start it with <code className="font-mono">npm run worker</code>, or see <Link className="underline" href="/health">Health</Link>.</Banner>}
      {!p.hasModel && <Banner tone="warn">No AI provider is connected, so agents cannot think yet. <Link className="underline" href="/integrations">Connect Anthropic</Link>.</Banner>}
      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pt-5 pb-24 lg:px-6 lg:pb-10">{p.children}</main>
    </div>
    <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
      {([["/", "Home", Gauge], ["/brief", "Brief", Sunrise], ["/tasks", "Tasks", ListTodo], ["/approvals", "Approvals", ShieldCheck], ["/agents", "Agents", Bot]] as const).map(([h, l, I]) => <Link key={h} href={h} aria-current={active(h) ? "page" : undefined} className={cn("relative flex h-14 flex-col items-center justify-center gap-1 text-[11px] text-faint", active(h) && "text-accent")}><I className="size-5" />{l}{h === "/approvals" && p.approvals > 0 && <i className="absolute top-2 left-[calc(50%+8px)] size-2 rounded-full bg-warn" />}</Link>)}</nav>
    {talk && <><div className="fixed inset-0 z-40 bg-black/50" onClick={() => setTalk(false)} /><section role="dialog" aria-label="Talk to The Brain" onKeyDown={(e) => e.key === "Escape" && setTalk(false)} className="animate-in fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-line-strong bg-surface">
      <Button variant="ghost" size="iconSm" aria-label="Close" autoFocus className="absolute top-2 right-2 z-10" onClick={() => setTalk(false)}><X /></Button>
      <Chat agent={p.brain} voice canSend={canOperate} className="flex-1 [&>div:first-child]:pr-12" suggestions={["Good morning. Give me my business briefing.", "What's happening in the organization?", "Which agents need my attention?", "Ask marketing to research three new opportunities."]} /></section></>}
    <PauseDialog open={stop} onOpenChange={setStop} />
  </div>;
}
const Banner = ({ tone, children }: { tone: "warn" | "bad"; children: ReactNode }) => <div role="status" className={cn("border-b px-4 py-2.5 lg:px-6", tone === "warn" ? "border-warn/25 bg-warn/8 text-warn" : "border-bad/25 bg-bad/8 text-bad")}>{children}</div>;

function PauseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [reason, setReason] = useState(""), [run, busy] = useAction(setPaused, () => onOpenChange(false));
  return <Dialog open={open} onOpenChange={onOpenChange} title="Pause all agents?" description="Running work stops within a few seconds, conversations end, and nothing new starts until an admin resumes."><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ paused: true, reason }); }}><Field label="Reason (optional)"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field><div className="flex justify-end gap-2"><Button onClick={() => onOpenChange(false)}>Keep running</Button><Button type="submit" variant="danger" disabled={busy}><OctagonPause />Pause all agents</Button></div></form></Dialog>;
}
function OrgMenu({ org, orgs, slim }: ShellProps) {
  const [sw] = useAction(switchOrganization, () => window.location.assign("/")), router = useRouter();
  return <Menu><MenuTrigger aria-label={org.name} title={slim ? org.name : undefined} className="flex h-14 items-center gap-2.5 overflow-hidden border-b px-3.5 text-left hover:bg-hover"><Logo /><span className={cn("min-w-0 flex-1 truncate font-semibold", slim && "lg:hidden")}>{org.name}</span><ChevronsUpDown className={cn("size-4 text-faint", slim && "lg:hidden")} /></MenuTrigger>
    <MenuContent align="start" className="w-56">{orgs.map((o) => <MenuItem key={o.id} onSelect={() => o.id !== org.id && sw(o.id)}><span className="flex-1 truncate">{o.name}</span>{o.id === org.id && <Check />}</MenuItem>)}<MenuItem onSelect={() => router.push("/onboarding?new=1")}><Plus />New organization</MenuItem></MenuContent></Menu>;
}
function Notes({ notes }: { notes: Note[] }) {
  const unread = notes.filter((n) => !n.read_at), [read] = useAction(markNotificationsRead), router = useRouter();
  return <Menu onOpenChange={(o) => { if (!o && unread.length) read(unread.map((n) => n.id)); }}><MenuTrigger asChild><Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${unread.length} unread`}><Bell />{unread.length > 0 && <i className="absolute top-1.5 right-1.5 size-2 rounded-full bg-accent" />}</Button></MenuTrigger>
    <MenuContent className="max-h-[70vh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto">{notes.length ? notes.map((n) => <MenuItem key={n.id} className="items-start gap-3 py-2.5" onSelect={() => n.link && router.push(n.link)}><i className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read_at ? "bg-line-strong" : n.level === "error" ? "bg-bad" : n.level === "warning" ? "bg-warn" : "bg-accent")} /><span className="min-w-0 flex-1"><span className="block font-medium">{n.title}</span>{n.body && <span className="line-clamp-2 text-[13px] text-muted">{n.body}</span>}</span><Ago at={n.created_at} className="text-xs" /></MenuItem>) : <p className="px-3 py-6 text-center text-muted">Nothing new</p>}</MenuContent></Menu>;
}

/** Keeps the page current: database changes trigger a refresh, with a slow poll in case the realtime connection drops. */
function useLive(orgId: string) {
  const router = useRouter(), t = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const hit = () => { if (document.hidden) return; clearTimeout(t.current); t.current = setTimeout(() => router.refresh(), 500); };
    const close = subscribe(`org:${orgId}`, (ch) => {
      for (const table of ["tasks", "agents", "approvals", "activity_logs", "notifications", "briefing_reports"]) ch = ch.on("postgres_changes", { event: "*", schema: "command_center", table, filter: `organization_id=eq.${orgId}` }, hit);
      return ch.on("postgres_changes", { event: "UPDATE", schema: "command_center", table: "organizations", filter: `id=eq.${orgId}` }, hit);
    });
    const poll = setInterval(hit, 20_000); document.addEventListener("visibilitychange", hit);
    return () => { clearInterval(poll); clearTimeout(t.current); document.removeEventListener("visibilitychange", hit); close(); };
  }, [orgId, router]);
}
