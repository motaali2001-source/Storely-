-- Keys the platform made for itself on a host where nobody gave it any (scripts/host.ts).
-- Tenant code has no right to this table, and no policy lets it see a row.
create table own_keys (name text primary key, value text not null, made_at timestamptz not null default now());
alter table own_keys enable row level security;
