-- Optional: lets Supabase call the app every minute (WORKER_MODE=cron) when the host has no
-- every-minute scheduler, such as Vercel's Hobby plan.
-- Not a migration: run it once in the SQL editor of the hosted project, after storing two
-- values in Vault (Dashboard > Database > Vault), so that no secret ends up in this file:
--   command_center_url     the app's address, for example https://example.vercel.app
--   command_center_secret  the same value as the app's CRON_SECRET
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule('command-center-tick', '* * * * *', $$
  select net.http_get(
    url := (select rtrim(decrypted_secret, '/') from vault.decrypted_secrets where name = 'command_center_url') || '/api/cron/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'command_center_secret')),
    timeout_milliseconds := 58000)
$$);

-- To stop it: select cron.unschedule('command-center-tick');
