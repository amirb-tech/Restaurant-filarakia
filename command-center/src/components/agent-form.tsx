"use client";
import { Check, ImageUp, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { saveAgent, uploadAvatar } from "@/app/actions/agents";
import type { AgentInput } from "@/app/actions/agents";
import { AVATARS } from "@/lib/avatars";
import { cn } from "@/lib/cn";
import type { AgentOption, Dept } from "@/lib/queries";
import { GRANTABLE, type ToolMeta } from "@/lib/tools/catalog";
import { AUTONOMY, PROVIDERS, type Provider } from "@/lib/types";
import { Avatar } from "./bits";
import { Badge, Button, Field, Input, Panel, Select, Textarea } from "./ui/core";
import { Switch, useToast } from "./ui/overlay";
import { useAction } from "./use-action";

export type FormValue = AgentInput & { tools: { tool_key: string; mode: "auto" | "approval" }[] };
export interface ModelOption { id: string; label: string; note: string }
const STEPS = ["Identity", "Character", "Role", "Autonomy and tools", "Model and memory", "Limits"] as const;
export function AgentForm({ initial, brain, agents, departments, models, custom, connected }: { initial: FormValue; brain?: boolean; agents: AgentOption[]; departments: Dept[]; models: { anthropic: ModelOption[]; xai: ModelOption[] }; custom: ToolMeta[]; connected: string[] }) {
  const [v, set] = useState(initial), [step, setStep] = useState(0), [seen, setSeen] = useState(initial.id ? STEPS.length : 0), router = useRouter(), toast = useToast();
  const [save, saving] = useAction(saveAgent, (id) => router.push(`/agents/${id}`)), [uploading, setUploading] = useState(false);
  const up = (p: Partial<FormValue>) => set((x) => ({ ...x, ...p }));
  const go = (n: number) => { if (n > 0 && !v.name.trim()) return toast("Give the agent a name first", true); setStep(n); setSeen((s) => Math.max(s, n)); };
  async function upload(file?: File) {
    if (!file) return; const f = new FormData(); f.set("file", file); setUploading(true);
    const r = await uploadAvatar(f).catch(() => ({ ok: false as const, error: "The upload did not finish. Try again." })); setUploading(false);
    if (r.ok) up({ avatar_url: r.data }); else toast(r.error, true);
  }
  const tools = [...GRANTABLE, ...custom], grant = (key: string, mode: "" | "auto" | "approval") => up({ tools: [...v.tools.filter((t) => t.tool_key !== key), ...(mode ? [{ tool_key: key, mode }] : [])] });
  return <form className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]" onSubmit={(e) => { e.preventDefault(); if (initial.id || step === STEPS.length - 1) save(v); else go(step + 1); }}>
    <ol className="flex gap-1 overflow-x-auto lg:flex-col">{STEPS.map((l, i) => <li key={l} className="shrink-0"><button type="button" onClick={() => go(i)} aria-current={i === step ? "step" : undefined} className={cn("flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-muted hover:bg-hover hover:text-ink", i === step && "bg-raised font-medium text-ink")}>{!initial.id && <span className={cn("flex size-5 items-center justify-center rounded-full border border-line-strong text-xs", i === step && "border-accent text-accent")}>{i < seen && i !== step ? <Check className="size-3" /> : i + 1}</span>}{l}</button></li>)}</ol>
    <Panel className="min-w-0"><div className="space-y-5 p-5">
      {step === 0 && <><AvatarPicker name={v.name} url={v.avatar_url} brain={brain} uploading={uploading} onPick={(avatar_url) => up({ avatar_url })} onUpload={upload} />
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Name"><Input required maxLength={80} value={v.name} onChange={(e) => up({ name: e.target.value })} /></Field><Field label="Job title"><Input maxLength={120} value={v.job_title} onChange={(e) => up({ job_title: e.target.value })} /></Field>
          {!brain && <><Field label="Department"><Select value={v.department_id ?? ""} onChange={(e) => up({ department_id: e.target.value || null })}><option value="">None</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <Field label="Reports to"><Select value={v.manager_id ?? ""} onChange={(e) => up({ manager_id: e.target.value || null })}><option value="">You, the CEO</option>{agents.filter((a) => a.kind === "worker" && a.id !== v.id).map((a) => <option key={a.id} value={a.id}>{a.name}{a.job_title && `, ${a.job_title}`}</option>)}</Select></Field></>}</div>
        <Field label="Description" hint="The Brain reads this when it decides who gets a task."><Textarea maxLength={2000} value={v.description} onChange={(e) => up({ description: e.target.value })} /></Field></>}
      {step === 1 && <><Field label="Personality"><Textarea maxLength={2000} value={v.personality} onChange={(e) => up({ personality: e.target.value })} placeholder="Patient, direct, asks good questions" /></Field><Field label="Communication style"><Textarea maxLength={1000} value={v.communication_style} onChange={(e) => up({ communication_style: e.target.value })} placeholder="Leads with the conclusion, uses short lists" /></Field>
        <Range label="Creativity" low="Conventional" high="Inventive" value={Number(v.creativity)} onChange={(creativity) => up({ creativity })} /><Range label="Analytical depth" low="Quick judgement" high="Rigorous analysis" value={Number(v.analytical)} onChange={(analytical) => up({ analytical })} /><Range label="Risk tolerance" low="Cautious" high="Bold" value={Number(v.risk_tolerance)} onChange={(risk_tolerance) => up({ risk_tolerance })} />
        <p className="text-[13px] text-faint">Risk tolerance shapes how the agent reasons. It never widens what the agent is allowed to do.</p></>}
      {step === 2 && <><Lines label="Responsibilities" add="Add a responsibility" value={v.responsibilities} onChange={(responsibilities) => up({ responsibilities })} /><Lines label="Objectives" add="Add an objective" value={v.objectives} onChange={(objectives) => up({ objectives })} /><Lines label="Skills" add="Add a skill" value={v.capabilities} onChange={(capabilities) => up({ capabilities })} />
        <Field label="Decision rules" hint="For example: if a lead has no budget, mark it as low priority."><Textarea maxLength={10000} value={v.decision_rules} onChange={(e) => up({ decision_rules: e.target.value })} /></Field><Field label="Extra instructions" hint="Added to the agent's system prompt as you write them."><Textarea rows={6} maxLength={20000} value={v.system_instructions} onChange={(e) => up({ system_instructions: e.target.value })} /></Field></>}
      {step === 3 && <><fieldset><legend className="mb-2 font-semibold">Autonomy</legend><div className="grid gap-2 sm:grid-cols-2">{([1, 2, 3, 4] as const).map((l) => <label key={l} className={cn("flex cursor-pointer gap-3 rounded-md border p-3 hover:bg-hover", Number(v.autonomy_level) === l && "border-accent bg-accent-soft/40")}><input type="radio" name="level" className="mt-1 accent-[#22d3ee]" checked={Number(v.autonomy_level) === l} onChange={() => up({ autonomy_level: l })} /><span><span className="block font-medium">{l}. {AUTONOMY[l].name}</span><span className="block text-[13px] text-muted">{AUTONOMY[l].text}</span></span></label>)}</div></fieldset>
        <fieldset><legend className="mb-1 font-semibold">Tools</legend><p className="mb-3 text-[13px] text-muted">An agent can only use what you grant here. Every agent can also search its memory, look up colleagues and tasks, ask a colleague for help and escalate to you.</p>
          <div className="divide-y rounded-md border">{tools.map((t) => { const g = v.tools.find((x) => x.tool_key === t.key), need = t.key === "web_search" && v.provider === "xai" ? "xai" : t.integration, off = need && !connected.includes(need), n = notice(t, Number(v.autonomy_level), g?.mode); return <div key={t.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5"><div className="min-w-0 flex-1 basis-56"><p className="flex flex-wrap items-center gap-2 font-medium">{t.name}{t.risk === "external" && <Badge tone="warn">External</Badge>}{off && <Badge>Not connected</Badge>}</p><p className="text-[13px] text-muted">{t.description}</p>{g && n && <p className="text-[13px] text-warn">{n}</p>}</div>
            <Select aria-label={`${t.name} permission`} className="w-40" value={g?.mode ?? ""} onChange={(e) => grant(t.key, e.target.value as "auto")}><option value="">Not allowed</option>{t.risk === "read" ? <option value="auto">Allowed</option> : <><option value="approval">Ask me first</option><option value="auto">Automatic</option></>}</Select></div>; })}</div></fieldset></>}
      {step === 4 && <><div className="grid gap-4 sm:grid-cols-2"><Field label="Provider"><Select value={v.provider} onChange={(e) => { const provider = e.target.value as Provider; up({ provider, model: provider === "openai" ? "" : models[provider][0].id }); }}>{Object.entries(PROVIDERS).map(([id, name]) => <option key={id} value={id}>{name}{connected.includes(id) ? "" : " (not connected)"}</option>)}</Select></Field>
          <Field label="Model">{v.provider !== "openai" ? <Select value={v.model} onChange={(e) => up({ model: e.target.value })}>{models[v.provider].map((m) => <option key={m.id} value={m.id}>{m.label}: {m.note.toLowerCase()}</option>)}</Select> : <Input required value={v.model} onChange={(e) => up({ model: e.target.value })} placeholder="Model ID from your OpenAI account" />}</Field>
          <Field label="Effort" hint="Higher thinks longer and costs more."><Select value={v.effort} onChange={(e) => up({ effort: e.target.value as "low" })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="xhigh">Very high</option><option value="max">Maximum</option></Select></Field></div>
        <Switch label="Long-term memory" hint="Recall what it learned in earlier work." checked={v.memory_enabled} onCheckedChange={(memory_enabled) => up({ memory_enabled })} /><Switch label="Remember on its own" hint="Let the agent save useful facts to its private memory." disabled={!v.memory_enabled} checked={v.auto_memory} onCheckedChange={(auto_memory) => up({ auto_memory })} />
        <Field label="Memories to recall per task" className="max-w-56"><Input type="number" min={0} max={100} disabled={!v.memory_enabled} value={String(v.memory_limit)} onChange={(e) => up({ memory_limit: e.target.value })} /></Field></>}
      {step === 5 && <><p className="text-muted">Hard limits. The agent is stopped when it reaches one, and it cannot change them.</p><div className="grid gap-4 sm:grid-cols-2"><Field label="Steps per task" hint="One step is one round of thinking and tool use."><Input type="number" min={1} max={50} value={String(v.max_iterations)} onChange={(e) => up({ max_iterations: e.target.value })} /></Field><Field label="Time limit per run, seconds"><Input type="number" min={30} max={3600} value={String(v.timeout_seconds)} onChange={(e) => up({ timeout_seconds: e.target.value })} /></Field>
        <Field label="Daily spend limit, USD" hint="AI cost only. 0 stops the agent from thinking."><Input type="number" min={0} step="0.01" value={String(v.daily_spend_limit_usd)} onChange={(e) => up({ daily_spend_limit_usd: e.target.value })} /></Field><Field label="External actions per hour"><Input type="number" min={0} max={1000} value={String(v.max_external_actions_per_hour)} onChange={(e) => up({ max_external_actions_per_hour: e.target.value })} /></Field></div></>}
    </div><div className="flex justify-between gap-2 border-t px-5 py-4"><Button asChild variant="ghost"><Link href={initial.id ? `/agents/${initial.id}` : "/agents"}>Cancel</Link></Button><div className="flex gap-2">{!initial.id && step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}<Button key={step === STEPS.length - 1 ? "save" : "next"} type="submit" variant="primary" disabled={saving || uploading}>{initial.id ? "Save agent" : step === STEPS.length - 1 ? "Create agent" : "Continue"}</Button></div></div></Panel></form>;
}
function notice(t: ToolMeta, level: number, mode?: string) {
  if (t.minLevel && level < t.minLevel) return `Needs autonomy level ${t.minLevel}. It is blocked until then.`;
  if (t.risk === "external" && level === 1) return "Level 1 agents cannot take external actions. It is blocked.";
  if (mode === "auto" && t.risk === "external" && level === 2) return "Level 2 agents always ask first for external actions.";
  if (mode === "auto" && t.risk === "internal" && level === 1) return "Level 1 agents ask first.";
}
function Range({ label, low, high, value, onChange }: { label: string; low: string; high: string; value: number; onChange: (n: number) => void }) {
  return <label className="block"><span className="flex justify-between text-[13px] font-medium text-muted"><span>{label}</span><span>{value}</span></span><input type="range" min={0} max={100} step={5} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-2 w-full accent-[#22d3ee]" /><span className="flex justify-between text-xs text-faint"><span>{low}</span><span>{high}</span></span></label>;
}
function Lines({ label, add, value, onChange }: { label: string; add: string; value: string[]; onChange: (v: string[]) => void }): ReactNode {
  const [t, setT] = useState(""), push = () => { const x = t.trim(); if (x && value.length < 30) { onChange([...value, x]); setT(""); } };
  return <div className="space-y-1.5"><p className="text-[13px] font-medium text-muted">{label}</p>{value.length > 0 && <ul className="divide-y rounded-md border">{value.map((x, i) => <li key={i} className="flex items-center gap-2 py-1 pr-1 pl-3"><span className="min-w-0 flex-1 break-words">{x}</span><Button variant="ghost" size="iconSm" aria-label={`Remove ${x}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><X /></Button></li>)}</ul>}
    <div className="flex gap-2"><Input aria-label={add} placeholder={add} value={t} maxLength={label === "Skills" ? 120 : 300} onChange={(e) => setT(e.target.value)} onBlur={push} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); push(); } }} /><Button onClick={push}>Add</Button></div></div>;
}

function AvatarPicker({ name, url, brain, uploading, onPick, onUpload }: { name: string; url: string | null; brain?: boolean; uploading: boolean; onPick: (url: string | null) => void; onUpload: (f?: File) => void }) {
  return <fieldset><legend className="mb-3 font-semibold">Avatar</legend><div className="flex flex-col gap-4 sm:flex-row sm:items-start">
    <Avatar name={name || "?"} url={url} brain={brain} size={96} />
    <div className="min-w-0 flex-1 space-y-3"><div className="grid grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-2">{AVATARS.map((a) => <label key={a.src} title={a.label} className="group relative cursor-pointer">
        <input type="radio" name="avatar" className="peer sr-only" checked={url === a.src} onChange={() => onPick(a.src)} aria-label={a.label} />
        <img src={a.src} alt="" width={96} height={96} loading="lazy" className="aspect-square w-full rounded-md object-cover opacity-80 outline-offset-2 group-hover:opacity-100 peer-checked:opacity-100 peer-checked:outline-2 peer-checked:outline-accent peer-focus-visible:outline-2 peer-focus-visible:outline-ink" /></label>)}</div>
      <div className="flex flex-wrap items-center gap-2"><label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-raised px-2.5 text-[13px] font-medium focus-within:outline-2 focus-within:outline-accent hover:bg-hover"><ImageUp className="size-4" />{uploading ? "Uploading…" : "Upload your own"}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={(e) => { onUpload(e.target.files?.[0]); e.target.value = ""; }} /></label>{url && <Button size="sm" variant="ghost" onClick={() => onPick(null)}>Remove</Button>}<span className="text-xs text-faint">PNG, JPEG or WebP, up to 2 MB</span></div></div>
  </div></fieldset>;
}
