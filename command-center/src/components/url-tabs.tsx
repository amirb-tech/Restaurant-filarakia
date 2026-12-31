"use client";
import { useState, type ReactNode } from "react";
import { Tab, TabList, TabPanel, Tabs } from "./ui/overlay";
/** Tabs that remember the current one in the address, without a round trip to the server. */
export function UrlTabs({ items, initial, name = "tab" }: { items: { id: string; label: ReactNode; content: ReactNode }[]; initial?: string; name?: string }) {
  const [v, set] = useState(items.some((i) => i.id === initial) ? initial! : items[0].id);
  return <Tabs value={v} onValueChange={(x) => { set(x); const u = new URL(window.location.href); u.searchParams.set(name, x); window.history.replaceState(null, "", u); }}><TabList>{items.map((i) => <Tab key={i.id} value={i.id}>{i.label}</Tab>)}</TabList>{items.map((i) => <TabPanel key={i.id} value={i.id} className="outline-none">{i.content}</TabPanel>)}</Tabs>;
}
