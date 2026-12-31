import { db } from "../db";
import { getProvider, LlmError, type LlmRequest, type LlmResponse } from "../llm";
import type { Agent, Organization } from "../types";

export class BudgetError extends Error {}
export class NotConfiguredError extends Error {}

/** Day and month boundaries follow the organization's time zone. */
export async function spend(orgId: string, agentId?: string) {
  const [r] = await db()`select
      coalesce(sum(u.cost_usd) filter (where u.created_at >= date_trunc('day', now() at time zone o.timezone) at time zone o.timezone), 0) as today,
      coalesce(sum(u.cost_usd), 0) as month,
      coalesce(sum(u.cost_usd) filter (where u.agent_id = ${agentId ?? null} and u.created_at >= date_trunc('day', now() at time zone o.timezone) at time zone o.timezone), 0) as agent_today
    from organizations o left join usage_events u on u.organization_id = o.id and u.created_at >= date_trunc('month', now() at time zone o.timezone) at time zone o.timezone
    where o.id = ${orgId} group by o.id`;
  return r as unknown as { today: number; month: number; agent_today: number };
}

export async function assertBudget(orgId: string, agentId: string) {
  const [l] = await db()`select o.daily_spend_limit_usd as day, o.monthly_spend_limit_usd as month, a.daily_spend_limit_usd as agent, a.name from organizations o, agents a where o.id = ${orgId} and a.id = ${agentId}`;
  const s = await spend(orgId, agentId);
  if (s.today >= l.day) throw new BudgetError(`The organization's daily limit of $${l.day} is reached`);
  if (s.month >= l.month) throw new BudgetError(`The organization's monthly limit of $${l.month} is reached`);
  if (s.agent_today >= l.agent) throw new BudgetError(`${l.name}'s daily limit of $${l.agent} is reached`);
}

/** The only way the app calls a model: checks the budget first and records what it cost afterwards, including failures. */
export async function meteredCall(ctx: { org: Pick<Organization, "id">; agent: Pick<Agent, "id" | "provider" | "model" | "effort">; source: "task" | "chat" | "routing" | "briefing"; executionId?: string }, req: Omit<LlmRequest, "model"> & { model?: string }): Promise<LlmResponse & { costUsd: number }> {
  const provider = await getProvider(ctx.org.id, ctx.agent.provider);
  if (!provider) throw new NotConfiguredError(`${ctx.agent.provider === "openai" ? "OpenAI" : "Anthropic"} is not connected`);
  await assertBudget(ctx.org.id, ctx.agent.id);
  const model = req.model ?? ctx.agent.model, t0 = Date.now();
  const save = (v: { model: string; i: number; o: number; cr: number; cw: number; ws: number; cost: number; err?: string }) => db()`
    insert into usage_events (organization_id, agent_id, execution_id, source, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, web_searches, cost_usd, latency_ms, is_error, error)
    values (${ctx.org.id}, ${ctx.agent.id}, ${ctx.executionId ?? null}, ${ctx.source}, ${provider.id}, ${v.model}, ${v.i}, ${v.o}, ${v.cr}, ${v.cw}, ${v.ws}, ${v.cost}, ${Date.now() - t0}, ${Boolean(v.err)}, ${v.err ?? null})`;
  try {
    const r = await provider.run({ effort: ctx.agent.effort, ...req, model });
    const costUsd = provider.cost(r.model, r.usage);
    await save({ model: r.model, i: r.usage.input, o: r.usage.output, cr: r.usage.cacheRead, cw: r.usage.cacheWrite, ws: r.usage.webSearches, cost: costUsd });
    return { ...r, costUsd };
  } catch (e) {
    if (!(e instanceof LlmError && e.kind === "aborted")) await save({ model, i: 0, o: 0, cr: 0, cw: 0, ws: 0, cost: 0, err: (e as Error).message });
    throw e;
  }
}
