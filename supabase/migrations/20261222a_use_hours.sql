-- How many Jysons are on, hour by hour (owner, 22 Dec). Every running Jyson already asks my_features() every 2 minutes,
-- account or not: about 30 questions an hour is one PC. Only the number of questions is kept - no address, ID or account.
create table if not exists jyson_private.use_hours (hour timestamptz primary key, asked integer not null default 0);
alter table jyson_private.use_hours enable row level security;
revoke all on jyson_private.use_hours from public, anon, authenticated;

create or replace function public.my_features()
returns jsonb language plpgsql volatile security definer set search_path to '' as $$
begin
  begin
    insert into jyson_private.use_hours as u (hour, asked) values (date_trunc('hour', now()), 1)
    on conflict (hour) do update set asked = u.asked + 1;
  exception when others then null;           -- counting never keeps Jyson from its answer
  end;
  return jyson_private.my_features();
end $$;
