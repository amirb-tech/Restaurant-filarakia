import { after } from "next/server";
import { z } from "zod";
import { safeEqual } from "@/lib/crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { deliverTelegram, handleUpdate, type Update } from "@/lib/engine/telegram";
import { drain } from "@/lib/engine/tick";
import { loadIntegration } from "@/lib/integrations/store";

export const maxDuration = 300;
/** Messages from Telegram. Answered at once, because Telegram repeats a delivery that takes long. The work happens after the reply. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, no = () => new Response("Unauthorized", { status: 401 });
  if (!z.uuid().safeParse(id).success) return no();
  const [r] = await db()`select organization_id from integrations where id = ${id} and provider = 'telegram' and status <> 'disconnected'`;
  const i = r ? await loadIntegration(r.organization_id, "telegram") : null;
  if (!i?.secrets?.webhook_secret || !safeEqual(req.headers.get("x-telegram-bot-api-secret-token") ?? "", i.secrets.webhook_secret)) return no();
  const u = (await req.json().catch(() => null)) as Update | null;
  if (typeof u?.update_id !== "number") return new Response("Bad request", { status: 400 });
  after(async () => {
    try {
      await handleUpdate(r.organization_id, u);
      if (env().WORKER_MODE === "cron") await drain(50_000, r.organization_id); else await deliverTelegram(r.organization_id);
    } catch (e) { console.error("[telegram]", (e as Error).message); }
  });
  return Response.json({ ok: true });
}
