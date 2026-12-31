"use client";
import { useRouter } from "next/navigation";
import { useCallback, useTransition } from "react";
import type { Result } from "@/lib/action";
import { useToast } from "./ui/overlay";

/** Runs a server action, shows what happened, and refreshes the page data. */
export function useAction<I, T>(fn: (i: I) => Promise<Result<T>>, onOk?: (data: T) => void) {
  const [busy, start] = useTransition(), toast = useToast(), router = useRouter();
  const run = useCallback((input: I) => start(async () => {
    let r: Result<T>;
    try { r = await fn(input); } catch { r = { ok: false, error: "Could not reach the server. Check your connection and try again." }; }
    if (!r.ok) return toast(r.error, true);
    if (r.message) toast(r.message);
    onOk?.(r.data); router.refresh();
  }), [fn, onOk, router, toast]);
  return [run, busy] as const;
}
