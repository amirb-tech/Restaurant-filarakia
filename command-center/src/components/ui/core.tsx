import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

export const buttonStyle = cva("inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-[background,border-color,color,transform] active:scale-[.98] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: {
    variant: { primary: "bg-accent text-accent-ink hover:bg-[#5de0f5]", secondary: "border border-line-strong bg-raised text-ink hover:bg-hover", ghost: "text-muted hover:bg-hover hover:text-ink", good: "bg-good text-[#05250e] hover:bg-[#5ad87a]", danger: "border border-bad/40 bg-bad/10 text-bad hover:bg-bad/20" },
    size: { md: "h-9 px-3.5", sm: "h-8 px-2.5 text-[13px]", icon: "size-9", iconSm: "size-8" },
  }, defaultVariants: { variant: "secondary", size: "md" },
});
export function Button({ className, variant, size, asChild, type, ...p }: ComponentProps<"button"> & VariantProps<typeof buttonStyle> & { asChild?: boolean }) {
  const C = asChild ? Slot.Root : "button";
  return <C className={cn(buttonStyle({ variant, size }), className)} {...(asChild ? {} : { type: type ?? "button" })} {...p} />;
}
export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn("field h-9", className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn("field min-h-20 resize-y leading-relaxed", className)} {...p} />;
export const Select = ({ className, ...p }: ComponentProps<"select">) => <select className={cn("field h-9 py-0 pr-8", className)} {...p} />;
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={cn("block space-y-1.5", className)}><span className="block text-[13px] font-medium text-muted">{label}</span>{children}{hint && <span className="block text-xs leading-relaxed text-faint">{hint}</span>}</label>;
}
export const Panel = ({ className, ...p }: ComponentProps<"section">) => <section className={cn("rounded-lg border bg-surface", className)} {...p} />;
export function PanelHead({ title, action, note }: { title: string; action?: ReactNode; note?: ReactNode }) {
  return <div className="flex min-h-12 items-center justify-between gap-3 border-b px-4 py-2"><div className="min-w-0"><h2 className="font-semibold">{title}</h2>{note && <p className="text-xs text-faint">{note}</p>}</div>{action}</div>;
}
export function PageHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3"><div className="min-w-0"><h1 className="text-2xl font-semibold tracking-tight">{title}</h1>{note && <p className="mt-1 max-w-[68ch] text-muted">{note}</p>}</div>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</header>;
}
export function Empty({ title, children, action, className }: { title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col items-center gap-2 px-6 py-10 text-center", className)}><p className="font-medium">{title}</p>{children && <p className="max-w-[46ch] text-muted">{children}</p>}{action && <div className="mt-2">{action}</div>}</div>;
}
const TONES = { neutral: "bg-raised text-muted", accent: "bg-accent-soft text-accent", good: "bg-good/12 text-good", warn: "bg-warn/12 text-warn", bad: "bg-bad/12 text-bad" };
export type Tone = keyof typeof TONES;
export const Badge = ({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: ReactNode }) => <span className={cn("inline-flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone], className)}>{children}</span>;
export const Skeleton = ({ className }: { className?: string }) => <div className={cn("animate-pulse rounded-md bg-raised", className)} />;
