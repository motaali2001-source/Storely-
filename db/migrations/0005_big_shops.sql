-- Speed on big shops. Found by opening every page on a store with 1,00,000 products and 3,00,000 orders
-- (npm run bench:load, then npm run bench:indexes) and reading how Postgres ran each query.

-- 1. Stock changes with every sale, so it must not sit inside an index: a sale would rewrite all of them.
--    "low" only changes when a product crosses the shop's own warning level.
alter table products add column low boolean not null default false;
drop index products_low;
drop index inventory_low;
create index products_low on products (store_id, id) where status = 'active' and low;
-- Counting "in stock" products no longer has to visit the products themselves.
drop index products_new;
create index products_new on products (store_id, published_at desc, id desc) include (in_stock) where status = 'active';

create or replace function rollup_product(p_store bigint, p_id bigint) returns void language plpgsql as $$
declare r record; f text[]; warn int; is_low boolean;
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

  select coalesce((settings ->> 'lowStock')::int, 3) into warn from stores where id = p_store;
  -- Nothing counted but still for sale means the shop does not count this product.
  is_low := r.stock <= coalesce(warn, 3) and not (r.stock = 0 and r.avail);

  update products set price = r.lo, price_max = r.hi, mrp = r.mrp, off_pct = r.off, stock = r.stock, in_stock = r.avail, facets = f, low = is_low
   where store_id = p_store and id = p_id
     and (price, price_max, mrp, off_pct, stock, in_stock, facets, low) is distinct from (r.lo, r.hi, r.mrp, r.off, r.stock, r.avail, f, is_low);
end $$;
/* Run after a shop changes its warning level. */
create function mark_low(p_store bigint, p_warn int) returns void language sql as $$
  update products set low = not low where store_id = p_store and low <> (stock <= p_warn and not (stock = 0 and in_stock))
$$;
select mark_low(id, coalesce((settings ->> 'lowStock')::int, 3)) from stores;

-- GST on delivery and pay-on-delivery charges follows the goods in the order.
alter table orders add column fee_bps int not null default 0;

-- 2. Text, tags and search. Row-level security makes Postgres test the store before it may hand these conditions to an
--    index, so on a big shop the search indexes sat idle. These read-only views carry the same rule, "only the current
--    store", in a form the planner can combine with the index. With no store set they are empty.
--    Adding a column to one of these tables later? Recreate its view in the same migration.
create view my_products as select * from products where store_id = (select app_store());
create view my_orders as select * from orders where store_id = (select app_store());
create view my_customers as select *, (coalesce(name, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(email, '')) as find from customers where store_id = (select app_store());
grant select on my_products, my_orders, my_customers to storely_app;

-- 3. Parcels: what is open now, and what one shop or rider did lately, however long the history is.
alter table fulfilments add column partner boolean not null default false;   -- sold by a partner shop, so a share is owed
update fulfilments f set partner = true from outlets o where o.store_id = f.store_id and o.id = f.outlet_id and o.kind = 'partner';
drop index fulfilments_partner_due;
create index fulfilments_partner_due on fulfilments (store_id, outlet_id) where partner and partner_payout_id is null and status = 'delivered';
drop index fulfilments_outlet;
create index fulfilments_open on fulfilments (store_id, outlet_id, status, id) where status in ('new', 'accepted', 'packed', 'picked', 'failed');
create index fulfilments_outlet_day on fulfilments (store_id, outlet_id, created_at desc);
drop index fulfilments_rider;
create index fulfilments_rider on fulfilments (store_id, rider_id, status, delivered_at desc) where rider_id is not null;

-- 4. Small lists hidden in big tables.
create index order_events_attention on order_events (store_id, created_at desc) include (order_id) where kind = 'attention';
create index carts_recovered on carts (store_id, order_id) where stage = 'ordered' and reminded_at is not null;
create index customers_back on customers (store_id, orders_n);

-- 5. Indexes no query uses only slow down saving.
drop index order_items_product;
drop index audit_entity;

-- 6. What the shop paid for a piece, as it was on the day it was sold. Margins stay right when costs change later.
alter table order_items add column cost int;
update order_items i set cost = v.cost from variants v where v.store_id = i.store_id and v.id = i.variant_id and v.cost is not null;
