-- Control room: growth, support, announcements, coupons, partners, extras for one store. Shop app: rights and the till. Rider app: shifts, photo proof.

-- ───── Platform ─────
create table platform_settings (one boolean primary key default true check (one), data jsonb not null default '{}', updated_at timestamptz not null default now());
insert into platform_settings default values;
create table partners (                                          -- agencies and friends who bring stores
  id bigint generated always as identity primary key, name text not null, email text, phone text, code text not null unique,
  share_bps int not null default 2000 check (share_bps between 0 and 10000), months int not null default 12, active boolean not null default true, note text not null default '', created_at timestamptz not null default now()
);
-- extras: what one store gets on top of, or instead of, its plan: {"allows":["domain"],"product_limit":500}
alter table stores add column extras jsonb not null default '{}', add column partner_id bigint references partners (id) on delete set null;
create index stores_partner on stores (partner_id) where partner_id is not null;
create table plan_coupons (
  code text primary key check (code = upper(code)), title text not null default '', off_bps int not null check (off_bps between 100 and 9000),
  plans text[] not null default '{}', period text check (period in ('month', 'year')), times int not null default 1 check (times > 0),   -- times: how many payments of one store it lowers
  usage_limit int, used int not null default 0, ends_at timestamptz, active boolean not null default true, created_at timestamptz not null default now()
);
alter table plan_payments add column coupon text, add column off int not null default 0;
create index plan_payments_coupon on plan_payments (coupon, store_id) where coupon is not null;
create table partner_earnings (
  id bigint generated always as identity primary key, partner_id bigint not null references partners (id) on delete cascade, store_id bigint, store_name text not null,
  payment_id bigint unique references plan_payments (id) on delete set null, amount int not null, paid_at timestamptz, created_at timestamptz not null default now()
);
create index partner_earnings_partner on partner_earnings (partner_id, id desc);
-- One row a day and one row a month for each store: deleted stores stay in the history, so there is no foreign key.
create table platform_days (day date primary key, paying int not null, trials int not null, mrr bigint not null, opened int not null, gmv bigint not null, orders int not null);
create table plan_months (month date not null, store_id bigint not null, mrr int not null, primary key (month, store_id));
create table announcements (
  id bigint generated always as identity primary key, title text not null, body text not null default '', href text, tone text not null default 'news' check (tone in ('news', 'warn')),
  plans text[] not null default '{}', starts_at timestamptz not null default now(), ends_at timestamptz, told_at timestamptz, actor text not null, created_at timestamptz not null default now()
);
create index announcements_new on announcements (starts_at desc);
create table announcement_closed (user_id bigint not null references users (id) on delete cascade, announcement_id bigint not null references announcements (id) on delete cascade, primary key (user_id, announcement_id));
create index announcement_closed_by on announcement_closed (announcement_id);
create table tickets (
  id bigint generated always as identity primary key, store_id bigint not null references stores (id) on delete cascade, user_id bigint references users (id) on delete set null, owner_id bigint references users (id) on delete set null,
  subject text not null, status text not null default 'open' check (status in ('open', 'answered', 'done')), urgent boolean not null default false, stars smallint check (stars between 1 and 5),
  created_at timestamptz not null default now(), last_at timestamptz not null default now(), first_answer_at timestamptz
);
create index tickets_list on tickets (status, last_at desc);
create index tickets_store on tickets (store_id, id desc);
create index tickets_user on tickets (user_id) where user_id is not null;
create index tickets_owner on tickets (owner_id) where owner_id is not null;
create table ticket_messages (
  id bigint generated always as identity primary key, ticket_id bigint not null references tickets (id) on delete cascade,
  from_us boolean not null, author text not null, body text not null, images jsonb not null default '[]', private boolean not null default false, created_at timestamptz not null default now()   -- private: only our team sees it
);
create index ticket_messages_ticket on ticket_messages (ticket_id, id);
do $$ declare t text; begin
  -- Only platform code reads these, after it has checked who is asking. With no policy, store code sees nothing at all.
  foreach t in array array['platform_settings', 'partners', 'plan_coupons', 'partner_earnings', 'platform_days', 'plan_months', 'announcements', 'announcement_closed', 'tickets', 'ticket_messages'] loop execute format('alter table %I enable row level security', t); end loop;
end $$;

-- ───── Shop app ─────
-- What the people behind the counter may do: bill, stock, returns, add (products, as drafts), live (they go live at once), money (give money back)
alter table outlets add column rights text[] not null default '{bill,stock,returns}', add column upi text;   -- upi: where this counter wants its UPI payments
create table tills (                                             -- the cash drawer: opened with some change, counted at the end of the day
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity, outlet_id bigint not null,
  float int not null default 0, opened_by text not null, opened_at timestamptz not null default now(),
  expected int, counted int, note text not null default '', closed_by text, closed_at timestamptz,
  primary key (store_id, id), foreign key (store_id, outlet_id) references outlets (store_id, id) on delete cascade
);
create unique index tills_open on tills (store_id, outlet_id) where closed_at is null;
create index tills_list on tills (store_id, outlet_id, id desc);
create index orders_counter on orders (store_id, created_at desc) where mode = 'counter';

-- ───── Rider app ─────
alter table fulfilments add column proof jsonb;                  -- the photo taken at the door
create table rider_shifts (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity, rider_id bigint not null, started_at timestamptz not null default now(), ended_at timestamptz,
  primary key (store_id, id), foreign key (store_id, rider_id) references riders (store_id, id) on delete cascade
);
create unique index rider_shifts_open on rider_shifts (store_id, rider_id) where ended_at is null;
create index rider_shifts_list on rider_shifts (store_id, rider_id, started_at desc);
create index riders_online on riders (seen_at) where online;
do $$ declare t text; begin
  foreach t in array array['tills', 'rider_shifts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to storely_app using (store_id = (select app_store())) with check (store_id = (select app_store()))', t);
    execute format('grant select, insert, update, delete on %I to storely_app', t);
  end loop;
end $$;
create or replace view my_orders as select * from orders where store_id = (select app_store());

-- A plan whose list of what it offers was never changed gets the new list. One that was changed is left alone.
update plans set features = array['Free web address', 'UPI, cards and pay on delivery', 'Couriers all over India', 'Counter billing with barcode scan', 'Reviews, returns and store credit', 'WhatsApp and email campaigns', 'Ready for Google from day one']
  where id = 'start' and features = array['Free web address', 'UPI, cards and pay on delivery', 'Couriers all over India', 'WhatsApp order updates', 'Ready for Google from day one'];
update plans set features = array['Everything in Start', 'Your own domain', 'Same-day delivery with your riders', 'Up to five shops, each with its own app', 'Left-behind bag reminders']
  where id = 'grow' and features = array['Everything in Start', 'Your own domain', 'Same-day delivery with your riders', 'An app for each shop', 'Left-behind bag reminders'];
