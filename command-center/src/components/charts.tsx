"use client";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { duration, num, usd } from "@/lib/format";
import { cn } from "@/lib/cn";

export type Fmt = "num" | "usd" | "ms" | "pct" | "raw";
const F: Record<Fmt, (n: number) => string> = { num, usd, ms: duration, pct: (n) => `${Math.round(n)}%`, raw: (n) => n.toLocaleString() };
export interface Series { key: string; label: string; color: string }
type Row = Record<string, string | number | null>;
const AX = { stroke: "#7f8892", tickLine: false, axisLine: false, fontSize: 12 } as const;
const day = (d: string) => (/^\d{4}-\d\d-\d\d$/.test(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : d);

/** One measure over time. Bars for counts and spend, a line for averages. Every chart can be read as a table. */
export function TimeChart({ data, series, fmt = "num", kind = "bar", height = 220, label }: { data: Row[]; series: Series[]; fmt?: Fmt; kind?: "bar" | "line"; height?: number; label: string }) {
  const [table, setTable] = useState(false), f = F[fmt];
  const axes = [<CartesianGrid key="g" vertical={false} stroke="#1c2025" />, <XAxis key="x" dataKey="day" {...AX} tickFormatter={day} minTickGap={28} />, <YAxis key="y" {...AX} width={58} tickFormatter={f} allowDecimals={fmt !== "num"} />,
    <Tooltip key="t" isAnimationActive={false} cursor={kind === "bar" ? { fill: "#ffffff0a" } : { stroke: "#5b6570" }} content={({ active, payload, label: l }) => active && payload?.length ? <div className="rounded-md border border-line-strong bg-raised px-3 py-2 text-[13px] shadow-xl"><p className="mb-1 text-muted">{day(String(l))}</p>{payload.map((p) => <Key key={String(p.dataKey)} color={series.find((s) => s.key === p.dataKey)?.color} label={series.find((s) => s.key === p.dataKey)?.label ?? ""} value={p.value == null ? "none" : f(Number(p.value))} />)}</div> : null} />];
  if (!data.some((r) => series.some((s) => r[s.key]))) return <p className="px-4 py-8 text-center text-muted">Nothing recorded in this period yet.</p>;
  return <figure className="p-4"><figcaption className="mb-3 flex min-h-5 items-center gap-4 text-[13px] text-muted">{series.length > 1 && series.map((s) => <Key key={s.key} color={s.color} label={s.label} />)}<button className="ml-auto text-faint hover:text-ink" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button></figcaption>
    {table ? <div className="overflow-y-auto" style={{ maxHeight: height }}><DataTable head={["Day", ...series.map((s) => s.label)]} rows={data.map((r) => [day(String(r.day)), ...series.map((s) => (r[s.key] == null ? "none" : f(Number(r[s.key]))))])} /></div>
      : <div role="img" aria-label={label} style={{ height }}><ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>{kind === "bar"
        ? <BarChart data={data} margin={{ left: 0, right: 4, top: 4 }} barCategoryGap="28%">{axes}{series.map((s, i) => <Bar key={s.key} dataKey={s.key} stackId="a" fill={s.color} maxBarSize={22} isAnimationActive={false} stroke="#0f1114" strokeWidth={series.length > 1 ? 1 : 0} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} />)}</BarChart>
        : <LineChart data={data} margin={{ left: 0, right: 8, top: 4 }}>{axes}{series.map((s) => <Line key={s.key} dataKey={s.key} stroke={s.color} strokeWidth={2} connectNulls dot={{ r: 3, fill: s.color, strokeWidth: 0 }} activeDot={{ r: 5, stroke: "#0f1114", strokeWidth: 2 }} isAnimationActive={false} />)}</LineChart>}</ResponsiveContainer></div>}</figure>;
}
const Key = ({ color, label, value }: { color?: string; label: string; value?: string }) => <span className="flex items-center gap-2"><i className="size-2.5 rounded-[3px]" style={{ background: color }} />{label}{value && <b className="ml-auto pl-4 font-medium text-ink">{value}</b>}</span>;
export function DataTable({ head, rows, className }: { head: ReactNode[]; rows: ReactNode[][]; className?: string }) {
  return <div className={cn("overflow-x-auto", className)}><table className="w-full border-collapse text-left"><thead><tr className="border-b text-[13px] text-faint">{head.map((h, i) => <th key={i} className={cn("px-4 py-2 font-medium whitespace-nowrap", i > 0 && "text-right")}>{h}</th>)}</tr></thead>
    <tbody className="divide-y">{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={cn("px-4 py-2.5", j > 0 && "text-right whitespace-nowrap text-muted")}>{c}</td>)}</tr>)}</tbody></table></div>;
}
