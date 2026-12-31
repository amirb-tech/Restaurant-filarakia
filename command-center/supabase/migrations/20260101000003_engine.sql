-- Queue, locking and live-status functions used by the server-side engine only.

-- Claims at most one runnable task. The advisory lock serialises claims so the per-organization
-- concurrency limit and the one-task-per-agent rule hold with any number of workers.
create or replace function command_center.claim_task(lease_seconds int, only_org uuid default null)
returns table (task_id uuid, execution_id uuid, token uuid)
language plpgsql security definer set search_path = '' as $$
declare t command_center.tasks; ex command_center.task_executions; tok uuid := gen_random_uuid(); ag command_center.agents;
begin
  perform pg_advisory_xact_lock(7201);
  select k.* into t from command_center.tasks k
    join command_center.organizations o on o.id = k.organization_id
    join command_center.agents a on a.id = k.assignee_agent_id
   where k.status = 'assigned' and k.run_after <= now() and (only_org is null or k.organization_id = only_org)
     and o.paused_at is null and a.status = 'active'
     and (select count(*) from command_center.tasks r where r.organization_id = o.id and r.status = 'running') < o.max_concurrent_executions
     and not exists (select 1 from command_center.tasks r where r.assignee_agent_id = a.id and r.status = 'running')
     and not exists (select 1 from command_center.task_dependencies d join command_center.tasks p on p.id = d.depends_on_id
        where d.task_id = k.id and case d.kind when 'blocks' then p.status <> 'completed' else p.status not in ('completed','failed','cancelled') end)
   order by case k.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, k.deadline nulls last, k.created_at
   limit 1 for update of k skip locked;
  if t.id is null then return; end if;
  select * into ag from command_center.agents where id = t.assignee_agent_id;
  select * into ex from command_center.task_executions e where e.task_id = t.id and e.status in ('suspended','interrupted','running') for update;
  -- a suspended transcript belongs to the agent that wrote it
  if ex.id is not null and ex.agent_id is distinct from t.assignee_agent_id then
    update command_center.task_executions set status = 'failed', error = 'Task was reassigned', error_kind = 'reassigned', finished_at = now(), state = null where id = ex.id;
    ex := null;
  end if;
  if ex.id is null then
    insert into command_center.task_executions (organization_id, task_id, agent_id, attempt, model)
      values (t.organization_id, t.id, t.assignee_agent_id, t.attempts + 1, ag.model) returning * into ex;
    update command_center.tasks set attempts = attempts + 1 where id = t.id;
  else
    update command_center.task_executions set status = 'running' where id = ex.id;
  end if;
  update command_center.tasks set status = 'running', lock_token = tok, locked_until = now() + make_interval(secs => lease_seconds),
    started_at = coalesce(started_at, now()), attention = null, error = null where id = t.id;
  return query select t.id, ex.id, tok;
end $$;

-- Extends the lease. Returns false when the caller must stop: lock lost, task cancelled, agent stopped, or emergency stop.
create or replace function command_center.renew_task(p_task uuid, p_token uuid, lease_seconds int) returns text
language plpgsql security definer set search_path = '' as $$
declare s text;
begin
  select case when k.status = 'cancelled' then 'cancelled'
              when k.status <> 'running' or k.lock_token is distinct from p_token then 'lost'
              when o.paused_at is not null then 'paused'
              when a.status is distinct from 'active' then 'paused'
              else 'ok' end into s
    from command_center.tasks k join command_center.organizations o on o.id = k.organization_id left join command_center.agents a on a.id = k.assignee_agent_id where k.id = p_task
    for no key update of k; -- the status cannot change between this check and the update below
  if s = 'ok' then
    update command_center.tasks set locked_until = now() + make_interval(secs => lease_seconds) where id = p_task and lock_token = p_token and status = 'running';
    if not found then return 'lost'; end if;
  end if;
  return coalesce(s, 'lost');
end $$;

-- Cancelling closes the run and its open approvals in the same transaction, so a quick retry always starts a clean run
-- and the worker that still holds the old one finds nothing left to write to.
create or replace function command_center_private.close_cancelled_task() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update command_center.task_executions set status = 'failed', error = 'Cancelled', error_kind = 'cancelled', finished_at = now(), state = null
    where task_id = new.id and status in ('running','suspended','interrupted');
  update command_center.approvals set status = 'expired' where task_id = new.id and status = 'pending';
  return new;
end $$;
create trigger close_cancelled_task after update of status on command_center.tasks for each row
  when (new.status = 'cancelled' and old.status <> 'cancelled') execute function command_center_private.close_cancelled_task();

create or replace function command_center.claim_routing(lease_seconds int, only_org uuid default null) returns uuid
language sql security definer set search_path = '' as $$
  update command_center.tasks set locked_until = now() + make_interval(secs => lease_seconds) where id = (
    select k.id from command_center.tasks k join command_center.organizations o on o.id = k.organization_id
     where k.status = 'pending' and k.routing = 'brain' and k.run_after <= now() and o.paused_at is null
       and (only_org is null or k.organization_id = only_org) and (k.locked_until is null or k.locked_until < now())
     order by k.created_at limit 1 for update of k skip locked)
  returning id
$$;

-- Work held by a worker that died goes back to the queue, or fails once its attempts are used up.
create or replace function command_center.reap_stale_tasks() returns table (task_id uuid, organization_id uuid, agent_id uuid, title text, gave_up boolean)
language plpgsql security definer set search_path = '' as $$
declare r command_center.tasks; give boolean;
begin
  for r in select * from command_center.tasks k where k.status = 'running' and k.locked_until < now() for update skip locked loop
    give := r.attempts >= r.max_attempts;
    update command_center.task_executions e set status = (case when give then 'failed' else 'interrupted' end)::command_center.execution_status,
      error = 'Worker stopped responding', error_kind = 'worker_lost', finished_at = case when give then now() end
      where e.task_id = r.id and e.status = 'running';
    update command_center.tasks k set status = (case when give then 'failed' else 'assigned' end)::command_center.task_status, lock_token = null, locked_until = null,
      attempts = case when give then k.attempts else k.attempts + 1 end, error = 'Worker stopped responding', completed_at = case when give then now() end
      where k.id = r.id;
    task_id := r.id; organization_id := r.organization_id; agent_id := r.assignee_agent_id; title := r.title; gave_up := give;
    return next;
  end loop;
end $$;

create or replace function command_center.hit_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); c int;
begin
  insert into command_center.rate_limits as r (key, window_start, count) values (p_key, w, 1)
    on conflict (key, window_start) do update set count = r.count + 1 returning count into c;
  if c = 1 then delete from command_center.rate_limits where window_start < now() - interval '2 days'; end if;
  return c <= p_limit;
end $$;

create or replace function command_center.rollup_performance(p_agent uuid, p_day date) returns void
language sql security definer set search_path = '' as $$
  insert into command_center.performance_metrics (organization_id, agent_id, day, tasks_completed, tasks_failed, executions, avg_execution_ms, input_tokens, output_tokens, cost_usd)
  select a.organization_id, a.id, p_day,
    (select count(*) from command_center.tasks t where t.assignee_agent_id = a.id and t.status = 'completed' and (t.completed_at at time zone 'UTC')::date = p_day),
    (select count(*) from command_center.tasks t where t.assignee_agent_id = a.id and t.status = 'failed' and (t.completed_at at time zone 'UTC')::date = p_day),
    coalesce(e.n, 0), coalesce(e.ms, 0), coalesce(u.i, 0), coalesce(u.o, 0), coalesce(u.c, 0)
  from command_center.agents a
  left join lateral (select count(*) n, avg(active_ms)::bigint ms from command_center.task_executions x where x.agent_id = a.id and x.status in ('completed','failed') and (x.finished_at at time zone 'UTC')::date = p_day) e on true
  left join lateral (select sum(input_tokens + cache_read_tokens + cache_write_tokens) i, sum(output_tokens) o, sum(cost_usd) c from command_center.usage_events x where x.agent_id = a.id and (x.created_at at time zone 'UTC')::date = p_day) u on true
  where a.id = p_agent
  on conflict (agent_id, day) do update set tasks_completed = excluded.tasks_completed, tasks_failed = excluded.tasks_failed, executions = excluded.executions,
    avg_execution_ms = excluded.avg_execution_ms, input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, cost_usd = excluded.cost_usd
$$;

revoke all on function command_center.claim_task(int,uuid), command_center.renew_task(uuid,uuid,int), command_center.claim_routing(int,uuid), command_center.reap_stale_tasks(),
  command_center.hit_rate_limit(text,int,int), command_center.rollup_performance(uuid,date) from public, anon, authenticated;
grant execute on function command_center.claim_task(int,uuid), command_center.renew_task(uuid,uuid,int), command_center.claim_routing(int,uuid), command_center.reap_stale_tasks(),
  command_center.hit_rate_limit(text,int,int), command_center.rollup_performance(uuid,date) to service_role;

-- What an agent is doing right now, derived from live leases rather than a stored flag.
create view command_center.agent_live with (security_invoker = true) as
select a.id as agent_id, a.organization_id,
  case when a.status = 'disabled' then 'disabled'
       when a.status = 'paused' or o.paused_at is not null then 'paused'
       when w.id is not null then 'working'
       when q.id is not null then 'waiting_approval'
       else 'idle' end as state,
  coalesce(w.id, q.id) as task_id, coalesce(w.title, q.title) as task_title,
  (select count(*)::int from command_center.tasks t where t.assignee_agent_id = a.id and t.status in ('assigned','running','waiting_approval')) as open_tasks
from command_center.agents a join command_center.organizations o on o.id = a.organization_id
left join lateral (select id, title from command_center.tasks t where t.assignee_agent_id = a.id and t.status = 'running' and t.locked_until > now() limit 1) w on true
left join lateral (select id, title from command_center.tasks t where t.assignee_agent_id = a.id and t.status = 'waiting_approval' order by updated_at desc limit 1) q on true;
revoke all on command_center.agent_live from anon, authenticated;
grant select on command_center.agent_live to authenticated, service_role;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table command_center.organizations, command_center.agents, command_center.tasks, command_center.approvals, command_center.activity_logs,
      command_center.notifications, command_center.conversation_messages, command_center.briefing_reports;
  end if;
end $$;
