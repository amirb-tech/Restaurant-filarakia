"use client";
import { X } from "lucide-react";
import { Dialog as D, DropdownMenu as M, Switch as S, Tabs as T } from "radix-ui";
import { createContext, useCallback, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./core";

export function Dialog({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return <D.Root open={open} onOpenChange={onOpenChange}><D.Portal>
    <D.Overlay className="fixed inset-0 z-50 bg-black/70" />
    <D.Content {...(description ? {} : { "aria-describedby": undefined })} className={cn("animate-in fixed inset-x-3 top-[max(1rem,6vh)] z-50 mx-auto max-h-[88vh] overflow-y-auto rounded-lg border border-line-strong bg-surface p-5 focus:outline-none", wide ? "max-w-2xl" : "max-w-lg")}>
      <div className="mb-4 flex items-start justify-between gap-4"><div><D.Title className="text-lg font-semibold">{title}</D.Title>{description && <D.Description className="mt-1 text-muted">{description}</D.Description>}</div>
        <D.Close asChild><Button variant="ghost" size="iconSm" aria-label="Close"><X /></Button></D.Close></div>
      {children}
    </D.Content></D.Portal></D.Root>;
}
export const Menu = M.Root, MenuTrigger = M.Trigger, Tabs = T.Root, TabPanel = T.Content;
export const MenuContent = ({ className, ...p }: ComponentProps<typeof M.Content>) => <M.Portal><M.Content align="end" sideOffset={6} className={cn("animate-in z-50 min-w-44 rounded-md border border-line-strong bg-raised p-1 shadow-xl shadow-black/50", className)} {...p} /></M.Portal>;
export const MenuItem = ({ className, danger, ...p }: ComponentProps<typeof M.Item> & { danger?: boolean }) => <M.Item className={cn("flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-faint", danger && "text-bad [&_svg]:text-bad", className)} {...p} />;
export const TabList = ({ className, ...p }: ComponentProps<typeof T.List>) => <T.List className={cn("mb-5 flex gap-1 overflow-x-auto border-b", className)} {...p} />;
export const Tab = ({ className, ...p }: ComponentProps<typeof T.Trigger>) => <T.Trigger className={cn("-mb-px shrink-0 border-b-2 border-transparent px-3 py-2 font-medium text-muted transition-colors hover:text-ink data-[state=active]:border-accent data-[state=active]:text-ink", className)} {...p} />;
export function Switch({ label, hint, ...p }: ComponentProps<typeof S.Root> & { label: string; hint?: string }) {
  return <label className="flex items-start justify-between gap-4"><span><span className="block font-medium">{label}</span>{hint && <span className="block text-[13px] text-muted">{hint}</span>}</span>
    <S.Root aria-label={label} className="mt-0.5 h-5 w-9 shrink-0 rounded-full bg-line-strong transition-colors disabled:opacity-40 data-[state=checked]:bg-accent" {...p}><S.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white transition-transform data-[state=checked]:translate-x-[18px]" /></S.Root></label>;
}

type Toast = { id: number; text: string; bad: boolean };
const Ctx = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(Ctx);
let seq = 0;
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, set] = useState<Toast[]>([]);
  const push = useCallback((text: string, bad = false) => { const id = ++seq; set((l) => [...l.slice(-2), { id, text, bad }]); setTimeout(() => set((l) => l.filter((t) => t.id !== id)), bad ? 8000 : 3500); }, []);
  return <Ctx value={push}>{children}<div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
    {list.map((t) => <div key={t.id} className={cn("animate-in pointer-events-auto max-w-md rounded-md border bg-raised px-4 py-2.5 shadow-xl shadow-black/50", t.bad ? "border-bad/50 text-bad" : "border-line-strong")}>{t.text}</div>)}</div></Ctx>;
}
/** Confirmation for actions that cannot be undone. */
export function Confirm({ open, onOpenChange, title, text, action, onConfirm, busy }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; text: string; action: string; onConfirm: () => void; busy?: boolean }) {
  return <Dialog open={open} onOpenChange={onOpenChange} title={title} description={text}><div className="flex justify-end gap-2"><Button onClick={() => onOpenChange(false)}>Keep</Button><Button variant="danger" disabled={busy} onClick={onConfirm}>{action}</Button></div></Dialog>;
}
