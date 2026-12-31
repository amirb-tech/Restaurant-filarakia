"use client";
import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Input, Select } from "./ui/core";
/** Filters live in the address, so a filtered view can be shared or bookmarked. */
export function Filters({ search, selects = [] }: { search?: string; selects?: { name: string; label: string; options: [string, string][] }[] }) {
  const router = useRouter(), path = usePathname(), q = useSearchParams(), [text, setText] = useState(q.get("q") ?? ""), t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const go = (k: string, v: string) => { const n = new URLSearchParams(window.location.search); if (v) n.set(k, v); else n.delete(k); n.delete("page"); router.replace(`${path}?${n}`, { scroll: false }); };
  useEffect(() => () => clearTimeout(t.current), []);
  return <div className="mb-4 flex flex-wrap gap-2">{search && <div className="relative min-w-52 flex-1 sm:max-w-sm"><Search className="absolute top-2.5 left-3 size-4 text-faint" /><Input type="search" aria-label={search} placeholder={search} className="pl-9" value={text} onChange={(e) => { const v = e.target.value; setText(v); clearTimeout(t.current); t.current = setTimeout(() => go("q", v), 300); }} /></div>}
    {selects.map((s) => <Select key={s.name} aria-label={s.label} className="w-auto max-w-48" value={q.get(s.name) ?? ""} onChange={(e) => go(s.name, e.target.value)}><option value="">{s.label}</option>{s.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>)}</div>;
}
