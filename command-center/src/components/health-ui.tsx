"use client";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { checkHealthNow } from "@/app/actions/knowledge";
import { updateAlert } from "@/app/actions/org";
import { Button, Input } from "./ui/core";
import { Switch } from "./ui/overlay";
import { useAction } from "./use-action";
export function CheckNow() { const [run, busy] = useAction(checkHealthNow); return <Button disabled={busy} onClick={() => run(null)}><RefreshCw className={busy ? "animate-spin" : ""} />{busy ? "Checking…" : "Check now"}</Button>; }
export function AlertRow({ rule, name, unit, now, can }: { rule: { id: string; threshold: number; enabled: boolean }; name: string; unit: string; now: number; can: boolean }) {
  const [t, set] = useState(String(rule.threshold)), [run, busy] = useAction(updateAlert), over = rule.enabled && rule.threshold > 0 && now >= rule.threshold;
  return <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"><div className="min-w-48 flex-1"><Switch label={name} hint={`Now ${Math.round(now * 100) / 100} ${unit}`} checked={rule.enabled} disabled={!can || busy} onCheckedChange={(enabled) => run({ id: rule.id, threshold: t, enabled })} />{over && <p className="text-[13px] text-bad">Over the threshold</p>}</div>
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); run({ id: rule.id, threshold: t, enabled: rule.enabled }); }}><span className="text-[13px] text-muted">Alert at</span><Input aria-label={`${name} threshold`} type="number" min={0} step="any" className="w-20" disabled={!can} value={t} onChange={(e) => set(e.target.value)} />{can && <Button type="submit" size="sm" disabled={busy || Number(t) === Number(rule.threshold)}>Save</Button>}</form></li>;
}
