// What happens behind a counter: the cash drawer, returns from a bill, products added from a phone, and the shop's own numbers.
import { saveProduct } from './catalog.ts'
import { tenant, UserError, type Q } from './db.ts'
import { money, phone as normPhone, plural } from './format.ts'
import { notice } from './notices.ts'
import { buildCheckout, counterSale, type CartItem, type CounterInput, type refund } from './orders.ts'
import { askReturn, receiveReturn, settleReturn, type ReturnItem } from './returns.ts'
import type { Img, Option, Order, Outlet, Right, Store } from './types.ts'

export const allowed = (o: Pick<Outlet, 'rights'>, r: Right) => o.rights.includes(r)
export function mustBe(o: Pick<Outlet, 'rights'>, r: Right) { if (!allowed(o, r)) throw new UserError('The store has not switched this on for your shop. Ask them.') }

// ───────────── A bill at the counter ─────────────
type Shop = Pick<Outlet, 'id' | 'kind'>
/** Our own counters sell our things; a partner sells only what is theirs. */
export async function sellable(q: Q, storeId: number, shop: Shop, items: CartItem[]) {
  const ids = items.map((i) => i.v), [r] = await q`select count(*)::int as n from variants v join products p on p.store_id = v.store_id and p.id = v.product_id where v.store_id = ${storeId} and v.id = any(${ids}::bigint[]) and p.status <> 'archived' and ${shop.kind === 'partner' ? q`p.outlet_id = ${shop.id}` : q`(p.outlet_id is null or p.outlet_id = ${shop.id})`}`
  if (r!.n !== ids.length) throw new UserError('Something on this bill does not belong to this shop. Take it off and try again.')
}
export type SaleQuote = { lines: { v: number; discount: number; total: number }[]; subtotal: number; discount: number; offer: string | null; total: number; balance: number; credit: number; due: number; couponError: string | null; nudge: string | null; known: { name: string; orders: number; spent: number } | null }
/** The same price the bill will have, before it is made. */
export async function quoteSale(store: Store, shop: Shop, i: { items: CartItem[]; coupon?: string; extraOff?: number; phone?: string | null; useCredit?: boolean }): Promise<SaleQuote> {
  return tenant(store.id, async (q) => {
    if (i.items.length) await sellable(q, store.id, shop, i.items)
    const ph = normPhone(i.phone), [c] = ph ? await q`select id, name, orders_n, spent from customers where store_id = ${store.id} and phone = ${ph}` : [], b = await buildCheckout(q, store, { items: i.items, coupon: i.coupon, phone: ph, extraOff: i.extraOff, customerId: c?.id, useCredit: !!i.useCredit, counter: true }), p = b.priced
    return { lines: p.lines.map((l) => ({ v: l.variantId, discount: l.discount, total: l.total })), subtotal: p.subtotal, discount: p.discount, offer: b.discount ? b.discount.title || b.discount.code : null, total: p.total, balance: b.balance, credit: b.credit, due: b.due, couponError: p.couponError, nudge: p.nudge ?? null, known: c && c.orders_n > 0 ? { name: c.name ?? '', orders: c.orders_n, spent: Number(c.spent) } : null }
  })
}
export async function sellAt(store: Store, shop: Shop, i: Omit<CounterInput, 'outletId'>) { await tenant(store.id, (q) => sellable(q, store.id, shop, i.items)); return counterSale(store, { ...i, outletId: shop.id }) }

// ───────────── The cash drawer ─────────────
export type Till = { id: number; outlet_id: number; float: number; opened_by: string; opened_at: Date; expected: number | null; counted: number | null; note: string; closed_by: string | null; closed_at: Date | null }
export type TillNow = Till & { sales: number; pickups: number; back: number; now: number; bills: number; upi: number; card: number }
export async function openTill(q: Q, storeId: number, outletId: number, float: number, by: string): Promise<Till> {
  if (!(float >= 0 && float <= 1e8)) throw new UserError('Check the amount.', 'float')
  const [t] = await q<Till[]>`insert into tills (store_id, outlet_id, float, opened_by) values (${storeId}, ${outletId}, ${float}, ${by}) on conflict (store_id, outlet_id) where closed_at is null do nothing returning *`
  if (!t) throw new UserError('The drawer is already open.')
  return t
}
/** What should be in the drawer: the change it started with, plus cash sales and cash from pickups, minus cash given back. */
export async function tillNow(q: Q, storeId: number, outletId: number): Promise<TillNow | null> {
  const [t] = await q<Till[]>`select * from tills where store_id = ${storeId} and outlet_id = ${outletId} and closed_at is null`
  if (!t) return null
  // Each part starts from the few rows since the drawer was opened, never from everything this shop ever sold.
  const [x] = await q`with b as materialized (select id from orders where store_id = ${storeId} and mode = 'counter' and created_at >= ${t.opened_at}), o as materialized (select b.id from b join fulfilments f on f.store_id = ${storeId} and f.order_id = b.id and f.outlet_id = ${outletId}),
      r as materialized (select order_id, amount from payments where store_id = ${storeId} and created_at >= ${t.opened_at} and kind = 'refund' and gateway = 'cash' and status = 'done')
    select coalesce(sum(p.amount) filter (where p.gateway = 'cash'), 0)::int as cash, coalesce(sum(p.amount) filter (where p.gateway = 'upi'), 0)::int as upi, coalesce(sum(p.amount) filter (where p.gateway = 'card'), 0)::int as card, (select count(*)::int from o) as bills,
      (select coalesce(sum(f.cash), 0)::int from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id where f.store_id = ${storeId} and f.outlet_id = ${outletId} and f.delivered_at >= ${t.opened_at} and f.cash > 0 and f.rider_id is null and o.mode = 'pickup') as pickups,
      (select coalesce(sum(r.amount), 0)::int from r join orders o on o.store_id = ${storeId} and o.id = r.order_id and o.mode = 'counter' join fulfilments f on f.store_id = ${storeId} and f.order_id = r.order_id and f.outlet_id = ${outletId}) as back
    from o join payments p on p.store_id = ${storeId} and p.order_id = o.id and p.kind = 'charge' and p.status = 'paid'`
  return { ...t, sales: x!.cash, pickups: x!.pickups, back: x!.back, upi: x!.upi, card: x!.card, bills: x!.bills, now: t.float + x!.cash + x!.pickups - x!.back }
}
export async function closeTill(q: Q, storeId: number, outlet: Pick<Outlet, 'id' | 'name'>, counted: number, note: string, by: string): Promise<{ expected: number; off: number }> {
  if (!(counted >= 0 && counted <= 1e9)) throw new UserError('Enter how much you counted.', 'counted')
  await q`select 1 from tills where store_id = ${storeId} and outlet_id = ${outlet.id} and closed_at is null for update`
  const t = await tillNow(q, storeId, outlet.id)
  if (!t) throw new UserError('The drawer is not open.')
  const off = counted - t.now
  if (off && !note.trim()) throw new UserError(`${money(Math.abs(off))} ${off > 0 ? 'more' : 'less'} than expected. Write what may have happened.`, 'note')
  await q`update tills set expected = ${t.now}, counted = ${counted}, note = ${note.trim().slice(0, 300)}, closed_by = ${by}, closed_at = now() where store_id = ${storeId} and id = ${t.id}`
  if (Math.abs(off) >= 10000) await notice(q, storeId, { kind: 'attention', title: `${outlet.name}: the drawer is ${money(Math.abs(off))} ${off > 0 ? 'over' : 'short'}`, body: note.trim() || 'No note.', href: '/till', perm: 'orders' })
  return { expected: t.now, off }
}
export const tillList = (q: Q, storeId: number, outletId: number | null, limit = 30) => q<(Till & { shop: string })[]>`select t.*, o.name as shop from tills t join outlets o on o.store_id = t.store_id and o.id = t.outlet_id where t.store_id = ${storeId} ${outletId ? q`and t.outlet_id = ${outletId}` : q``} order by t.id desc limit ${limit}`

// ───────────── Bringing something back to the counter ─────────────
/** Finds a bill by its number. A partner sees only its own; our shops can take back what any of our shops sold. */
export async function billFor(q: Q, storeId: number, me: Pick<Outlet, 'id' | 'kind'>, number: number, phone4: string) {
  const [o] = await q`select o.id, o.number, o.name, o.phone, o.mode, o.status, o.delivered_at, o.payment_method, o.customer_id from orders o where o.store_id = ${storeId} and o.number = ${number} and exists (select 1 from fulfilments f where f.store_id = o.store_id and f.order_id = o.id and ${me.kind === 'partner' ? q`f.outlet_id = ${me.id}` : q`not f.partner`})`
  if (!o) throw new UserError('There is no bill with this number from your shop.', 'number')
  // A number is easy to guess, so an order with a phone on it also needs the last four digits.
  if (o.phone && o.phone.slice(-4) !== phone4.replace(/\D/g, '').slice(-4)) throw new UserError('The last four digits of their mobile number do not match this bill.', 'phone4')
  return o as unknown as { id: number; number: number; name: string; phone: string; mode: string; status: string; delivered_at: Date | null; payment_method: string; customer_id: number | null }
}

/** The pieces are on the counter: written down, back on the shelf and paid out in one go. Without the right to give money, the store settles it. */
export async function counterReturn(store: Store, shop: Pick<Outlet, 'id' | 'name' | 'kind' | 'rights'>, i: { number: number; phone4: string; items: ReturnItem[]; reason: string; restock: boolean; as: 'refund' | 'credit' }, actor: string, send: Parameters<typeof refund>[4]): Promise<{ done: 'refund' | 'credit' | 'later'; amount: number; order: Pick<Order, 'number' | 'payment_method'>; unsure: string | null; productIds: number[] }> {
  mustBe(shop, 'returns')
  const o = await tenant(store.id, async (q) => {
    const o = await billFor(q, store.id, shop, i.number, i.phone4)
    if (shop.kind === 'partner' && (await q`select 1 from fulfilments where store_id = ${store.id} and order_id = ${o.id} and outlet_id = ${shop.id} and partner_payout_id is not null`).length) throw new UserError('You have already settled this sale with the store, so the store has to take it back.')
    if (i.as === 'credit' && !o.customer_id) throw new UserError('This bill has no mobile number on it, so there is nobody to give store credit to.')
    return o
  })
  const r = await askReturn(store, { orderId: o.id, items: i.items, wants: i.as, reason: i.reason, actor, quiet: true }), got = await receiveReturn(store.id, r.id, { got: {}, restock: i.restock, outletId: shop.id, quiet: true }, actor), order = { number: o.number, payment_method: o.payment_method }
  if (i.as === 'refund' && !allowed(shop, 'money')) {
    await tenant(store.id, (q) => notice(q, store.id, { kind: 'return', title: `Order #${o.number}: give ${money(r.amount)} back`, body: `${shop.name} took the pieces in. Settle the money.`, href: `/returns/${r.id}`, perm: 'orders' }))
    return { done: 'later', amount: r.amount, order, unsure: null, productIds: got.productIds }
  }
  const x = await settleReturn(store, r.id, i.as, r.amount, actor, send)
  // A partner paid from its own drawer, so it holds less of the store's money now.
  if (shop.kind === 'partner' && i.as === 'refund') await tenant(store.id, (q) => q`update fulfilments set cash = greatest(0, coalesce(cash, 0) - ${r.amount}) where store_id = ${store.id} and order_id = ${o.id} and outlet_id = ${shop.id} and partner_payout_id is null`)
  return { done: i.as, amount: r.amount, order, unsure: x.unsure, productIds: got.productIds }
}

// ───────────── A new product, straight from the shelf ─────────────
export type ShelfInput = { title: string; description?: string; type?: string; tags?: string[]; price: number; mrp?: number | null; barcode?: string | null; sizes: { name: string; qty: number }[]; option: string; images: Img[]; seo_title?: string; seo_description?: string }
export async function addFromShelf(store: Store, shop: Pick<Outlet, 'id' | 'name' | 'kind' | 'rights'>, i: ShelfInput, actor: string) {
  mustBe(shop, 'add')
  if (!(i.price >= 100 && i.price <= 1e9)) throw new UserError('Enter a price of ₹1 or more.', 'price')
  const sizes = i.sizes.filter((s) => s.name.trim()).slice(0, 40), named = sizes.length > 0 && !(sizes.length === 1 && sizes[0]!.name === '·'), live = shop.rights.includes('live') && i.images.length > 0, qty = (n: number) => Math.max(0, Math.min(100000, Math.floor(n) || 0))
  const options: Option[] = named ? [{ name: i.option.trim().slice(0, 40) || 'Size', values: sizes.map((s) => s.name.trim().slice(0, 80)) }] : []
  return tenant(store.id, async (q) => {
    const p = await saveProduct(q, store.id, {
      title: i.title, description: i.description, type: i.type, tags: i.tags, status: live ? 'active' : 'draft', options, images: i.images, outlet_id: shop.kind === 'partner' ? shop.id : null, seo_title: i.seo_title, seo_description: i.seo_description,
      variants: named ? sizes.map((s) => ({ o1: s.name.trim().slice(0, 80), price: i.price, mrp: i.mrp, stock: { [shop.id]: qty(s.qty) } })) : [{ price: i.price, mrp: i.mrp, barcode: i.barcode, stock: { [shop.id]: qty(i.sizes[0]?.qty ?? 0) } }],
    }, null, actor)
    await notice(q, store.id, { kind: 'stock', title: live ? `${shop.name} added "${p.title}"` : `${shop.name} added "${p.title}". Check it and make it live`, body: `${money(p.price)}, ${plural(sizes.reduce((a, s) => a + qty(s.qty), 0), 'piece')}.`, href: `/products/${p.id}`, perm: 'products' })
    return p
  })
}

// ───────────── The shop's own numbers ─────────────
export type ShopDay = { day: string; counter: number; online: number; n: number }
export async function shopDays(q: Q, storeId: number, outletId: number, days: number, tz: string): Promise<{ days: ShopDay[]; top: { title: string; image: string | null; n: number; sales: number }[]; staff: { name: string; n: number; sales: number }[]; paid: { how: string; amount: number }[] }> {
  const from = q`((date_trunc('day', now() at time zone ${tz}) - ${days - 1 + ' days'}::interval) at time zone ${tz})`, mine = q`f.store_id = ${storeId} and f.outlet_id = ${outletId} and f.created_at >= ${from} and f.status not in ('waiting', 'cancelled', 'returned')`
  const kept = q`round(i.total::numeric * (i.qty - i.returned) / i.qty)`
  const series = await q<ShopDay[]>`with d as (select generate_series((now() at time zone ${tz})::date - ${days - 1}::int, (now() at time zone ${tz})::date, '1 day')::date as day), x as (select (f.created_at at time zone ${tz})::date as day, sum(${kept}) filter (where o.mode = 'counter') as counter, sum(${kept}) filter (where o.mode <> 'counter') as online, count(distinct f.id)::int as n from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id join order_items i on i.store_id = f.store_id and i.fulfilment_id = f.id where ${mine} group by 1)
    select d.day::text, coalesce(x.counter, 0)::bigint as counter, coalesce(x.online, 0)::bigint as online, coalesce(x.n, 0) as n from d left join x using (day) order by 1`
  const top = await q`select i.title, max(i.image) as image, sum(i.qty - i.returned)::int as n, sum(${kept})::bigint as sales from fulfilments f join order_items i on i.store_id = f.store_id and i.fulfilment_id = f.id where ${mine} group by i.product_id, i.title order by 4 desc limit 6`
  const staff = await q`select o.staff as name, count(distinct o.id)::int as n, sum(${kept})::bigint as sales from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id and o.mode = 'counter' join order_items i on i.store_id = f.store_id and i.fulfilment_id = f.id where ${mine} and o.staff is not null group by 1 order by 3 desc limit 8`
  const paid = await q`select p.gateway as how, sum(p.amount)::bigint as amount from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id and o.mode = 'counter' join payments p on p.store_id = f.store_id and p.order_id = f.order_id and p.kind = 'charge' and p.status = 'paid' where ${mine} group by 1 order by 2 desc`
  const num = (r: any) => ({ ...r, sales: Number(r.sales), amount: Number(r.amount) })
  return { days: series.map((d) => ({ ...d, counter: Number(d.counter), online: Number(d.online) })), top: top.map(num), staff: staff.map(num), paid: paid.map(num) }
}
