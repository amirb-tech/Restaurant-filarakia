import { asUser, db } from "../db";
import { afterDecision } from "./approvals";

/** Records a person's decision under their own identity, so the database checks their role, and continues the work. False when it was already decided. */
export async function decideAs(orgId: string, userId: string, v: { id: string; approve: boolean; note?: string }): Promise<boolean> {
  const r = await asUser(userId, async (q) => {
    const x = await q`update approvals set status = ${v.approve ? "approved" : "rejected"}, decided_by = ${userId}, decided_at = now(), decision_note = ${v.note || null} where id = ${v.id} and organization_id = ${orgId} and status = 'pending' returning summary, task_id`;
    if (x.length) await q`insert into activity_logs (organization_id, user_id, task_id, action, message, level) values (${orgId}, ${userId}, ${x[0].task_id}, ${v.approve ? "approval.approved" : "approval.rejected"}, ${`${v.approve ? "Approved" : "Rejected"}: ${x[0].summary}`}, ${v.approve ? "success" : "warning"})`;
    return x;
  });
  if (!r.length) return false;
  await afterDecision(v.id);
  await db()`update notifications set read_at = now() where organization_id = ${orgId} and dedupe_key = ${`approval:${r[0].task_id}`} and read_at is null`;
  return true;
}
