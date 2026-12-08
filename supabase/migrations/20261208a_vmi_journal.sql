-- VMI income journal (owner, 8 Dec 2026): one row per completed Paysera payment, for the yearly individual-activity
-- income declaration. Written only by the Paysera callback (service_role). Rows outlive the account: tax records must be
-- kept, so a deleted user leaves user_id null instead of deleting the row.
create table if not exists public.vmi_journal (
  id                      uuid primary key default gen_random_uuid(),
  created_at              timestamptz not null default now(),
  payment_date            date not null,
  order_id                text not null unique,
  paysera_transaction_id  text,
  user_id                 uuid references auth.users(id) on delete set null,
  customer_email          text,
  description             text default 'Jyson Pro Founders License',
  amount_eur              numeric(10,2) not null,
  currency                text default 'EUR'
);

create index if not exists vmi_journal_payment_date_idx on public.vmi_journal (payment_date);
create index if not exists vmi_journal_user_id_idx on public.vmi_journal (user_id);

-- RLS on with no policies: anon and signed-in users can neither read nor write; service_role bypasses RLS.
alter table public.vmi_journal enable row level security;
revoke all on public.vmi_journal from anon, authenticated;
grant select, insert, update on public.vmi_journal to service_role;

comment on table public.vmi_journal is 'VMI income journal: completed Paysera payments (service_role only).';
