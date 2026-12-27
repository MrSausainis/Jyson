-- The owner's Live tab on the account page (owner, 23 Dec 2026: "see live how many PCs run without asking"). Nothing new
-- is collected: my_features() still only counts how often it was asked (one running Jyson asks every 2 minutes), now in
-- 10-minute steps instead of hours, so "now" is really now. No address, ID or account.
-- counted => false (27 Dec): that PC asked not to be in the sum (Settings, or the box in the installer). Versions up to
-- 1.3.1 ask without it and are counted, as before. The grants of the old function go with it, so they are given again.
drop function if exists public.my_features();
create or replace function public.my_features(counted boolean default true)
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
begin
  begin
    if counted is not false then
    insert into jyson_private.use_hours as u (hour, asked) values (date_bin('10 minutes', now(), timestamptz '2026-01-01 00:00+00'), 1)
    on conflict (hour) do update set asked = u.asked + 1;
    end if;
  exception when others then null;           -- counting never keeps Jyson from its answer
  end;
  return jyson_private.my_features();
end $$;
revoke all on function public.my_features(boolean) from public;
grant execute on function public.my_features(boolean) to anon, authenticated, service_role;
notify pgrst, 'reload schema';

create or replace function jyson_private.admin_live()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  tz constant text := 'Europe/Vilnius';
  today constant date := (now() at time zone tz)::date;
  bin constant timestamptz := date_bin('10 minutes', now(), timestamptz '2026-01-01 00:00+00');
begin
  if not jyson_private.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'generated_at', now(),
    -- the last full 10 minutes and the ones under way; a PC asks once in 120 s
    'now', (select round(coalesce(sum(asked), 0) * 120 / extract(epoch from now() - (bin - interval '10 minutes')))
              from jyson_private.use_hours where hour >= bin - interval '10 minutes'),
    'hours', (select jsonb_agg(jsonb_build_object('at', h, 'pcs', pcs) order by h) from (
        select h, round(coalesce(sum(u.asked), 0) / 30.0) pcs
          from generate_series(date_trunc('hour', now()) - interval '24 hours', date_trunc('hour', now()) - interval '1 hour', interval '1 hour') h
          left join jyson_private.use_hours u on u.hour >= h and u.hour < h + interval '1 hour' group by h) s),
    'days', (select jsonb_agg(jsonb_build_object('day', d, 'most', most, 'pc_hours', pc_hours, 'downloads', dl, 'accounts', acc) order by d desc) from (
        select d::date d,
          (select coalesce(max(p), 0) from (select round(sum(asked) / 30.0) p from jyson_private.use_hours
             where (hour at time zone tz)::date = d::date group by date_trunc('hour', hour)) x) most,
          (select coalesce(round(sum(asked) / 30.0), 0) from jyson_private.use_hours where (hour at time zone tz)::date = d::date) pc_hours,
          (select count(*) from public.download_events where (created_at at time zone tz)::date = d::date) dl,
          (select count(*) from auth.users where (created_at at time zone tz)::date = d::date) acc
          from generate_series(today - 13, today, interval '1 day') d) s),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v, 'count', n) order by n desc, v desc) from (
        select coalesce(version, '?') || case when platform = 'android' then ' (phone)' else '' end v, count(*) n
          from public.download_events where created_at > now() - interval '30 days' group by 1) s), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', v, 'count', n) order by n desc) from (
        select coalesce(source, '(unknown)') v, count(*) n from public.download_events where created_at > now() - interval '30 days' group by 1) s), '[]'::jsonb),
    'downloads', (select count(*) from public.download_events),
    'last_download', (select max(created_at) from public.download_events),
    'accounts', (select count(*) from auth.users));
end $$;
revoke all on function jyson_private.admin_live() from public, anon;
grant execute on function jyson_private.admin_live() to authenticated;

create or replace function public.admin_live()
returns jsonb language sql set search_path to '' as $$ select jyson_private.admin_live() $$;
revoke all on function public.admin_live() from public, anon;
grant execute on function public.admin_live() to authenticated;
