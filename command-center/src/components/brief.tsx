"use client";
import { Sunrise, Volume2, VolumeX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { generateBriefing, saveBriefingSchedule } from "@/app/actions/knowledge";
import { speak, useCanSpeak } from "./speech";
import { Button, Field, Input } from "./ui/core";
import { Dialog, Switch } from "./ui/overlay";
import { useAction } from "./use-action";
export function Generate({ primary }: { primary?: boolean }) { const router = useRouter(), [run, busy] = useAction(generateBriefing, () => router.push("/brief")); return <Button variant={primary ? "primary" : "secondary"} disabled={busy} onClick={() => run(null)}><Sunrise />{busy ? "Preparing the brief…" : "Prepare a brief now"}</Button>; }
export function ReadAloud({ text }: { text: string }) {
  const ok = useCanSpeak(), [on, set] = useState(false);
  useEffect(() => { if (!on) return; const t = setInterval(() => { if (!speechSynthesis.speaking && !speechSynthesis.pending) set(false); }, 500); return () => { clearInterval(t); speechSynthesis.cancel(); }; }, [on]);
  return ok ? <Button onClick={() => { if (on) set(false); else { speak(text); set(true); } }}>{on ? <VolumeX /> : <Volume2 />}{on ? "Stop reading" : "Read aloud"}</Button> : null;
}
type Deliver = { channel: "email" | "slack" | "whatsapp" | "telegram"; to?: string };
const D = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], CH = [["email", "Email", "google", "Connect Google first", "name@company.com"], ["slack", "Slack", "slack", "Connect Slack first", "#channel (default channel if empty)"], ["whatsapp", "WhatsApp", "whatsapp", "Connect WhatsApp first", "+30 690 000 0000"], ["telegram", "Telegram", "telegram", "Connect Telegram first", ""]] as const;
export function Schedule({ value, connected, zones }: { value: { enabled: boolean; time: string; days: number[]; timezone: string; deliver: Deliver[] }; connected: string[]; zones: string[] }) {
  const [open, setOpen] = useState(false), [v, set] = useState(value), [run, busy] = useAction(saveBriefingSchedule, () => setOpen(false));
  const all = [1, 2, 3, 4, 5, 6, 0], days = v.days.length ? v.days : all, chan = (c: Deliver["channel"], d?: Deliver) => set({ ...v, deliver: [...v.deliver.filter((x) => x.channel !== c), ...(d ? [d] : [])] });
  return <><Button variant="ghost" onClick={() => { set(value); setOpen(true); }}>Schedule</Button><Dialog open={open} onOpenChange={setOpen} title="Morning brief schedule" wide><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run({ ...v, days: days.length === 7 ? [] : days }); }}>
    <Switch label="Prepare it automatically" hint="It always appears here and in your notifications." checked={v.enabled} onCheckedChange={(enabled) => set({ ...v, enabled })} />
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Time"><Input type="time" required value={v.time} onChange={(e) => set({ ...v, time: e.target.value })} /></Field><Field label="Time zone"><Input required list="zones" value={v.timezone} onChange={(e) => set({ ...v, timezone: e.target.value })} /></Field><datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist></div>
    <fieldset><legend className="mb-2 text-[13px] font-medium text-muted">Days</legend><div className="flex flex-wrap gap-1.5">{all.map((d) => { const on = days.includes(d); return <Button key={d} size="sm" aria-pressed={on} className={on ? "border-accent text-accent" : "text-muted"} onClick={() => { const n = on ? days.filter((x) => x !== d) : [...days, d]; if (n.length) set({ ...v, days: n }); }}>{D[d]}</Button>; })}</div></fieldset>
    <fieldset className="space-y-3"><legend className="mb-2 font-semibold">Also send to</legend>{CH.map(([c, l, need, missing, ph]) => { const cur = v.deliver.find((x) => x.channel === c), ok = connected.includes(need); return <div key={c} className="space-y-2"><Switch label={l} hint={ok ? undefined : missing} disabled={!ok && !cur} checked={Boolean(cur)} onCheckedChange={(on) => chan(c, on ? { channel: c, to: "" } : undefined)} />{cur && c !== "telegram" && <Input aria-label={`${l} recipient`} placeholder={ph} required={c !== "slack"} type={c === "email" ? "email" : "text"} value={cur.to ?? ""} onChange={(e) => chan(c, { channel: c, to: e.target.value })} />}</div>; })}</fieldset>
    <div className="flex justify-end gap-2"><Button onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>Save schedule</Button></div></form></Dialog></>;
}
