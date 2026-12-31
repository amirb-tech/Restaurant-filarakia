"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createTask, updateTask } from "@/app/actions/tasks";
import type { AgentOption, Dept } from "@/lib/queries";
import type { Task } from "@/lib/types";
import { Button, Field, Input, Select, Textarea } from "./ui/core";
import { Dialog, Switch } from "./ui/overlay";
import { useAction } from "./use-action";

export function AssignSelect({ agents, departments, value, onChange, none = true }: { agents: AgentOption[]; departments: Dept[]; value: string; onChange: (v: string) => void; none?: boolean }) {
  return <Select value={value} onChange={(e) => onChange(e.target.value)}><option value="brain">The Brain decides</option>
    {departments.length > 0 && <optgroup label="Department">{departments.map((d) => <option key={d.id} value={`department:${d.id}`}>{d.name}</option>)}</optgroup>}
    <optgroup label="Agent">{agents.filter((a) => a.status !== "disabled").map((a) => <option key={a.id} value={`agent:${a.id}`}>{a.name}{a.job_title && `, ${a.job_title}`}{a.status === "paused" ? " (paused)" : ""}</option>)}</optgroup>
    {none && <option value="none">Leave unassigned</option>}</Select>;
}
const local = (d: Date | null) => (d ? new Date(new Date(d).getTime() - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
export function NewTask({ agents, departments, open: others = [], assign, label = "New task", variant = "good", className }: { agents: AgentOption[]; departments: Dept[]; open?: { id: string; title: string }[]; assign?: string; label?: string; variant?: "good" | "secondary"; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><Button variant={variant} className={className} onClick={() => setOpen(true)}><Plus />{label}</Button><Dialog open={open} onOpenChange={setOpen} title="New task" wide><TaskForm agents={agents} departments={departments} others={others} assign={assign} done={() => setOpen(false)} /></Dialog></>;
}
export function TaskForm({ agents, departments, others = [], task, assign: preset, done }: { agents: AgentOption[]; departments: Dept[]; others?: { id: string; title: string }[]; task?: Task; assign?: string; done: () => void }) {
  const router = useRouter(), [requestId] = useState(() => crypto.randomUUID());
  const [v, set] = useState({ title: task?.title ?? "", description: task?.description ?? "", priority: task?.priority ?? "normal", assign: task ? (task.assignee_agent_id ? `agent:${task.assignee_agent_id}` : task.routing === "manual" ? "none" : task.department_id ? `department:${task.department_id}` : "brain") : preset ?? "brain", deadline: local(task?.deadline ?? null), review_required: task?.review_required ?? false });
  const [deps, setDeps] = useState<string[]>([]);
  const [create, a] = useAction(createTask, (id) => { done(); router.push(`/tasks/${id}`); }), [update, b] = useAction(updateTask, done);
  const up = (p: Partial<typeof v>) => set({ ...v, ...p });
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const x = { ...v, deadline: v.deadline ? new Date(v.deadline).toISOString() : null }; if (task) update({ ...x, id: task.id }); else create({ ...x, depends_on: deps, request_id: requestId }); }}>
    <Field label="Title"><Input value={v.title} onChange={(e) => up({ title: e.target.value })} required maxLength={300} autoFocus /></Field>
    <Field label="Instructions" hint="What a good result looks like, and anything the agent needs to know."><Textarea rows={5} value={v.description} onChange={(e) => up({ description: e.target.value })} maxLength={20000} /></Field>
    <div className="grid gap-4 sm:grid-cols-3"><Field label="Assign to"><AssignSelect agents={agents} departments={departments} value={v.assign} onChange={(x) => up({ assign: x })} /></Field>
      <Field label="Priority"><Select value={v.priority} onChange={(e) => up({ priority: e.target.value as typeof v.priority })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></Select></Field>
      <Field label="Deadline"><Input type="datetime-local" value={v.deadline} onChange={(e) => up({ deadline: e.target.value })} /></Field></div>
    {!task && others.length > 0 && <Field label="Start after" hint="The task waits until everything selected is completed."><select multiple size={Math.min(4, others.length)} className="field" value={deps} onChange={(e) => setDeps([...e.target.selectedOptions].map((o) => o.value))}>{others.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></Field>}
    <Switch label="Review the result before it counts as done" checked={v.review_required} onCheckedChange={(x) => up({ review_required: x })} />
    <div className="flex justify-end gap-2"><Button onClick={done}>Cancel</Button><Button type="submit" variant="primary" disabled={a || b}>{task ? "Save" : "Create task"}</Button></div></form>;
}
