"use client";
import { ExternalLink, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { linkApp, linkTelegram, listApps, removeApp, searchApps, unlinkTelegram } from "@/app/actions/integrations";
import { Badge, Button, Input } from "./ui/core";
import { Dialog } from "./ui/overlay";
import { useAction } from "./use-action";

export function TelegramLink({ linked }: { linked: { name: string } | null }) {
  const [url, setUrl] = useState(""), [start, starting] = useAction(linkTelegram, (u) => setUrl(u as string)), [stop, stopping] = useAction(unlinkTelegram);
  if (linked) return <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px]"><Badge tone="good">Linked</Badge>You are {linked.name} on Telegram.<Button size="sm" variant="ghost" disabled={stopping} onClick={() => stop(null)}>Unlink</Button></p>;
  return <div className="mt-3 rounded-md border border-accent/40 p-3 text-[13px]"><p>{url ? "Open Telegram, then press Start. The link works once, for 15 minutes." : "One more step: tell the bot which Telegram account is yours. It ignores everyone else."}</p>
    {url ? <Button asChild size="sm" variant="primary" className="mt-2"><a href={url} target="_blank" rel="noreferrer">Open Telegram<ExternalLink /></a></Button> : <Button size="sm" variant="primary" className="mt-2" disabled={starting} onClick={() => start(null)}>Link my Telegram</Button>}</div>;
}

type App = { id: string; app: string; status: string };
const POPULAR: [string, string][] = [["outlook", "Outlook"], ["microsoft_teams", "Microsoft Teams"], ["one_drive", "OneDrive"], ["notion", "Notion"], ["hubspot", "HubSpot"], ["googledrive", "Google Drive"]];
const title = (app: string) => POPULAR.find(([a]) => a === app)?.[1] ?? app.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase());
const STATUS: Record<string, ["good" | "warn" | "bad", string]> = { ACTIVE: ["good", "Signed in"], INITIATED: ["warn", "Not finished"], INITIALIZING: ["warn", "Not finished"], EXPIRED: ["bad", "Sign in again"], FAILED: ["bad", "Failed"], INACTIVE: ["warn", "Off"], REVOKED: ["bad", "Sign in again"] };

export function ConnectedApps() {
  const [open, setOpen] = useState(false), [apps, setApps] = useState<App[] | null>(null), [problem, setProblem] = useState(""), [text, setText] = useState(""), [found, setFound] = useState<{ app: string; name: string; easy: boolean }[] | null>(null);
  const load = useCallback(() => listApps(null).then((r) => { if (r.ok) { setApps(r.data as App[]); setProblem(""); } else { setApps([]); setProblem(r.error); } }), []);
  useEffect(() => { void load(); }, [load]);
  const [link, linking] = useAction(linkApp, (u) => { location.assign(u as string); }), [remove, removing] = useAction(removeApp, () => void load()), [search, searching] = useAction(searchApps, (r) => setFound(r as typeof found));
  const active = apps?.filter((a) => a.status === "ACTIVE") ?? [], options = found ?? POPULAR.map(([app, name]) => ({ app, name, easy: true }));
  return <div className="mt-3 text-[13px]">
    <p>{apps === null ? "Checking your apps…" : problem ? <span className="text-bad">{problem}</span> : active.length ? `Signed in to ${active.map((a) => title(a.app)).join(", ")}.` : "No apps signed in yet."}</p>
    <Button size="sm" variant={active.length ? "secondary" : "primary"} className="mt-2" onClick={() => setOpen(true)}>{active.length ? "Manage apps" : "Sign in to Outlook or another app"}</Button>
    <Dialog open={open} onOpenChange={setOpen} title="Your apps" description="You sign in on the app's own page. Your password never reaches this app." wide>
      {apps && apps.length > 0 && <ul className="mb-5 divide-y rounded-md border">{apps.map((a) => { const [tone, label] = STATUS[a.status] ?? ["warn", a.status]; return <li key={a.id} className="flex items-center gap-3 px-3 py-2"><span className="flex-1">{title(a.app)}</span><Badge tone={tone}>{label}</Badge>{a.status !== "ACTIVE" && <Button size="sm" disabled={linking} onClick={() => link(a.app)}>Sign in</Button>}<Button size="iconSm" variant="ghost" aria-label={`Remove ${title(a.app)}`} disabled={removing} onClick={() => remove(a.id)}><Trash2 /></Button></li>; })}</ul>}
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim().length > 1) search(text); }}><Input aria-label="Find an app" placeholder="Find an app, for example Trello" value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) setFound(null); }} /><Button type="submit" disabled={searching}><Search />{searching ? "Searching…" : "Search"}</Button></form>
      {options.length ? <ul className="divide-y rounded-md border">{options.map((o) => <li key={o.app} className="flex items-center gap-3 px-3 py-2"><span className="flex-1">{o.name}{!o.easy && <span className="block text-[13px] text-faint">Needs a setup step in the Composio dashboard first</span>}</span><Button size="sm" disabled={linking} aria-label={`Sign in to ${o.name}`} onClick={() => link(o.app)}>Sign in</Button></li>)}</ul> : <p className="text-muted">No app found with that name.</p>}
      <p className="mt-4 text-[13px] text-muted">The Brain can use these apps straight away. Sending or changing something asks you first. To let other agents use them, edit the agent and turn on the connected apps tools.</p>
    </Dialog></div>;
}
