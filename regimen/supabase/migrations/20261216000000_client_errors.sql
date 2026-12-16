-- Error reports from the app (src/lib/errors.ts), and an email to the owner when a new error shows up.
-- Anyone using the app can add a report (errors can happen before sign-in); nobody can read them through the API.
-- Email rules, so a bad release can't flood the inbox: one email per distinct error message every 6 hours,
-- and at most 10 error emails a day. Every report is still stored, with how many times it was seen.

create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users on delete set null,
  kind text not null check (kind in ('error', 'rejection', 'render')),
  message text not null check (char_length(message) <= 500),
  stack text check (char_length(stack) <= 4000),
  screen text check (char_length(screen) <= 200),
  app_version text check (char_length(app_version) <= 64),
  user_agent text check (char_length(user_agent) <= 300),
  alerted boolean not null default false
);
create index if not exists client_errors_message_time on public.client_errors (message, created_at desc);

alter table public.client_errors enable row level security;
drop policy if exists "add an error report" on public.client_errors;
create policy "add an error report" on public.client_errors for insert to anon, authenticated
  with check ((user_id is null or user_id = auth.uid()) and alerted = false);
revoke all on public.client_errors from anon, authenticated;
grant insert (kind, message, stack, screen, app_version, user_agent, user_id) on public.client_errors to anon, authenticated;

create or replace function public.notify_client_error() returns trigger
language plpgsql security definer set search_path = '' as $$
declare seen int;
begin
  begin
    if exists (select 1 from public.client_errors e where e.alerted and e.message = new.message
               and e.created_at > now() - interval '6 hours') then return null; end if;
    if (select count(*) from public.client_errors e where e.alerted and e.created_at > now() - interval '24 hours') >= 10 then
      return null;
    end if;
    update public.client_errors set alerted = true where id = new.id;
    select count(*) into seen from public.client_errors e where e.message = new.message and e.created_at > now() - interval '24 hours';
    perform net.http_post(
      url := 'https://nfdfmlnffbktlwrccfom.supabase.co/functions/v1/signup-alert',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select value from public.app_secrets where name = 'lifecycle_cron_auth')),
      body := jsonb_build_object('error', jsonb_build_object(
        'kind', new.kind, 'message', new.message, 'stack', left(coalesce(new.stack, ''), 1500),
        'screen', new.screen, 'app_version', new.app_version, 'user_agent', new.user_agent,
        'user_email', (select u.email from auth.users u where u.id = new.user_id),
        'internal', exists (select 1 from analytics.internal_users i where i.user_id = new.user_id),
        'seen_24h', seen, 'created_at', new.created_at)),
      timeout_milliseconds := 10000);
  exception when others then
    null; -- an alert must never get in the way of storing the report
  end;
  return null;
end $$;
revoke execute on function public.notify_client_error() from public, anon, authenticated;

drop trigger if exists on_client_error on public.client_errors;
create trigger on_client_error after insert on public.client_errors
  for each row execute function public.notify_client_error();
