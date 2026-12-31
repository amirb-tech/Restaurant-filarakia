import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { env } from "@/lib/env";
/** Finishes email confirmation and password reset links. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams, next = q.get("next") ?? "/", sb = await supabaseServer();
  const code = q.get("code"), hash = q.get("token_hash");
  const { error } = code ? await sb.auth.exchangeCodeForSession(code) : hash ? await sb.auth.verifyOtp({ type: (q.get("type") ?? "email") as "email", token_hash: hash }) : { error: new Error("missing") };
  return NextResponse.redirect(error ? `${env().APP_URL}/login?error=link` : `${env().APP_URL}${/^\/(?!\/|\\)/.test(next) ? next : "/"}`);
}
