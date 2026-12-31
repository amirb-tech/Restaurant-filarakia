-- AI Command Center: core schema
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------- enums ----------
create type public.org_role as enum ('owner','admin','operator','viewer');
create type public.agent_status as enum ('active','paused','disabled');
create type public.agent_kind as enum ('worker','brain');
create type public.task_status as enum ('pending','assigned','running','waiting_approval','completed','failed','cancelled');
create type public.task_priority as enum ('low','normal','high','urgent');
create type public.execution_status as enum ('running','suspended','completed','failed','interrupted');
create type public.approval_status as enum ('pending','approved','rejected','expired');
create type public.integration_status as enum ('disconnected','configured','connected','error');
create type public.memory_visibility as enum ('private','shared');
create type public.org_memory_scope as enum ('organization','department','knowledge');

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- tenancy ----------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  mission text not null default '',
  timezone text not null default 'UTC',
  default_model text not null default 'claude-opus-5-6',
  paused_at timestamptz,
  paused_reason text,
  -- policy
  external_always_requires_approval boolean not null default false,
  daily_spend_limit_usd numeric(12,4) not null default 25 check (daily_spend_limit_usd >= 0),
  monthly_spend_limit_usd numeric(12,4) not null default 300 check (monthly_spend_limit_usd >= 0),
  max_concurrent_executions int not null default 4 check (max_concurrent_executions between 1 and 50),
  max_delegation_depth int not null default 4 check (max_delegation_depth between 0 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role public.org_role not null default 'viewer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index on public.organization_members(user_id);

create table public.organization_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role public.org_role not null check (role <> 'owner'),
  invited_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, email)
);

-- ---------- organization structure ----------
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  description text not null default '',
  color text not null default '#22d3ee',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (id, organization_id)
);

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind public.agent_kind not null default 'worker',
  name text not null check (length(trim(name)) between 1 and 80),
  avatar_url text,
  job_title text not null default '',
  department_id uuid,
  description text not null default '',
  personality text not null default '',
  communication_style text not null default '',
  responsibilities text[] not null default '{}',
  objectives text[] not null default '{}',
  system_instructions text not null default '',
  decision_rules text not null default '',
  -- attributes, 0..100
  creativity int not null default 50 check (creativity between 0 and 100),
  analytical int not null default 50 check (analytical between 0 and 100),
  risk_tolerance int not null default 30 check (risk_tolerance between 0 and 100),
  -- model
  provider text not null default 'anthropic' check (provider in ('anthropic','openai')),
  model text not null default 'claude-opus-5-6',
  effort text not null default 'medium' check (effort in ('low','medium','high','xhigh','max')),
  -- memory
  memory_enabled boolean not null default true,
  auto_memory boolean not null default true,
  memory_limit int not null default 20 check (memory_limit between 0 and 100),
  -- permission boundary (guarded by trigger, see security migration)
  autonomy_level int not null default 1 check (autonomy_level between 1 and 4),
  max_iterations int not null default 12 check (max_iterations between 1 and 50),
  timeout_seconds int not null default 600 check (timeout_seconds between 30 and 3600),
  daily_spend_limit_usd numeric(12,4) not null default 5 check (daily_spend_limit_usd >= 0),
  max_external_actions_per_hour int not null default 10 check (max_external_actions_per_hour between 0 and 1000),
  status public.agent_status not null default 'active',
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (department_id, organization_id) references public.departments(id, organization_id) on delete set null (department_id)
);
create index on public.agents(organization_id, status);
create index on public.agents(department_id);
create unique index one_brain_per_org on public.agents(organization_id) where kind = 'brain';

create table public.agent_relationships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null,
  manager_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agent_id),                    -- one manager per agent; no row = reports to the CEO
  check (agent_id <> manager_id),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade,
  foreign key (manager_id, organization_id) references public.agents(id, organization_id) on delete cascade
);
create index on public.agent_relationships(manager_id);
create index on public.agent_relationships(organization_id);

create table public.agent_capabilities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agent_id, name),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade
);

create table public.agent_tools (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null,
  tool_key text not null,               -- built-in key, or custom:<uuid>
  mode text not null default 'approval' check (mode in ('auto','approval')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agent_id, tool_key),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade
);

-- ---------- tasks ----------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 300),
  description text not null default '',
  status public.task_status not null default 'pending',
  priority public.task_priority not null default 'normal',
  -- 'manual' waits for a person, 'brain' asks THE BRAIN to pick, 'direct' already has an assignee
  routing text not null default 'direct' check (routing in ('manual','brain','direct')),
  department_id uuid,
  assignee_agent_id uuid,
  created_by_user uuid references public.users(id) on delete set null,
  created_by_agent uuid,
  parent_task_id uuid references public.tasks(id) on delete set null,
  depth int not null default 0,
  conversation_id uuid,
  deadline timestamptz,
  review_required boolean not null default false,
  -- set when a lower-autonomy agent asked for the work, so it cannot borrow a colleague's permissions
  external_requires_approval boolean not null default false,
  result text,
  error text,
  attention text,                       -- why it is not progressing, shown to the CEO
  attempts int not null default 0,
  max_attempts int not null default 3 check (max_attempts between 1 and 10),
  run_after timestamptz not null default now(),
  lock_token uuid,
  locked_until timestamptz,
  idempotency_key text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key),
  unique (id, organization_id),
  foreign key (department_id, organization_id) references public.departments(id, organization_id) on delete set null (department_id),
  foreign key (assignee_agent_id, organization_id) references public.agents(id, organization_id) on delete set null (assignee_agent_id),
  foreign key (created_by_agent, organization_id) references public.agents(id, organization_id) on delete set null (created_by_agent)
);
create index tasks_claim_idx on public.tasks(run_after, created_at) where status in ('assigned','pending');
create index on public.tasks(organization_id, status, created_at desc);
create index on public.tasks(assignee_agent_id, status);
create index on public.tasks(parent_task_id);
create index tasks_title_trgm on public.tasks using gin (title extensions.gin_trgm_ops);

create table public.task_dependencies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  task_id uuid not null,
  depends_on_id uuid not null,
  -- 'blocks': prerequisite must complete. 'waits_for': parent resumes once the child ends, however it ends.
  kind text not null default 'blocks' check (kind in ('blocks','waits_for')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, depends_on_id),
  check (task_id <> depends_on_id),
  foreign key (task_id, organization_id) references public.tasks(id, organization_id) on delete cascade,
  foreign key (depends_on_id, organization_id) references public.tasks(id, organization_id) on delete cascade
);
create index on public.task_dependencies(depends_on_id);

-- task-specific memory layer
create table public.task_context (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  task_id uuid not null,
  agent_id uuid references public.agents(id) on delete set null,
  user_id uuid references public.users(id) on delete set null,
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (task_id, organization_id) references public.tasks(id, organization_id) on delete cascade
);
create index on public.task_context(task_id, created_at);

create table public.task_executions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  task_id uuid not null,
  agent_id uuid references public.agents(id) on delete set null,
  attempt int not null default 1,
  status public.execution_status not null default 'running',
  model text not null default '',
  state jsonb,                          -- append-only transcript + pending tool results, for resume
  iterations int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(14,6) not null default 0,
  active_ms bigint not null default 0,  -- excludes time spent waiting on people or other agents
  output text,
  error text,
  error_kind text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (task_id, organization_id) references public.tasks(id, organization_id) on delete cascade
);
create unique index one_live_execution_per_task on public.task_executions(task_id) where status in ('running','suspended','interrupted');
create index on public.task_executions(organization_id, started_at desc);
create index on public.task_executions(agent_id, started_at desc);

create table public.execution_steps (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  execution_id uuid not null references public.task_executions(id) on delete cascade,
  kind text not null check (kind in ('message','tool','system')),
  tool_key text,
  input jsonb,
  output text,
  is_error boolean not null default false,
  duration_ms int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.execution_steps(execution_id, created_at);

-- ---------- conversations ----------
create table public.agent_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null default 'New conversation',
  channel text not null default 'chat' check (channel in ('chat','voice')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade
);
create index on public.agent_conversations(agent_id, updated_at desc);
create index on public.agent_conversations(user_id, updated_at desc);
alter table public.tasks add foreign key (conversation_id) references public.agent_conversations(id) on delete set null;

create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null,
  role text not null check (role in ('user','assistant','system')),
  content text not null,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (conversation_id, organization_id) references public.agent_conversations(id, organization_id) on delete cascade
);
create index on public.conversation_messages(conversation_id, created_at);

-- ---------- memory ----------
create table public.agent_memory (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null,
  visibility public.memory_visibility not null default 'private',
  title text not null default '',
  content text not null check (length(content) between 1 and 20000),
  importance int not null default 3 check (importance between 1 and 5),
  source text not null default 'agent' check (source in ('agent','user')),
  task_id uuid references public.tasks(id) on delete set null,
  search tsvector generated always as (to_tsvector('simple', coalesce(title,'') || ' ' || content)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade
);
create index on public.agent_memory(agent_id, importance desc, updated_at desc);
create index on public.agent_memory using gin(search);

create table public.organizational_memory (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  scope public.org_memory_scope not null default 'organization',
  department_id uuid,
  kind text not null default 'fact' check (kind in ('fact','decision','policy','document')),
  title text not null check (length(trim(title)) between 1 and 200),
  content text not null check (length(content) between 1 and 100000),
  importance int not null default 3 check (importance between 1 and 5),
  created_by_user uuid references public.users(id) on delete set null,
  created_by_agent uuid references public.agents(id) on delete set null,
  search tsvector generated always as (to_tsvector('simple', title || ' ' || content)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'department') = (department_id is not null)),
  foreign key (department_id, organization_id) references public.departments(id, organization_id) on delete cascade
);
create index on public.organizational_memory(organization_id, scope, importance desc, updated_at desc);
create index on public.organizational_memory using gin(search);

-- ---------- approvals, activity, notifications ----------
create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('tool','deliverable')),
  agent_id uuid not null,
  task_id uuid references public.tasks(id) on delete cascade,
  execution_id uuid references public.task_executions(id) on delete cascade,
  conversation_id uuid references public.agent_conversations(id) on delete cascade,
  tool_key text,
  tool_use_id text,
  payload jsonb not null default '{}',
  summary text not null,
  reason text not null default '',
  status public.approval_status not null default 'pending',
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  executed_at timestamptz,              -- set before the action runs, so it can never run twice
  execution_result text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade
);
create index on public.approvals(organization_id, status, created_at desc);
create index on public.approvals(execution_id);

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  user_id uuid references public.users(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  action text not null,
  message text not null,
  level text not null default 'info' check (level in ('info','success','warning','error')),
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.activity_logs(organization_id, created_at desc);
create index on public.activity_logs(agent_id, created_at desc);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  level text not null default 'info' check (level in ('info','success','warning','error')),
  title text not null,
  body text not null default '',
  link text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.notifications(organization_id, created_at desc);
create unique index notifications_dedupe on public.notifications(organization_id, dedupe_key) where read_at is null and dedupe_key is not null;

-- ---------- operations ----------
create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  execution_id uuid references public.task_executions(id) on delete set null,
  source text not null check (source in ('task','chat','routing','briefing')),
  provider text not null,
  model text not null,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  web_searches int not null default 0,
  cost_usd numeric(14,6) not null default 0,
  latency_ms int not null default 0,
  is_error boolean not null default false,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.usage_events(organization_id, created_at desc);
create index on public.usage_events(agent_id, created_at desc);

create table public.health_checks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  component text not null,
  status text not null check (status in ('healthy','degraded','down','not_configured')),
  latency_ms int,
  detail text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.health_checks(organization_id, component, created_at desc);

create table public.alert_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  metric text not null check (metric in ('failure_rate_24h','failed_tasks_24h','spend_today_usd','pending_approvals','overdue_tasks')),
  threshold numeric not null check (threshold >= 0),
  enabled boolean not null default true,
  last_triggered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, metric)
);

create table public.performance_metrics (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_id uuid not null,
  day date not null,
  tasks_completed int not null default 0,
  tasks_failed int not null default 0,
  executions int not null default 0,
  avg_execution_ms bigint not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(14,6) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agent_id, day),
  foreign key (agent_id, organization_id) references public.agents(id, organization_id) on delete cascade
);
create index on public.performance_metrics(organization_id, day);

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null,
  status public.integration_status not null default 'disconnected',
  config jsonb not null default '{}',   -- non-secret settings only
  account_label text,
  scopes text[] not null default '{}',
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider)
);

-- Ciphertext lives apart from integrations and is never readable through the API roles.
create table public.integration_secrets (
  integration_id uuid primary key references public.integrations(id) on delete cascade,
  ciphertext text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.custom_tools (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (name ~ '^[a-z][a-z0-9_]{2,40}$'),
  description text not null check (length(description) between 10 and 2000),
  method text not null default 'POST' check (method in ('GET','POST','PUT','PATCH','DELETE')),
  url text not null check (url ~ '^https://'),
  input_schema jsonb not null default '{"type":"object","properties":{},"additionalProperties":true}',
  risk text not null default 'external' check (risk in ('read','external')),
  has_secret boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);
create table public.custom_tool_secrets (
  custom_tool_id uuid primary key references public.custom_tools(id) on delete cascade,
  ciphertext text not null,             -- Authorization header value
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('briefing','recurring_task','health_check','brain_review')),
  name text not null,
  cron text not null,
  timezone text not null default 'UTC',
  payload jsonb not null default '{}',
  enabled boolean not null default true,
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text check (last_status in ('success','failed')),
  last_error text,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.scheduled_jobs(next_run_at) where enabled;
create index on public.scheduled_jobs(organization_id);

create table public.briefing_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  period_start timestamptz not null,
  period_end timestamptz not null,
  data jsonb not null,                  -- the measured snapshot the narrative is written from
  narrative jsonb,                      -- null when no AI provider was available
  model text,
  trigger text not null default 'manual' check (trigger in ('manual','scheduled')),
  deliveries jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.briefing_reports(organization_id, created_at desc);

-- Business figures pushed in by the customer's own systems (n8n, HTTP). Nothing in the app invents these.
create table public.business_metrics (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source text not null,
  metric text not null,
  value numeric(18,4) not null,
  unit text not null default '',
  period_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, source, metric, period_date)
);

-- ---------- infrastructure ----------
create table public.worker_heartbeats (
  id text primary key,
  last_seen_at timestamptz not null default now(),
  started_at timestamptz not null default now(),
  last_error text
);
create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);

-- updated_at triggers everywhere the column exists
do $$ declare t text; begin
  for t in select table_name from information_schema.columns where table_schema='public' and column_name='updated_at' loop
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop; end $$;
