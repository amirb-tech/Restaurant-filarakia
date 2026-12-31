"use client";
import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LIVE_LABEL } from "@/lib/types";
import { Live } from "./bits";
import { Office, type OfficeData } from "./office-engine";
import { Button, Panel } from "./ui/core";

const KEY = "office-still", prefersStill = () => localStorage.getItem(KEY) === "1" || (localStorage.getItem(KEY) === null && matchMedia("(prefers-reduced-motion: reduce)").matches);
const watchers = new Set<() => void>(), watchStill = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };

export function OfficePanel(p: OfficeData) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null), office = useRef<Office>(null), latest = useRef(p), router = useRouter();
  const [hover, setHover] = useState<string | null>(null), moving = useSyncExternalStore(watchStill, () => !prefersStill(), () => true);
  const agent = p.agents.find((a) => a.id === hover), n = (s: string) => p.agents.filter((a) => a.state === s).length, resting = n("idle"), waiting = n("waiting_approval");

  useEffect(() => { latest.current = p; office.current?.update(p); }, [p]);
  useEffect(() => {
    let shown: string | null = null; const el = box.current!;
    const o = new Office(canvas.current!, latest.current, (id, x, y) => {
      if (id !== shown) { shown = id; setHover(id); }
      if (id && tip.current) { const half = tip.current.offsetWidth / 2, left = Math.min(el.clientWidth - half - 6, Math.max(half + 6, x)), above = y - tip.current.offsetHeight; tip.current.style.transform = `translate(${left - half}px, ${above > 0 ? above : y + 100}px)`; }
    });
    office.current = o; o.moving = !prefersStill(); o.resize(el.clientWidth);
    const size = new ResizeObserver(() => o.resize(el.clientWidth)), seen = new IntersectionObserver(([e]) => (e.isIntersecting ? o.play() : o.stop())); size.observe(el); seen.observe(el);
    return () => { size.disconnect(); seen.disconnect(); o.stop(); office.current = null; };
  }, []);
  useEffect(() => { if (office.current && office.current.moving !== moving) office.current.setMoving(moving); }, [moving]);
  const toggle = () => { localStorage.setItem(KEY, moving ? "1" : "0"); watchers.forEach((f) => f()); };
  const at = (e: React.PointerEvent | React.MouseEvent) => { const r = canvas.current!.getBoundingClientRect(); office.current?.point({ x: e.clientX - r.left, y: e.clientY - r.top }); };

  return <Panel className="overflow-hidden"><div className="flex min-h-12 items-center gap-x-5 gap-y-1 border-b px-4 py-2"><h2 className="font-semibold">Office</h2>
    <p className="text-[13px] text-muted">{p.paused ? "Everyone is paused" : <><span className={n("working") ? "text-accent" : ""}>{n("working")} working</span>, {waiting > 0 && <><span className="text-warn">{waiting} waiting for you</span>, </>}{resting} free</>}</p>
    <Button variant="ghost" size="sm" className="ml-auto" aria-label={moving ? "Stop animation" : "Play animation"} onClick={toggle}>{moving ? <Pause /> : <Play />}<span className="max-sm:hidden">{moving ? "Stop animation" : "Play animation"}</span></Button></div>
    <div ref={box} className="relative" onPointerLeave={() => office.current?.point(null)}>
      <canvas ref={canvas} aria-hidden className="block min-h-80 w-full bg-[#24211f]" onPointerMove={(e) => { if (e.pointerType === "mouse") at(e); }} onClick={(e) => { at(e); const id = office.current?.hit(); if (id) router.push(`/agents/${id}`); }} />
      <ul className="sr-only">{p.agents.map((a) => <li key={a.id}><Link href={`/agents/${a.id}`} onFocus={() => { if (office.current) { office.current.focus = a.id; office.current.play(); } }} onBlur={() => { if (office.current) { office.current.focus = null; office.current.play(); } }}>{a.name}, {a.job}: {LIVE_LABEL[a.state]}{a.task ? `, ${a.task}` : ""}</Link></li>)}</ul>
      <div ref={tip} aria-hidden className={`pointer-events-none absolute top-0 left-0 z-10 max-w-64 rounded-md border border-line-strong bg-raised px-3 py-2 shadow-xl shadow-black/50 ${agent ? "" : "invisible"}`}>{agent && <><p className="font-medium">{agent.name}</p><p className="truncate text-[13px] text-muted">{agent.job}</p><Live state={agent.state} task={agent.task} className="mt-1 max-w-full" /></>}</div>
    </div>
    <p className="border-t px-4 py-2 text-xs text-faint">A lit screen means an agent is working on a task right now. Agents without a task take a break. Click someone to open their page.</p></Panel>;
}
