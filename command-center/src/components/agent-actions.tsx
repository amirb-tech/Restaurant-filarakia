"use client";
import { Ban, Copy, MoreHorizontal, Pause, Pencil, Play, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteAgent, duplicateAgent, setAgentStatus } from "@/app/actions/agents";
import { Button } from "./ui/core";
import { Confirm, Menu, MenuContent, MenuItem, MenuTrigger } from "./ui/overlay";
import { useAction } from "./use-action";
export function AgentActions({ agent: a, admin, operate, full }: { agent: { id: string; name: string; status: string; kind: string }; admin: boolean; operate: boolean; full?: boolean }) {
  const router = useRouter(), [ask, setAsk] = useState(false), [status, busy] = useAction(setAgentStatus), [copy] = useAction(duplicateAgent, (id) => router.push(`/agents/${id}`)), [del, deleting] = useAction(deleteAgent, () => { setAsk(false); if (full) router.push("/agents"); });
  if (!operate) return null;
  const pause = a.status === "active" ? <Button size={full ? "md" : "sm"} disabled={busy} onClick={() => status({ id: a.id, status: "paused" })}><Pause />Pause</Button> : admin ? <Button size={full ? "md" : "sm"} disabled={busy} onClick={() => status({ id: a.id, status: "active" })}><Play />{a.status === "paused" ? "Resume" : "Enable"}</Button> : null;
  return <div className="flex gap-1.5">{full && pause}{full && admin && <Button asChild><Link href={`/agents/${a.id}/edit`}><Pencil />Edit</Link></Button>}
    {(admin || !full) && <Menu><MenuTrigger asChild><Button variant={full ? "secondary" : "ghost"} size={full ? "icon" : "iconSm"} aria-label={`More actions for ${a.name}`}><MoreHorizontal /></Button></MenuTrigger><MenuContent>
      {!full && admin && <MenuItem onSelect={() => router.push(`/agents/${a.id}/edit`)}><Pencil />Edit</MenuItem>}
      {!full && (a.status === "active" ? <MenuItem onSelect={() => status({ id: a.id, status: "paused" })}><Pause />Pause</MenuItem> : admin && <MenuItem onSelect={() => status({ id: a.id, status: "active" })}><Play />{a.status === "paused" ? "Resume" : "Enable"}</MenuItem>)}
      {admin && a.status !== "disabled" && <MenuItem onSelect={() => status({ id: a.id, status: "disabled" })}><Ban />Disable</MenuItem>}
      {admin && a.kind === "worker" && <><MenuItem onSelect={() => copy(a.id)}><Copy />Duplicate</MenuItem><MenuItem danger onSelect={() => setAsk(true)}><Trash2 />Delete</MenuItem></>}</MenuContent></Menu>}
    <Confirm open={ask} onOpenChange={setAsk} title={`Delete ${a.name}?`} text="Its private memory, conversations and performance history are deleted. Finished tasks stay. People reporting to it move up to its manager, and its open tasks become unassigned." action="Delete agent" busy={deleting} onConfirm={() => del(a.id)} /></div>;
}
