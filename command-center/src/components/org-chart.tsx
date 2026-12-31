"use client";
import "@xyflow/react/dist/style.css";
import { Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { ChevronDown, ChevronRight, Crown, Unlink } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { setManager } from "@/app/actions/agents";
import { cn } from "@/lib/cn";
import type { Dept, LiveAgent } from "@/lib/queries";
import { Avatar, Live } from "./bits";
import { Button } from "./ui/core";
import { useAction } from "./use-action";

const W = 216, H = 82, GX = 28, GY = 54, IN = 26;
type Data = { kind: "ceo" | "dept" | "agent"; title: string; note: string; agent?: LiveAgent; color?: string; kids: number; total: number; closed: boolean; target: boolean };
type N = Node<Data>;
interface T { id: string; kids: T[]; data: Omit<Data, "kids" | "total" | "closed" | "target"> }
const Toggle = createContext<(id: string) => void>(() => {});

function build(ceo: string, agents: LiveAgent[], depts: Dept[]): T {
  const by = new Map<string, LiveAgent[]>(), ids = new Set(agents.map((a) => a.id));
  for (const a of agents) if (a.kind === "worker") { const k = a.manager_id && ids.has(a.manager_id) ? a.manager_id : a.department_id ?? "ceo"; by.set(k, [...(by.get(k) ?? []), a]); }
  const mk = (a: LiveAgent): T => ({ id: a.id, data: { kind: "agent", title: a.name, note: a.job_title, agent: a }, kids: (by.get(a.id) ?? []).map(mk) });
  return { id: "ceo", data: { kind: "ceo", title: ceo, note: "CEO" }, kids: [...depts.map((d): T => ({ id: `dept:${d.id}`, data: { kind: "dept", title: d.name, note: "", color: d.color }, kids: (by.get(d.id) ?? []).map(mk) })), ...(by.get("ceo") ?? []).map(mk)] };
}
const count = (t: T): number => t.kids.reduce((n, k) => n + count(k) + (k.data.kind === "agent" ? 1 : 0), 0);

/** A tidy tree. Teams without further reports are stacked in a column, which keeps large organizations readable. */
function layout(root: T, closed: Set<string>, can: boolean) {
  const nodes: N[] = [], edges: Edge[] = [];
  const node = (t: T, x: number, y: number) => nodes.push({ id: t.id, type: "unit", position: { x, y }, draggable: can && t.data.kind === "agent", data: { ...t.data, kids: t.kids.length, total: count(t), closed: closed.has(t.id), target: false }, width: W, height: H });
  const edge = (a: T, b: T, stacked: boolean) => edges.push({ id: `${a.id}>${b.id}`, source: a.id, target: b.id, sourceHandle: stacked ? "side" : "down", targetHandle: stacked ? "left" : "top", type: "smoothstep", pathOptions: { borderRadius: 8, offset: stacked ? IN - 12 : 20 }, selectable: can && a.data.kind === "agent", focusable: can && a.data.kind === "agent" } as Edge);
  const place = (t: T, x: number, y: number): number => {
    const kids = closed.has(t.id) ? [] : t.kids;
    if (!kids.length) { node(t, x, y); return W; }
    if (kids.length > 1 && t.id !== "ceo" && kids.every((k) => !k.kids.length || closed.has(k.id))) {
      node(t, x, y); kids.forEach((k, i) => { node(k, x + IN, y + H + 22 + i * (H + 14)); edge(t, k, true); }); return W + IN;
    }
    let cx = x; const centers: number[] = [];
    for (const k of kids) { const w = place(k, cx, y + H + GY), n = nodes.find((m) => m.id === k.id)!; centers.push(n.position.x + W / 2); edge(t, k, false); cx += w + GX; }
    const width = Math.max(W, cx - GX - x); node(t, (centers[0] + centers.at(-1)!) / 2 - W / 2, y); return width;
  };
  place(root, 0, 0);
  return { nodes, edges };
}

function Unit({ data: d, id }: NodeProps<N>) {
  const toggle = useContext(Toggle), a = d.agent, brain = a?.kind === "brain";
  return <div className={cn("flex h-full w-full items-center gap-2.5 rounded-lg border bg-surface px-3 transition-colors", d.kind === "agent" && "hover:border-line-strong", d.target && "border-accent bg-accent-soft", a?.state === "working" && "border-accent/50")} style={{ width: W, height: H }}>
    <Handle id="top" type="target" position={Position.Top} isConnectable={d.kind === "agent" && !brain} className={cn(d.kind !== "agent" && "!opacity-0")} /><Handle id="left" type="target" position={Position.Left} isConnectable={false} className="!opacity-0" />
    {d.kind === "ceo" ? <span className="flex size-9 items-center justify-center rounded-md bg-raised text-accent"><Crown className="size-4" /></span> : d.kind === "dept" ? <i className="h-9 w-1.5 rounded-full" style={{ background: d.color }} /> : <Avatar name={d.title} url={a!.avatar_url} brain={brain} size={36} />}
    <div className="min-w-0 flex-1"><p className="truncate font-medium">{d.title}</p>{d.kind === "dept" ? <p className="text-[13px] text-muted">{d.total} {d.total === 1 ? "agent" : "agents"}</p> : <p className="truncate text-[13px] text-muted">{d.note || "No title"}</p>}
      {a && <p className="flex items-center justify-between gap-2"><Live state={a.state} className="text-xs" />{a.open_tasks > 0 && <span className="shrink-0 text-xs text-faint">{a.open_tasks} open</span>}</p>}</div>
    {d.kids > 0 && d.kind !== "ceo" && <button className="nodrag -mr-1 rounded-sm p-0.5 text-faint hover:bg-hover hover:text-ink" aria-expanded={!d.closed} aria-label={`${d.closed ? "Expand" : "Collapse"} ${d.title}`} onClick={(e) => { e.stopPropagation(); toggle(id); }}>{d.closed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}</button>}
    <Handle id="down" type="source" position={Position.Bottom} isConnectable={d.kind === "agent" && !brain} className={cn(d.kind !== "agent" && "!opacity-0")} /><Handle id="side" type="source" position={Position.Bottom} isConnectable={false} className="!opacity-0" style={{ left: 12 }} />
  </div>;
}
const types = { unit: Unit };

export function OrgChart(p: { ceo: string; agents: LiveAgent[]; departments: Dept[]; can: boolean }) { return <ReactFlowProvider><Chart {...p} /></ReactFlowProvider>; }
function Chart({ ceo, agents, departments, can }: { ceo: string; agents: LiveAgent[]; departments: Dept[]; can: boolean }) {
  const [closed, setClosed] = useState<Set<string>>(new Set()), router = useRouter(), flow = useReactFlow<N>(), [move, busy] = useAction(setManager);
  const target = useMemo(() => {
    const l = layout(build(ceo, agents, departments), closed, can), top = l.nodes.find((n) => n.id === "ceo")!, brain = agents.find((a) => a.kind === "brain");
    if (brain) { l.nodes.push({ id: brain.id, type: "unit", position: { x: top.position.x + W + 60, y: top.position.y }, draggable: false, width: W, height: H, data: { kind: "agent", title: brain.name, note: brain.job_title || "Coordinates everyone", agent: brain, kids: 0, total: 0, closed: false, target: false } }); l.edges.push({ id: "brain", source: "ceo", target: brain.id, sourceHandle: "down", targetHandle: "left", type: "smoothstep", selectable: false, focusable: false, style: { strokeDasharray: "4 4" } }); }
    return l;
  }, [agents, departments, ceo, closed, can]);
  const [nodes, setNodes, onNodes] = useNodesState(target.nodes), [edges, setEdges, onEdges] = useEdgesState(target.edges);
  const reset = useCallback(() => { setNodes(target.nodes); setEdges(target.edges); }, [target, setNodes, setEdges]);
  useEffect(reset, [reset]);
  useEffect(() => { const t = setTimeout(() => flow.fitView({ padding: "28px", duration: 250, maxZoom: 1 }), 40); return () => clearTimeout(t); }, [closed, flow]);

  const under = (n: N) => { const c = { x: n.position.x + W / 2, y: n.position.y + H / 2 }; return nodes.find((m) => m.id !== n.id && c.x > m.position.x && c.x < m.position.x + W && c.y > m.position.y && c.y < m.position.y + H && m.data.agent?.kind !== "brain"); };
  const mark = (id?: string) => setNodes((ns) => (ns.some((n) => n.data.target !== (n.id === id)) ? ns.map((n) => (n.data.target === (n.id === id) ? n : { ...n, data: { ...n.data, target: n.id === id } })) : ns));
  const drop = (n: N) => {
    const t = under(n), cur = n.data.agent!;
    if (t?.data.kind === "agent" && t.id !== cur.manager_id) move({ agent_id: n.id, manager_id: t.id });
    else if (t?.id === "ceo" && (cur.manager_id || cur.department_id)) move({ agent_id: n.id, manager_id: null, department_id: null });
    else if (t?.data.kind === "dept" && (cur.manager_id || `dept:${cur.department_id}` !== t.id)) move({ agent_id: n.id, manager_id: null, department_id: t.id.slice(5) });
    reset();
  };
  const cut = edges.find((e) => e.selected), all = departments.map((d) => `dept:${d.id}`);
  return <Toggle value={useCallback((id: string) => setClosed((c) => { const n = new Set(c); if (!n.delete(id)) n.add(id); return n; }), [])}>
    <div className={cn("relative h-[calc(100dvh-15rem)] min-h-[26rem] overflow-hidden rounded-lg border bg-bg", busy && "opacity-70")}>
      <ReactFlow<N> nodes={nodes} edges={edges} nodeTypes={types} onNodesChange={onNodes} onEdgesChange={onEdges} fitView fitViewOptions={{ padding: "28px", maxZoom: 1 }} minZoom={0.15} maxZoom={1.6} forceColorMode="dark" nodesConnectable={can} deleteKeyCode={null} connectionRadius={36}
        onNodeClick={(_e, n) => n.data.agent && router.push(`/agents/${n.id}`)} onNodeDrag={(_e, n) => mark(under(n)?.id)} onNodeDragStop={(_e, n) => drop(n)} nodeDragThreshold={6}
        onConnect={(c) => { if (c.source !== c.target && nodes.find((n) => n.id === c.source)?.data.kind === "agent") move({ agent_id: c.target, manager_id: c.source }); }}>
        <Background color="#1c2025" gap={24} /><Controls showInteractive={false} /></ReactFlow>
      <div className="absolute top-3 left-3 flex gap-2">{cut && <Button size="sm" variant="danger" onClick={() => move({ agent_id: cut.target, manager_id: null })}><Unlink />Remove reporting line</Button>}{all.length > 0 && <Button size="sm" onClick={() => setClosed(new Set(closed.size ? [] : all))}>{closed.size ? "Expand all" : "Collapse departments"}</Button>}</div></div></Toggle>;
}
