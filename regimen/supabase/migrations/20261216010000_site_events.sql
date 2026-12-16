-- Website visit counter (landing/track.js) and a weekly summary email.
-- Visitors can add events but nobody can read them through the API. No cookies, no personal data:
-- page, source (utm_source or referring site), phone/desktop, a per-tab random id, and whether the browser
-- is already signed in to the app ("member", so existing users can be left out of the numbers).

create table if not exists public.site_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('view', 'click')),
  path text check (char_length(path) <= 200),
  label text check (char_length(label) <= 100),
  source text check (char_length(source) <= 100),
  medium text check (char_length(medium) <= 100),
  campaign text check (char_length(campaign) <= 100),
  referrer text check (char_length(referrer) <= 200),
  device text check (device in ('phone', 'desktop')),
  session text not null check (char_length(session) between 6 and 40),
  member boolean not null default false
);
create index if not exists site_events_time on public.site_events (created_at desc);

alter table public.site_events enable row level security;
drop policy if exists "add a site event" on public.site_events;
create policy "add a site event" on public.site_events for insert to anon, authenticated with check (true);
revoke all on public.site_events from anon, authenticated;
grant insert (kind, path, label, source, medium, campaign, referrer, device, session, member) on public.site_events to anon, authenticated;

-- One summary for a period (default: the last 7 days), leaving out visitors already signed in to the app.
create or replace function analytics.site_summary(since timestamptz default now() - interval '7 days', until timestamptz default now())
returns jsonb language sql stable security definer set search_path = '' as $$
  with e as (select * from public.site_events where created_at >= since and created_at < until and not member),
  v as (select session, min(created_at) t,
          (array_agg(coalesce(nullif(lower(regexp_replace(source, '^(www\.|l\.|lm\.|m\.)', '')), ''), 'direct') order by created_at))[1] src,
          (array_agg(device order by created_at))[1] device
        from e group by session),
  c as (select distinct session from e where kind = 'click' and label like 'app:%'),
  u as (select au.id from auth.users au where au.created_at >= since and au.created_at < until
          and not exists (select 1 from analytics.internal_users i where i.user_id = au.id))
  select jsonb_build_object(
    'visits', (select count(*) from v),
    'page_views', (select count(*) from e where kind = 'view'),
    'phone_share', (select round(100.0 * count(*) filter (where device = 'phone') / nullif(count(*), 0)) from v),
    'app_clicks', (select count(*) from c),
    'signups', (select count(*) from u),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', src, 'visits', n, 'to_app', k) order by n desc)
       from (select v.src, count(*) n, count(c.session) k from v left join c using (session) group by v.src order by count(*) desc limit 8) s), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'views', n) order by n desc)
       from (select path, count(*) n from e where kind = 'view' group by path order by count(*) desc limit 8) p), '[]'::jsonb),
    'buttons', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'clicks', n) order by n desc)
       from (select label, count(distinct session) n from e where kind = 'click' group by label order by 2 desc limit 8) b), '[]'::jsonb)
  );
$$;
revoke execute on function analytics.site_summary(timestamptz, timestamptz) from public, anon, authenticated;

-- Weekly email, Mondays 15:07 UTC (8:07 am Edmonton in winter): this week and the week before.
create or replace function public.send_site_report() returns void language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://nfdfmlnffbktlwrccfom.supabase.co/functions/v1/signup-alert',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from public.app_secrets where name = 'lifecycle_cron_auth')),
    body := jsonb_build_object('report', jsonb_build_object(
      'week', analytics.site_summary(now() - interval '7 days', now()),
      'prev', analytics.site_summary(now() - interval '14 days', now() - interval '7 days'))),
    timeout_milliseconds := 20000);
end $$;
revoke execute on function public.send_site_report() from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from cron.job where jobname = 'site-report-weekly') then
    perform cron.schedule('site-report-weekly', '7 15 * * 1', 'select public.send_site_report();');
  end if;
end $$;
