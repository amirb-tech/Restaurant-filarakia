import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { atLeast, getSession, type Session } from "./auth";
import { env } from "./env";
import type { OrgRole } from "./types";

export type Result<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; error: string };
export class UserError extends Error {}

/** Database messages that are written for people pass through; anything unexpected is logged and hidden. */
export function explain(e: unknown): string {
  if (e instanceof UserError) return e.message;
  if (e instanceof z.ZodError) return e.issues.map((i) => (i.path.length ? `${String(i.path.at(-1)).replace(/_/g, " ")}: ${i.message}` : i.message)).join(". ");
  const x = e as { code?: string; message?: string; constraint_name?: string };
  if (x.code === "23505") return "That already exists.";
  if (x.code === "42501") return /row-level|permission denied/.test(x.message ?? "") ? "You do not have permission to do that." : x.message!;
  if (x.code === "23514") return "One of the values is outside the allowed range.";
  if (x.code === "P0001") return x.message!.charAt(0).toUpperCase() + x.message!.slice(1) + ".";
  console.error("[action]", e);
  return "Something went wrong. Please try again.";
}

/** Wraps a server action with sign-in, role and input checks. Row Level Security applies again underneath. */
export function action<S extends z.ZodType, T>(role: OrgRole, schema: S, fn: (input: z.infer<S>, s: Session) => Promise<T>, message?: string) {
  return async (raw: z.input<S>): Promise<Result<T>> => {
    try {
      const s = await getSession();
      if (!s) return { ok: false, error: "Please sign in again." };
      if (!atLeast(s.role, role)) return { ok: false, error: `This needs the ${role} role. You are ${s.role === "owner" ? "the owner" : `a${s.role === "admin" || s.role === "operator" ? "n" : ""} ${s.role}`}.` };
      const data = await fn(schema.parse(raw), s);
      revalidatePath("/", "layout");
      return { ok: true, data, message };
    } catch (e) { return { ok: false, error: explain(e) }; }
  };
}

/** Without a worker process, new work is started right after the response instead of waiting for the next cron call. */
export function kick(orgId: string) {
  if (env().WORKER_MODE === "cron") after(async () => { const { drain } = await import("./engine/tick"); await drain(50_000, orgId); });
}
