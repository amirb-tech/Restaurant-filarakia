import { db } from "../db";
import { logActivity } from "../activity";
import { callTool } from "../tools/gateway";
import { toolLabel } from "../tools/catalog";
import type { Agent, Organization, Task } from "../types";
import { postToConversation } from "./run-task";

/** Continues whatever a person's decision unblocks. The decision itself has already been written under that person's identity. */
export async function afterDecision(approvalId: string): Promise<void> {
  const sql = db();
  const [a] = await sql`select * from approvals where id = ${approvalId}`;
  if (!a || !["approved", "rejected"].includes(a.status)) return;
  const [agent] = await sql<Agent[]>`select * from agents where id = ${a.agent_id}`;
  const yes = a.status === "approved";

  if (a.kind === "deliverable") {
    await sql.begin(async (s) => {
      const [t] = await s<Task[]>`select * from tasks where id = ${a.task_id} and status = 'waiting_approval' for update`;
      if (!t) return;
      if (yes) {
        await s`update tasks set status = 'completed', completed_at = now(), attention = null where id = ${t.id}`;
        await logActivity({ org: a.organization_id, agent: a.agent_id, task: t.id, action: "task.completed", message: `Completed "${t.title}"`, level: "success" }, s as never);
        await postToConversation(s as never, t, agent, t.result ?? "");
      } else {
        await s`insert into task_context (organization_id, task_id, user_id, content) values (${a.organization_id}, ${t.id}, ${a.decided_by}, ${`Changes requested: ${a.decision_note || "please revise"}`})`;
        await s`update tasks set status = 'assigned', attention = null, run_after = now(), attempts = 0 where id = ${t.id}`;
      }
    });
    await sql`select rollup_performance(${a.agent_id}, (now() at time zone 'UTC')::date)`;
    return;
  }
  if (a.task_id) {
    // The worker carries out the action when it resumes, once every request of that task has been answered.
    await sql`update tasks t set status = 'assigned', attention = null, run_after = now() where t.id = ${a.task_id} and t.status = 'waiting_approval'
      and not exists (select 1 from approvals p where p.task_id = t.id and p.status = 'pending')`;
    return;
  }
  // Asked for in a conversation: nothing is waiting, so run it now.
  const say = (content: string) => sql`insert into conversation_messages (organization_id, conversation_id, role, content) values (${a.organization_id}, ${a.conversation_id}, 'system', ${content})`;
  const label = toolLabel(a.tool_key);
  if (!yes) { await say(`${label}: not approved.${a.decision_note ? ` ${a.decision_note}` : ""}`); return; }
  const claimed = await sql`update approvals set executed_at = now() where id = ${a.id} and executed_at is null returning id`;
  if (!claimed.length) return;
  const [org] = await sql<Organization[]>`select * from organizations where id = ${a.organization_id}`;
  const r = await callTool({ agent, org, conversationId: a.conversation_id ?? undefined }, a.tool_key, a.payload, { approved: true });
  const text = r.kind === "done" ? r.text : "Started.";
  await sql`update approvals set execution_result = ${text.slice(0, 5000)} where id = ${a.id}`;
  await say(r.kind === "done" && r.isError ? `${label} was approved but did not work: ${text.slice(0, 1000)}` : `${label}: done. ${text.slice(0, 1000)}`);
}

/** Cleans up what a cancelled task leaves behind when no worker is holding it. */
export async function afterCancel(taskId: string) {
  const sql = db();
  await sql`update task_executions set status = 'failed', error = 'Cancelled', error_kind = 'cancelled', finished_at = now(), state = null where task_id = ${taskId} and status in ('suspended','interrupted')`;
  await sql`update approvals set status = 'expired' where task_id = ${taskId} and status = 'pending'`;
}
