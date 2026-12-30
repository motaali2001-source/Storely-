-- Storely v2 schema.
--
-- Rules this schema follows
--   1. Every tenant table starts with store_id, and so does its primary key and every index.
--      A query for one store never reads another store's index pages.
--   2. Row-level security: tenant code runs as the role storely_app with app.store_id set for the
--      transaction, so a forgotten WHERE clause returns nothing instead of another store's data.
--   3. Foreign keys between tenant tables include store_id, so rows of two stores can never be linked.
--   4. Money is integer paise. Times are timestamptz.

create extension if not exists pg_trgm;
create extension if not exists btree_gin;

do $$ begin
  if not exists (select from pg_roles where rolname = 'storely_app') then
    create role storely_app nologin;
  end if;
end $$;
grant storely_app to current_user;

-- The store the current transaction is allowed to see.
create function app_store() returns bigint language sql stable parallel safe
  as $$ select nullif(current_setting('app.store_id', true), '')::bigint $$;

create function words(text[]) returns text language sql immutable parallel safe
  as $$ select array_to_string($1, ' ') $$;

-- ───────────────────────────── Platform ─────────────────────────────

create table plans (
  id text primary key,
  name text not null,
  blurb text not null default '',
  price int not null default 0,              -- paise per month
  yearly int not null default 0,             -- paise per year
  product_limit int, staff_limit int, outlet_limit int,   -- null = unlimited
  features text[] not null default '{}',
  position int not null default 0,
  active boolean not null default true
);

create table stores (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null,
  status text not null default 'active' check (status in ('active', 'paused', 'suspended', 'closed')),
  plan_id text not null references plans (id),
  trial_ends_at timestamptz,
  renews_at timestamptz,
  currency text not null default 'INR',
  timezone text not null default 'Asia/Kolkata',
  email text, phone text, legal_name text, gstin text,
  address jsonb not null default '{}',
  logo text,
  theme jsonb not null default '{}',         -- what shoppers see
  theme_draft jsonb,                         -- what the merchant is editing
  seo jsonb not null default '{}',
  settings jsonb not null default '{}',
  next_order_no int not null default 1001,
  created_at timestamptz not null default now()
);
create index stores_created on stores (created_at desc);
create index stores_plan on stores (plan_id, status);
create index stores_name on stores using gin (name gin_trgm_ops);

create table domains (
  hostname text primary key,                 -- host lookup on every request is one primary-key read
  store_id bigint not null references stores (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'active')),
  is_primary boolean not null default false,
  verify_token text not null,
  last_error text, checked_at timestamptz, verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index domains_store on domains (store_id);
create unique index domains_primary on domains (store_id) where is_primary;
create index domains_pending on domains (checked_at nulls first) where status = 'pending';

create table users (
  id bigint generated always as identity primary key,
  email text not null, name text not null, phone text,
  password_hash text,
  totp_secret text,                          -- encrypted; set once two-step sign-in is on
  is_ops boolean not null default false,     -- platform owner's team
  status text not null default 'active' check (status in ('active', 'disabled')),
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index users_email on users (lower(email));

create table members (
  store_id bigint not null references stores (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
create index members_user on members (user_id);

create table invites (
  token_hash bytea primary key,
  store_id bigint not null references stores (id) on delete cascade,
  email text not null, role text not null,
  invited_by text, expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index invites_store on invites (store_id);

create table sessions (
  token_hash bytea primary key,              -- sha-256; the cookie value itself is never stored
  kind text not null check (kind in ('user', 'customer', 'seller', 'rider')),
  subject_id bigint not null,
  store_id bigint references stores (id) on delete cascade,
  ip text, agent text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_subject on sessions (kind, subject_id);
create index sessions_store on sessions (store_id) where store_id is not null;
create index sessions_expiry on sessions (expires_at);

create table otps (
  id bigint generated always as identity primary key,
  store_id bigint references stores (id) on delete cascade,
  purpose text not null, address text not null,
  code_hash bytea not null, tries smallint not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index otps_lookup on otps (purpose, address, id desc);
create index otps_store on otps (store_id);

create unlogged table rate_limits (
  key text primary key, hits int not null, resets_at timestamptz not null
);
create index rate_limits_expiry on rate_limits (resets_at);

create table plan_payments (
  id bigint generated always as identity primary key,
  store_id bigint not null references stores (id) on delete cascade,
  plan_id text not null references plans (id),
  period text not null check (period in ('month', 'year')),
  amount int not null,
  status text not null default 'created' check (status in ('created', 'paid', 'failed')),
  gateway_order_id text unique, gateway_payment_id text,
  created_at timestamptz not null default now(), paid_at timestamptz
);
create index plan_payments_store on plan_payments (store_id, id desc);
create index plan_payments_paid on plan_payments (paid_at) where status = 'paid';

-- Work that must survive a crash: messages, pings, reminders, courier sync.
create table jobs (
  id bigint generated always as identity primary key,
  store_id bigint references stores (id) on delete cascade,
  kind text not null, payload jsonb not null default '{}',
  dedupe text,
  run_at timestamptz not null default now(),
  attempts smallint not null default 0, max_attempts smallint not null default 6,
  locked_until timestamptz, last_error text,
  done_at timestamptz, failed_at timestamptz,
  created_at timestamptz not null default now()
);
create index jobs_ready on jobs (run_at) where done_at is null and failed_at is null;
create unique index jobs_dedupe on jobs (dedupe) where done_at is null and failed_at is null;
create index jobs_failed on jobs (failed_at desc) where failed_at is not null;
create index jobs_store on jobs (store_id);
create index jobs_done on jobs (done_at) where done_at is not null;

create table audit_log (
  id bigint generated always as identity primary key,
  store_id bigint references stores (id) on delete cascade,
  actor text not null, action text not null,
  entity text, entity_id text, detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_store on audit_log (store_id, id desc);
create index audit_entity on audit_log (store_id, entity, entity_id, id desc) where entity is not null;

-- ───────────────────────────── Catalogue ─────────────────────────────

-- A brand's own shops, or partner sellers in a marketplace store.
create table outlets (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  handle text not null, name text not null,
  kind text not null default 'own' check (kind in ('own', 'partner')),
  about text not null default '', logo text,
  phone text, pin_hash text,                 -- the shop's sign-in for the seller app
  address jsonb not null default '{}', pincode text, lat double precision, lng double precision,
  hours jsonb not null default '{}',         -- {"1":[600,1260]} minutes from midnight, 0 = Sunday
  is_open boolean not null default true, prep_min int not null default 15,
  commission_bps int not null default 0,
  position int not null default 0, active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (store_id, id),
  unique (store_id, handle)
);
create unique index outlets_phone on outlets (store_id, phone) where phone is not null;

create table products (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  handle text not null, title text not null, description text not null default '',
  brand text, type text,
  status text not null default 'draft' check (status in ('active', 'draft', 'archived')),
  options jsonb not null default '[]',       -- [{"name":"Size","values":["S","M"]}], up to 3
  tags text[] not null default '{}',
  images jsonb not null default '[]',        -- [{"src","w","h","alt","tone"}]
  attrs jsonb not null default '[]',         -- spec sheet: [["Fabric","Cotton"]]
  hsn text, tax_bps int,                     -- null = the store's default GST rate
  seo_title text, seo_description text,
  outlet_id bigint,                          -- set when one partner seller owns the product
  -- Kept in step with variants and stock by rollup_product(), so listings never join.
  price int not null default 0, price_max int not null default 0, mrp int, off_pct smallint not null default 0,
  stock int not null default 0, in_stock boolean not null default false,
  facets text[] not null default '{}',       -- in-stock options only: {"Size:M","Colour:Red"}
  sold int not null default 0,               -- last 30 days
  search tsvector generated always as (
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('english', coalesce(brand, '') || ' ' || coalesce(type, '') || ' ' || words(tags)), 'B') ||
    setweight(to_tsvector('english', left(description, 4000)), 'D')
  ) stored,
  published_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (store_id, id),
  unique (store_id, handle),
  foreign key (store_id, outlet_id) references outlets (store_id, id)
) with (fillfactor = 85);
-- Shopper listings: one index per sort order, live products only.
create index products_new on products (store_id, published_at desc, id desc) where status = 'active';
create index products_price on products (store_id, price, id) where status = 'active';
create index products_best on products (store_id, sold desc, id desc) where status = 'active';
create index products_off on products (store_id, off_pct desc, id desc) where status = 'active';
create index products_brand on products (store_id, brand, id desc) where status = 'active';
-- Filters and search.
create index products_facets on products using gin (store_id, facets) where status = 'active';
create index products_tags on products using gin (store_id, tags);
create index products_search on products using gin (store_id, search);
create index products_fuzzy on products using gin (store_id, title gin_trgm_ops);
-- Admin lists.
create index products_admin on products (store_id, status, updated_at desc, id desc);
create index products_updated on products (store_id, updated_at desc, id desc);
create index products_low on products (store_id, stock, id) where status = 'active';
create index products_outlet on products (store_id, outlet_id) where outlet_id is not null;

create table variants (
  store_id bigint not null,
  id bigint generated always as identity,
  product_id bigint not null,
  title text not null default 'Default',
  o1 text, o2 text, o3 text,
  sku text, barcode text,
  price int not null check (price >= 0), mrp int check (mrp >= 0), cost int,
  weight_g int not null default 0,
  track boolean not null default true, backorder boolean not null default false,
  image int, position int not null default 0,
  primary key (store_id, id),
  foreign key (store_id, product_id) references products (store_id, id) on delete cascade
);
create index variants_product on variants (store_id, product_id, position);
create index variants_sku on variants (store_id, sku) where sku is not null;
create index variants_barcode on variants (store_id, barcode) where barcode is not null;

create table inventory (
  store_id bigint not null, variant_id bigint not null, outlet_id bigint not null,
  qty int not null default 0, low_at int not null default 3,
  updated_at timestamptz not null default now(),
  primary key (store_id, variant_id, outlet_id),
  foreign key (store_id, variant_id) references variants (store_id, id) on delete cascade,
  foreign key (store_id, outlet_id) references outlets (store_id, id) on delete cascade
) with (fillfactor = 80);
create index inventory_outlet on inventory (store_id, outlet_id, variant_id);
create index inventory_low on inventory (store_id, qty) where qty <= low_at;

-- Every stock change, who made it and why.
create table stock_moves (
  store_id bigint not null, id bigint generated always as identity,
  variant_id bigint not null, outlet_id bigint not null,
  delta int not null, reason text not null, ref text, actor text,
  created_at timestamptz not null default now(),
  primary key (store_id, id),
  foreign key (store_id, variant_id) references variants (store_id, id) on delete cascade,
  foreign key (store_id, outlet_id) references outlets (store_id, id) on delete cascade
);
create index stock_moves_variant on stock_moves (store_id, variant_id, id desc);
create index stock_moves_outlet on stock_moves (store_id, outlet_id);

create table collections (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  handle text not null, title text not null, description text not null default '', image text,
  kind text not null default 'manual' check (kind in ('manual', 'smart')),
  rules jsonb not null default '{"match":"all","rules":[]}',
  sort text not null default 'featured',
  seo_title text, seo_description text,
  position int not null default 0, active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (store_id, id),
  unique (store_id, handle)
);
create index collections_order on collections (store_id, position, id) where active;

create table collection_products (
  store_id bigint not null, collection_id bigint not null, product_id bigint not null,
  position int not null default 0,
  primary key (store_id, collection_id, product_id),
  foreign key (store_id, collection_id) references collections (store_id, id) on delete cascade,
  foreign key (store_id, product_id) references products (store_id, id) on delete cascade
);
create index collection_products_product on collection_products (store_id, product_id);
create index collection_products_order on collection_products (store_id, collection_id, position, product_id desc);

create table pages (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  handle text not null, title text not null, body text not null default '',
  published boolean not null default true,
  seo_title text, seo_description text,
  updated_at timestamptz not null default now(),
  primary key (store_id, id),
  unique (store_id, handle)
);

-- Old address → new address, so links and Google rankings survive a rename.
create table redirects (
  store_id bigint not null references stores (id) on delete cascade,
  from_path text not null, to_path text not null,
  created_at timestamptz not null default now(),
  primary key (store_id, from_path)
);

-- ───────────────────────────── Selling ─────────────────────────────

create table customers (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  name text, phone text, email text,
  addresses jsonb not null default '[]',
  orders_n int not null default 0, spent bigint not null default 0, last_order_at timestamptz,
  whatsapp_ok boolean not null default true,
  tags text[] not null default '{}', notes text not null default '',
  created_at timestamptz not null default now(),
  primary key (store_id, id)
) with (fillfactor = 85);
create unique index customers_phone on customers (store_id, phone) where phone is not null;
create index customers_email on customers (store_id, lower(email)) where email is not null;
create index customers_new on customers (store_id, created_at desc, id desc);
create index customers_top on customers (store_id, spent desc, id desc);
create index customers_find on customers using gin (store_id, (coalesce(name, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')) gin_trgm_ops);

create table carts (
  store_id bigint not null references stores (id) on delete cascade,
  token text not null,
  lines jsonb not null default '[]',         -- [{"v":variantId,"q":qty}]
  value int not null default 0,
  name text, phone text, email text,         -- filled once checkout starts
  whatsapp_ok boolean not null default false,
  stage text not null default 'cart' check (stage in ('cart', 'checkout', 'ordered')),
  coupon text, reminded_at timestamptz, order_id bigint,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (store_id, token)
) with (fillfactor = 80);
create index carts_left on carts (store_id, updated_at desc) where stage = 'checkout';
create index carts_remind on carts (updated_at) where stage = 'checkout' and reminded_at is null and phone is not null;
create index carts_old on carts (updated_at) where stage = 'cart';

create table discounts (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  code text not null, title text not null default '',
  kind text not null check (kind in ('percent', 'fixed', 'free_shipping')),
  value int not null default 0,              -- percent: basis points; fixed: paise
  min_subtotal int not null default 0, max_off int,
  usage_limit int, used int not null default 0, per_customer int, first_order boolean not null default false,
  automatic boolean not null default false,  -- applied without typing a code
  starts_at timestamptz, ends_at timestamptz, active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (store_id, id)
);
create unique index discounts_code on discounts (store_id, upper(code));
create index discounts_auto on discounts (store_id) where automatic and active;

create table zones (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  name text not null,
  kind text not null check (kind in ('radius', 'pincodes', 'india')),
  mode text not null default 'courier' check (mode in ('local', 'courier', 'pickup')),
  outlet_id bigint, radius_km numeric(6, 2),
  pincodes text[] not null default '{}',     -- "721139" or a prefix such as "7211*"
  fee int not null default 0, free_above int, min_order int not null default 0,
  eta text not null default '', eta_min int, -- eta_min: promise in minutes, local delivery only
  cod boolean not null default true, try_at_door boolean not null default false,
  position int not null default 0, active boolean not null default true,
  primary key (store_id, id),
  foreign key (store_id, outlet_id) references outlets (store_id, id) on delete cascade
);
create index zones_outlet on zones (store_id, outlet_id) where outlet_id is not null;

create table riders (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  name text not null, phone text not null, pin_hash text,
  vehicle text not null default 'bike', fee int not null default 4000,
  status text not null default 'active' check (status in ('active', 'paused')),
  online boolean not null default false, lat double precision, lng double precision, seen_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (store_id, id),
  unique (store_id, phone)
);

create table orders (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  number int not null, token text not null,  -- token: the private link the customer gets
  customer_id bigint, name text not null, phone text not null, email text,
  address jsonb not null default '{}', pincode text, lat double precision, lng double precision,
  status text not null default 'pending'
    check (status in ('pending', 'new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')),
  payment_method text not null,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'part_refunded', 'refunded')),
  mode text not null default 'courier' check (mode in ('local', 'courier', 'pickup')),
  zone_name text, eta text, promise_at timestamptz, try_at_door boolean not null default false,
  subtotal int not null, discount int not null default 0, shipping int not null default 0, cod_fee int not null default 0,
  tax int not null default 0, total int not null, refunded int not null default 0,
  coupon text, note text not null default '', staff_note text not null default '', tags text[] not null default '{}',
  source text, whatsapp_ok boolean not null default true,
  expires_at timestamptz,                    -- unpaid online orders give their stock back after this
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  paid_at timestamptz, delivered_at timestamptz, cancelled_at timestamptz,
  find text generated always as (number::text || ' ' || lower(name) || ' ' || phone || ' ' || lower(coalesce(email, ''))) stored,
  primary key (store_id, id),
  unique (store_id, number),
  foreign key (store_id, customer_id) references customers (store_id, id)
) with (fillfactor = 85);
create unique index orders_token on orders (token);
create index orders_recent on orders (store_id, created_at desc, id desc) include (status, payment_status, total, refunded);
create index orders_status on orders (store_id, status, created_at desc, id desc);
create index orders_customer on orders (store_id, customer_id, id desc);
create index orders_unpaid on orders (store_id, created_at desc) where payment_status = 'unpaid';
create index orders_expiring on orders (expires_at) where status = 'pending';
create index orders_find on orders using gin (store_id, find gin_trgm_ops);
create index orders_all_time on orders using brin (created_at);

-- One parcel from one outlet. An order with items from two shops has two of these.
create table fulfilments (
  store_id bigint not null, id bigint generated always as identity,
  order_id bigint not null, outlet_id bigint not null,
  status text not null default 'waiting'
    check (status in ('waiting', 'new', 'accepted', 'packed', 'picked', 'delivered', 'failed', 'returned', 'cancelled')),
  rider_id bigint, rider_fee int not null default 0, otp text, cash int,
  provider text, courier text, awb text, tracking_url text, label_url text, provider_ref text,
  accepted_at timestamptz, packed_at timestamptz, picked_at timestamptz, delivered_at timestamptz, synced_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (store_id, id),
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade,
  foreign key (store_id, outlet_id) references outlets (store_id, id),
  foreign key (store_id, rider_id) references riders (store_id, id)
) with (fillfactor = 85);
create index fulfilments_order on fulfilments (store_id, order_id);
create index fulfilments_outlet on fulfilments (store_id, outlet_id, status, id desc);
create index fulfilments_rider on fulfilments (store_id, rider_id, status, id desc) where rider_id is not null;
create index fulfilments_free on fulfilments (store_id, id) where rider_id is null and status in ('accepted', 'packed');
create index fulfilments_awb on fulfilments (store_id, awb) where awb is not null;
create index fulfilments_sync on fulfilments (synced_at nulls first) where provider = 'shiprocket' and status in ('packed', 'picked');

create table order_items (
  store_id bigint not null, id bigint generated always as identity,
  order_id bigint not null, fulfilment_id bigint, outlet_id bigint,
  product_id bigint, variant_id bigint,
  title text not null, variant text not null default '', sku text, image text, hsn text,
  price int not null, mrp int, qty int not null check (qty > 0),
  discount int not null default 0, tax_bps int not null default 0, tax int not null default 0, total int not null,
  returned int not null default 0,
  primary key (store_id, id),
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade,
  foreign key (store_id, fulfilment_id) references fulfilments (store_id, id) on delete cascade
);
create index order_items_order on order_items (store_id, order_id);
create index order_items_fulfilment on order_items (store_id, fulfilment_id);
create index order_items_product on order_items (store_id, product_id, order_id);

create table order_events (
  store_id bigint not null, id bigint generated always as identity,
  order_id bigint not null, kind text not null, message text not null, actor text not null default 'system',
  created_at timestamptz not null default now(),
  primary key (store_id, id),
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade
);
create index order_events_order on order_events (store_id, order_id, id desc);

create table payments (
  store_id bigint not null, id bigint generated always as identity,
  order_id bigint not null, gateway text not null,
  kind text not null default 'charge' check (kind in ('charge', 'refund')),
  amount int not null, status text not null default 'created' check (status in ('created', 'paid', 'failed', 'pending', 'done')),
  gateway_order_id text, gateway_payment_id text, error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (store_id, id),
  foreign key (store_id, order_id) references orders (store_id, id) on delete cascade
);
create index payments_order on payments (store_id, order_id, id desc);
create unique index payments_gateway on payments (store_id, gateway, gateway_order_id) where gateway_order_id is not null;
create index payments_recent on payments (store_id, created_at desc);

-- ───────────────────────────── Connections, messages, analytics ─────────────────────────────

create table integrations (
  store_id bigint not null references stores (id) on delete cascade,
  kind text not null check (kind in ('payment', 'courier', 'whatsapp')),
  provider text not null,
  enabled boolean not null default false, live boolean not null default false,
  secrets text,                              -- AES-256-GCM, bound to this store and provider
  settings jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (store_id, kind, provider)
);

create table messages (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  order_id bigint, direction text not null default 'out' check (direction in ('out', 'in')),
  phone text not null, event text, template text, body text not null default '',
  status text not null default 'queued', provider_id text, error text,
  created_at timestamptz not null default now(),
  primary key (store_id, id)
);
create index messages_recent on messages (store_id, id desc);
create index messages_order on messages (store_id, order_id, id desc) where order_id is not null;
create index messages_provider on messages (store_id, provider_id) where provider_id is not null;

-- Counters instead of raw page-view rows: dashboards stay instant however much traffic a store gets.
-- "shard" spreads a busy counter over 8 rows so visitors never queue behind one row lock.
create table stats (
  store_id bigint not null references stores (id) on delete cascade,
  day date not null, kind text not null, key text not null default '', shard smallint not null default 0,
  n int not null default 0, value bigint not null default 0,
  primary key (store_id, day, kind, key, shard)
) with (fillfactor = 70);
create index stats_kind on stats (store_id, kind, day) include (key, n, value);

create unlogged table live_visitors (
  store_id bigint not null, sid text not null, path text not null, seen_at timestamptz not null default now(),
  primary key (store_id, sid)
) with (fillfactor = 60);
create index live_visitors_seen on live_visitors (store_id, seen_at);
create index live_visitors_old on live_visitors (seen_at);

-- ───────────────────────────── Rollups ─────────────────────────────

create function rollup_product(p_store bigint, p_id bigint) returns void language plpgsql as $$
declare r record; f text[];
begin
  select coalesce(min(v.price), 0) as lo, coalesce(max(v.price), 0) as hi, max(v.mrp) filter (where v.mrp > v.price) as mrp,
         coalesce(max(round((v.mrp - v.price) * 100.0 / nullif(v.mrp, 0))) filter (where v.mrp > v.price), 0)::smallint as off,
         coalesce(sum(greatest(s.q, 0)), 0)::int as stock,
         coalesce(bool_or(not v.track or v.backorder or s.q > 0), false) as avail
    into r
    from variants v
    left join lateral (select sum(i.qty)::int as q from inventory i where i.store_id = v.store_id and i.variant_id = v.id) s on true
   where v.store_id = p_store and v.product_id = p_id;

  select coalesce(array_agg(distinct x.f order by x.f), '{}') into f
    from products p
    join variants v on v.store_id = p.store_id and v.product_id = p.id
    left join lateral (select sum(i.qty) as q from inventory i where i.store_id = v.store_id and i.variant_id = v.id) s on true
    cross join lateral (values (p.options -> 0 ->> 'name', v.o1), (p.options -> 1 ->> 'name', v.o2), (p.options -> 2 ->> 'name', v.o3)) as o (name, val)
    cross join lateral (select o.name || ':' || o.val as f) x
   where p.store_id = p_store and p.id = p_id and x.f is not null and (not v.track or v.backorder or s.q > 0);

  update products set price = r.lo, price_max = r.hi, mrp = r.mrp, off_pct = r.off, stock = r.stock, in_stock = r.avail, facets = f
   where store_id = p_store and id = p_id
     and (price, price_max, mrp, off_pct, stock, in_stock, facets) is distinct from (r.lo, r.hi, r.mrp, r.off, r.stock, r.avail, f);
end $$;

create function on_variant_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then perform rollup_product(old.store_id, old.product_id); return old; end if;
  perform rollup_product(new.store_id, new.product_id); return new;
end $$;
create trigger variants_rollup after insert or update or delete on variants for each row execute function on_variant_change();

create function on_stock_change() returns trigger language plpgsql as $$
declare pid bigint;
begin
  if tg_op = 'UPDATE' and new.qty = old.qty then return new; end if;
  select product_id into pid from variants
   where store_id = coalesce(new.store_id, old.store_id) and id = coalesce(new.variant_id, old.variant_id);
  if pid is not null then perform rollup_product(coalesce(new.store_id, old.store_id), pid); end if;
  return coalesce(new, old);
end $$;
create trigger inventory_rollup after insert or update or delete on inventory for each row execute function on_stock_change();

-- ───────────────────────────── Tenant isolation ─────────────────────────────

do $$ declare t text; begin
  foreach t in array array['outlets', 'products', 'variants', 'inventory', 'stock_moves', 'collections', 'collection_products',
    'pages', 'redirects', 'customers', 'carts', 'discounts', 'zones', 'riders', 'orders', 'fulfilments', 'order_items', 'order_events',
    'payments', 'integrations', 'messages', 'stats', 'live_visitors', 'domains', 'members', 'invites', 'audit_log', 'plan_payments', 'jobs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to storely_app using (store_id = (select app_store())) with check (store_id = (select app_store()))', t);
    execute format('grant select, insert, update, delete on %I to storely_app', t);
  end loop;
end $$;

alter table stores enable row level security;
create policy tenant on stores to storely_app using (id = (select app_store())) with check (id = (select app_store()));
grant select, update on stores to storely_app;
grant select on plans to storely_app;
-- users, sessions, otps and rate_limits are never readable by tenant code.
