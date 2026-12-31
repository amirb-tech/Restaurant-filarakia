"use client";
import { createBrowserClient } from "@supabase/ssr";
import type { RealtimeChannel } from "@supabase/supabase-js";
export const supabaseBrowser = () => createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);

/**
 * Opens a realtime channel once the session token is attached. A channel that joins earlier does so anonymously, and row level
 * security then silently drops every change. Returns a function that closes it.
 */
export function subscribe(name: string, build: (ch: RealtimeChannel) => RealtimeChannel): () => void {
  const sb = supabaseBrowser(); let ch: RealtimeChannel | undefined, closed = false;
  void (async () => {
    const { data } = await sb.auth.getSession();
    if (closed || !data.session) return;
    await sb.realtime.setAuth(data.session.access_token);
    if (!closed) ch = build(sb.channel(`${name}:${Math.random()}`)).subscribe();
  })();
  return () => { closed = true; if (ch) void sb.removeChannel(ch); };
}
