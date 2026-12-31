import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { beat, drain } from "@/lib/engine/tick";
export const maxDuration = 300;
export async function GET(req: Request) {
  const secret = env().CRON_SECRET;
  if (!secret || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });
  await beat("cron");
  const timer = setInterval(() => void beat("cron").catch(() => {}), 15_000);
  try { return Response.json({ ran: await drain(50_000) }); } finally { clearInterval(timer); }
}
