-- Reminders: run once in the Supabase SQL editor, after schema.sql.
-- Signing keys for notifications. Row-level security with no rules: only the reminder function can read it.
create table if not exists public.push_keys (id int primary key, public_key text not null, private_key text not null);
alter table public.push_keys enable row level security;
revoke all on public.push_keys from anon, authenticated;

-- Which reminders were already sent, so nobody gets the same one twice.
create table if not exists public.push_log (user_id uuid not null, slot text not null, sent_at timestamptz not null default now(), primary key (user_id, slot));
alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;

-- Call the reminder function every 5 minutes.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('tally-remind', '*/5 * * * *', $job$
  select net.http_post(url := 'https://dkegglnwypsgecyqlqpn.supabase.co/functions/v1/smooth-endpoiremindnt',
    headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 30000);
  delete from public.push_log where sent_at < now() - interval '7 days';
$job$);
