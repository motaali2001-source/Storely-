-- Core schema. Money is stored as integer paise (1 INR = 100 paise).
-- Timestamps are UTC 'YYYY-MM-DD HH:MM:SS'.

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'merchant',          -- merchant | superadmin
  status TEXT NOT NULL DEFAULT 'active',          -- active | disabled
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE password_resets (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE plans (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,               -- paise per month
  product_limit INTEGER,                          -- NULL = unlimited
  features TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE stores (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',          -- active | suspended
  plan_id INTEGER REFERENCES plans(id),
  plan_expires_at TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  email TEXT,
  phone TEXT,
  address TEXT NOT NULL DEFAULT '{}',
  gstin TEXT,
  logo_url TEXT,
  theme TEXT NOT NULL DEFAULT '{}',
  settings TEXT NOT NULL DEFAULT '{}',
  next_order_number INTEGER NOT NULL DEFAULT 1001,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_stores_owner ON stores(owner_id);

CREATE TABLE domains (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  hostname TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',         -- pending | active | failed
  verification_token TEXT NOT NULL,
  txt_ok INTEGER NOT NULL DEFAULT 0,
  dns_ok INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_domains_store ON domains(store_id);

CREATE TABLE collections (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id, slug)
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  brand TEXT,
  product_type TEXT,
  tags TEXT,
  status TEXT NOT NULL DEFAULT 'active',          -- active | draft | archived
  options TEXT NOT NULL DEFAULT '[]',             -- [{name, values:[...]}] max 3
  featured INTEGER NOT NULL DEFAULT 0,
  hsn TEXT,
  seo_title TEXT,
  seo_description TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id, slug)
);
CREATE INDEX idx_products_store ON products(store_id, status);

CREATE TABLE product_images (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_images_product ON product_images(product_id, position);

CREATE TABLE product_collections (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, collection_id)
);

CREATE TABLE variants (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT 'Default',
  option1 TEXT, option2 TEXT, option3 TEXT,
  sku TEXT,
  barcode TEXT,
  price INTEGER NOT NULL DEFAULT 0,
  compare_at_price INTEGER,
  cost INTEGER,
  inventory_qty INTEGER NOT NULL DEFAULT 0,
  track_inventory INTEGER NOT NULL DEFAULT 1,
  allow_backorder INTEGER NOT NULL DEFAULT 0,
  weight_grams INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_variants_product ON variants(product_id, position);
CREATE INDEX idx_variants_store ON variants(store_id);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT,
  email TEXT,
  phone TEXT,
  whatsapp_opt_in INTEGER NOT NULL DEFAULT 1,
  address TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  tags TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_customers_store ON customers(store_id);
CREATE INDEX idx_customers_phone ON customers(store_id, phone);

CREATE TABLE discounts (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  code TEXT NOT NULL COLLATE NOCASE,
  type TEXT NOT NULL DEFAULT 'percent',          -- percent | fixed | free_shipping
  value INTEGER NOT NULL DEFAULT 0,               -- percent: whole number, fixed: paise
  min_subtotal INTEGER NOT NULL DEFAULT 0,
  usage_limit INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id, code)
);

CREATE TABLE shipping_rates (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  min_subtotal INTEGER NOT NULL DEFAULT 0,
  max_subtotal INTEGER,
  delivery_days TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT,
  email TEXT,
  phone TEXT,
  shipping_address TEXT NOT NULL DEFAULT '{}',
  currency TEXT NOT NULL DEFAULT 'INR',
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_total INTEGER NOT NULL DEFAULT 0,
  shipping_total INTEGER NOT NULL DEFAULT 0,
  cod_fee INTEGER NOT NULL DEFAULT 0,
  tax_total INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  discount_code TEXT,
  shipping_method TEXT,
  payment_method TEXT,
  payment_status TEXT NOT NULL DEFAULT 'pending', -- pending | paid | failed | refunded
  status TEXT NOT NULL DEFAULT 'pending_payment', -- see src/lib/helpers.js ORDER_STATUS
  inventory_committed INTEGER NOT NULL DEFAULT 0,
  whatsapp_opt_in INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  staff_note TEXT,
  reminder_sent_at TEXT,
  paid_at TEXT,
  cancelled_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id, number)
);
CREATE INDEX idx_orders_store ON orders(store_id, created_at);
CREATE INDEX idx_orders_status ON orders(store_id, status);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER,
  variant_id INTEGER,
  title TEXT NOT NULL,
  variant_title TEXT,
  sku TEXT,
  image_url TEXT,
  price INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  total INTEGER NOT NULL,
  weight_grams INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_items_order ON order_items(order_id);

CREATE TABLE order_events (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_events_order ON order_events(order_id);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  gateway TEXT NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created',         -- created | paid | failed | refunded
  gateway_order_id TEXT,
  gateway_payment_id TEXT,
  error TEXT,
  raw TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_payments_order ON payments(order_id);
CREATE INDEX idx_payments_gw ON payments(gateway, gateway_order_id);

CREATE TABLE shipments (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'manual',        -- manual | shiprocket
  courier TEXT,
  awb TEXT,
  tracking_url TEXT,
  status TEXT NOT NULL DEFAULT 'created',
  provider_order_id TEXT,
  provider_shipment_id TEXT,
  label_url TEXT,
  eta TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_shipments_order ON shipments(order_id);
CREATE INDEX idx_shipments_store ON shipments(store_id, status);
CREATE INDEX idx_shipments_awb ON shipments(awb);

CREATE TABLE shipment_events (
  id INTEGER PRIMARY KEY,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  location TEXT,
  message TEXT,
  occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_shipment_events ON shipment_events(shipment_id, occurred_at);

-- One row per connected service: kind = payment | shipping | whatsapp
CREATE TABLE integrations (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  provider TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'test',              -- test | live
  credentials TEXT,                               -- AES-256-GCM encrypted JSON
  settings TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id, kind, provider)
);

CREATE TABLE whatsapp_messages (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL,
  order_id INTEGER,
  direction TEXT NOT NULL DEFAULT 'out',          -- out | in
  phone TEXT NOT NULL,
  event TEXT,
  template TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'queued',          -- queued | sent | delivered | read | failed | received
  wa_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_wa_store ON whatsapp_messages(store_id, created_at);
CREATE INDEX idx_wa_waid ON whatsapp_messages(wa_id);

CREATE TABLE pages (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  body TEXT,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(store_id, slug)
);

CREATE TABLE carts (
  token TEXT PRIMARY KEY,
  store_id INTEGER NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Merchants paying the platform for their plan
CREATE TABLE platform_payments (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'created',
  gateway_order_id TEXT,
  gateway_payment_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
