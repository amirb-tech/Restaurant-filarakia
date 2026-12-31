-- Row Level Security, privilege grants and permission-boundary guards.

-- ---------- helpers ----------
create schema if not exists command_center_private;
grant usage on schema command_center_private to authenticated, service_role;

-- For triggers that also run for the app's own login, which has no access to the auth schema.
create or replace function command_center_private.uid() returns uuid
language sql stable security definer set search_path = '' as $$ select auth.uid() $$;
create or replace function command_center_private.org_role(org uuid) returns command_center.org_role
language sql stable security definer set search_path = '' as $$
  select role from command_center.organization_members where organization_id = org and user_id = (select auth.uid())
$$;
create or replace function command_center_private.is_member(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select command_center_private.org_role(org) is not null $$;
create or replace function command_center_private.can_operate(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(command_center_private.org_role(org) in ('owner','admin','operator'), false) $$;
create or replace function command_center_private.can_admin(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(command_center_private.org_role(org) in ('owner','admin'), false) $$;
revoke all on all functions in schema command_center_private from public;
grant execute on all functions in schema command_center_private to authenticated, service_role;

-- ---------- lock everything down, then open deliberately ----------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname='command_center' loop
    execute format('alter table command_center.%I enable row level security', t);
    execute format('revoke all on command_center.%I from anon, authenticated', t);
    execute format('grant all on command_center.%I to service_role', t);
  end loop; end $$;

-- Members can read these tables of their own organization.
do $$ declare t text; begin
  foreach t in array array['departments','agents','agent_relationships','agent_capabilities','agent_tools','tasks',
    'task_dependencies','task_context','execution_steps','organizational_memory','approvals','activity_logs','notifications',
    'usage_events','health_checks','alert_rules','performance_metrics','integrations','custom_tools','scheduled_jobs',
    'briefing_reports','business_metrics','organization_invites'] loop
    execute format('grant select on command_center.%I to authenticated', t);
    execute format('create policy member_read on command_center.%I for select to authenticated using (command_center_private.is_member(organization_id))', t);
  end loop; end $$;

-- Admins configure the organization.
do $$ declare t text; begin
  foreach t in array array['departments','agents','agent_relationships','agent_capabilities','agent_tools',
    'alert_rules','integrations','custom_tools','scheduled_jobs','organization_invites'] loop
    execute format('grant insert, update, delete on command_center.%I to authenticated', t);
    execute format('create policy admin_insert on command_center.%I for insert to authenticated with check (command_center_private.can_admin(organization_id))', t);
    execute format('create policy admin_update on command_center.%I for update to authenticated using (command_center_private.can_admin(organization_id)) with check (command_center_private.can_admin(organization_id))', t);
    execute format('create policy admin_delete on command_center.%I for delete to authenticated using (command_center_private.can_admin(organization_id))', t);
  end loop; end $$;

-- organizations: readable by members, policy fields editable by admins, pause state only through set_organization_paused()
create policy member_read on command_center.organizations for select to authenticated using (command_center_private.is_member(id));
create policy admin_update on command_center.organizations for update to authenticated using (command_center_private.can_admin(id)) with check (command_center_private.can_admin(id));
grant select on command_center.organizations to authenticated;
grant update (name, mission, timezone, default_model, external_always_requires_approval, daily_spend_limit_usd,
  monthly_spend_limit_usd, max_concurrent_executions, max_delegation_depth) on command_center.organizations to authenticated;

-- users: yourself and your colleagues
grant select on command_center.users to authenticated;
grant update (full_name) on command_center.users to authenticated;
create policy read_colleagues on command_center.users for select to authenticated using (
  id = (select auth.uid()) or exists (select 1 from command_center.organization_members m where m.user_id = users.id and command_center_private.is_member(m.organization_id)));
create policy update_self on command_center.users for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- membership: admins manage members, but only owners may grant or change ownership
grant select, delete on command_center.organization_members to authenticated;
grant update (role) on command_center.organization_members to authenticated;
create policy member_read on command_center.organization_members for select to authenticated using (command_center_private.is_member(organization_id));
create policy admin_update on command_center.organization_members for update to authenticated
  using (command_center_private.can_admin(organization_id) and (role <> 'owner' or command_center_private.org_role(organization_id) = 'owner'))
  with check (command_center_private.can_admin(organization_id) and (role <> 'owner' or command_center_private.org_role(organization_id) = 'owner'));
create policy admin_delete on command_center.organization_members for delete to authenticated
  using (command_center_private.can_admin(organization_id) and (role <> 'owner' or command_center_private.org_role(organization_id) = 'owner'));

-- tasks: operators work with them; engine-owned columns (locks, results, attempts) are not writable
grant insert (organization_id, title, description, status, priority, routing, department_id, assignee_agent_id, created_by_user,
  deadline, review_required, max_attempts, idempotency_key, conversation_id) on command_center.tasks to authenticated;
grant update (title, description, status, priority, routing, department_id, assignee_agent_id, deadline, review_required,
  max_attempts, attention, run_after, error, attempts, completed_at) on command_center.tasks to authenticated;
create policy operator_insert on command_center.tasks for insert to authenticated
  with check (command_center_private.can_operate(organization_id) and created_by_user = (select auth.uid()) and status in ('pending','assigned'));
create policy operator_update on command_center.tasks for update to authenticated
  using (command_center_private.can_operate(organization_id)) with check (command_center_private.can_operate(organization_id) and status in ('pending','assigned','cancelled'));

grant insert, delete on command_center.task_dependencies to authenticated;
create policy operator_insert on command_center.task_dependencies for insert to authenticated with check (command_center_private.can_operate(organization_id) and kind = 'blocks');
create policy operator_delete on command_center.task_dependencies for delete to authenticated using (command_center_private.can_operate(organization_id) and kind = 'blocks');

grant insert, delete on command_center.task_context to authenticated;
create policy operator_insert on command_center.task_context for insert to authenticated with check (command_center_private.can_operate(organization_id) and user_id = (select auth.uid()));
create policy operator_delete on command_center.task_context for delete to authenticated using (command_center_private.can_operate(organization_id));

-- executions: the transcript in "state" can hold private agent memory, so it is not granted
grant select (id, organization_id, task_id, agent_id, attempt, status, model, iterations, input_tokens, output_tokens, cost_usd,
  active_ms, output, error, error_kind, started_at, finished_at, created_at, updated_at) on command_center.task_executions to authenticated;
create policy member_read on command_center.task_executions for select to authenticated using (command_center_private.is_member(organization_id));

-- conversations are private to the person who had them
grant select (id, organization_id, agent_id, user_id, title, channel, created_at, updated_at), insert (organization_id, agent_id, user_id, title, channel),
  update (title), delete on command_center.agent_conversations to authenticated;
create policy own_read on command_center.agent_conversations for select to authenticated using (user_id = (select auth.uid()) and command_center_private.is_member(organization_id));
create policy own_insert on command_center.agent_conversations for insert to authenticated with check (user_id = (select auth.uid()) and command_center_private.can_operate(organization_id));
create policy own_update on command_center.agent_conversations for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_delete on command_center.agent_conversations for delete to authenticated using (user_id = (select auth.uid()));
grant select on command_center.conversation_messages to authenticated;
create policy own_read on command_center.conversation_messages for select to authenticated using (
  exists (select 1 from command_center.agent_conversations c where c.id = conversation_id and c.user_id = (select auth.uid())));

-- memory: private agent memory is for admins only
grant select, insert, update, delete on command_center.agent_memory to authenticated;
create policy read_memory on command_center.agent_memory for select to authenticated using (
  command_center_private.can_admin(organization_id) or (visibility = 'shared' and command_center_private.is_member(organization_id)));
create policy admin_insert on command_center.agent_memory for insert to authenticated with check (command_center_private.can_admin(organization_id));
create policy admin_update on command_center.agent_memory for update to authenticated using (command_center_private.can_admin(organization_id)) with check (command_center_private.can_admin(organization_id));
create policy admin_delete on command_center.agent_memory for delete to authenticated using (command_center_private.can_admin(organization_id));
grant insert, update, delete on command_center.organizational_memory to authenticated;
create policy operator_insert on command_center.organizational_memory for insert to authenticated with check (command_center_private.can_operate(organization_id));
create policy operator_update on command_center.organizational_memory for update to authenticated using (command_center_private.can_operate(organization_id)) with check (command_center_private.can_operate(organization_id));
create policy admin_delete on command_center.organizational_memory for delete to authenticated using (command_center_private.can_admin(organization_id));

-- approvals: a person decides, nothing else about the request can be edited
grant update (status, decided_by, decided_at, decision_note) on command_center.approvals to authenticated;
create policy operator_decide on command_center.approvals for update to authenticated
  using (command_center_private.can_operate(organization_id) and status = 'pending')
  with check (command_center_private.can_operate(organization_id) and decided_by = (select auth.uid()) and status in ('approved','rejected'));

-- audit trail: append only
grant insert on command_center.activity_logs to authenticated;
create policy operator_insert on command_center.activity_logs for insert to authenticated with check (
  command_center_private.can_operate(organization_id) and user_id = (select auth.uid()) and agent_id is null);
grant update (read_at) on command_center.notifications to authenticated;
create policy member_mark_read on command_center.notifications for update to authenticated using (command_center_private.is_member(organization_id)) with check (command_center_private.is_member(organization_id));
-- integration_secrets, custom_tool_secrets, worker_heartbeats, rate_limits: RLS on, no policy, no grant.

-- ---------- permission-boundary guards ----------
-- Every write made on behalf of an agent runs with app.actor_agent set. Such a transaction can never touch these tables.
create or replace function command_center_private.block_agent_actor() returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('app.actor_agent', true), '') <> '' then
    raise exception 'agents cannot modify permission boundaries (%)', tg_table_name using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
do $$ declare t text; begin
  foreach t in array array['agents','agent_tools','agent_relationships','agent_capabilities','organizations','organization_members','organization_invites',
    'integrations','integration_secrets','custom_tools','custom_tool_secrets','alert_rules','scheduled_jobs'] loop
    execute format('create trigger block_agent_actor before insert or update or delete on command_center.%I for each row execute function command_center_private.block_agent_actor()', t);
  end loop; end $$;

create or replace function command_center_private.guard_approval() returns trigger language plpgsql set search_path = '' as $$
declare agent_actor boolean := coalesce(current_setting('app.actor_agent', true), '') <> '';
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.decided_by is not null then
      raise exception 'approvals must be created as pending' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' then raise exception 'approval already decided' using errcode = '42501'; end if;
    if new.status in ('approved','rejected') then
      if agent_actor or (select command_center_private.uid()) is null or new.decided_by is distinct from (select command_center_private.uid())
         or not command_center_private.can_operate(new.organization_id) then
        raise exception 'only a signed-in operator can decide an approval' using errcode = '42501';
      end if;
    end if;
  end if;
  if (new.payload, new.tool_key, new.agent_id, new.organization_id) is distinct from (old.payload, old.tool_key, old.agent_id, old.organization_id) then
    raise exception 'approval contents are immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_approval before insert or update on command_center.approvals for each row execute function command_center_private.guard_approval();

create or replace function command_center_private.keep_an_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from command_center.organizations where id = old.organization_id)
     and not exists (select 1 from command_center.organization_members where organization_id = old.organization_id and role = 'owner' and id <> old.id) then
    raise exception 'an organization needs at least one owner';
  end if;
  return coalesce(new, old);
end $$;
create trigger keep_an_owner before update or delete on command_center.organization_members for each row execute function command_center_private.keep_an_owner();

create or replace function command_center_private.protect_brain() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.kind = 'brain' and exists (select 1 from command_center.organizations where id = old.organization_id) then raise exception 'THE BRAIN cannot be deleted'; end if;
    return old;
  end if;
  if new.kind <> old.kind or new.organization_id <> old.organization_id then raise exception 'agent kind and organization are immutable'; end if;
  return new;
end $$;
create trigger protect_brain before update or delete on command_center.agents for each row execute function command_center_private.protect_brain();

-- ---------- graph integrity ----------
create or replace function command_center_private.no_reporting_cycle() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('rel:' || new.organization_id::text, 0));
  if exists (
    with recursive up as (
      select r.manager_id from command_center.agent_relationships r where r.agent_id = new.manager_id
      union
      select r.manager_id from command_center.agent_relationships r join up on r.agent_id = up.manager_id)
    select 1 from up where manager_id = new.agent_id) then
    raise exception 'that would make an agent report to its own subordinate';
  end if;
  return new;
end $$;
create trigger no_reporting_cycle before insert or update on command_center.agent_relationships for each row execute function command_center_private.no_reporting_cycle();

create or replace function command_center_private.no_dependency_cycle() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('dep:' || new.organization_id::text, 0));
  if exists (
    with recursive up as (
      select d.depends_on_id from command_center.task_dependencies d where d.task_id = new.depends_on_id
      union
      select d.depends_on_id from command_center.task_dependencies d join up on d.task_id = up.depends_on_id)
    select 1 from up where depends_on_id = new.task_id) then
    raise exception 'that dependency would create a loop';
  end if;
  return new;
end $$;
create trigger no_dependency_cycle before insert or update on command_center.task_dependencies for each row execute function command_center_private.no_dependency_cycle();

-- ---------- accounts ----------
create or replace function command_center_private.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into command_center.users (id, email, full_name) values (new.id, coalesce(new.email,''), coalesce(new.raw_user_meta_data->>'full_name',''))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger command_center_user_created after insert on auth.users for each row execute function command_center_private.handle_new_user();

-- Turns invitations for the caller's confirmed address into memberships.
create or replace function command_center.accept_invites() returns int language plpgsql security definer set search_path = '' as $$
declare n int; addr text;
begin
  select email into addr from auth.users where id = (select auth.uid()) and email_confirmed_at is not null;
  if addr is null then return 0; end if;
  with gone as (delete from command_center.organization_invites where lower(email) = lower(addr) returning organization_id, role)
  insert into command_center.organization_members (organization_id, user_id, role)
    select organization_id, (select auth.uid()), role from gone on conflict (organization_id, user_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function command_center.create_organization(org_name text, org_mission text default '', org_timezone text default 'UTC') returns uuid
language plpgsql security definer set search_path = '' as $$
declare org uuid; uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if (select count(*) from command_center.organization_members where user_id = uid and role = 'owner') >= 10 then raise exception 'organization limit reached'; end if;
  insert into command_center.organizations (name, mission, timezone) values (org_name, org_mission, org_timezone) returning id into org;
  insert into command_center.organization_members (organization_id, user_id, role) values (org, uid, 'owner');
  insert into command_center.agents (organization_id, kind, name, job_title, description, personality, communication_style, responsibilities, objectives,
      autonomy_level, creativity, analytical, risk_tolerance, max_iterations, daily_spend_limit_usd, created_by)
    values (org, 'brain', 'The Brain', 'Central intelligence', 'Coordinates the organization, routes work and keeps shared memory.',
      'Calm, precise and candid.', 'Short and direct. Leads with what matters, then the detail.',
      array['Route work to the best-suited agent','Track progress and surface problems','Record important decisions','Escalate to the CEO when judgment is needed'],
      array['Keep every task owned and moving','Avoid duplicate or conflicting work'], 4, 40, 90, 20, 20, 10, uid);
  insert into command_center.scheduled_jobs (organization_id, kind, name, cron, timezone) values
    (org, 'briefing', 'Morning brief', '0 7 * * *', org_timezone),
    (org, 'health_check', 'Health check', '*/5 * * * *', 'UTC'),
    (org, 'brain_review', 'Brain review', '*/15 * * * *', 'UTC');
  insert into command_center.alert_rules (organization_id, metric, threshold) values
    (org,'failure_rate_24h',30),(org,'failed_tasks_24h',5),(org,'spend_today_usd',20),(org,'pending_approvals',10),(org,'overdue_tasks',1);
  insert into command_center.activity_logs (organization_id, user_id, action, message) values (org, uid, 'organization.created', 'Organization created');
  return org;
end $$;

-- Emergency stop. Operators may stop the organization; only admins may start it again.
create or replace function command_center.set_organization_paused(org uuid, paused boolean, reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if paused and not command_center_private.can_operate(org) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not paused and not command_center_private.can_admin(org) then raise exception 'only an admin can resume the organization' using errcode = '42501'; end if;
  update command_center.organizations set paused_at = case when paused then coalesce(paused_at, now()) end, paused_reason = case when paused then reason end where id = org;
  insert into command_center.activity_logs (organization_id, user_id, action, message, level)
    values (org, (select auth.uid()), case when paused then 'organization.paused' else 'organization.resumed' end,
      case when paused then 'All agents paused' || coalesce(': ' || nullif(reason,''), '') else 'All agents resumed' end, case when paused then 'warning' else 'success' end);
end $$;

revoke all on function command_center.accept_invites(), command_center.create_organization(text,text,text), command_center.set_organization_paused(uuid,boolean,text) from public, anon;
grant execute on function command_center.accept_invites(), command_center.create_organization(text,text,text), command_center.set_organization_paused(uuid,boolean,text) to authenticated;

-- ---------- storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('command-center-avatars','command-center-avatars', true, 2097152, array['image/png','image/jpeg','image/webp']) on conflict (id) do nothing;
-- object path: <organization id>/<file>
create policy avatar_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'command-center-avatars' and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' and command_center_private.can_admin(((storage.foldername(name))[1])::uuid));
create policy avatar_delete on storage.objects for delete to authenticated using (
  bucket_id = 'command-center-avatars' and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' and command_center_private.can_admin(((storage.foldername(name))[1])::uuid));
