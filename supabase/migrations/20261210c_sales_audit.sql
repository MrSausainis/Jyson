-- Owner's sales audit (owner, 10 Dec 2026: "main audit info I can watch without asking you"). One admin-only RPC for the
-- account page: Lifetime slots and price, income (the VMI journal), orders, payment events, health checks and download
-- sources. payment_events is the trail the webhook and the re-check write.

create table if not exists public.payment_events (
  id               bigint generated always as identity primary key,
  created_at       timestamptz not null default now(),
  kind             text not null,          -- callback, bad_signature, fulfilled, not_fulfilled, canceled, reconcile, error
  paysera_order_id text,
  detail           jsonb not null default '{}'::jsonb
);
create index if not exists payment_events_created_idx on public.payment_events (created_at desc);
alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;
grant select, insert on public.payment_events to service_role;
grant usage on sequence public.payment_events_id_seq to service_role;

create or replace function jyson_private.admin_sales_audit(p_year integer default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare yr integer := coalesce(p_year, extract(year from now() at time zone 'Europe/Vilnius')::integer);
begin
  if not jyson_private.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'generated_at', now(),
    'slots', public.get_lifetime_slots(),
    'price', public.lifetime_checkout_price(),
    'checkout_open', (select value->'checkout_open' from public.app_config where key = 'prices'),
    'income', jsonb_build_object(
      'year', yr,
      'year_eur', (select coalesce(sum(amount_eur), 0) from public.vmi_journal where extract(year from payment_date) = yr),
      'year_count', (select count(*) from public.vmi_journal where extract(year from payment_date) = yr),
      'all_eur', (select coalesce(sum(amount_eur), 0) from public.vmi_journal),
      'all_count', (select count(*) from public.vmi_journal),
      'months', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'eur', eur, 'count', n) order by m) from (
          select to_char(payment_date, 'YYYY-MM') m, sum(amount_eur) eur, count(*) n from public.vmi_journal
          where extract(year from payment_date) = yr group by 1) s), '[]'::jsonb),
      'journal', coalesce((select jsonb_agg(jsonb_build_object('date', payment_date, 'order', order_id, 'paysera', paysera_transaction_id,
          'email', customer_email, 'description', description, 'eur', amount_eur, 'currency', currency) order by payment_date, created_at)
          from public.vmi_journal where extract(year from payment_date) = yr), '[]'::jsonb)),
    'orders', jsonb_build_object(
      'counts', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.payment_orders group by status) s), '{}'::jsonb),
      'test_paid', (select count(*) from public.payment_orders where status = 'paid' and is_test),
      'recent', coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from (
          select order_reference, status, amount_cents, numbered, lifetime_number, is_test, customer_email, legal_version,
                 created_at, paid_at from public.payment_orders order by created_at desc limit 30) o), '[]'::jsonb)),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from (
        select created_at, kind, paysera_order_id, detail from public.payment_events order by created_at desc limit 30) e), '[]'::jsonb),
    'checks', jsonb_build_object(
      'stuck_pending', (select count(*) from public.payment_orders where status = 'pending' and paysera_order_id is not null and created_at < now() - interval '20 minutes' and created_at > now() - interval '3 days'),
      'paysera_not_reached', (select count(*) from public.payment_orders where status = 'failed' and created_at > now() - interval '7 days'),
      'paid_without_journal', (select count(*) from public.payment_orders o where o.status = 'paid' and not o.is_test
                                 and not exists (select 1 from public.vmi_journal v where v.order_id = o.order_reference)),
      'lifetime_without_order', (select count(*) from public.entitlements e where e.tier_source = 'paysera'
                                 and not exists (select 1 from public.payment_orders o where o.user_id = e.id and o.status = 'paid')),
      'bad_signatures_7d', (select count(*) from public.payment_events where kind = 'bad_signature' and created_at > now() - interval '7 days'),
      'errors_7d', (select count(*) from public.payment_events where kind in ('error', 'not_fulfilled') and created_at > now() - interval '7 days')),
    'downloads', jsonb_build_object(
      'total', (select count(*) from public.download_events),
      'last_30d', (select count(*) from public.download_events where created_at > now() - interval '30 days'),
      'sources_30d', coalesce((select jsonb_agg(jsonb_build_object('source', s, 'count', n) order by n desc) from (
          select coalesce(source, '(direct)') s, count(*) n from public.download_events where created_at > now() - interval '30 days' group by 1) x), '[]'::jsonb),
      'platforms_30d', coalesce((select jsonb_agg(jsonb_build_object('platform', s, 'count', n) order by n desc) from (
          select coalesce(platform, '(unknown)') s, count(*) n from public.download_events where created_at > now() - interval '30 days' group by 1) x), '[]'::jsonb)));
end $$;

create or replace function public.admin_sales_audit(p_year integer default null)
returns jsonb language sql set search_path to '' as $$ select jyson_private.admin_sales_audit(p_year) $$;
revoke all on function public.admin_sales_audit(integer) from public, anon;
grant execute on function public.admin_sales_audit(integer) to authenticated;
