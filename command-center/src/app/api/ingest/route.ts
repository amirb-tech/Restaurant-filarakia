import { z } from "zod";
import { safeEqual } from "@/lib/crypto";
import { db } from "@/lib/db";
import { loadIntegration } from "@/lib/integrations/store";

const Metric = z.object({ source: z.string().trim().min(1).max(80), metric: z.string().trim().min(1).max(80), value: z.number().finite(), unit: z.string().max(20).default(""), date: z.iso.date() });
/** Business figures pushed by the customer's own systems. Sending the same source, metric and date again corrects the value. */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const org = token.match(/^cc_([0-9a-f-]{36})_/)?.[1];
  const i = org ? await loadIntegration(org, "business_data") : null;
  if (!org || !i?.secrets?.token || !safeEqual(i.secrets.token, token)) return Response.json({ error: "Invalid token" }, { status: 401 });
  const [{ ok }] = await db()`select hit_rate_limit(${`ingest:${org}`}, 120, 60) as ok`;
  if (!ok) return Response.json({ error: "Too many requests" }, { status: 429 });
  const p = z.union([z.array(Metric).min(1).max(500), Metric.transform((m) => [m])]).safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Expected { source, metric, value, unit?, date } or a list of them", details: z.treeifyError(p.error) }, { status: 400 });
  for (const m of p.data) await db()`insert into business_metrics (organization_id, source, metric, value, unit, period_date) values (${org}, ${m.source}, ${m.metric}, ${m.value}, ${m.unit}, ${m.date})
    on conflict (organization_id, source, metric, period_date) do update set value = excluded.value, unit = excluded.unit`;
  await db()`update integrations set status = 'connected', account_label = ${`Receiving from ${[...new Set(p.data.map((m) => m.source))].slice(0, 3).join(", ")}`}, last_checked_at = now(), last_error = null where id = ${i.id}`;
  return Response.json({ stored: p.data.length });
}
