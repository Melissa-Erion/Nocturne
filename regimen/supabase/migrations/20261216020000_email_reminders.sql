-- Email reminders (edge function reminder-emails). The app can't send push notifications from the website,
-- so reminders whose channel includes "Email" are emailed at the reminder's local time.
--  • profiles.time_zone: the device's IANA time zone, saved by the app (src/store/store.ts).
--  • reminder_sends: one row per reminder per local day, so a reminder is never sent twice.
--  • reminder_email_candidates(): enabled email reminders with what's needed to decide if they're due
--    (service role only).
--  • app_secrets 'reminder_unsub_key': signs the one-tap unsubscribe links.
--  • cron job reminder-emails: every 15 minutes.

alter table public.profiles add column if not exists time_zone text check (char_length(time_zone) <= 64);

create table if not exists public.reminder_sends (
  user_id uuid not null references auth.users on delete cascade,
  reminder_id text not null,
  local_date date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, reminder_id, local_date)
);
alter table public.reminder_sends enable row level security;
revoke all on public.reminder_sends from anon, authenticated;

insert into public.app_secrets (name, value)
select 'reminder_unsub_key', encode(extensions.gen_random_bytes(32), 'hex')
where not exists (select 1 from public.app_secrets where name = 'reminder_unsub_key');

create or replace function public.reminder_email_candidates()
returns table (
  user_id uuid, email text, time_zone text, training_days int[], workout_time text, day_times jsonb,
  quiet_start text, quiet_end text, start_date date,
  reminder_id text, type text, "time" text, freq text, channel text
) language sql stable security definer set search_path = '' as $$
  select r.user_id, u.email::text, p.time_zone, p.training_days, p.workout_time, p.day_times,
         p.quiet_start, p.quiet_end, p.start_date,
         r.id, r.type, r.time, r.freq, r.channel
  from public.reminders r
  join public.profiles p on p.user_id = r.user_id
  join auth.users u on u.id = r.user_id
  where r.enabled and r.channel ilike '%email%' and u.email is not null and p.onboarded;
$$;
revoke execute on function public.reminder_email_candidates() from public, anon, authenticated;
grant execute on function public.reminder_email_candidates() to service_role;

do $$ begin
  if not exists (select 1 from cron.job where jobname = 'reminder-emails') then
    perform cron.schedule('reminder-emails', '3,18,33,48 * * * *', $job$
      select net.http_post(
        url := 'https://nfdfmlnffbktlwrccfom.supabase.co/functions/v1/reminder-emails',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select value from public.app_secrets where name = 'lifecycle_cron_auth')),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000);
    $job$);
  end if;
end $$;
