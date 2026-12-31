"use client";
import { Pencil, RotateCcw, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { addDependency, addTaskNote, assignTask, cancelTask, removeDependency, retryTask } from "@/app/actions/tasks";
import type { AgentOption, Dept } from "@/lib/queries";
import type { Task, TaskStatus } from "@/lib/types";
import { StatusBadge } from "./bits";
import { AssignSelect, TaskForm } from "./task-form";
import { Button, Field, Panel, PanelHead, Select, Textarea } from "./ui/core";
import { Confirm, Dialog } from "./ui/overlay";
import { useAction } from "./use-action";

export function TaskActions({ task, agents, departments }: { task: Task; agents: AgentOption[]; departments: Dept[] }) {
  const [edit, setEdit] = useState(false), [assign, setAssign] = useState(false), [ask, setAsk] = useState(false), [cancel, a] = useAction(cancelTask, () => setAsk(false)), [retry, b] = useAction(retryTask);
  const open = !["completed", "failed", "cancelled"].includes(task.status);
  const editable = task.status === "pending" || task.status === "assigned";
  return <div className="flex flex-wrap gap-2">{editable && <><Button variant="good" onClick={() => setAssign(true)}><UserPlus />{task.assignee_agent_id ? "Reassign" : "Assign"}</Button><Button onClick={() => setEdit(true)}><Pencil />Edit</Button></>}
    {(task.status === "failed" || task.status === "cancelled") && <Button variant="primary" disabled={b} onClick={() => retry(task.id)}><RotateCcw />Try again</Button>}
    {open && <Button variant="danger" onClick={() => setAsk(true)}><X />Cancel task</Button>}
    <Dialog open={assign} onOpenChange={setAssign} title="Assign this task" description="Work starts within about a minute, unless the task waits for another one or the agent is paused."><AssignForm task={task} agents={agents} departments={departments} done={() => setAssign(false)} /></Dialog>
    <Dialog open={edit} onOpenChange={setEdit} title="Edit task" wide><TaskForm task={task} agents={agents} departments={departments} done={() => setEdit(false)} /></Dialog>
    <Confirm open={ask} onOpenChange={setAsk} title="Cancel this task?" text="The agent stops within a few seconds, and work it handed to others for this task is cancelled too." action="Cancel task" busy={a} onConfirm={() => cancel(task.id)} /></div>;
}
function AssignForm({ task, agents, departments, done }: { task: Task; agents: AgentOption[]; departments: Dept[]; done: () => void }) {
  const [to, setTo] = useState(task.assignee_agent_id ? `agent:${task.assignee_agent_id}` : "brain"), [run, busy] = useAction(assignTask, done);
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ id: task.id, assign: to }); }}><Field label="Assign to"><AssignSelect none={false} agents={agents} departments={departments} value={to} onChange={setTo} /></Field>
    <div className="flex justify-end gap-2"><Button onClick={done}>Cancel</Button><Button type="submit" variant="good" disabled={busy}>Assign</Button></div></form>;
}
export function NoteForm({ taskId }: { taskId: string }) {
  const [content, set] = useState(""), [run, busy] = useAction(addTaskNote, () => set(""));
  return <form className="space-y-2 border-t p-4 first:border-0" onSubmit={(e) => { e.preventDefault(); run({ task_id: taskId, content }); }}><Textarea aria-label="Note" className="min-h-16" value={content} onChange={(e) => set(e.target.value)} maxLength={5000} placeholder="Add context for the agent" /><div className="flex justify-end"><Button type="submit" size="sm" disabled={busy || !content.trim()}>Add note</Button></div></form>;
}
export function Dependencies({ taskId, deps, others, editable }: { taskId: string; deps: { id: string; dep_id: string; title: string; status: TaskStatus; kind: string }[]; others: { id: string; title: string }[]; editable: boolean }) {
  const [add, a] = useAction(addDependency), [remove, b] = useAction(removeDependency);
  if (!deps.length && !(editable && others.length)) return null;
  return <Panel><PanelHead title="Waits for" />{deps.length > 0 && <ul className="divide-y">{deps.map((d) => <li key={d.id} className="flex items-center gap-2 px-4 py-2.5"><Link href={`/tasks/${d.dep_id}`} className="min-w-0 flex-1 truncate hover:text-accent">{d.title}</Link><StatusBadge status={d.status} />{editable && d.kind === "blocks" && <Button variant="ghost" size="iconSm" aria-label={`Remove dependency on ${d.title}`} disabled={b} onClick={() => remove(d.id)}><X /></Button>}</li>)}</ul>}
    {editable && others.length > 0 && <div className="border-t p-3 first-of-type:border-0"><Select aria-label="Add dependency" value="" disabled={a} onChange={(e) => e.target.value && add({ task_id: taskId, depends_on_id: e.target.value })}><option value="">Add a task to wait for</option>{others.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</Select></div>}</Panel>;
}
