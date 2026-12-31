import { NextResponse } from "next/server";
import { atLeast, getSession } from "@/lib/auth";
import { sign } from "@/lib/crypto";
import { env } from "@/lib/env";
import { googleAuthUrl, googleConfigured } from "@/lib/integrations/google";
export async function GET() {
  const s = await getSession();
  if (!s || !atLeast(s.role, "admin")) return NextResponse.redirect(`${env().APP_URL}/integrations?error=${encodeURIComponent("Only an admin can connect Google.")}`);
  if (!googleConfigured()) return NextResponse.redirect(`${env().APP_URL}/integrations?error=${encodeURIComponent("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server first.")}`);
  return NextResponse.redirect(googleAuthUrl(sign({ org: s.org.id, user: s.user.id }, 600)));
}
