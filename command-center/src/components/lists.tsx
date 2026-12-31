"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { decideApproval } from "@/app/actions/tasks";
import { cn } from "@/lib/cn";
import type { ActivityRow, ApprovalRow, TaskRow } from "@/lib/queries";
import { toolLabel } from "@/lib/tools/catalog";
import { Ago, Avatar, Md, PriorityMark, StatusBadge } from "./bits";
import { Badge, Button, Input } from "./ui/core";
import { useAction } from "./use-action";

export function Feed({ rows, className }: { rows: ActivityRow[]; className?: string }) {
  return <ol className={cn("divide-y", className)}>{rows.map((r) => <li key={r.id} className="flex items-start gap-3 px-4 py-2.5">
    <Avatar name={r.agent ?? r.person ?? "System"} url={r.avatar_url} brain={r.agent_kind === "brain"} size={24} className="mt-px" />
    <p className="min-w-0 flex-1 break-words"><span className="font-medium">{r.agent ?? r.person ?? "System"}</span>{" "}<span className={r.level === "error" ? "text-bad" : r.level === "warning" ? "text-warn" : "text-muted"}>{r.task_id ? <Link href={`/tasks/${r.task_id}`} className="hover:text-ink">{r.message}</Link> : r.message}</span></p>
    <Ago at={r.created_at} className="mt-px text-xs" /></li>)}</ol>;
}
export function TaskList({ rows }: { rows: TaskRow[] }) {
  return <ul className="divide-y">{rows.map((t) => <li key={t.id}><Link href={`/tasks/${t.id}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-hover md:grid-cols-[minmax(0,1fr)_11rem_10rem_4.5rem]">
    <span className="min-w-0"><span className="flex items-center gap-2"><span className="truncate font-medium">{t.title}</span><PriorityMark p={t.priority} /></span>
      {(t.attention || t.error) && ["pending", "assigned", "failed"].includes(t.status) ? <span className={cn("mt-0.5 block truncate text-[13px]", t.status === "failed" ? "text-bad" : "text-warn")}>{t.error && t.status === "failed" ? t.error : t.attention}</span>
        : <span className="mt-0.5 block truncate text-[13px] text-faint">{[t.department, t.from_agent && `from ${t.from_agent}`].filter(Boolean).join(", ") || " "}</span>}</span>
    <span className="flex min-w-0 items-center gap-2 max-md:order-3 max-md:text-[13px]">{t.agent ? <><Avatar name={t.agent} url={t.avatar_url} brain={t.agent_kind === "brain"} size={22} /><span className="truncate text-muted">{t.agent}</span></> : <span className="text-faint">{t.routing === "brain" ? "The Brain is choosing" : "Unassigned"}</span>}</span>
    <span className="max-md:order-2"><StatusBadge status={t.status} /></span>
    <span className="text-right text-xs max-md:order-4">{t.deadline && !["completed", "cancelled", "failed"].includes(t.status) ? <Due at={t.deadline} /> : <Ago at={t.updated_at} />}</span></Link></li>)}</ul>;
}
const Due = ({ at }: { at: Date }) => <span className="text-muted">due <Ago at={at} className={new Date(at).getTime() < new Date().getTime() ? "text-bad" : "text-muted"} /></span>;

const Wrap = ({ closed, children }: { closed: boolean; children: ReactNode }) => (closed ? <details className="border-t px-4 py-2.5"><summary className="text-[13px] text-muted">Details</summary><div className="mt-2 space-y-3">{children}</div></details> : <div className="space-y-3 border-t px-4 py-3">{children}</div>);
export function ApprovalCard({ a, can }: { a: ApprovalRow; can: boolean }) {
  const [note, setNote] = useState(""), [run, busy] = useAction(decideApproval);
  const { result, ...rest } = a.payload as { result?: string };
  const fields = Object.entries(a.kind === "deliverable" ? {} : rest);
  return <article className="rounded-lg border bg-surface"><div className="flex items-start gap-3 p-4">
    <Avatar name={a.agent} url={a.avatar_url} size={32} /><div className="min-w-0 flex-1"><p className="font-medium break-words">{a.summary}</p>
      <p className="mt-0.5 text-[13px] text-muted"><Link href={`/agents/${a.agent_id}`} className="hover:text-ink">{a.agent}</Link>{a.task && <> for <Link href={`/tasks/${a.task_id}`} className="underline decoration-line-strong underline-offset-2 hover:text-ink">{a.task}</Link></>}, <Ago at={a.created_at} /></p></div>
    {a.status === "pending" ? <Badge tone="warn">{a.kind === "deliverable" ? "Review result" : toolLabel(a.tool_key)}</Badge> : <Badge tone={a.status === "approved" ? "good" : "neutral"} className="capitalize">{a.status}</Badge>}</div>
    <Wrap closed={a.status !== "pending"}>{a.reason && <p className="text-[13px] text-muted">{a.reason}</p>}
      {fields.length > 0 && <dl className="grid gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-[9rem_1fr]">{fields.map(([k, v]) => <div key={k} className="contents"><dt className="text-faint">{k.replace(/_/g, " ")}</dt><dd className="max-h-64 overflow-y-auto break-words whitespace-pre-wrap max-sm:mb-1.5">{typeof v === "string" ? v : JSON.stringify(v, null, 1)}</dd></div>)}</dl>}
      {result && <details open={a.status === "pending"}><summary className="mb-2 text-muted">Result</summary><Md className="max-h-96 overflow-y-auto">{result}</Md></details>}
      {a.status !== "pending" && <p className="text-[13px] text-muted">{a.decided_by ? <>{a.status === "approved" ? "Approved" : "Rejected"} by {a.decided_by}</> : "Closed automatically"}{a.decision_note && `: ${a.decision_note}`}</p>}
      {a.execution_result && <p className="line-clamp-3 text-[13px] text-faint">Outcome: {a.execution_result}</p>}</Wrap>
    {a.status === "pending" && can && <form className="flex flex-wrap gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); run({ id: a.id, approve: true, note }); }}>
      <Input aria-label="Note to the agent" className="min-w-40 flex-1" placeholder={a.kind === "deliverable" ? "What should change?" : "Note to the agent (optional)"} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      <Button disabled={busy} onClick={() => run({ id: a.id, approve: false, note })}>{a.kind === "deliverable" ? "Send back" : "Reject"}</Button><Button type="submit" variant="primary" disabled={busy}>{a.kind === "deliverable" ? "Accept" : "Approve"}</Button></form>}
  </article>;
}
