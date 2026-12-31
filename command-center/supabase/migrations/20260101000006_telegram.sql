-- Talking to agents from Telegram.
alter table command_center.agent_conversations drop constraint agent_conversations_channel_check;
alter table command_center.agent_conversations add constraint agent_conversations_channel_check check (channel in ('chat', 'voice', 'telegram'));

-- Which Telegram account belongs to which member. A row without telegram_user_id is a link that was started but not finished.
create table command_center.telegram_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references command_center.organizations(id) on delete cascade,
  user_id uuid not null references command_center.users(id) on delete cascade,
  telegram_user_id bigint,
  chat_id bigint,
  telegram_name text,
  code_hash text,
  code_expires_at timestamptz,
  linked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id),
  unique (organization_id, telegram_user_id),
  -- Leaving the organization ends the link.
  foreign key (organization_id, user_id) references command_center.organization_members(organization_id, user_id) on delete cascade
);
create index on command_center.telegram_links(user_id);
alter table command_center.telegram_links enable row level security;
grant select (id, organization_id, user_id, telegram_name, linked_at, created_at) on command_center.telegram_links to authenticated;
create policy own_read on command_center.telegram_links for select to authenticated using (user_id = (select auth.uid()) and command_center_private.is_member(organization_id));
create trigger block_agent_actor before insert or update or delete on command_center.telegram_links for each row execute function command_center_private.block_agent_actor();

-- What was already received or sent, so a repeated delivery changes nothing. Server only: RLS on, no policy, no grant.
create table command_center.telegram_seen (
  key text primary key,
  created_at timestamptz not null default now()
);
create index on command_center.telegram_seen(created_at);
alter table command_center.telegram_seen enable row level security;
