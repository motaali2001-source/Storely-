-- When each piece of timed work was last done. Any server may ask to do it: one of them gets it, and only when it is due.
-- So the work also gets done where the scheduler comes once a day instead of every minute, and a missed minute is made up for.
create table chores (name text primary key, at timestamptz not null default now());

-- "Does the control room have an owner?" is asked by the page that makes the first one.
create index users_ops on users (id) where is_ops;
