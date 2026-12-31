"use client";
import { AlertTriangle, CheckCircle2, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/cn";
import type { Issue } from "@/lib/engine/insights";
import { plural } from "@/lib/format";
import type { ApprovalRow } from "@/lib/queries";
import { ApprovalCard } from "./lists";
import { Button } from "./ui/core";
import { Dialog } from "./ui/overlay";

/** One large button on the home page; everything that is waiting for the CEO opens behind it. */
export function Attention({ issues, approvals, waiting, can }: { issues: Issue[]; approvals: ApprovalRow[]; waiting: number; can: boolean }) {
  const [open, setOpen] = useState(false), n = issues.length + waiting, bad = issues.some((i) => i.level === "error"), I = n ? AlertTriangle : CheckCircle2;
  const first = waiting ? `${plural(waiting, "approval")} waiting for you` : issues[0]?.title;
  return <><button onClick={() => setOpen(true)} className={cn("group flex h-14 min-w-0 shrink-0 items-center sm:flex-1 sm:shrink gap-3.5 rounded-lg border px-4 text-left transition-colors", !n ? "bg-surface hover:bg-hover" : bad ? "border-bad/45 bg-bad/10 hover:bg-bad/15" : "border-warn/45 bg-warn/10 hover:bg-warn/15")}>
    <I className={cn("size-6 shrink-0", !n ? "text-good" : bad ? "text-bad" : "text-warn")} /><span className="shrink-0 text-base font-semibold">Needs attention</span>
    {n > 0 && <span className={cn("flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-[15px] font-bold", bad ? "bg-bad text-[#2a0606]" : "bg-warn text-[#2b1c00]")}>{n}</span>}
    <span className="min-w-0 flex-1 truncate text-muted max-md:hidden">{n ? first : "Nothing is stuck, late or waiting for you."}</span><ChevronRight className="ml-auto size-5 shrink-0 text-faint group-hover:text-ink" /></button>
    <Dialog open={open} onOpenChange={setOpen} title="Needs attention" description={n ? undefined : "Nothing is stuck, late or waiting for you."} wide>{n > 0 && <div className="space-y-5">
      {approvals.length > 0 && <div className="space-y-3">{approvals.map((a) => <ApprovalCard key={a.id} a={a} can={can} />)}{waiting > approvals.length && <Button asChild variant="ghost"><Link href="/approvals">See all {waiting}</Link></Button>}</div>}
      {issues.length > 0 && <ul className="divide-y overflow-hidden rounded-lg border">{issues.map((i) => <li key={i.key}><Link href={i.link} className="flex items-center gap-4 px-4 py-4 hover:bg-hover"><AlertTriangle className={cn("size-5 shrink-0 self-start", i.level === "error" ? "text-bad" : "text-warn")} /><span className="min-w-0 flex-1"><span className="block text-base font-medium break-words">{i.title}</span><span className="mt-0.5 line-clamp-4 break-words text-muted">{i.detail}</span></span><ChevronRight className="size-5 shrink-0 text-faint" /></Link></li>)}</ul>}
    </div>}</Dialog></>;
}
