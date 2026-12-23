-- A Jyson account linked to a Discord account, for its roles on Jyson's Discord (owner, 23 Dec 2026).
-- Only the edge function discord-link (service role) reads or writes them. They go with the account (on delete cascade).
create table if not exists public.discord_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  discord_id text not null unique,
  discord_name text not null default '',
  linked_at timestamptz not null default now()
);
alter table public.discord_links enable row level security;
revoke all on public.discord_links from public, anon, authenticated;
grant select, insert, update, delete on public.discord_links to service_role;

-- Hidden in the app until the owner opens it: "nobody" now, then his own account, then everyone (admin panel, Features).
insert into jyson_private.feature_rules (feature, mode) values ('discord_link', 'nobody') on conflict (feature) do nothing;
