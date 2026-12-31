import { db } from "@/lib/db";
export const dynamic = "force-dynamic";
export async function GET() {
  try { await db()`select 1`; return Response.json({ status: "ok" }); } catch { return Response.json({ status: "database unavailable" }, { status: 503 }); }
}
