"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui/core";

export function LoginForm({ next, linkError }: { next: string; linkError: boolean }) {
  const [mode, setMode] = useState<"in" | "up" | "reset">("in"), [busy, setBusy] = useState(false);
  const [error, setError] = useState(linkError ? "That link has expired or was already used." : ""), [sent, setSent] = useState("");
  async function submit(f: FormData) {
    setBusy(true); setError(""); setSent("");
    const sb = supabaseBrowser(), email = String(f.get("email")).trim(), password = String(f.get("password") ?? ""), origin = window.location.origin;
    const r = mode === "in" ? await sb.auth.signInWithPassword({ email, password })
      : mode === "up" ? await sb.auth.signUp({ email, password, options: { data: { full_name: String(f.get("name")).trim() }, emailRedirectTo: `${origin}/auth/callback` } })
      : await sb.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/auth/callback?next=/auth/reset` });
    setBusy(false);
    if (r.error) return setError(r.error.message);
    if (mode === "reset") return setSent("If that address has an account, a reset link is on its way.");
    if (mode === "up" && !(r.data as { session: unknown }).session) return setSent("Check your inbox and confirm your address to continue.");
    window.location.assign(next);
  }
  return <div><h1 className="mb-5 text-xl font-semibold">{mode === "in" ? "Sign in" : mode === "up" ? "Create your account" : "Reset your password"}</h1>
    <form action={submit} className="space-y-4">
      {mode === "up" && <Field label="Your name"><Input name="name" autoComplete="name" required /></Field>}
      <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
      {mode !== "reset" && <Field label="Password" hint={mode === "up" ? "At least 8 characters" : undefined}><Input name="password" type="password" minLength={mode === "up" ? 8 : undefined} autoComplete={mode === "in" ? "current-password" : "new-password"} required /></Field>}
      {error && <p role="alert" className="text-bad">{error}</p>}{sent && <p role="status" className="text-good">{sent}</p>}
      <Button type="submit" variant="primary" className="w-full" disabled={busy}>{mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}</Button></form>
    <div className="mt-5 flex justify-between text-muted">{mode === "in" ? <><button className="hover:text-ink" onClick={() => setMode("up")}>Create an account</button><button className="hover:text-ink" onClick={() => setMode("reset")}>Forgot password?</button></> : <button className="hover:text-ink" onClick={() => setMode("in")}>Back to sign in</button>}</div></div>;
}
