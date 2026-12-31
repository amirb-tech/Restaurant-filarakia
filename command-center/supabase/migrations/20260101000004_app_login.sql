-- The login the server uses. It bypasses Row Level Security, so it gets the app's own schemas and nothing else:
-- in a shared project it cannot read other apps' tables, the auth schema or the vault.
-- It has no password yet, so nobody can use it. Set one with:
--   alter role command_center_app password '...';
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'command_center_app') then create role command_center_app login noinherit bypassrls; end if;
end $$;
alter role command_center_app set search_path = command_center, extensions;
-- It may act as a signed-in person, and has that role's rights only while doing so.
grant authenticated to command_center_app with inherit false, set true;

grant usage on schema command_center, command_center_private, extensions to command_center_app;
grant select, insert, update, delete on all tables in schema command_center to command_center_app;
grant usage, select on all sequences in schema command_center to command_center_app;
grant execute on all functions in schema command_center, command_center_private to command_center_app;
alter default privileges in schema command_center grant select, insert, update, delete on tables to command_center_app;
alter default privileges in schema command_center grant usage, select on sequences to command_center_app;
alter default privileges in schema command_center grant execute on functions to command_center_app;
