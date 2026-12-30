// npm run bench:load
// Fills a separate database with a platform the size you hope to have: one very big store and hundreds of normal ones.
// Never touches your real data: it only writes to BENCH_DATABASE_URL, a database whose name must contain "bench".
import postgres from 'postgres'

export const BENCH_URL = process.env.BENCH_DATABASE_URL ?? (process.env.DATABASE_URL ?? 'postgres://storely:storely@127.0.0.1:5432/storely').replace(/\/([^/?]+)(\?|$)/, '/storely_bench$2')
const dbName = /\/([^/?]+)(\?|$)/.exec(BENCH_URL.replace(/^\w+:\/\//, ''))![1]!
if (!/bench/.test(dbName)) { console.error(`Refusing to wipe "${dbName}". Use a database with "bench" in its name.`); process.exit(1) }

/** 1 = the full size below. BENCH_SCALE=0.1 is a quick try. */
const X = Number(process.env.BENCH_SCALE || 1), k = (n: number) => Math.max(1, Math.round(n * X))
export const SIZE = { stores: k(400), bigProducts: k(100_000), smallProducts: 200, bigOrders: k(300_000), smallOrders: 250, bigCustomers: k(90_000), smallCustomers: 90 }

if (import.meta.main) {
  const admin = postgres(BENCH_URL.replace(`/${dbName}`, '/postgres'), { max: 1, onnotice: () => {} })
  if (!(await admin`select 1 from pg_database where datname = ${dbName}`).length) await admin.unsafe(`create database ${dbName}`)
  await admin.end()
  process.env.DATABASE_URL = BENCH_URL
  const { migrate } = await import('./migrate.ts'), { seedBase } = await import('./seed.ts'), { db } = await import('../src/core/db.ts'), { createStore } = await import('../src/core/stores.ts'), { createUser } = await import('../src/core/auth.ts'), { saveCollection } = await import('../src/core/catalog.ts'), { loadMore } = await import('./bench-more.ts')
  await migrate(BENCH_URL, { reset: true, log: () => {} }); await seedBase()
  const started = Date.now(), step = async (what: string, fn: () => Promise<unknown>) => { const t = Date.now(); await fn(); await db.unsafe('analyze'); console.log(`${what} (${((Date.now() - t) / 1000).toFixed(1)} s)`) }

  let big = 0
  await step(`${SIZE.stores + 1} stores`, async () => {
    const owner = await createUser({ email: 'bench@storely.test', name: 'Bench Owner', password: 'bench-owner-2026' })
    big = (await createStore({ ownerId: owner.id, name: 'Big Bazaar Test', slug: 'big-store', planId: 'scale' })).id
    for (let i = 1; i <= SIZE.stores; i++) await createStore({ ownerId: owner.id, name: `Shop ${i}`, slug: `shop-${i}`, planId: 'grow' })
    await db`insert into outlets (store_id, handle, name, pincode, lat, lng, phone, position) values (${big}, 'two', 'Second shop', '721401', 22.29, 87.93, '919800000002', 1), (${big}, 'three', 'Third shop', '721301', 22.34, 87.32, '919800000003', 2)`
    await db`update outlets set pincode = '721139', lat = 22.4, lng = 87.74, phone = '919800000001' where store_id = ${big} and handle = 'main'`
    await db`insert into zones (store_id, name, kind, mode, radius_km, fee, free_above, eta_min, try_at_door) values (${big}, 'Same day', 'radius', 'local', 8, 4900, 99900, 60, true)`
    await db`insert into riders (store_id, name, phone, online) select ${big}, 'Rider ' || i, '91970000' || lpad(i::text, 4, '0'), true from generate_series(1, 40) i`
    for (const [title, field, value] of [['Sarees', 'type', 'Saree'], ['Kurtas', 'type', 'Kurta'], ['Under 999', 'price', '999'], ['Silk', 'tag', 'silk'], ['Offers', 'off', '20']] as const)
      await db.begin((q) => saveCollection(q as any, big, { title, description: '', kind: 'smart', sort: 'new', active: true, rules: { match: 'all', rules: [{ field, op: field === 'price' ? 'lt' : field === 'off' ? 'gt' : 'is', value }] } as any }, null))
  })
  // Row-by-row triggers are for live edits. Here the totals are written directly, in one go.
  for (const t of ['products', 'variants', 'inventory']) await db.unsafe(`alter table ${t} disable trigger user`)

  const words = { colour: ['Rose', 'Indigo', 'Marigold', 'Emerald', 'Ivory', 'Maroon', 'Teal', 'Mustard', 'Black', 'Peach', 'Navy', 'Rust'], cloth: ['silk', 'cotton', 'linen', 'chiffon', 'georgette', 'khadi', 'chanderi', 'velvet'], look: ['block-print', 'embroidered', 'handloom', 'plain', 'striped', 'checked', 'printed', 'zari', 'mirror-work'], type: ['Saree', 'Kurta', 'Shirt', 'Lehenga', 'Dupatta', 'Sherwani', 'Palazzo'], brand: ['Rangmahal', 'Tantuja', 'Baluchari House', 'Mati', 'Kantha Co', 'Shantipuri', 'Loom & Leaf', 'Bishnupur', 'Nakshi', 'Taant Ghar'] }
  const pick = (a: string[], i: string) => `(array[${a.map((x) => `'${x}'`).join(',')}])[1 + (${i}) % ${a.length}]`
  const products = (stores: string, n: number) => db.unsafe(`
    insert into products (store_id, handle, title, description, brand, type, status, options, tags, images, attrs, price, price_max, mrp, off_pct, stock, in_stock, low, facets, sold, published_at, created_at, updated_at, hsn)
    select s.id, 'item-' || i, x.colour || ' ' || x.look || ' ' || x.cloth || ' ' || lower(x.type) || ' ' || i, 'A ' || lower(x.colour) || ' ' || x.type || ' in ' || x.cloth || ', finished by hand in Bengal. Wash cold, dry in the shade. Style ' || i || '.',
      x.brand, x.type, case when i % 50 = 0 then 'draft' when i % 97 = 0 then 'archived' else 'active' end, jsonb_build_array(jsonb_build_object('name', 'Size', 'values', jsonb_build_array('S', 'M', 'L')), jsonb_build_object('name', 'Colour', 'values', jsonb_build_array(x.colour))),
      array[x.cloth, x.look, lower(x.colour)], jsonb_build_array(jsonb_build_object('src', '/media/bench/' || (i % 40), 'w', 1200, 'h', 1500, 'tone', '#e8d9cf')), jsonb_build_array(jsonb_build_array('Fabric', x.cloth), jsonb_build_array('Work', x.look)),
      x.price, x.price, case when i % 3 = 0 then round(x.price * 1.3) end, case when i % 3 = 0 then 23 else 0 end, case when i % 11 = 0 then 0 when s.id = ${big} then 45 else 15 end, i % 11 <> 0, i % 11 = 0, case when i % 11 = 0 then '{}'::text[] else array['Colour:' || x.colour, 'Size:L', 'Size:M', 'Size:S'] end, ((i::bigint * 7919) % 400)::int,
      now() - (i || ' minutes')::interval, now() - (i || ' minutes')::interval, now() - ((i * 31 % 90000) || ' minutes')::interval, '6204'
    from (${stores}) s cross join generate_series(1, ${n}) i
    cross join lateral (select ${pick(words.colour, 'i')} as colour, ${pick(words.cloth, 'i / 3')} as cloth, ${pick(words.look, 'i / 7')} as look, ${pick(words.type, 'i / 5')} as type, ${pick(words.brand, 'i / 2')} as brand, (29900 + (i::bigint * 7919) % 900000 / 100 * 100)::int as price) x order by s.id, i`)
  await step(`${(SIZE.bigProducts + SIZE.stores * SIZE.smallProducts).toLocaleString('en-IN')} products`, async () => { await products(`select ${big}::bigint as id`, SIZE.bigProducts); await products(`select id from stores where id <> ${big}`, SIZE.smallProducts) })
  await step('Sizes and stock for each', async () => {
    await db`insert into variants (store_id, product_id, title, o1, o2, sku, price, mrp, weight_g, position) select p.store_id, p.id, z.s || ' / ' || (p.options -> 1 -> 'values' ->> 0), z.s, p.options -> 1 -> 'values' ->> 0, 'SKU-' || p.id || '-' || z.s, p.price, p.mrp, 350, z.n from products p cross join (values ('S', 0), ('M', 1), ('L', 2)) z (s, n) order by p.store_id, p.id, z.n`
    await db`insert into inventory (store_id, variant_id, outlet_id, qty) select v.store_id, v.id, o.id, case when p.in_stock then 5 else 0 end from variants v join products p on p.store_id = v.store_id and p.id = v.product_id join outlets o on o.store_id = v.store_id order by v.store_id, v.id, o.id`
  })
  await step('Collections', () => db`insert into collection_products (store_id, collection_id, product_id, position)
    select c.store_id, c.id, p.id, 0 from collections c join products p on p.store_id = c.store_id cross join lateral (select c.rules -> 'rules' -> 0 as r) x
    where x.r is not null and case x.r ->> 'field' when 'type' then p.type = x.r ->> 'value' when 'price' then p.price < 99900 when 'tag' then x.r ->> 'value' = any(p.tags) when 'off' then p.off_pct > 20 else false end`)
  await step('Customers', async () => {
    const people = (stores: string, n: number) => db.unsafe(`insert into customers (store_id, name, phone, email, addresses, created_at) select s.id, ${pick(['Asha', 'Riya', 'Nikhil', 'Sourav', 'Mita', 'Rahul', 'Farida', 'Imran', 'Puja', 'Arjun'], 'i')} || ' ' || ${pick(['Roy', 'Sen', 'Das', 'Khan', 'Maity', 'Pal', 'Ghosh', 'Jana', 'Bera'], 'i / 10')}, '919' || lpad(i::text, 9, '0'), 'person' || i || '@example.com', '[{"line1":"12 Station Road","city":"Panskura","state":"West Bengal","pincode":"721139"}]', now() - (i % 700 || ' days')::interval from (${stores}) s cross join generate_series(1, ${n}) i order by s.id, i`)
    await people(`select ${big}::bigint as id`, SIZE.bigCustomers); await people(`select id from stores where id <> ${big}`, SIZE.smallCustomers)
  })
  await db`create unlogged table bench_ids as select s.id as store_id, (select min(id) from customers where store_id = s.id) as c0, (select count(*) from customers where store_id = s.id) as cn, (select min(id) from variants where store_id = s.id) as v0, (select count(*) from variants where store_id = s.id) as vn, (select array_agg(id order by id) from outlets where store_id = s.id) as shops from stores s`
  const orders = (which: string, n: number) => db.unsafe(`
    insert into orders (store_id, number, token, customer_id, name, phone, email, address, pincode, status, payment_method, payment_status, mode, zone_name, eta, subtotal, shipping, tax, total, source, created_at, updated_at, paid_at, delivered_at)
    select b.store_id, 1000 + i, md5(b.store_id || '-' || i || '-bench'), c.id, c.name, c.phone, c.email, c.addresses -> 0, '721139', x.status, case when i % 5 < 2 then 'cod' else 'razorpay' end, case when x.status = 'pending' or (x.status not in ('delivered') and i % 5 < 2) then 'unpaid' else 'paid' end, case when i % 3 = 0 then 'local' else 'courier' end, 'Standard delivery', '3 to 6 days',
      x.total, 0, x.total / 21, x.total, ${pick(['Google', 'Instagram', 'Direct', 'WhatsApp'], 'i')}, x.at, x.at, x.at, case when x.status = 'delivered' then x.at + interval '2 days' end
    from bench_ids b cross join generate_series(1, ${n}) i
    cross join lateral (select ${n} - i as back) z
    cross join lateral (select now() - (z.back * (interval '540 days' / ${n})) as at, (49900 + (i::bigint * 7919) % 500000)::int as total, case when z.back < ${n} * 0.004 then (array['new','confirmed','packed','shipped'])[1 + i % 4] when i % 29 = 0 then 'cancelled' when i % 41 = 0 then 'returned' else 'delivered' end as status) x
    join customers c on c.store_id = b.store_id and c.id = b.c0 + (i::bigint * 7919) % b.cn where b.store_id ${which} order by b.store_id, i`)
  await step(`${(SIZE.bigOrders + SIZE.stores * SIZE.smallOrders).toLocaleString('en-IN')} orders`, async () => { await orders(`= ${big}`, SIZE.bigOrders); await orders(`<> ${big}`, SIZE.smallOrders) })
  await step('Parcels, lines, payments and history', async () => {
    await db`insert into fulfilments (store_id, order_id, outlet_id, status, rider_id, rider_fee, created_at, delivered_at) select o.store_id, o.id, b.shops[1 + o.number % cardinality(b.shops)], case o.status when 'delivered' then 'delivered' when 'returned' then 'returned' when 'cancelled' then 'cancelled' when 'confirmed' then 'accepted' when 'shipped' then 'picked' when 'pending' then 'waiting' else o.status end,
      case when o.mode = 'local' and o.store_id = ${big} and o.status not in ('new', 'confirmed', 'packed') then (select min(id) from riders where store_id = ${big}) + o.number % 40 end, 4000, o.created_at, o.delivered_at from orders o join bench_ids b using (store_id) order by o.store_id, o.id`
    await db.unsafe('analyze fulfilments')
    await db`insert into order_items (store_id, order_id, fulfilment_id, outlet_id, product_id, variant_id, title, variant, sku, price, qty, tax_bps, tax, total) select o.store_id, o.id, f.id, f.outlet_id, v.product_id, v.id, 'Item ' || v.product_id, v.title, v.sku, o.total / (1 + o.number % 2), 1, 500, 100, o.total / (1 + o.number % 2)
      from orders o join bench_ids b using (store_id) join fulfilments f on f.store_id = o.store_id and f.order_id = o.id cross join lateral generate_series(0, o.number % 2) g join variants v on v.store_id = o.store_id and v.id = b.v0 + (o.number::bigint * 7919 + g * 104729) % b.vn order by o.store_id, o.id`
    await db`insert into order_events (store_id, order_id, kind, message, created_at) select o.store_id, o.id, 'placed', 'Order placed.', o.created_at from orders o order by o.store_id, o.id`
    await db`insert into payments (store_id, order_id, gateway, amount, status, gateway_order_id, created_at) select o.store_id, o.id, o.payment_method, o.total, 'paid', 'order_' || o.id, o.created_at from orders o where o.payment_status = 'paid' order by o.store_id, o.id`
  })
  await step('Visits, bags and totals', async () => {
    await db`insert into stats (store_id, day, kind, key, shard, n, value) select s.id, current_date - d, x.kind, x.key, 0, 40 + (d * 31 + s.id) % 90, 0 from stores s cross join generate_series(0, 180) d cross join (values ('visitor', ''), ('view', ''), ('cart', ''), ('checkout', ''), ('order', 'Direct'), ('source', 'Google'), ('source', 'Instagram'), ('source', 'Direct'), ('device', 'phone'), ('device', 'computer'), ('bot', 'Google')) x (kind, key)`
    await db`insert into stats (store_id, day, kind, key, shard, n, value) select ${big}, current_date - d, x.kind, case x.kind when 'product' then (b.v0 / 3 + i * 37)::text when 'path' then '/p/item-' || i * 37 else 'word ' || i end, 0, 1 + i % 20, i % 3 from bench_ids b cross join generate_series(0, 90) d cross join generate_series(1, 300) i cross join (values ('product'), ('path'), ('search')) x (kind) where b.store_id = ${big}`
    await db`insert into carts (store_id, token, lines, value, stage, name, phone, updated_at) select b.store_id, md5(b.store_id || '-cart-' || i), jsonb_build_array(jsonb_build_object('v', b.v0 + i, 'q', 1)), 99900, case when i % 4 = 0 then 'checkout' else 'cart' end, 'Someone', '919' || lpad(i::text, 9, '0'), now() - (i || ' minutes')::interval from bench_ids b cross join lateral generate_series(1, case when b.store_id = ${big} then ${k(40000)} else 20 end) i`
    await db`update customers c set orders_n = x.n, spent = x.t, last_order_at = x.l from (select store_id, customer_id, count(*)::int as n, sum(total)::bigint as t, max(created_at) as l from orders where status not in ('cancelled', 'pending') group by 1, 2) x where c.store_id = x.store_id and c.id = x.customer_id`
    await db`update stores s set next_order_no = (select coalesce(max(number), 1000) + 1 from orders where store_id = s.id)`
    await db`drop table bench_ids`
  })
  await loadMore(big, k, step)
  for (const t of ['products', 'variants', 'inventory']) await db.unsafe(`alter table ${t} enable trigger user`)
  await step('Vacuum and statistics', () => db.unsafe('vacuum (analyze)'))
  const [n] = await db`select pg_size_pretty(pg_database_size(current_database())) as size, (select count(*) from products)::int as p, (select count(*) from variants)::int as v, (select count(*) from inventory)::int as i, (select count(*) from orders)::int as o, (select count(*) from order_items)::int as l, (select count(*) from customers)::int as c`
  const f = (x: number) => x.toLocaleString('en-IN')
  console.log(`\nReady in ${Math.round((Date.now() - started) / 1000)} s: ${n!.size}. ${f(n!.p)} products, ${f(n!.v)} sizes, ${f(n!.i)} stock rows, ${f(n!.o)} orders, ${f(n!.l)} order lines, ${f(n!.c)} customers.`)
  await db.end()
}
