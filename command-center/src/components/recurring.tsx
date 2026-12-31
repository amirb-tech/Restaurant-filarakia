"use client";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { deleteRecurring, saveRecurring, toggleRecurring } from "@/app/actions/tasks";
import type { AgentOption, Dept } from "@/lib/queries";
import { Ago } from "./bits";
import { AssignSelect } from "./task-form";
import { Button, Field, Input, Panel, PanelHead, Select, Textarea } from "./ui/core";
import { Confirm, Dialog, Switch } from "./ui/overlay";
import { useAction } from "./use-action";

interface Job { id: string; name: string; cron: string; timezone: string; enabled: boolean; next_run_at: Date | null; last_run_at: Date | null; last_status: string | null; last_error: string | null; target: string }
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function describe(cron: string) {
  const [m, h, dom, mon, dow] = cron.split(" ");
  if (!/^\d+$/.test(m) || !/^\d+$/.test(h) || mon !== "*") return cron;
  const t = `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
  if (dom === "*" && dow === "*") return `Every day at ${t}`;
  if (dom === "*" && dow === "1-5") return `Weekdays at ${t}`;
  if (dom === "*" && /^[0-6]$/.test(dow)) return `Every ${DAYS[+dow]} at ${t}`;
  if (dow === "*" && /^\d+$/.test(dom)) return `Day ${dom} of every month at ${t}`;
  return cron;
}
export function Recurring({ jobs, agents, departments, can, timezone }: { jobs: Job[]; agents: AgentOption[]; departments: Dept[]; can: boolean; timezone: string }) {
  const [open, setOpen] = useState(false), [del, setDel] = useState<Job | null>(null), [toggle] = useAction(toggleRecurring), [remove, busy] = useAction(deleteRecurring, () => setDel(null));
  return <Panel className="mt-8"><PanelHead title="Recurring work" note={`Times are in ${timezone}`} action={can && <Button size="sm" onClick={() => setOpen(true)}><Plus />Add schedule</Button>} />
    {jobs.length ? <ul className="divide-y">{jobs.map((j) => <li key={j.id} className="flex items-center gap-4 px-4 py-3"><div className="min-w-0 flex-1"><Switch label={j.name} hint={`${describe(j.cron)}. ${j.target}.`} checked={j.enabled} disabled={!can} onCheckedChange={(enabled) => toggle({ id: j.id, enabled })} />
      <p className="mt-1 text-xs text-faint">{j.enabled && j.next_run_at && <>Next <Ago at={j.next_run_at} />. </>}{j.last_run_at && <>Last run <Ago at={j.last_run_at} />{j.last_status === "failed" && <span className="text-bad"> failed: {j.last_error}</span>}</>}</p></div>{can && <Button variant="ghost" size="iconSm" aria-label={`Delete ${j.name}`} onClick={() => setDel(j)}><Trash2 /></Button>}</li>)}</ul> : <p className="px-4 py-5 text-muted">Nothing is scheduled. Use this for work that repeats, such as a weekly report.</p>}
    <Dialog open={open} onOpenChange={setOpen} title="Add recurring work" wide><Form agents={agents} departments={departments} done={() => setOpen(false)} /></Dialog>
    <Confirm open={Boolean(del)} onOpenChange={(o) => !o && setDel(null)} title={`Delete "${del?.name}"?`} text="Tasks it already created stay." action="Delete schedule" busy={busy} onConfirm={() => del && remove(del.id)} /></Panel>;
}
function Form({ agents, departments, done }: { agents: AgentOption[]; departments: Dept[]; done: () => void }) {
  const [v, set] = useState({ title: "", description: "", assign: "brain", review_required: false }), [when, setWhen] = useState("1-5"), [time, setTime] = useState("09:00"), [custom, setCustom] = useState("0 9 * * 1"), [run, busy] = useAction(saveRecurring, done);
  const [h, m] = time.split(":").map(Number), cron = when === "custom" ? custom : when === "month" ? `${m} ${h} 1 * *` : `${m} ${h} * * ${when}`;
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ ...v, cron }); }}>
    <Field label="Title"><Input required maxLength={300} value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} /></Field><Field label="Instructions"><Textarea rows={4} value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} /></Field>
    <div className="grid gap-4 sm:grid-cols-3"><Field label="Assign to"><AssignSelect none={false} agents={agents} departments={departments} value={v.assign} onChange={(assign) => set({ ...v, assign })} /></Field>
      <Field label="Repeat"><Select value={when} onChange={(e) => setWhen(e.target.value)}><option value="*">Every day</option><option value="1-5">Weekdays</option>{DAYS.map((d, i) => <option key={d} value={i}>Every {d}</option>)}<option value="month">First of the month</option><option value="custom">Cron expression</option></Select></Field>
      {when === "custom" ? <Field label="Cron" hint="minute hour day month weekday"><Input className="font-mono" value={custom} onChange={(e) => setCustom(e.target.value)} /></Field> : <Field label="Time"><Input type="time" required value={time} onChange={(e) => setTime(e.target.value)} /></Field>}</div>
    <Switch label="Review the result before it counts as done" checked={v.review_required} onCheckedChange={(x) => set({ ...v, review_required: x })} />
    <div className="flex justify-end gap-2"><Button onClick={done}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>Add schedule</Button></div></form>;
}
