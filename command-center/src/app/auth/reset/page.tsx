"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui/core";
export default function Page() {
  const [error, setError] = useState("");
  return <main className="flex min-h-dvh items-center justify-center p-5"><form className="w-full max-w-sm space-y-4" action={async (f) => { const { error } = await supabaseBrowser().auth.updateUser({ password: String(f.get("password")) }); if (error) setError(error.message); else window.location.assign("/"); }}>
    <h1 className="text-xl font-semibold">Choose a new password</h1><Field label="New password" hint="At least 8 characters"><Input name="password" type="password" minLength={8} autoComplete="new-password" required /></Field>
    {error && <p role="alert" className="text-bad">{error}</p>}<Button type="submit" variant="primary" className="w-full">Save password</Button></form></main>;
}
