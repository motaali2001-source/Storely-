-- Reviews, returns, store credit, gift cards, smarter offers, counter sales, buying stock, and "tell me when it is back".

-- ───── Reviews ─────
create table reviews (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  product_id bigint not null, order_id bigint, customer_id bigint,
  name text not null, stars smallint not null check (stars between 1 and 5), body text not null default '', images jsonb not null default '[]',
  status text not null default 'shown' check (status in ('waiting', 'shown', 'hidden')), why text,   -- why: the reason a review is hidden
  reply text, replied_at timestamptz, created_at timestamptz not null default now(),
  primary key (store_id, id),
  foreign key (store_id, product_id) references products (store_id, id) on delete cascade,
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade,
  foreign key (store_id, customer_id) references customers (store_id, id) on delete set null (customer_id)
);
create unique index reviews_once on reviews (store_id, order_id, product_id) where order_id is not null;
create index reviews_product on reviews (store_id, product_id, id desc) where status = 'shown';
create index reviews_list on reviews (store_id, status, id desc);
create index reviews_customer on reviews (store_id, customer_id) where customer_id is not null;
-- "rated" pulls products with few reviews towards the middle, so one happy customer does not beat two hundred.
alter table products add column rating_n int not null default 0, add column rating_sum int not null default 0;
alter table products add column rated real generated always as (((rating_sum + 17.5) / (rating_n + 5))::real) stored;
create index products_rated on products (store_id, rated desc, id desc) include (in_stock) where status = 'active';
create function rate_product() returns trigger language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.status = 'shown' then
    update products set rating_n = rating_n - 1, rating_sum = rating_sum - old.stars where store_id = old.store_id and id = old.product_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.status = 'shown' then
    update products set rating_n = rating_n + 1, rating_sum = rating_sum + new.stars where store_id = new.store_id and id = new.product_id;
  end if;
  return null;
end $$;
create trigger reviews_rate after insert or delete or update of status, stars on reviews for each row execute function rate_product();

-- ───── Store credit: money a shop owes a customer, spent like cash at checkout ─────
alter table customers add column credit int not null default 0 check (credit >= 0), add column ref_code text, add column referred_by bigint, add column saved bigint[] not null default '{}', add column born date,
  add column email_ok boolean not null default false, add column phone_ok boolean not null default false;   -- proved with a code, not just typed
create index orders_phone on orders (store_id, phone, id desc);
create index orders_email on orders (store_id, lower(email), id desc) where email is not null;
create unique index customers_ref on customers (store_id, ref_code) where ref_code is not null;
create table credit_moves (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  customer_id bigint not null, amount int not null,       -- plus: given. Minus: spent
  kind text not null check (kind in ('reward', 'friend', 'refund', 'gift', 'order', 'undo', 'manual', 'review')),
  order_id bigint, note text not null default '', actor text not null default 'system', created_at timestamptz not null default now(),
  primary key (store_id, id), foreign key (store_id, customer_id) references customers (store_id, id) on delete cascade
);
create index credit_moves_customer on credit_moves (store_id, customer_id, id desc);
create index credit_moves_order on credit_moves (store_id, order_id) where order_id is not null;
create unique index credit_moves_once on credit_moves (store_id, order_id, kind) where kind in ('reward', 'friend') and order_id is not null;

-- ───── Orders: part of the bill can be store credit, and an order can come from the counter, the phone or a friend ─────
alter table orders add column credit int not null default 0, add column referrer_id bigint, add column staff text, add column campaign_id bigint, add column risk smallint not null default 0, add column flags text[] not null default '{}';
alter table orders drop constraint orders_mode_check, add constraint orders_mode_check check (mode in ('local', 'courier', 'pickup', 'counter', 'digital'));
create index orders_campaign on orders (store_id, campaign_id) where campaign_id is not null;

-- ───── Gift cards ─────
create table gift_cards (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  code_hash text not null, sealed text not null, last4 text not null,       -- the code itself is kept encrypted
  amount int not null check (amount > 0), status text not null default 'active' check (status in ('waiting', 'active', 'used', 'void')),   -- waiting: bought, not paid yet
  to_name text not null default '', to_email text, to_phone text, from_name text not null default '', message text not null default '',
  order_id bigint, customer_id bigint, actor text not null default 'system',
  sent_at timestamptz, used_at timestamptz, expires_at timestamptz, created_at timestamptz not null default now(),
  primary key (store_id, id), foreign key (store_id, customer_id) references customers (store_id, id) on delete set null (customer_id),
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade
);
create unique index gift_cards_code on gift_cards (store_id, code_hash);
create index gift_cards_list on gift_cards (store_id, id desc);
create index gift_cards_order on gift_cards (store_id, order_id) where order_id is not null;
create index gift_cards_customer on gift_cards (store_id, customer_id) where customer_id is not null;

-- ───── Returns and exchanges ─────
create table returns (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  order_id bigint not null, customer_id bigint,
  wants text not null check (wants in ('refund', 'credit', 'exchange')),
  status text not null default 'asked' check (status in ('asked', 'approved', 'picked', 'received', 'closed', 'refused', 'withdrawn')),
  items jsonb not null,                              -- [{"i": order item, "q": pieces, "to": other size or colour}]
  amount int not null, reason text not null, note text not null default '', images jsonb not null default '[]',
  how text check (how in ('pickup', 'shop', 'post')), outlet_id bigint, rider_id bigint, rider_fee int not null default 0,
  answer text not null default '',                   -- what the shop wrote back
  settled int, settled_as text check (settled_as in ('refund', 'credit', 'exchange')), new_order_id bigint,
  rider_payout_id bigint,
  created_at timestamptz not null default now(), decided_at timestamptz, picked_at timestamptz, received_at timestamptz, closed_at timestamptz, updated_at timestamptz not null default now(),
  primary key (store_id, id), foreign key (store_id, rider_payout_id) references payouts (store_id, id),
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade,
  foreign key (store_id, customer_id) references customers (store_id, id) on delete set null (customer_id),
  foreign key (store_id, outlet_id) references outlets (store_id, id), foreign key (store_id, rider_id) references riders (store_id, id)
) with (fillfactor = 85);
create index returns_list on returns (store_id, status, id desc);
create index returns_order on returns (store_id, order_id);
create index returns_rider on returns (store_id, rider_id, status) where rider_id is not null;
create index returns_rider_due on returns (store_id, rider_id) where rider_payout_id is null and picked_at is not null;
create index returns_paid on returns (store_id, rider_payout_id) where rider_payout_id is not null;
create index returns_outlet on returns (store_id, outlet_id, status) where outlet_id is not null;
create index returns_customer on returns (store_id, customer_id) where customer_id is not null;

-- ───── Offers: buy some get some, more pieces cheaper, and offers on part of the shop ─────
alter table discounts drop constraint discounts_kind_check, add constraint discounts_kind_check check (kind in ('percent', 'fixed', 'free_shipping', 'bxgy', 'tiers')),
  add column rule jsonb not null default '{}',       -- bxgy: {"buy":2,"get":1,"off":10000}. tiers: {"steps":[[2,500],[3,1000]]}
  add column collections bigint[] not null default '{}', add column products bigint[] not null default '{}',   -- both empty: everything
  add column listed boolean not null default false;  -- shown on product pages, so shoppers know about the code
-- "Often bought together" looks at the last orders of one product.
create index order_items_product on order_items (store_id, product_id, id desc) include (order_id);

-- ───── Buying stock ─────
create table suppliers (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  name text not null, phone text, email text, gstin text, note text not null default '', active boolean not null default true, created_at timestamptz not null default now(),
  primary key (store_id, id)
);
create table purchases (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  supplier_id bigint not null, outlet_id bigint not null, status text not null default 'draft' check (status in ('draft', 'ordered', 'part', 'received', 'cancelled')),
  due date, note text not null default '', total bigint not null default 0, actor text not null,
  created_at timestamptz not null default now(), ordered_at timestamptz, received_at timestamptz,
  primary key (store_id, id),
  foreign key (store_id, supplier_id) references suppliers (store_id, id), foreign key (store_id, outlet_id) references outlets (store_id, id)
);
create index purchases_list on purchases (store_id, status, id desc);
create index purchases_supplier on purchases (store_id, supplier_id, id desc);
create index purchases_outlet on purchases (store_id, outlet_id);
create table purchase_items (
  store_id bigint not null, purchase_id bigint not null, variant_id bigint not null,
  qty int not null check (qty > 0), got int not null default 0, cost int not null default 0,
  primary key (store_id, purchase_id, variant_id),
  foreign key (store_id, purchase_id) references purchases (store_id, id) on delete cascade, foreign key (store_id, variant_id) references variants (store_id, id) on delete cascade
);
create index purchase_items_variant on purchase_items (store_id, variant_id);
-- For "runs out in 9 days": pieces that left because of orders, newest first.
create index stock_moves_sales on stock_moves (store_id, created_at desc) include (variant_id, delta) where reason in ('order', 'counter', 'cancel', 'refund', 'return', 'door return');

-- ───── "Tell me when it is back" ─────
create table stock_alerts (
  store_id bigint not null references stores (id) on delete cascade, variant_id bigint not null, contact text not null,   -- a mobile number or an email
  created_at timestamptz not null default now(), sent_at timestamptz,
  primary key (store_id, variant_id, contact), foreign key (store_id, variant_id) references variants (store_id, id) on delete cascade
);
create index stock_alerts_waiting on stock_alerts (store_id, variant_id, created_at) where sent_at is null;

-- ───── Each new table belongs to one store, and Postgres enforces it ─────
do $$ declare t text; begin
  foreach t in array array['reviews', 'credit_moves', 'gift_cards', 'returns', 'suppliers', 'purchases', 'purchase_items', 'stock_alerts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to storely_app using (store_id = (select app_store())) with check (store_id = (select app_store()))', t);
    execute format('grant select, insert, update, delete on %I to storely_app', t);
  end loop;
end $$;
create or replace view my_products as select * from products where store_id = (select app_store());
create or replace view my_orders as select * from orders where store_id = (select app_store());
drop view my_customers;
create view my_customers as select *, (coalesce(name, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')) as find from customers where store_id = (select app_store());
grant select on my_customers to storely_app;
