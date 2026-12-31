"use client";
import Link from "next/link";
import { useState } from "react";
import { createOrganization } from "@/app/actions/org";
import { Button, Field, Input, Textarea } from "@/components/ui/core";
import { Switch } from "@/components/ui/overlay";
export function OnboardingForm({ cancel }: { cancel: boolean }) {
  const [example, setExample] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  return <form className="space-y-5" action={async (f) => {
    setBusy(true); setError("");
    const r = await createOrganization({ name: String(f.get("name")), mission: String(f.get("mission")), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", example });
    if (r.ok) window.location.assign("/"); else { setError(r.error); setBusy(false); }
  }}>
    <Field label="Organization name"><Input name="name" required maxLength={120} autoFocus /></Field>
    <Field label="Mission" hint="Every agent reads this. One or two sentences is enough."><Textarea name="mission" maxLength={2000} /></Field>
    <Switch label="Start with an example team" hint="17 agents in four departments, ready to rename or delete. Nothing runs until you assign work." checked={example} onCheckedChange={setExample} />
    {error && <p role="alert" className="text-bad">{error}</p>}
    <div className="flex gap-2"><Button type="submit" variant="primary" disabled={busy}>{busy ? "Creating…" : "Create organization"}</Button>{cancel && <Button asChild variant="ghost"><Link href="/">Cancel</Link></Button>}</div></form>;
}
