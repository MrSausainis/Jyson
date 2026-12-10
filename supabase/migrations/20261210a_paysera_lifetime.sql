-- Paysera Lifetime (owner, 10 Dec 2026): EUR 17 with a #1-#50 number for the first 50 buyers, then EUR 25 without one.
-- Our own order table (the user, the price and the EU withdrawal waiver are recorded before Paysera is called) and one
-- service-role function that fulfils a paid order atomically: Lifetime tier, the lowest free number, the VMI journal row.

-- 1. Prices: the after-cap price lives next to the launch price.
update public.app_config set value = value || '{"lifetime_after": 25}'::jsonb
where key = 'prices' and not (value ? 'lifetime_after');

-- 2. Slots claimed = numbered Lifetime accounts (Paysera era; no Stripe sales ever happened).
create or replace function jyson_private.lifetime_taken()
returns integer language sql stable security definer set search_path to '' as $$
  select count(*)::integer from public.entitlements where lifetime_number is not null
$$;

-- Lifetime stays on sale after the cap (at lifetime_after); it closes only after lifetime_until, or at the cap when no
-- after-cap price is set.
create or replace function jyson_private.lifetime_open(p_now timestamptz default now())
returns boolean language plpgsql stable security definer set search_path to '' as $$
declare prices jsonb; lim integer; until_day date;
begin
  select value into prices from public.app_config where key = 'prices';
  if prices is null or coalesce((prices->>'lifetime')::numeric, 0) <= 0 then return false; end if;
  begin
    lim := nullif(prices->>'lifetime_limit', '')::integer;
    until_day := nullif(prices->>'lifetime_until', '')::date;
  exception when others then return false; end;
  if until_day is not null and p_now >= ((until_day + 1)::timestamp at time zone 'Europe/Vilnius') then return false; end if;
  if lim is not null and jyson_private.lifetime_taken() >= lim
     and coalesce(nullif(prices->>'lifetime_after', '')::numeric, 0) <= 0 then return false; end if;
  return true;
end $$;

-- The price a new Lifetime checkout pays right now, in cents, and whether it comes with a number.
create or replace function jyson_private.lifetime_price_now(out cents integer, out numbered boolean)
language plpgsql stable security definer set search_path to '' as $$
declare prices jsonb; lim integer;
begin
  select value into prices from public.app_config where key = 'prices';
  lim := nullif(prices->>'lifetime_limit', '')::integer;
  if lim is null or jyson_private.lifetime_taken() < lim then
    cents := round(coalesce((prices->>'lifetime')::numeric, 0) * 100)::integer; numbered := lim is not null;
  else
    cents := round(coalesce(nullif(prices->>'lifetime_after', '')::numeric, 0) * 100)::integer; numbered := false;
  end if;
end $$;

create or replace function public.offer_status()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare prices jsonb; lim integer; taken integer; now_price record;
begin
  select value into prices from public.app_config where key = 'prices';
  taken := jyson_private.lifetime_taken();
  begin lim := nullif(prices->>'lifetime_limit', '')::integer; exception when others then lim := null; end;
  select * into now_price from jyson_private.lifetime_price_now();
  return jsonb_build_object('lifetime', jsonb_build_object(
    'price', prices->'lifetime', 'after_price', prices->'lifetime_after', 'current_price', now_price.cents / 100.0,
    'numbered', now_price.numbered, 'limit', lim, 'taken', taken,
    'left', case when lim is null then null else greatest(lim - taken, 0) end,
    'until', prices->'lifetime_until', 'open', jyson_private.lifetime_open()));
end $$;

-- Public slot counter: only three numbers, never the entitlements table.
create or replace function public.get_lifetime_slots()
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('claimed', least(t, c), 'remaining', greatest(c - t, 0), 'cap', c)
  from (select jyson_private.lifetime_taken() t,
               coalesce(nullif((select value->>'lifetime_limit' from public.app_config where key = 'prices'), '')::integer, 50) c) s
$$;
grant execute on function public.get_lifetime_slots() to anon, authenticated;

-- 3. Our side of every checkout, written before Paysera is called.
create table if not exists public.payment_orders (
  order_reference               text primary key,
  paysera_order_id              text unique,
  user_id                       uuid references auth.users(id) on delete set null,
  customer_email                text,
  product                       text not null default 'lifetime',
  amount_cents                  integer not null check (amount_cents > 0),
  currency                      text not null default 'EUR',
  numbered                      boolean not null default false,
  withdrawal_waiver_accepted_at timestamptz not null,
  legal_version                 text not null,
  status                        text not null default 'pending' check (status in ('pending', 'paid', 'canceled', 'failed')),
  is_test                       boolean not null default false,
  paysera_payment_id            text,
  lifetime_number               integer,
  created_at                    timestamptz not null default now(),
  paid_at                       timestamptz
);
create index if not exists payment_orders_user_idx on public.payment_orders (user_id);
alter table public.payment_orders enable row level security;
revoke all on public.payment_orders from anon, authenticated;
grant select, insert, update on public.payment_orders to service_role;

alter table public.vmi_journal alter column description set default 'Jyson Lifetime Pro license';

-- 4. Fulfil a paid order once: Lifetime, the lowest free number (if the order was bought at the numbered price and one is
-- left), and one VMI row (real payments only - Paysera Test Mode payments never reach the tax ledger).
create or replace function public.fulfil_paysera_order(p_paysera_order_id text, p_amount_paid_cents integer,
                                                       p_currency text, p_payment_id text, p_is_test boolean)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare o public.payment_orders; num integer; had integer;
begin
  select * into o from public.payment_orders where paysera_order_id = p_paysera_order_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_order'); end if;
  if o.status = 'paid' then return jsonb_build_object('ok', true, 'already', true, 'lifetime_number', o.lifetime_number); end if;
  if upper(coalesce(p_currency, '')) <> upper(o.currency) or coalesce(p_amount_paid_cents, 0) < o.amount_cents then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  perform pg_advisory_xact_lock(hashtext('jyson_lifetime_number'));
  if o.user_id is not null then
    select lifetime_number into had from public.entitlements where id = o.user_id;
    num := had;
    if num is null and o.numbered and not coalesce(p_is_test, false) then   -- Test Mode never takes a real number
      select n into num from generate_series(1, 50) n
      where n not in (select lifetime_number from public.entitlements where lifetime_number is not null)
      order by n limit 1;                                   -- null when all 50 are taken: still Lifetime, no number
    end if;
    insert into public.entitlements (id, tier_id, tier_source, tier_expires_at, lifetime_number, updated_at)
    values (o.user_id, 'lifetime', 'paysera', null, num, now())
    on conflict (id) do update set tier_id = 'lifetime', tier_source = 'paysera', tier_expires_at = null,
                                   lifetime_number = excluded.lifetime_number, updated_at = now();
  end if;

  if not coalesce(p_is_test, false) then
    insert into public.vmi_journal (payment_date, order_id, paysera_transaction_id, user_id, customer_email, description, amount_eur, currency)
    values ((now() at time zone 'Europe/Vilnius')::date, o.order_reference, coalesce(p_payment_id, p_paysera_order_id), o.user_id,
            o.customer_email, 'Jyson Lifetime Pro license' || coalesce(' #' || num, ''), round(p_amount_paid_cents / 100.0, 2), upper(o.currency))
    on conflict (order_id) do nothing;
  end if;

  update public.payment_orders set status = 'paid', paid_at = now(), is_test = coalesce(p_is_test, false),
         paysera_payment_id = p_payment_id, lifetime_number = num
  where order_reference = o.order_reference;
  return jsonb_build_object('ok', true, 'lifetime_number', num, 'test', coalesce(p_is_test, false));
end $$;
revoke all on function public.fulfil_paysera_order(text, integer, text, text, boolean) from public, anon, authenticated;
grant execute on function public.fulfil_paysera_order(text, integer, text, text, boolean) to service_role;

-- The checkout's price, for service_role only (create-checkout).
create or replace function public.lifetime_checkout_price()
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('cents', p.cents, 'numbered', p.numbered, 'open', jyson_private.lifetime_open())
  from jyson_private.lifetime_price_now() p
$$;
revoke all on function public.lifetime_checkout_price() from public, anon, authenticated;
grant execute on function public.lifetime_checkout_price() to service_role;

-- 5. Download attribution (?src=): where the visitor came from and the platform, no personal data.
alter table public.download_events add column if not exists source text, add column if not exists platform text;
create or replace function public.log_download(p_version text default '1.2.0', p_source text default null, p_platform text default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into public.download_events (version, source, platform)
  values (left(coalesce(nullif(trim(p_version), ''), '1.2.0'), 20),
          nullif(left(regexp_replace(coalesce(p_source, ''), '[^a-zA-Z0-9_.-]', '', 'g'), 40), ''),
          nullif(left(regexp_replace(coalesce(p_platform, ''), '[^a-zA-Z0-9_.-]', '', 'g'), 20), ''));
end $$;
drop function if exists public.log_download(text);
grant execute on function public.log_download(text, text, text) to anon, authenticated;
