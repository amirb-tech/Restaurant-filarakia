"use client";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { deleteDepartment, saveDepartment } from "@/app/actions/agents";
import type { Dept } from "@/lib/queries";
import { Button, Field, Input, Textarea } from "./ui/core";
import { Confirm, Dialog } from "./ui/overlay";
import { useAction } from "./use-action";
const COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
export function DepartmentButton({ dept }: { dept?: Dept }) {
  const [open, setOpen] = useState(false), [ask, setAsk] = useState(false), [del, busy] = useAction(deleteDepartment, () => setAsk(false));
  return <>{dept ? <><Button variant="ghost" size="iconSm" aria-label={`Edit ${dept.name}`} onClick={() => setOpen(true)}><Pencil /></Button><Button variant="ghost" size="iconSm" aria-label={`Delete ${dept.name}`} onClick={() => setAsk(true)}><Trash2 /></Button></> : <Button variant="primary" onClick={() => setOpen(true)}><Plus />New department</Button>}
    <Dialog open={open} onOpenChange={setOpen} title={dept ? "Edit department" : "New department"}><Form dept={dept} done={() => setOpen(false)} /></Dialog>
    {dept && <Confirm open={ask} onOpenChange={setAsk} title={`Delete ${dept.name}?`} text="Its agents and tasks stay, without a department. The department's shared memory is deleted." action="Delete department" busy={busy} onConfirm={() => del(dept.id)} />}</>;
}
function Form({ dept, done }: { dept?: Dept; done: () => void }) {
  const [v, set] = useState({ name: dept?.name ?? "", description: dept?.description ?? "", color: dept?.color ?? COLORS[0] }), [run, busy] = useAction(saveDepartment, done);
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ ...v, id: dept?.id }); }}><Field label="Name"><Input required maxLength={80} autoFocus value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} /></Field><Field label="Description"><Textarea maxLength={500} value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} /></Field>
    <fieldset><legend className="mb-2 text-[13px] font-medium text-muted">Color</legend><div className="flex gap-2">{COLORS.map((c, i) => <button key={c} type="button" aria-label={`Color ${i + 1}`} aria-pressed={v.color === c} onClick={() => set({ ...v, color: c })} className="size-7 rounded-md ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-ink" style={{ background: c }} />)}</div></fieldset>
    <div className="flex justify-end gap-2"><Button onClick={done}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>Save</Button></div></form>;
}
