-- Customer groups, campaigns, automatic messages and the blog.

-- News and offers need their own yes. Order updates (whatsapp_ok) are a different thing.
alter table customers add column news_ok boolean not null default false, add column news_at timestamptz;
create index customers_news on customers (store_id, id) where news_ok;
create index customers_last on customers (store_id, last_order_at) where last_order_at is not null;
create index customers_born on customers (store_id, (extract(month from born)), (extract(day from born))) where born is not null;

create table customer_groups (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  name text not null, rules jsonb not null default '[]',       -- [{"field":"orders","op":"gte","value":"3"}], all must be true
  created_at timestamptz not null default now(), primary key (store_id, id)
);

create table campaigns (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  name text not null, channel text not null check (channel in ('whatsapp', 'email')),
  audience text not null,                                      -- a built-in group ("regulars") or "g:12"
  subject text not null default '', body text not null default '', image text, link text not null default '/', button text not null default 'Shop now', code text, template text,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'stopped')),
  send_at timestamptz, started_at timestamptz, done_at timestamptz, people int not null default 0, clicks int not null default 0,
  actor text not null, created_at timestamptz not null default now(), primary key (store_id, id)
);
create index campaigns_list on campaigns (store_id, id desc);
create index campaigns_due on campaigns (send_at) where status = 'scheduled';
create table campaign_sends (
  store_id bigint not null, campaign_id bigint not null, customer_id bigint not null,
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'sent', 'failed')), error text, sent_at timestamptz, clicked_at timestamptz,
  primary key (store_id, campaign_id, customer_id),
  foreign key (store_id, campaign_id) references campaigns (store_id, id) on delete cascade, foreign key (store_id, customer_id) references customers (store_id, id) on delete cascade
);
create index campaign_sends_waiting on campaign_sends (store_id, campaign_id, customer_id) where status = 'waiting';
create index campaign_sends_customer on campaign_sends (store_id, customer_id);

-- Messages that send themselves: welcome, come back, second order, birthday.
create table automations (
  store_id bigint not null references stores (id) on delete cascade, kind text not null check (kind in ('welcome', 'second', 'winback', 'birthday')),
  enabled boolean not null default false, days int not null default 0, subject text not null default '', body text not null default '', code text, updated_at timestamptz not null default now(),
  primary key (store_id, kind)
);
create table automation_runs (
  store_id bigint not null references stores (id) on delete cascade, kind text not null, customer_id bigint not null, key text not null, created_at timestamptz not null default now(),
  primary key (store_id, kind, customer_id, key), foreign key (store_id, customer_id) references customers (store_id, id) on delete cascade
);
create index automation_runs_customer on automation_runs (store_id, customer_id);
create index automation_runs_recent on automation_runs (store_id, kind, created_at desc);

-- A blog post is a page with a date, a photo and a line that sums it up.
alter table pages add column kind text not null default 'page' check (kind in ('page', 'post')), add column image text, add column excerpt text not null default '', add column author text not null default '', add column published_at timestamptz not null default now();
create index pages_posts on pages (store_id, published_at desc, id desc) where kind = 'post' and published;

do $$ declare t text; begin
  foreach t in array array['customer_groups', 'campaigns', 'campaign_sends', 'automations', 'automation_runs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to storely_app using (store_id = (select app_store())) with check (store_id = (select app_store()))', t);
    execute format('grant select, insert, update, delete on %I to storely_app', t);
  end loop;
end $$;
drop view my_customers;
create view my_customers as select *, (coalesce(name, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')) as find from customers where store_id = (select app_store());
grant select on my_customers to storely_app;
