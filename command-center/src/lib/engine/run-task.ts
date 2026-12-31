import { db, type Json, type Tx } from "../db";
import { logActivity, notify } from "../activity";
import { LlmError, textOf, type Block, type Msg, type ToolSpec } from "../llm";
import { availableTools, callTool, requestApproval } from "../tools/gateway";
import { toolMeta } from "../tools/catalog";
import type { ToolContext } from "../tools/handlers";
import type { Agent, Organization, Task } from "../types";
import { BudgetError, meteredCall, NotConfiguredError } from "./metered";
import { buildSystemPrompt, buildTaskMessage } from "./prompt";

export const LEASE_SECONDS = 45;
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS ?? 5000);

type Pending = { id: string; name: string; input: unknown; status: "new" | "started" | "done" | "approval" | "waiting"; output?: string; isError?: boolean; approvalId?: string; taskIds?: string[] };
/** Everything needed to continue on another machine. The transcript is append-only and the instructions are frozen at the start. */
interface State { system: string; tools: ToolSpec[]; server: ("web_search" | "web_fetch")[]; provider: Agent["provider"]; model: string; messages: Msg[]; container?: string; pending?: Pending[]; nudges: number }

class Stop extends Error { constructor(public why: "lost" | "cancelled" | "paused") { super(why); } }
class TaskError extends Error { constructor(message: string, public kind: string, public retryable: boolean) { super(message); } }

export async function runTask(claim: { task_id: string; execution_id: string; token: string }): Promise<void> {
  const sql = db();
  const [task] = await sql<Task[]>`select * from tasks where id = ${claim.task_id}`;
  const [agent] = await sql<Agent[]>`select * from agents where id = ${task.assignee_agent_id}`;
  const [org] = await sql<Organization[]>`select * from organizations where id = ${task.organization_id}`;
  const [ex] = await sql`select * from task_executions where id = ${claim.execution_id}`;
  const started = Date.now();
  let state = ex.state as State | null, iterations: number = ex.iterations;
  const abort = new AbortController();
  let stopWhy: Stop["why"] | null = null;
  const beat = setInterval(async () => {
    try {
      const [{ r }] = await sql`select renew_task(${task.id}, ${claim.token}, ${LEASE_SECONDS}) as r`;
      if (r !== "ok" && !stopWhy) { stopWhy = r; abort.abort(); }
    } catch { /* a missed beat is fine: the lease outlives several */ }
  }, HEARTBEAT_MS);
  const activeMs = () => Number(ex.active_ms) + Date.now() - started;
  const timeout = setTimeout(() => abort.abort(), Math.max(0, agent.timeout_seconds * 1000 - Number(ex.active_ms)));

  /** Writes only while this worker still owns the task, so a worker that lost its lease cannot overwrite newer work. */
  const fenced = <T>(fn: (s: Tx) => Promise<T>) => sql.begin(async (s) => {
    const [t] = await s`select status, lock_token from tasks where id = ${task.id} for update`;
    if (t?.status === "cancelled") throw new Stop("cancelled");
    if (t?.status !== "running" || t.lock_token !== claim.token) throw new Stop("lost");
    return fn(s as unknown as Tx);
  }) as Promise<T>;
  const save = () => fenced((s) => s`update task_executions set state = ${s.json(state as unknown as Json)}, iterations = ${iterations}, active_ms = ${activeMs()} where id = ${ex.id}`);
  const guard = async () => {
    if (stopWhy) throw new Stop(stopWhy);
    if (activeMs() > agent.timeout_seconds * 1000) throw new TaskError(`Stopped after ${agent.timeout_seconds} seconds, the time limit for ${agent.name}`, "timeout", false);
    const [{ r }] = await sql`select renew_task(${task.id}, ${claim.token}, ${LEASE_SECONDS}) as r`;
    if (r !== "ok") throw new Stop(r);
  };
  const ctx: ToolContext = { agent, org, task, conversationId: task.conversation_id ?? undefined, signal: abort.signal };

  try {
    if (!state) {
      const t = await availableTools(agent, org, false);
      state = { system: await buildSystemPrompt(agent, org, "task"), tools: t.specs, server: t.server, provider: agent.provider, model: agent.model,
        messages: [{ role: "user", content: await buildTaskMessage(task, agent) }], nudges: 0 };
      await save();
      await logActivity({ org: org.id, agent: agent.id, task: task.id, action: "task.started", message: `Started "${task.title}"` });
    } else await logActivity({ org: org.id, agent: agent.id, task: task.id, action: "task.resumed", message: `Resumed "${task.title}"` });

    for (;;) {
      if (state.pending) {
        const parked = await settle(state, ctx, ex.id, guard, save);
        if (parked) {
          state = parked.state;
          await fenced((s) => park(s, task, agent, ex.id, state!, parked.approvals, activeMs(), iterations));
          return;
        }
        state.messages.push({ role: "user", content: state.pending.map((p) => ({ type: "tool_result" as const, tool_use_id: p.id, content: p.output || "(no output)", ...(p.isError ? { is_error: true } : {}) })) });
        state.pending = undefined;
        await save();
      }
      await guard();
      if (iterations >= agent.max_iterations) throw new TaskError(`Stopped after ${agent.max_iterations} steps, the limit for ${agent.name}`, "iteration_limit", false);
      iterations++;
      const r = await meteredCall({ org, agent: { ...agent, provider: state.provider, model: state.model }, source: "task", executionId: ex.id },
        { system: state.system, messages: state.messages, tools: state.tools, serverTools: state.server, container: state.container, signal: abort.signal });
      state.container = r.container ?? state.container;
      await fenced(async (s) => {
        await s`update task_executions set input_tokens = input_tokens + ${r.usage.input + r.usage.cacheRead + r.usage.cacheWrite}, output_tokens = output_tokens + ${r.usage.output}, cost_usd = cost_usd + ${r.costUsd}, model = ${r.model} where id = ${ex.id}`;
        const text = textOf(r.content);
        if (text) await s`insert into execution_steps (organization_id, execution_id, kind, output) values (${org.id}, ${ex.id}, 'message', ${text.slice(0, 50_000)})`;
        for (const b of r.content) if (b.type === "server_tool_use") await s`insert into execution_steps (organization_id, execution_id, kind, tool_key, input, output) values (${org.id}, ${ex.id}, 'tool', ${b.name}, ${s.json(b.input as Json)}, 'Run by Anthropic')`;
      });

      if (r.stop === "refusal") throw new TaskError(`The model declined this task${r.stopDetail ? ` (${r.stopDetail})` : ""}`, "refusal", false);
      if (r.stop === "invalid") throw new TaskError(`Unexpected reply from the model (${r.stopDetail})`, "model", true);
      if (r.stop === "max_tokens" && r.content.some((b) => b.type === "tool_use")) throw new TaskError("The reply was cut off in the middle of a tool call", "max_tokens", true);
      state.messages.push({ role: "assistant", content: r.content });

      if (r.stop === "tool_use") {
        state.pending = r.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input, status: "new" }));
        if (!state.pending.length) throw new TaskError("The model asked for a tool without naming one", "model", true);
        await save();
      } else if (r.stop === "pause") {
        await save();
      } else if (r.stop === "max_tokens") {
        if (state.nudges++ >= 3) throw new TaskError("The result is too long to finish", "max_tokens", false);
        state.messages.push({ role: "user", content: "You reached the length limit. Continue exactly where you stopped." });
        await save();
      } else {
        const tail: string[] = [];
        for (let i = state.messages.length - 1; i >= 0; i--) { // stitch a deliverable that was continued across length limits
          const m = state.messages[i];
          if (m.role === "assistant") { tail.unshift(textOf(m.content as Block[])); } else if (!(typeof m.content === "string" && m.content.startsWith("You reached the length limit"))) break;
        }
        const result = tail.join("").trim();
        if (!result) {
          if (state.nudges++ >= 3) throw new TaskError("The agent finished without a result", "empty", true);
          state.messages.push({ role: "user", content: "Write the result of the task now." });
          await save();
          continue;
        }
        await fenced((s) => finish(s, task, agent, ex.id, result, activeMs(), iterations));
        await rollup(agent.id);
        return;
      }
    }
  } catch (e) {
    await handleFailure(e, stopWhy);
    await rollup(agent.id);
  } finally { clearInterval(beat); clearTimeout(timeout); }

  async function handleFailure(err: unknown, why: Stop["why"] | null) {
    const e = why ? new Stop(why) : err;
    const base = { org: org.id, agent: agent.id, task: task.id };
    if (e instanceof Stop) {
      if (e.why === "lost") return; // another worker owns it now
      if (e.why === "cancelled") {
        await sql`update task_executions set status = 'failed', error = 'Cancelled', error_kind = 'cancelled', finished_at = now(), state = null, active_ms = ${activeMs()} where id = ${ex.id} and status = 'running'`;
        return;
      }
      await release("interrupted", null, 0);
      await logActivity({ ...base, action: "task.interrupted", message: `Stopped working on "${task.title}" because of a pause`, level: "warning" });
      return;
    }
    if (e instanceof NotConfiguredError || e instanceof BudgetError) {
      const msg = e.message + (e instanceof BudgetError ? ". It will try again later." : ". Connect it in Integrations.");
      await release("suspended", msg, e instanceof BudgetError ? 900 : 60);
      await notify(org.id, { level: "warning", title: e.message, body: `"${task.title}" is waiting.`, link: e instanceof BudgetError ? "/settings" : "/integrations", key: `blocked:${e.message}` });
      return;
    }
    const timedOut = activeMs() + 100 >= agent.timeout_seconds * 1000;
    const kind = timedOut ? "timeout" : e instanceof TaskError ? e.kind : e instanceof LlmError ? `llm_${e.kind}` : "internal";
    const message = timedOut ? `Stopped after ${agent.timeout_seconds} seconds, the time limit for ${agent.name}` : e instanceof Error ? e.message : String(e);
    const retryable = !timedOut && (e instanceof TaskError || e instanceof LlmError ? e.retryable : true);
    if (kind === "internal") console.error("[engine] task failed", task.id, e);
    await fenced(async (s) => {
      const [t] = await s`select attempts, max_attempts from tasks where id = ${task.id}`;
      const again = retryable && t.attempts < t.max_attempts;
      const wait = Math.min(600, 15 * 2 ** (t.attempts - 1));
      await s`update task_executions set status = 'failed', error = ${message}, error_kind = ${kind}, finished_at = now(), state = null, iterations = ${iterations}, active_ms = ${activeMs()} where id = ${ex.id}`;
      await s`update tasks set status = ${again ? "assigned" : "failed"}, error = ${message}, lock_token = null, locked_until = null, run_after = now() + make_interval(secs => ${again ? wait : 0}),
        attention = ${again ? `Attempt ${t.attempts} of ${t.max_attempts} failed. Trying again in ${wait} seconds.` : null}, completed_at = ${again ? null : new Date()} where id = ${task.id}`;
      await logActivity({ ...base, action: again ? "task.retrying" : "task.failed", message: `${again ? "Will retry" : "Failed"} "${task.title}": ${message}`, level: again ? "warning" : "error" }, s);
      if (!again) {
        await notify(org.id, { level: "error", title: `${agent.name} could not finish "${task.title}"`, body: message, link: `/tasks/${task.id}` }, s);
        await postToConversation(s, task, agent, `I could not finish "${task.title}": ${message}`);
      }
    }).catch((x) => { if (!(x instanceof Stop)) throw x; });
  }
  /** Puts the task back in the queue without using up an attempt. */
  async function release(status: "interrupted" | "suspended", attention: string | null, delay: number) {
    await sql.begin(async (s) => {
      const u = await s`update tasks set status = 'assigned', lock_token = null, locked_until = null, attention = ${attention}, run_after = now() + make_interval(secs => ${delay}) where id = ${task.id} and lock_token = ${claim.token} and status = 'running' returning id`;
      if (u.length) await s`update task_executions set status = ${status}, active_ms = ${activeMs()}, iterations = ${iterations} where id = ${ex.id}`;
    });
  }
}

async function rollup(agentId: string) { await db()`select rollup_performance(${agentId}, (now() at time zone 'UTC')::date)`; }

/**
 * Works through the tool calls of the last reply. Returns null when every call has a result, otherwise what to wait for.
 * A call is marked "started" and saved before it runs: if the worker dies in between, it is reported as uncertain instead of repeated.
 */
async function settle(state: State, ctx: ToolContext, executionId: string, guard: () => Promise<void>, save: () => Promise<unknown>) {
  const approvals: { call: Pending; reason: string; summary: string; input: unknown }[] = [];
  for (const p of state.pending!) {
    if (p.status === "done") continue;
    if (p.status === "started") {
      const safe = toolMeta(p.name)?.risk === "read" && !["request_assistance", "escalate_to_ceo"].includes(p.name);
      if (!safe) { Object.assign(p, { status: "done", isError: true, output: "This action was interrupted and may or may not have gone through. Check before trying again." }); continue; }
    }
    let approved = false;
    if (p.status === "approval") {
      const [a] = await db()`select status, decision_note, executed_at from approvals where id = ${p.approvalId!}`;
      if (a.status === "pending") continue;
      if (a.status !== "approved") { Object.assign(p, { status: "done", isError: true, output: `The CEO did not approve this.${a.decision_note ? ` Note: ${a.decision_note}` : ""} Do not try the same action again; continue without it.` }); continue; }
      const claimed = await db()`update approvals set executed_at = now() where id = ${p.approvalId!} and status = 'approved' and executed_at is null returning id`;
      if (!claimed.length) { Object.assign(p, { status: "done", isError: true, output: "This action was already started once and may have gone through. Check before trying again." }); continue; }
      approved = true;
    }
    if (p.status === "waiting") {
      const rows = await db()`select t.title, t.status, t.result, t.error, a.name from tasks t left join agents a on a.id = t.assignee_agent_id where t.id = any(${p.taskIds!})`;
      if (rows.some((r) => !["completed", "failed", "cancelled"].includes(r.status))) continue;
      Object.assign(p, { status: "done", isError: rows.every((r) => r.status !== "completed"), output: rows.map((r) => (r.status === "completed" ? `${r.name} finished "${r.title}":\n\n${(r.result ?? "").slice(0, 40_000)}` : `${r.name} did not finish "${r.title}" (${r.status}${r.error ? `: ${r.error}` : ""}).`)).join("\n\n") });
      continue;
    }
    await guard();
    p.status = "started";
    await save();
    const r = await callTool(ctx, p.name, p.input, { approved, executionId });
    if (r.kind === "done") Object.assign(p, { status: "done", output: r.text, isError: r.isError });
    else if (r.kind === "wait") Object.assign(p, { status: "waiting", taskIds: r.taskIds });
    else { p.status = "approval"; approvals.push({ call: p, reason: r.reason, summary: r.summary, input: r.input }); }
    if (approved) await db()`update approvals set execution_result = ${(r.kind === "done" ? r.text : "Started").slice(0, 5000)} where id = ${p.approvalId!}`;
    // An approval request is saved together with the parked state, so a restart in between simply asks again.
    if (r.kind === "approval") p.status = "new";
    await save();
  }
  for (const a of approvals) a.call.status = "approval";
  return state.pending!.every((p) => p.status === "done") ? null : { state, approvals: approvals.map((a) => ({ ...a, ctx, executionId })) };
}

type NewApproval = { call: Pending; reason: string; summary: string; input: unknown; ctx: ToolContext; executionId: string };
/** Saves the paused state, its approval requests and its dependencies in one transaction. */
async function park(s: Tx, task: Task, agent: Agent, exId: string, state: State, approvals: NewApproval[], ms: number, iterations: number) {
  await s`select set_config('app.actor_agent', ${agent.id}, true)`;
  for (const a of approvals) a.call.approvalId = await requestApproval(a.ctx, { tool: a.call.name, toolUseId: a.call.id, input: a.input, summary: a.summary, reason: a.reason, executionId: a.executionId }, s);
  const open = state.pending!.filter((p) => p.status === "approval").map((p) => p.approvalId!);
  const [{ n }] = open.length ? await s`select count(*)::int as n from approvals where id = any(${open}) and status = 'pending'` : [{ n: 0 }];
  const children = state.pending!.filter((p) => p.status === "waiting").flatMap((p) => p.taskIds!);
  for (const c of children) await s`insert into task_dependencies (organization_id, task_id, depends_on_id, kind) values (${task.organization_id}, ${task.id}, ${c}, 'waits_for') on conflict do nothing`;
  const names = children.length ? await s`select distinct a.name from tasks t join agents a on a.id = t.assignee_agent_id where t.id = any(${children}) and t.status not in ('completed','failed','cancelled')` : [];
  await s`update task_executions set state = ${s.json(state as unknown as Json)}, status = 'suspended', active_ms = ${ms}, iterations = ${iterations} where id = ${exId}`;
  await s`update tasks set status = ${n > 0 ? "waiting_approval" : "assigned"}, lock_token = null, locked_until = null, run_after = now(),
    attention = ${n > 0 ? approvals[0]?.summary ?? "Waiting for your approval" : names.length ? `Waiting for ${names.map((x) => x.name).join(", ")}` : null} where id = ${task.id}`;
  if (approvals.length) await notify(task.organization_id, { level: "warning", title: approvals[0].summary, body: `For "${task.title}"`, link: "/approvals", key: `approval:${task.id}` }, s);
}

async function finish(s: Tx, task: Task, agent: Agent, exId: string, result: string, ms: number, iterations: number) {
  await s`update task_executions set status = 'completed', output = ${result}, finished_at = now(), state = null, active_ms = ${ms}, iterations = ${iterations} where id = ${exId}`;
  if (task.review_required) {
    await s`update tasks set status = 'waiting_approval', result = ${result}, lock_token = null, locked_until = null, attention = 'Ready for your review' where id = ${task.id}`;
    await s`insert into approvals (organization_id, kind, agent_id, task_id, execution_id, payload, summary, reason) values (${task.organization_id}, 'deliverable', ${agent.id}, ${task.id}, ${exId}, ${s.json({ result: result.slice(0, 50_000) })}, ${`${agent.name} finished "${task.title}"`}, 'You asked to review the result.')`;
    await logActivity({ org: task.organization_id, agent: agent.id, task: task.id, action: "task.review", message: `Submitted "${task.title}" for review`, level: "warning" }, s);
    await notify(task.organization_id, { level: "info", title: `Review: ${task.title}`, body: `${agent.name} has finished.`, link: "/approvals", key: `approval:${task.id}` }, s);
    return;
  }
  await s`update tasks set status = 'completed', result = ${result}, lock_token = null, locked_until = null, attention = null, completed_at = now() where id = ${task.id}`;
  await logActivity({ org: task.organization_id, agent: agent.id, task: task.id, action: "task.completed", message: `Completed "${task.title}"`, level: "success" }, s);
  await postToConversation(s, task, agent, result);
}

export async function postToConversation(s: Tx, task: Pick<Task, "id" | "organization_id" | "title" | "conversation_id">, agent: Pick<Agent, "id" | "name">, text: string) {
  if (!task.conversation_id) return;
  await s`insert into conversation_messages (organization_id, conversation_id, role, content, meta) values (${task.organization_id}, ${task.conversation_id}, 'assistant', ${text}, ${s.json({ agent_id: agent.id, agent_name: agent.name, task_id: task.id, task_title: task.title })})`;
  await s`update agent_conversations set updated_at = now() where id = ${task.conversation_id}`;
}
