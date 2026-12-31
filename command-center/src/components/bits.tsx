"use client";
import { AlertTriangle, CheckCircle2, Circle, CircleDashed, Clock, Loader2, PauseCircle, XCircle, Ban, BrainCircuit } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { LIVE_LABEL, TASK_STATUS_LABEL, type LiveState, type TaskStatus } from "@/lib/types";
import { Badge, type Tone } from "./ui/core";

const HUES = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef"];
export function Avatar({ name, url, size = 32, brain, className }: { name: string; url?: string | null; size?: number; brain?: boolean; className?: string }) {
  const c = HUES[[...name].reduce((a, x) => a + x.charCodeAt(0), 0) % HUES.length];
  if (url) return <img src={url} alt="" width={size} height={size} className={cn("shrink-0 rounded-md object-cover", className)} style={{ width: size, height: size }} />;
  return <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-md font-semibold", className)} style={{ width: size, height: size, fontSize: size * 0.38, background: brain ? "#0c2a31" : `color-mix(in oklab, ${c} 22%, #0f1114)`, color: brain ? "#22d3ee" : `color-mix(in oklab, ${c} 62%, white)` }}>
    {brain ? <BrainCircuit style={{ width: size * 0.55, height: size * 0.55 }} /> : name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>;
}
const LIVE: Record<LiveState, string> = { working: "bg-accent animate-live", waiting_approval: "bg-warn", idle: "bg-faint", paused: "bg-transparent border border-warn", disabled: "bg-transparent border border-faint" };
export const Live = ({ state, task, className }: { state: LiveState; task?: string | null; className?: string }) => <span className={cn("inline-flex min-w-0 items-center gap-2 text-[13px]", state === "working" ? "text-accent" : state === "waiting_approval" ? "text-warn" : "text-muted", className)}><i className={cn("size-2 shrink-0 rounded-full", LIVE[state])} /><span className="truncate">{state === "working" && task ? task : LIVE_LABEL[state]}</span></span>;
const ST: Record<TaskStatus, [Tone, typeof Circle]> = { pending: ["neutral", CircleDashed], assigned: ["neutral", Circle], running: ["accent", Loader2], waiting_approval: ["warn", PauseCircle], completed: ["good", CheckCircle2], failed: ["bad", XCircle], cancelled: ["neutral", Ban] };
export function StatusBadge({ status }: { status: TaskStatus }) { const [t, I] = ST[status]; return <Badge tone={t}><I className={cn("size-3.5", status === "running" && "animate-spin")} />{TASK_STATUS_LABEL[status]}</Badge>; }
export const PriorityMark = ({ p }: { p: string }) => (p === "normal" ? null : <span className={cn("text-xs font-medium capitalize", p === "urgent" ? "text-bad" : p === "high" ? "text-warn" : "text-faint")}>{p}</span>);
export const Health = ({ status }: { status: string }) => { const m = ({ healthy: ["good", CheckCircle2, "Healthy"], degraded: ["warn", AlertTriangle, "Degraded"], down: ["bad", XCircle, "Down"], not_configured: ["neutral", CircleDashed, "Not connected"], unknown: ["neutral", Clock, "Not checked yet"] } as Record<string, [Tone, typeof Circle, string]>)[status] ?? ["neutral", Circle, status]; const I = m[1]; return <Badge tone={m[0]}><I className="size-3.5" />{m[2]}</Badge>; };

/** Renders agent output. Raw HTML is not interpreted, and remote images are shown as links so nothing loads by itself. */
export const Md = ({ children, className }: { children: string; className?: string }) => <div className={cn("prose-md", className)}><Markdown remarkPlugins={[remarkGfm]} components={{ a: ({ node: _n, ...p }) => <a {...p} target="_blank" rel="noreferrer noopener" />, img: ({ src, alt }) => <a href={String(src)} target="_blank" rel="noreferrer noopener">{alt || "image"}</a> }}>{children}</Markdown></div>;

let now = 0; const subs = new Set<() => void>(); let timer: ReturnType<typeof setInterval> | undefined;
const sub = (f: () => void) => { subs.add(f); if (!timer) { now = Date.now(); timer = setInterval(() => { now = Date.now(); subs.forEach((x) => x()); }, 15_000); } return () => { subs.delete(f); if (!subs.size) { clearInterval(timer); timer = undefined; } }; };
/** Relative time in the reader's browser; the exact time is in the tooltip. Empty during server rendering to avoid a mismatch. */
export function Ago({ at, className }: { at: Date | string; className?: string }) {
  const t = useSyncExternalStore(sub, () => (now ||= Date.now()), () => 0), d = new Date(at), s = Math.round((t - d.getTime()) / 1000), a = Math.abs(s);
  const n = a < 45 ? "now" : a < 3600 ? `${Math.max(1, Math.round(a / 60))}m` : a < 86400 ? `${Math.round(a / 3600)}h` : `${Math.round(a / 86400)}d`;
  return <time dateTime={d.toISOString()} title={t ? d.toLocaleString() : undefined} className={cn("whitespace-nowrap text-faint", className)}>{t ? (n === "now" ? "just now" : s < 0 ? `in ${n}` : `${n} ago`) : ""}</time>;
}
export function DateTime({ at, className }: { at: Date | string; className?: string }) { const t = useSyncExternalStore(sub, () => 1, () => 0); return <time dateTime={new Date(at).toISOString()} className={className}>{t ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : ""}</time>; }
