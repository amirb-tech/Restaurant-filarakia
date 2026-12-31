import { NextResponse, type NextRequest } from "next/server";
import { atLeast, getSession } from "@/lib/auth";
import { verify } from "@/lib/crypto";
import { env } from "@/lib/env";
import { exchangeCode, GOOGLE_SCOPES } from "@/lib/integrations/google";
import { saveIntegration } from "@/lib/integrations/store";
export async function GET(req: NextRequest) {
  const back = (k: string, v: string) => NextResponse.redirect(`${env().APP_URL}/integrations?${k}=${encodeURIComponent(v)}`);
  const q = req.nextUrl.searchParams, s = await getSession();
  const state = verify<{ org: string; user: string }>(q.get("state") ?? "");
  if (!s || !state || state.user !== s.user.id || state.org !== s.org.id || !atLeast(s.role, "admin")) return back("error", "The Google sign-in expired. Please try again.");
  if (q.get("error") || !q.get("code")) return back("error", "Google access was not granted.");
  try {
    const t = await exchangeCode(q.get("code")!);
    if (!t.refresh_token) return back("error", "Google did not return a lasting permission. Remove the app in your Google account and connect again.");
    const scopes = t.scope.split(" ");
    const missing = Object.values(GOOGLE_SCOPES).filter((x) => !scopes.includes(x));
    const email = t.id_token ? JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url").toString()).email : null;
    await saveIntegration(state.org, "google", { status: "connected", secrets: { refresh_token: t.refresh_token }, scopes, account_label: email });
    return missing.length ? back("error", "Google is connected, but some permissions were not ticked. Tools that need them will fail until you reconnect.") : back("connected", "Google");
  } catch (e) { return back("error", (e as Error).message); }
}
