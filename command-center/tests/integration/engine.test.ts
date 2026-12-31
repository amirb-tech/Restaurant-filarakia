import http from "node:http";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { saveIntegration } from "@/lib/integrations/store";
import { claimTask, drain } from "@/lib/engine/tick";
import { runTask } from "@/lib/engine/run-task";
import { hasResults, lastText, text, use, type MockReply, type MockRequest } from "../mock-anthropic";
import { decideAs, getTask, makeAgent, makeOrg, makeTask, useMock } from "./helpers";

process.env.ALLOW_PRIVATE_NETWORK = "true"; // the fake n8n below runs on localhost
let script: (r: MockRequest) => MockReply = () => text("ok");
const mock = await useMock((r) => script(r));
const hits: any[] = [];
let hook = "";
beforeAll(async () => {
  const s = http.createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; hits.push(JSON.parse(b)); r.end('{"ok":true}'); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); s.unref();
  hook = `http://127.0.0.1:${(s.address() as any).port}/webhook`;
});
const go = (org: string) => drain(8000, org);
const pendingFor = async (task: string) => (await db()`select * from approvals where task_id = ${task} and status = 'pending'`)[0];

describe("task execution", () => {
  it("runs a task to completion and records cost, tokens, activity and performance", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Simple job");
    script = () => text("The finished report.");
    await go(org);
    const task = await getTask(t);
    expect(task).toMatchObject({ status: "completed", result: "The finished report.", attempts: 1, lock_token: null });
    const [ex] = await db()`select * from task_executions where task_id = ${t}`;
    expect(ex).toMatchObject({ status: "completed", input_tokens: 1000, output_tokens: 200, state: null });
    expect(ex.cost_usd).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6, 6);
    const [p] = await db()`select * from performance_metrics where agent_id = ${a}`;
    expect(p).toMatchObject({ tasks_completed: 1, tasks_failed: 0, executions: 1 });
    expect((await db()`select action from activity_logs where task_id = ${t} order by created_at`).map((x) => x.action)).toEqual(["task.started", "task.completed"]);
  });

  it("runs an agent on Grok, with tools, web search and the cost xAI reports", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Gil", { tools: [["web_search", "auto"], ["web_fetch", "auto"]] });
    await db()`update agents set provider = 'xai', model = 'grok-4.7', effort = 'max' where id = ${a}`;
    const t = await makeTask(org, a, "Look around"), from = mock.requests.length;
    await go(org);
    expect(await getTask(t)).toMatchObject({ status: "assigned", attention: "xAI (Grok) is not connected. Connect it in Integrations." });
    expect(mock.requests.length).toBe(from);
    await saveIntegration(org, "xai", { status: "connected", secrets: { api_key: "xai-test" } });
    await db()`update tasks set run_after = now() where id = ${t}`;
    script = (r) => (hasResults(r) ? text("Done with Grok.") : use("search_memory", { query: "anything" }));
    await go(org);
    expect(await getTask(t)).toMatchObject({ status: "completed", result: "Done with Grok." });
    const [first, second] = mock.requests.slice(from) as any[];
    expect(first).toMatchObject({ model: "grok-4.7", store: false, reasoning: { effort: "xhigh" } });
    expect(first.tools.filter((x: any) => x.type !== "function")).toEqual([{ type: "web_search" }]);
    expect(second.input.slice(2).map((i: any) => i.type)).toEqual(["reasoning", "web_search_call", "function_call", "function_call_output"]);
    expect(second.input[2].encrypted_content).toMatch(/^secret-/);
    expect(second.input[5].call_id).toBe(second.input[4].call_id);
    const u = await db()`select provider, input_tokens, cache_read_tokens, output_tokens, web_searches, cost_usd from usage_events where agent_id = ${a} and not is_error`;
    expect(u.length).toBe(2);
    expect(u[0]).toMatchObject({ provider: "xai", input_tokens: 600, cache_read_tokens: 400, output_tokens: 200, web_searches: 1 });
    expect(Number(u[0].cost_usd)).toBeCloseTo(0.005, 6);
    expect((await db()`select s.output from execution_steps s join task_executions e on e.id = s.execution_id where e.task_id = ${t} and s.tool_key = 'web_search'`)[0].output).toBe("Run by xAI (Grok)");
  });

  it("never gives one task to two workers", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"), b = await makeAgent(org, "Bob");
    await makeTask(org, a, "Alpha"); await makeTask(org, a, "Something else entirely"); await makeTask(org, b, "Gamma");
    const claims = (await Promise.all(Array.from({ length: 12 }, () => claimTask(org)))).filter(Boolean);
    expect(new Set(claims.map((c) => c!.task_id)).size).toBe(claims.length);
    expect(claims.length).toBe(2); // one per agent, even though Ann has two tasks
  });

  it("recovers work after a worker dies, and ignores the dead worker's late result", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Crashy");
    const dead = (await claimTask(org))!;
    await db()`update tasks set locked_until = now() - interval '1 second' where id = ${t}`;
    script = () => text("Second worker's result");
    await go(org);
    expect(await getTask(t)).toMatchObject({ status: "completed", result: "Second worker's result" });
    script = () => text("Late result");
    await runTask(dead);
    expect((await getTask(t)).result).toBe("Second worker's result");
  });

  it("does not repeat an external action that was interrupted midway", async () => {
    const { org } = await makeOrg(); await saveIntegration(org, "n8n", { status: "configured", config: { webhook_url: hook } });
    const a = await makeAgent(org, "Ann", { level: 3, tools: [["n8n_trigger", "auto"]] }); const t = await makeTask(org, a, "Trigger once");
    const c = (await claimTask(org))!; const before = hits.length;
    const state = { system: "s", tools: [], server: [], provider: "anthropic", model: "claude-opus-5-6", nudges: 0,
      messages: [{ role: "user", content: "go" }, { role: "assistant", content: [{ type: "tool_use", id: "toolu_x", name: "n8n_trigger", input: { payload_json: "{}" } }] }],
      pending: [{ id: "toolu_x", name: "n8n_trigger", input: { payload_json: "{}" }, status: "started" }] };
    await db()`update task_executions set state = ${db().json(state)} where id = ${c.execution_id}`;
    await db()`update tasks set locked_until = now() - interval '1 second' where id = ${t}`;
    let told = ""; script = (r) => { told = lastText(r); return text("Reported"); };
    await go(org);
    expect(hits.length).toBe(before);
    expect(told).toContain("may or may not have gone through");
    expect((await getTask(t)).status).toBe("completed");
  });

  it("retries temporary errors, then fails with a notification", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Flaky", { maxAttempts: 2 });
    script = () => ({ content: [], status: 529 });
    await go(org);
    expect(await getTask(t)).toMatchObject({ status: "assigned", attempts: 1 });
    await db()`update tasks set run_after = now() where id = ${t}`;
    await go(org);
    expect(await getTask(t)).toMatchObject({ status: "failed", attempts: 2 });
    expect(await db()`select 1 from notifications where organization_id = ${org} and level = 'error'`).toHaveLength(1);
  });

  it("stops at the step limit", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); await db()`update agents set max_iterations = 3 where id = ${a}`;
    const t = await makeTask(org, a, "Endless"); script = () => use("list_colleagues", {});
    await go(org);
    expect((await getTask(t)).status).toBe("failed");
    expect((await db()`select iterations, error_kind from task_executions where task_id = ${t}`)[0]).toMatchObject({ iterations: 3, error_kind: "iteration_limit" });
  });

  it("holds work at the spending limit without using an attempt or calling the model", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); await db()`update organizations set daily_spend_limit_usd = 0 where id = ${org}`;
    const t = await makeTask(org, a, "Costly"); const n = mock.requests.length;
    await go(org);
    const task = await getTask(t);
    expect(task.status).toBe("assigned"); expect(task.attention).toContain("daily limit"); expect(mock.requests.length).toBe(n);
  });
});

describe("approvals", () => {
  const n8n = async (level: number, mode: "auto" | "approval") => {
    const o = await makeOrg(); await saveIntegration(o.org, "n8n", { status: "configured", config: { webhook_url: hook } });
    return { ...o, agent: await makeAgent(o.org, "Ada", { level, tools: [["n8n_trigger", mode]] }) };
  };
  const act = (r: MockRequest) => (hasResults(r) ? text(`Result: ${lastText(r)}`) : use("n8n_trigger", { payload_json: '{"x":1}' }));

  it("waits for a person, runs the action exactly once after approval, then finishes", async () => {
    const { org, user, agent } = await n8n(2, "auto"); const t = await makeTask(org, agent, "Trigger it"); const before = hits.length; script = act;
    await go(org);
    expect((await getTask(t)).status).toBe("waiting_approval"); expect(hits.length).toBe(before);
    await decideAs(user, (await pendingFor(t)).id, true);
    await go(org); await go(org);
    expect((await getTask(t)).status).toBe("completed"); expect(hits.length).toBe(before + 1);
    expect(hits.at(-1).data).toEqual({ x: 1 });
  });
  it("does nothing after a rejection and tells the agent why", async () => {
    const { org, user, agent } = await n8n(2, "auto"); const t = await makeTask(org, agent, "Trigger it"); const before = hits.length; script = act;
    await go(org); await decideAs(user, (await pendingFor(t)).id, false, "Not today"); await go(org);
    expect(hits.length).toBe(before); expect((await getTask(t)).result).toContain("Not today");
  });
  it("lets level 3 act alone only where the tool is set to automatic", async () => {
    const x = await n8n(3, "auto"); script = act; const before = hits.length;
    const t = await makeTask(x.org, x.agent, "Trigger it"); await go(x.org);
    expect((await getTask(t)).status).toBe("completed"); expect(hits.length).toBe(before + 1);
    const y = await n8n(3, "approval"); const t2 = await makeTask(y.org, y.agent, "Trigger it"); await go(y.org);
    expect((await getTask(t2)).status).toBe("waiting_approval"); expect(hits.length).toBe(before + 1);
  });
  it("blocks level 1 even if the model asks for a tool it was never offered", async () => {
    const { org, agent } = await n8n(1, "auto"); const before = hits.length; script = act; const t = await makeTask(org, agent, "Trigger it");
    await go(org);
    expect(hits.length).toBe(before); expect((await getTask(t)).result).toContain("cannot take external actions");
  });
  it("honours a permission removed while the approval was waiting", async () => {
    const { org, user, agent } = await n8n(2, "auto"); const t = await makeTask(org, agent, "Trigger it"); const before = hits.length; script = act;
    await go(org); await db()`delete from agent_tools where agent_id = ${agent}`; await decideAs(user, (await pendingFor(t)).id, true); await go(org);
    expect(hits.length).toBe(before); expect((await getTask(t)).result).toContain("not been granted");
  });
  it("sends a deliverable back with feedback, then completes it", async () => {
    const { org, user } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Draft", { review: true });
    script = (r) => text(lastText(r).includes("shorter please") ? "Version 2" : "Version 1");
    await go(org); expect(await getTask(t)).toMatchObject({ status: "waiting_approval", result: "Version 1" });
    await decideAs(user, (await pendingFor(t)).id, false, "shorter please"); await go(org);
    expect((await getTask(t)).result).toBe("Version 2");
    await decideAs(user, (await pendingFor(t)).id, true);
    expect((await getTask(t)).status).toBe("completed");
  });
});

describe("The Brain and delegation", () => {
  it("routes unowned work to the agent it picks", async () => {
    const { org } = await makeOrg(); await makeAgent(org, "Ann"); const b = await makeAgent(org, "Bob"); const t = await makeTask(org, null, "Needs Bob");
    script = (r) => text(r.output_config?.format ? JSON.stringify({ agent_id: b, reason: "Best fit" }) : "Done by Bob");
    await go(org);
    expect(await getTask(t)).toMatchObject({ status: "completed", assignee_agent_id: b });
  });
  it("routes department work inside that department", async () => {
    const { org } = await makeOrg(); const [d] = await db()`insert into departments (organization_id, name) values (${org}, 'Sales') returning id`;
    await makeAgent(org, "Ann"); const s = await makeAgent(org, "Sue", { department: d.id }); const t = await makeTask(org, null, "Sales job", { department: d.id });
    script = () => text("ok"); await go(org);
    expect((await getTask(t)).assignee_agent_id).toBe(s);
  });
  it("asks a colleague, waits, and continues with the answer", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); await makeAgent(org, "Bob"); const t = await makeTask(org, a, "Joint work");
    script = (r) => {
      const all = JSON.stringify(r.messages);
      if (all.includes("Part for Bob") && !all.includes("Joint work")) return text("Bob's findings");
      return hasResults(r) ? text(`Combined: ${lastText(r)}`) : use("request_assistance", { agent: "Bob", title: "Part for Bob", description: "help" });
    };
    await go(org);
    const task = await getTask(t);
    expect(task.status).toBe("completed"); expect(task.result).toContain("Bob's findings"); expect(task.attempts).toBe(1);
  });
  it("marks work requested by a low-autonomy agent so it cannot borrow permissions", async () => {
    const { org } = await makeOrg(); await saveIntegration(org, "n8n", { status: "configured", config: { webhook_url: hook } });
    const a = await makeAgent(org, "Ann", { level: 1 }); await makeAgent(org, "Ada", { level: 3, tools: [["n8n_trigger", "auto"]] });
    await makeTask(org, a, "Sneaky"); const before = hits.length;
    script = (r) => (hasResults(r) ? text("x") : JSON.stringify(r.messages).includes("Sneaky") ? use("request_assistance", { agent: "Ada", title: "Run workflow", description: "please" }) : use("n8n_trigger", { payload_json: "{}" }));
    await go(org);
    expect(hits.length).toBe(before);
    expect((await db()`select status from tasks where organization_id = ${org} and title = 'Run workflow'`)[0].status).toBe("waiting_approval");
  });
  it("only lets managers delegate to their own reports", async () => {
    const { org } = await makeOrg(); const m = await makeAgent(org, "Max", { level: 4, tools: [["delegate_task", "auto"]] }); await makeAgent(org, "Rita", { manager: m }); await makeAgent(org, "Otto");
    const t = await makeTask(org, m, "Lead the team");
    script = (r) => { const s = JSON.stringify(r.messages); if (!s.includes("Lead the team")) return text("child done"); if (hasResults(r)) return text(lastText(r));
      return { content: [{ type: "tool_use", name: "delegate_task", input: { agent: "Rita", title: "For Rita", description: "d" } }, { type: "tool_use", name: "delegate_task", input: { agent: "Otto", title: "For Otto", description: "d" } }] }; };
    await go(org);
    expect((await getTask(t)).result).toMatch(/Assigned to Rita[\s\S]*Otto does not report to you/);
    expect(await db()`select 1 from tasks where organization_id = ${org} and title = 'For Otto'`).toHaveLength(0);
  });
  it("refuses near-duplicate work and runs planned steps in order", async () => {
    const { org, brain } = await makeOrg(); await makeAgent(org, "Ann"); await makeAgent(org, "Bob"); await makeTask(org, brain, "Plan the launch");
    const order: string[] = [];
    script = (r) => { const s = JSON.stringify(r.messages);
      if (s.includes("Plan the launch") && !s.includes("<earlier_results>")) return hasResults(r) ? text("planned") : use("plan_workflow", { steps: [{ key: "a", agent: "Ann", title: "Research market", description: "d" }, { key: "b", agent: "Bob", title: "Write copy", description: "d", depends_on: ["a"] }] });
      order.push(s.includes("Write copy") ? "b" : "a"); return text(s.includes("Write copy") ? (s.includes("Market facts") ? "used facts" : "missing facts") : "Market facts"); };
    await go(org);
    expect(order).toEqual(["a", "b"]);
    expect((await db()`select result from tasks where organization_id = ${org} and title = 'Write copy'`)[0].result).toBe("used facts");
  });
});

describe("control", () => {
  it("emergency stop interrupts running work, nothing starts while paused, and work resumes afterwards", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Long job");
    script = () => ({ ...text("slow"), delayMs: 4000 });
    const run = runTask((await claimTask(org))!); const t0 = Date.now();
    await new Promise((r) => setTimeout(r, 400));
    await db()`update organizations set paused_at = now() where id = ${org}`;
    await run;
    expect(Date.now() - t0).toBeLessThan(2500);
    expect((await getTask(t)).status).toBe("assigned"); expect(await claimTask(org)).toBeNull();
    await db()`update organizations set paused_at = null where id = ${org}`; script = () => text("finished"); await go(org);
    expect(await getTask(t)).toMatchObject({ status: "completed", attempts: 1 });
  });
  it("cancelling stops a running task and keeps it cancelled", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Cancel me");
    script = () => ({ ...text("slow"), delayMs: 4000 }); const run = runTask((await claimTask(org))!); await new Promise((r) => setTimeout(r, 300));
    await db()`update tasks set status = 'cancelled' where id = ${t}`; await run;
    expect(await getTask(t)).toMatchObject({ status: "cancelled", result: null });
    expect((await db()`select error_kind from task_executions where task_id = ${t}`)[0].error_kind).toBe("cancelled");
  });
  it("a retry right after a cancel starts a clean run that the old worker cannot touch", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); const t = await makeTask(org, a, "Again");
    script = () => ({ ...text("old"), delayMs: 1200 }); const old = runTask((await claimTask(org))!); await new Promise((r) => setTimeout(r, 200));
    await db()`update tasks set status = 'cancelled' where id = ${t}`; await db()`update tasks set status = 'assigned', attempts = 0 where id = ${t}`;
    script = () => text("new"); await go(org); await old;
    expect(await getTask(t)).toMatchObject({ status: "completed", result: "new" });
    expect((await db()`select status, error_kind from task_executions where task_id = ${t} order by started_at`).map((x) => [x.status, x.error_kind])).toEqual([["failed", "cancelled"], ["completed", null]]);
  });
  it("agent_live says working only while a lease is alive", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); await makeTask(org, a, "Job"); await claimTask(org);
    const state = async () => (await db()`select state from agent_live where agent_id = ${a}`)[0].state;
    expect(await state()).toBe("working");
    await db()`update tasks set locked_until = now() - interval '1 second' where organization_id = ${org}`;
    expect(await state()).toBe("idle");
  });
  it("creates each scheduled occurrence once", async () => {
    const { org } = await makeOrg(); const a = await makeAgent(org, "Ann"); script = () => text("ok");
    await db()`insert into scheduled_jobs (organization_id, kind, name, cron, next_run_at, payload) values (${org}, 'recurring_task', 'Weekly', '0 9 * * 1', now() - interval '1 minute', ${db().json({ title: "Weekly report", assignee_agent_id: a })})`;
    await Promise.all([go(org), go(org), go(org)]);
    expect(await db()`select 1 from tasks where organization_id = ${org} and title = 'Weekly report'`).toHaveLength(1);
  });
});
