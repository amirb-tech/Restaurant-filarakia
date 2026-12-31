"use client";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { Input } from "./ui/core";
const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
export function DateRange({ from, to }: { from: string; to: string }) {
  const router = useRouter(), path = usePathname(), go = (f: string, t: string) => { if (f && t && f <= t) router.replace(`${path}?from=${f}&to=${t}`, { scroll: false }); };
  return <div className="flex flex-wrap items-center gap-2">{[7, 30, 90].map((n) => <button key={n} onClick={() => go(day(n - 1), day(0))} className={cn("h-9 rounded-md border px-3 text-muted hover:text-ink", from === day(n - 1) && to === day(0) && "border-accent text-accent")}>{n} days</button>)}
    <Input type="date" aria-label="From" className="w-36" value={from} max={to} onChange={(e) => go(e.target.value, to)} /><span className="text-faint">to</span><Input type="date" aria-label="To" className="w-36" value={to} min={from} max={day(0)} onChange={(e) => go(from, e.target.value)} /></div>;
}
