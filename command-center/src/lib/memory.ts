import { asAgent, db } from "./db";
import type { Agent } from "./types";

/**
 * What one agent may read: its own memory, memory other agents chose to share, organization and knowledge entries,
 * and its own department's memory. Another agent's private memory is never included. THE BRAIN reads every department.
 */
export async function searchMemory(agent: Pick<Agent, "id" | "organization_id" | "department_id" | "kind">, query: string, limit = 8) {
  const terms = (query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).slice(0, 12);
  if (!terms.length) return [];
  const q = terms.map((t) => `${t}:*`).join(" | ");
  return db()<{ layer: string; title: string; content: string; author: string | null; updated_at: Date; rank: number }[]>`
    with q as (select to_tsquery('simple', ${q}) as q)
    select * from (
      select case when m.agent_id = ${agent.id} then 'own memory' else 'shared by ' || a.name end as layer, m.title, left(m.content, 4000) as content, a.name as author, m.updated_at,
        ts_rank(m.search, q.q) * (1 + m.importance / 10.0) as rank
        from agent_memory m join agents a on a.id = m.agent_id, q
        where m.organization_id = ${agent.organization_id} and m.search @@ q.q and (m.agent_id = ${agent.id} or m.visibility = 'shared')
      union all
      select case o.scope when 'department' then 'department memory: ' || d.name when 'knowledge' then 'knowledge base' else 'organization memory' end, o.title, left(o.content, 4000), null, o.updated_at,
        ts_rank(o.search, q.q) * (1 + o.importance / 10.0)
        from organizational_memory o left join departments d on d.id = o.department_id, q
        where o.organization_id = ${agent.organization_id} and o.search @@ q.q
          and (o.scope <> 'department' or ${agent.kind === "brain"} or o.department_id = ${agent.department_id})
    ) r order by rank desc limit ${limit}`;
}

/** Memory that is always placed in an agent's instructions. */
export async function standingMemory(agent: Agent) {
  const own = agent.memory_enabled && agent.memory_limit > 0
    ? await db()`select title, content from agent_memory where agent_id = ${agent.id} order by importance desc, updated_at desc limit ${agent.memory_limit}` : [];
  const org = await db()`
    select o.scope, o.kind, o.title, left(o.content, 1500) as content, d.name as department from organizational_memory o left join departments d on d.id = o.department_id
    where o.organization_id = ${agent.organization_id} and o.scope <> 'knowledge'
      and (o.scope = 'organization' or o.department_id = ${agent.department_id}) order by o.importance desc, o.updated_at desc limit 30`;
  const knowledge = await db()`select title from organizational_memory where organization_id = ${agent.organization_id} and scope = 'knowledge' order by importance desc, updated_at desc limit 40`;
  return { own, org, knowledge };
}

export async function saveAgentMemory(agent: Agent, m: { title: string; content: string; importance: number; taskId?: string }) {
  await asAgent(agent.id, async (sql) => {
    const [dup] = await sql`select id from agent_memory where agent_id = ${agent.id} and lower(title) = lower(${m.title}) limit 1`;
    if (dup) await sql`update agent_memory set content = ${m.content}, importance = ${m.importance} where id = ${dup.id}`;
    else await sql`insert into agent_memory (organization_id, agent_id, title, content, importance, task_id) values (${agent.organization_id}, ${agent.id}, ${m.title}, ${m.content}, ${m.importance}, ${m.taskId ?? null})`;
  });
}
