"use client";
import { ArrowUp, Check, History, Loader2, Mic, Plus, Square, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { decideApproval } from "@/app/actions/tasks";
import { cn } from "@/lib/cn";
import { subscribe } from "@/lib/supabase/client";
import type { TaskStatus } from "@/lib/types";
import { Ago, Avatar, Md, StatusBadge } from "./bits";
import { speak, useCanSpeak, useDictation } from "./speech";
import { Badge, Button } from "./ui/core";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./ui/overlay";
import { useAction } from "./use-action";

export interface ChatAgent { id: string; name: string; kind: "worker" | "brain"; avatar_url: string | null }
type Message = { id: string; role: "user" | "assistant" | "system"; content: string; created_at: string; meta?: { agent_name?: string; task_id?: string; task_title?: string; actions?: { label: string; ok: boolean }[]; stopped?: string } };
type Approval = { id: string; summary: string; reason: string; status: string; payload: Record<string, unknown> };
type Data = { messages: Message[]; approvals: Approval[]; tasks: { id: string; title: string; status: TaskStatus; agent: string | null; avatar_url: string | null }[] };
const EMPTY: Data = { messages: [], approvals: [], tasks: [] };

export function Chat({ agent, voice = false, canSend, suggestions = [], className }: { agent: ChatAgent; voice?: boolean; canSend: boolean; suggestions?: string[]; className?: string }) {
  const [conv, setConv] = useState<string | null>(null), [data, setData] = useState<Data>(EMPTY), [list, setList] = useState<{ id: string; title: string; channel: string; updated_at: string }[]>([]);
  const [draft, setDraft] = useState(""), [live, setLive] = useState<{ text: string; tools: { label: string; state: string }[] } | null>(null), [error, setError] = useState(""), [aloud, setAloud] = useState(voice);
  const abort = useRef<AbortController | null>(null), scroller = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), convRef = useRef<string | null>(null);
  // Keep what was typed before the page became interactive. React would reset the box to the empty draft.
  useLayoutEffect(() => { const early = box.current?.value.trimEnd(); if (early) setDraft(early); }, []);
  const speakable = useCanSpeak();

  const load = useCallback(async (id: string) => {
    const r = await fetch(`/api/conversations/${id}`).catch(() => null);
    if (r?.ok && convRef.current === id) setData(await r.json());
  }, []);
  const open = useCallback((id: string | null) => { convRef.current = id; setConv(id); setData(EMPTY); setError(""); if (id) void load(id); }, [load]);
  const refreshList = useCallback(async () => { const r = await fetch(`/api/conversations?agent=${agent.id}`).catch(() => null); if (r?.ok) setList(await r.json()); }, [agent.id]);
  useEffect(() => () => { abort.current?.abort(); if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); }, []);

  // Results from delegated work and decided approvals arrive after the reply has finished.
  useEffect(() => {
    if (!conv) return;
    const pull = () => void load(conv);
    const close = subscribe(`conv:${conv}`, (ch) => ch.on("postgres_changes", { event: "INSERT", schema: "command_center", table: "conversation_messages", filter: `conversation_id=eq.${conv}` }, pull).on("postgres_changes", { event: "*", schema: "command_center", table: "tasks", filter: `conversation_id=eq.${conv}` }, pull));
    const t = setInterval(pull, 10_000);
    return () => { clearInterval(t); close(); };
  }, [conv, load]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [data.messages.length, live?.text, live?.tools.length]);

  const send = useCallback(async (message: string) => {
    if (!message.trim() || live) return;
    setDraft(""); setError(""); setLive({ text: "", tools: [] });
    setData((d) => ({ ...d, messages: [...d.messages, { id: "pending", role: "user", content: message, created_at: new Date().toISOString() }] }));
    abort.current = new AbortController();
    let text = "", id = convRef.current;
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, signal: abort.current.signal, body: JSON.stringify({ agentId: agent.id, conversationId: id, message, voice }) });
      if (!r.ok || !r.body) throw new Error((await r.json().catch(() => null))?.error ?? "The message could not be sent.");
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buf += value; const lines = buf.split("\n"); buf = lines.pop()!;
        for (const l of lines) {
          const e = JSON.parse(l);
          if (e.type === "start") { id = e.conversationId; convRef.current = id; setConv(id); }
          else if (e.type === "text") { text += e.text; setLive((s) => s && { ...s, text }); }
          else if (e.type === "tool") setLive((s) => s && { ...s, tools: e.state === "running" ? [...s.tools, { label: e.label, state: "running" }] : s.tools.some((t) => t.label === e.label && t.state === "running") ? s.tools.map((t) => (t.label === e.label && t.state === "running" ? { ...t, state: e.state } : t)) : [...s.tools, { label: e.label, state: e.state }] });
          else if (e.type === "error") setError(e.message);
        }
      }
      if (aloud && text) speak(text);
    } catch (e) { if (!abort.current?.signal.aborted) setError((e as Error).message); }
    if (id) await load(id);
    setLive(null);
  }, [agent.id, voice, aloud, live, load]);
  const mic = useDictation(send);
  const pending = data.approvals.filter((a) => a.status === "pending");

  return <div className={cn("flex min-h-0 flex-col", className)}>
    <div className="flex items-center gap-1 border-b px-3 py-2">
      <Avatar name={agent.name} url={agent.avatar_url} brain={agent.kind === "brain"} size={26} />
      <span className="mr-auto ml-1.5 truncate font-medium">{agent.name}</span>
      {speakable && <Button variant="ghost" size="iconSm" aria-pressed={aloud} aria-label={aloud ? "Stop reading replies aloud" : "Read replies aloud"} title={aloud ? "Replies are read aloud" : "Read replies aloud"} onClick={() => { if (aloud) speechSynthesis.cancel(); setAloud(!aloud); }}>{aloud ? <Volume2 className="text-accent" /> : <VolumeX />}</Button>}
      <Menu onOpenChange={(o) => o && refreshList()}><MenuTrigger asChild><Button variant="ghost" size="iconSm" aria-label="Earlier conversations"><History /></Button></MenuTrigger>
        <MenuContent className="max-h-80 w-72 overflow-y-auto">{list.length ? list.map((c) => <MenuItem key={c.id} onSelect={() => open(c.id)} className={c.id === conv ? "text-accent" : ""}>{c.channel === "voice" && <Mic />}<span className="flex-1 truncate">{c.title}</span><Ago at={c.updated_at} className="text-xs" /></MenuItem>) : <p className="px-3 py-2 text-muted">No earlier conversations</p>}</MenuContent></Menu>
      <Button variant="ghost" size="iconSm" aria-label="New conversation" title="New conversation" disabled={Boolean(live)} onClick={() => open(null)}><Plus /></Button>
    </div>
    <div ref={scroller} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5" aria-live="polite">
      {!data.messages.length && !live && <div className="space-y-3"><p className="text-muted">{agent.kind === "brain" ? "Ask about the organization or hand over work. The Brain chooses who does it." : `Give ${agent.name} an instruction or ask a question.`}</p>
        {suggestions.length > 0 && canSend && <div className="flex flex-col items-start gap-2">{suggestions.map((s) => <button key={s} onClick={() => send(s)} className="rounded-md border bg-raised px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-hover">{s}</button>)}</div>}</div>}
      {data.messages.map((m) => m.role === "user" ? <div key={m.id} className="ml-auto w-fit max-w-[85%] rounded-lg bg-raised px-3.5 py-2.5 whitespace-pre-wrap break-words">{m.content}</div>
        : m.role === "system" ? <p key={m.id} className="border-l-0 text-[13px] text-muted">{m.content}</p>
        : <article key={m.id} className="space-y-1.5">
          {m.meta?.task_id ? <p className="text-[13px] text-accent">{m.meta.agent_name} finished <Link className="underline underline-offset-2" href={`/tasks/${m.meta.task_id}`}>{m.meta.task_title}</Link></p> : m.meta?.actions?.length ? <Tools items={m.meta.actions.map((a) => ({ label: a.label, state: a.ok ? "done" : "error" }))} agent={agent.name} /> : null}
          <Md className={m.meta?.task_id ? "max-h-80 overflow-y-auto" : ""}>{m.content}</Md>{m.meta?.stopped && <p className="text-[13px] text-warn">{m.meta.stopped}</p>}</article>)}
      {live && <article className="space-y-1.5"><Tools items={live.tools} agent={agent.name} />{live.text ? <Md>{live.text}</Md> : <p className="flex items-center gap-2 text-muted"><Loader2 className="size-4 animate-spin text-accent" />{agent.name} is thinking</p>}</article>}
      {data.tasks.length > 0 && <div className="divide-y rounded-md border">{data.tasks.slice(0, 5).map((t) => <Link key={t.id} href={`/tasks/${t.id}`} className="flex items-center gap-2.5 px-3 py-2 hover:bg-hover"><Avatar name={t.agent ?? "?"} url={t.avatar_url} size={22} /><span className="min-w-0 flex-1 truncate"><b className="font-medium">{t.agent ?? "Unassigned"}</b> <span className="text-muted">{t.title}</span></span><StatusBadge status={t.status} /></Link>)}</div>}
      {pending.map((a) => <Ask key={a.id} a={a} can={canSend} done={() => conv && load(conv)} />)}
      {(error || mic.error) && <p role="alert" className="text-bad">{error || mic.error}</p>}
    </div>
    <form className="border-t p-3" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
      <div className="flex items-end gap-2">
        {voice && mic.supported && <Button size="icon" variant={mic.listening ? "primary" : "secondary"} aria-label={mic.listening ? "Stop listening" : "Speak"} disabled={!canSend || Boolean(live)} onClick={mic.listening ? mic.stop : mic.start}><Mic className={mic.listening ? "animate-live" : ""} /></Button>}
        <textarea ref={box} aria-label={`Message ${agent.name}`} rows={1} className="field max-h-40 min-h-9 flex-1 resize-none py-[7px] [field-sizing:content]" placeholder={mic.listening ? "Listening…" : canSend ? `Message ${agent.name}` : "Viewers can read but not send messages"} disabled={!canSend} value={mic.listening ? mic.interim : draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } }} />
        {live ? <Button size="icon" aria-label="Stop" onClick={() => abort.current?.abort()}><Square /></Button> : <Button type="submit" size="icon" variant="primary" aria-label="Send" disabled={!draft.trim() || !canSend}><ArrowUp /></Button>}</div>
      {voice && !mic.supported && <p className="mt-2 text-xs text-faint">This browser has no speech recognition, so type your command. Chrome, Edge and Safari support it.</p>}
    </form></div>;
}
const Tools = ({ items, agent }: { items: { label: string; state: string }[]; agent: string }) => items.length ? <ul className="flex flex-wrap gap-1.5">{items.map((t, i) => <li key={i}><Badge tone={t.state === "error" ? "bad" : t.state === "running" ? "accent" : "neutral"}>{t.state === "running" ? <Loader2 className="size-3 animate-spin" /> : t.state === "error" ? <X className="size-3" /> : <Check className="size-3" />}{t.state === "running" ? `${agent}: ` : ""}{t.label}</Badge></li>)}</ul> : null;
function Ask({ a, can, done }: { a: Approval; can: boolean; done: () => void }) {
  const [run, busy] = useAction(decideApproval, done);
  return <div className="rounded-lg border border-warn/40 bg-warn/5 p-3.5"><p className="font-medium">{a.summary}</p><p className="mt-0.5 text-[13px] text-muted">{a.reason}</p>
    <pre className="mt-2 max-h-40 overflow-auto rounded-md bg-bg p-2.5 font-mono text-xs whitespace-pre-wrap break-words">{Object.entries(a.payload).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n")}</pre>
    {can && <div className="mt-3 flex gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => run({ id: a.id, approve: true })}>Approve</Button><Button size="sm" disabled={busy} onClick={() => run({ id: a.id, approve: false })}>Reject</Button></div>}</div>;
}
