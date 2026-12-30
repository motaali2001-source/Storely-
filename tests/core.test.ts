import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { checkTotp, open, seal, totpAt } from '#core/crypto.ts'
import { db, read, tenant } from '#core/db.ts'
import { makeOtp, signIn, useOtp } from '#core/auth.ts'
import { listCards, parseCsv, readImport, saveCollection, saveProduct, search, toCsv } from '#core/catalog.ts'
import { saveConn } from '#core/connect.ts'
import { courierStatus } from '#core/couriers.ts'
import { quotes, route } from '#core/delivery.ts'
import { hasWords, productIds } from '#core/find.ts'
import { phone, moneyShort } from '#core/format.ts'
import { km, openState, stateFromPin } from '#core/geo.ts'
import { tlsAllowed } from '#core/domains.ts'
import { label, twin } from '#core/hosts.ts'
import { enqueue, runJobs } from '#core/jobs.ts'
import { forgetHosts, resolveHost } from '#core/stores.ts'
import { advance, assignRider, buildCheckout, cancelOrder, markPaid, orderStatusFrom, placeOrder } from '#core/orders.ts'
import { payuAsk, payuReply, provider, razorpaySigOk } from '#core/payments/index.ts'
import { allocate, BY_PRICE, price, rateOf, taxInside, type Line } from '#core/pricing.ts'
import { hmacHex } from '#core/crypto.ts'
import type { Discount, Outlet, Zone } from '#core/types.ts'
import { addProduct, makeStore, order, stockOf, variantId } from './helpers.ts'

let A: Awaited<ReturnType<typeof makeStore>>, B: typeof A
beforeAll(async () => { A = await makeStore('Rangmahal'); B = await makeStore('Samay') })
afterAll(() => db.end())

describe('one store can never reach another', () => {
  test('reads without a WHERE clause return only this store', async () => {
    await addProduct(A.store, A.outletId); await addProduct(B.store, B.outletId, { title: 'Steel watch' })
    const [rows] = await read(A.store.id, (q) => [q`select store_id, title from products`])
    expect(rows.length).toBeGreaterThan(0)
    expect(new Set(rows.map((r: any) => r.store_id))).toEqual(new Set([A.store.id]))
  })
  test('updates and deletes aimed at another store change nothing', async () => {
    const r = await tenant(A.store.id, (q) => q`update products set title = 'hacked' where store_id = ${B.store.id}`)
    expect(r.count).toBe(0)
    expect((await tenant(A.store.id, (q) => q`delete from orders where store_id = ${B.store.id}`)).count).toBe(0)
  })
  test('writing a row for another store is refused by the database', async () => {
    await expect(tenant(A.store.id, (q) => q`insert into pages (store_id, handle, title) values (${B.store.id}, 'x', 'x')`)).rejects.toThrow(/row-level security/)
  })
  test('accounts, sessions and login codes are unreadable from store code', async () => {
    for (const t of ['users', 'sessions', 'otps', 'rate_limits']) await expect(tenant(A.store.id, (q) => q`select * from ${q(t)}`)).rejects.toThrow(/permission denied/)
  })
  test('with no store set, nothing is visible', async () => {
    const [, rows] = await db.batch([db`select set_config('role', 'storely_app', true)`, db`select * from products`] as any)
    expect((rows as any).length).toBe(0)
  })
  test('the search views show only this store, and nothing when no store is set', async () => {
    for (const v of ['my_products', 'my_orders', 'my_customers']) {
      const seen = await tenant(A.store.id, (q) => q`select distinct store_id from ${q(v)}`)
      expect(seen.every((r) => r.store_id === A.store.id)).toBe(true)
      expect((await tenant(A.store.id, (q) => q`select 1 from ${q(v)} where store_id = ${B.store.id}`)).length).toBe(0)
      const [, none] = await db.batch([db`select set_config('role', 'storely_app', true)`, db`select 1 from ${db(v)}`] as any); expect((none as any).length).toBe(0)
      await expect(tenant(A.store.id, (q) => q`delete from ${q(v)}`)).rejects.toThrow(/permission denied/)
    }
    expect((await tenant(A.store.id, (q) => q`select 1 from my_products`)).length).toBeGreaterThan(0)
  })
  test('views have every column of the tables behind them', async () => {
    for (const t of ['products', 'orders', 'customers']) {
      const cols = async (n: string) => (await db`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${n}`).map((r) => r.column_name as string), view = await cols(`my_${t}`)
      expect((await cols(t)).filter((c) => !view.includes(c))).toEqual([])
    }
  })
  test('every table with a store_id has row-level security on', async () => {
    const bad = await db`select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'store_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not c.relrowsecurity and c.relname not in ('sessions', 'otps')`
    expect(bad.map((r) => r.relname)).toEqual([])
  })
  test('the scope never leaks to the next query on the same connection', async () => {
    await tenant(A.store.id, (q) => q`select 1`)
    const [r] = await db`select current_user as u, current_setting('app.store_id', true) as s`
    expect(r!.u).not.toBe('storely_app'); expect(r!.s || null).toBeNull()
  })
})

describe('stock', () => {
  test('60 people buy the last 10 at the same moment: exactly 10 orders go through', async () => {
    const p = await addProduct(A.store, A.outletId, { title: 'Festive saree', stock: 10 }), v = await variantId(A.store, p.id)
    const inputs = await Promise.all(Array.from({ length: 60 }, (_, i) => order(A.store, [{ v, q: 1 }], { phone: `98${String(30000000 + i)}` })))
    const r = await Promise.allSettled(inputs.map((i) => placeOrder(A.store, i)))
    expect(r.filter((x) => x.status === 'fulfilled').length).toBe(10)
    for (const x of r) if (x.status === 'rejected') expect(x.reason.message).toMatch(/sold out|left/)
    expect(await stockOf(A.store, v)).toBe(0)
    const nums = await db`select number from orders where store_id = ${A.store.id}`
    expect(new Set(nums.map((n) => n.number)).size).toBe(nums.length)
  })
  test('baskets with the same items in opposite order do not deadlock', async () => {
    const [p1, p2] = [await addProduct(A.store, A.outletId, { title: 'One', stock: 200 }), await addProduct(A.store, A.outletId, { title: 'Two', stock: 200 })]
    const [v1, v2] = [await variantId(A.store, p1.id), await variantId(A.store, p2.id)]
    const ins = await Promise.all(Array.from({ length: 30 }, (_, i) => order(A.store, i % 2 ? [{ v: v1, q: 1 }, { v: v2, q: 1 }] : [{ v: v2, q: 1 }, { v: v1, q: 1 }], { phone: `97${String(30000000 + i)}` })))
    const r = await Promise.allSettled(ins.map((i) => placeOrder(A.store, i)))
    expect(r.filter((x) => x.status === 'rejected')).toEqual([])
    expect(await stockOf(A.store, v1)).toBe(170)
  })
  test('a double tap on "Place order" makes one order', async () => {
    const p = await addProduct(A.store, A.outletId, { stock: 5 }), v = await variantId(A.store, p.id), i = await order(A.store, [{ v, q: 1 }])
    const r = await Promise.all([placeOrder(A.store, i), placeOrder(A.store, i), placeOrder(A.store, i)])
    expect(new Set(r.map((x) => x.order.id)).size).toBe(1)
    expect(await stockOf(A.store, v)).toBe(4)
  })
  test('cancelling puts the stock back, once', async () => {
    const p = await addProduct(A.store, A.outletId, { stock: 5 }), v = await variantId(A.store, p.id)
    const { order: o } = await placeOrder(A.store, await order(A.store, [{ v, q: 3 }]))
    expect(await stockOf(A.store, v)).toBe(2)
    await Promise.all([cancelOrder(A.store.id, { id: o.id }, '', 't'), cancelOrder(A.store.id, { id: o.id }, '', 't')])
    expect(await stockOf(A.store, v)).toBe(5)
  })
  test('"running low" follows the shop\u2019s own level, and ignores things it does not count', async () => {
    const S = await makeStore('Low'), low = async (id: number) => (await db`select low from products where id = ${id}`)[0]!.low
    const few = await addProduct(S.store, S.outletId, { stock: 4 }), none = await addProduct(S.store, S.outletId, { stock: 0 }), free = await addProduct(S.store, S.outletId, { variants: [{ price: 100, track: false }] })
    expect([await low(few.id), await low(none.id), await low(free.id)]).toEqual([false, true, false])
    await placeOrder(S.store, await order(S.store, [{ v: await variantId(S.store, few.id), q: 1 }])); expect(await low(few.id)).toBe(true)
    await tenant(S.store.id, (q) => q`select mark_low(${S.store.id}, 1)`); expect([await low(few.id), await low(none.id), await low(free.id)]).toEqual([false, true, false])
  })
  test('listing price, stock and size filters follow the variants', async () => {
    const p = await addProduct(A.store, A.outletId, { title: 'Shirt', options: [{ name: 'Size', values: ['M', 'L'] }], variants: [{ o1: 'M', price: 120000, mrp: 150000, stock: { [A.outletId]: 1 } }, { o1: 'L', price: 99900, stock: { [A.outletId]: 0 } }] })
    expect(p).toMatchObject({ price: 99900, price_max: 120000, off_pct: 20, stock: 1, in_stock: true, facets: ['Size:M'] })
    await placeOrder(A.store, await order(A.store, [{ v: await variantId(A.store, p.id), q: 1 }]))
    const [after] = await db`select in_stock, facets from products where id = ${p.id}`
    expect(after).toMatchObject({ in_stock: false, facets: [] })
  })
})

describe('payments', () => {
  test('the browser return and the webhook both arrive: paid once', async () => {
    await tenant(A.store.id, (q) => saveConn(q, A.store.id, 'payment', 'razorpay', { enabled: true, live: false, keys: { key_id: 'k', key_secret: 's' }, settings: {} }))
    const p = await addProduct(A.store, A.outletId, { stock: 5 }), v = await variantId(A.store, p.id)
    const { order: o, online } = await placeOrder(A.store, await order(A.store, [{ v, q: 1 }], { payment: 'razorpay', phone: '9811111111' }))
    expect([online, o.status]).toEqual([true, 'pending'])
    await db`insert into payments (store_id, order_id, gateway, amount, gateway_order_id) values (${A.store.id}, ${o.id}, 'razorpay', ${o.total}, 'order_1')`
    const r = await Promise.all([1, 2, 3].map(() => markPaid(A.store.id, o.id, { gateway: 'razorpay', gatewayOrderId: 'order_1', paymentId: 'pay_1', amount: o.total })))
    expect(r.filter((x) => x.changed).length).toBe(1)
    const [c] = await db`select orders_n, spent from customers where store_id = ${A.store.id} and phone = '919811111111'`
    expect(c).toMatchObject({ orders_n: 1, spent: o.total })
    const [{ n }] = await db`select count(*)::int as n from payments where order_id = ${o.id} and status = 'paid'` as any
    expect(n).toBe(1)
  })
  test('paying less than the total does not mark the order paid', async () => {
    const p = await addProduct(A.store, A.outletId), v = await variantId(A.store, p.id)
    const { order: o } = await placeOrder(A.store, await order(A.store, [{ v, q: 1 }], { payment: 'razorpay' }))
    expect((await markPaid(A.store.id, o.id, { gateway: 'razorpay', amount: 100 })).changed).toBe(false)
  })
  test('money that arrives after the order expired brings the order back', async () => {
    const p = await addProduct(A.store, A.outletId, { stock: 1 }), v = await variantId(A.store, p.id)
    const { order: o } = await placeOrder(A.store, await order(A.store, [{ v, q: 1 }], { payment: 'razorpay' }))
    await cancelOrder(A.store.id, { id: o.id }, 'expired', 'system')
    expect(await stockOf(A.store, v)).toBe(1)
    const r = await markPaid(A.store.id, o.id, { gateway: 'razorpay', amount: o.total })
    expect(r.order).toMatchObject({ status: 'new', payment_status: 'paid' }); expect(await stockOf(A.store, v)).toBe(0)
  })
  test('gateway signatures', () => {
    expect(razorpaySigOk('sec', 'o', 'p', hmacHex('sec', 'o|p'))).toBe(true); expect(razorpaySigOk('sec', 'o', 'p', hmacHex('sec', 'o|q'))).toBe(false)
    const raw = '{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_9","order_id":"order_9","amount":500}}}}', conn = { keys: { webhook_secret: 'w' } } as any
    expect(provider('razorpay')!.webhook({ raw, headers: new Headers({ 'x-razorpay-signature': hmacHex('w', raw) }), conn })).toMatchObject({ paid: true, paymentId: 'pay_9' })
    expect(() => provider('razorpay')!.webhook({ raw, headers: new Headers({ 'x-razorpay-signature': 'x' }), conn })).toThrow()
    const k = { merchant_key: 'gtKFFx', merchant_salt: 'salt' }, f = { txnid: 't', amount: '10.00', productinfo: 'p', firstname: 'A', email: 'a@b.co' }
    expect(payuAsk(k, f)).toHaveLength(128)
    const reply: any = { ...f, status: 'success', mihpayid: '7' }; reply.hash = payuReply(k, reply)
    expect(provider('payu')!.webhook({ raw: new URLSearchParams(reply).toString(), headers: new Headers(), conn: { keys: k } as any })).toMatchObject({ paid: true, amount: 1000 })
  })
  test('gateway keys are encrypted and tied to their store', () => {
    const s = seal({ a: 'secret' }, '1:payment:razorpay')
    expect(s).not.toContain('secret'); expect(open(s, '1:payment:razorpay')).toEqual({ a: 'secret' }); expect(open(s, '2:payment:razorpay')).toBeNull()
  })
})

const line = (o: Partial<Line>): Line => ({ variantId: 1, productId: 1, outletId: null, handle: 'x', title: 'X', variant: '', sku: null, hsn: null, image: null, price: 10000, mrp: null, qty: 1, weight: 0, taxBps: 0, max: 99, ok: true, ...o })
const disc = (o: Partial<Discount>): Discount => ({ id: 1, code: 'X', title: '', kind: 'percent', value: 1000, min_subtotal: 0, max_off: null, usage_limit: null, used: 0, per_customer: null, first_order: false, automatic: false, starts_at: null, ends_at: null, active: true, rule: {}, collections: [], products: [], ...o })
describe('prices', () => {
  test('GST inside the price, discount split to the paisa', () => {
    const r = price([line({ price: 118000, taxBps: 1800 }), line({ variantId: 2, price: 33333, qty: 3, taxBps: 500 })], { discount: disc({ value: 1000 }), shipping: 6000, freeAbove: null, taxIncluded: true })
    expect(r.subtotal).toBe(217999); expect(r.discount).toBe(21799); expect(r.lines.reduce((a, l) => a + l.discount, 0)).toBe(r.discount)
    expect(r.total).toBe(217999 - 21799 + 6000); expect(r.lines.reduce((a, l) => a + l.total, 0) + r.shipping).toBe(r.total)
    expect(price([line({ price: 118000, taxBps: 1800 })], { taxIncluded: true }).tax).toBe(18000)
    expect(price([line({ price: 100000, taxBps: 1800 })], { taxIncluded: false }).total).toBe(118000)
  })
  test('a discount never exceeds the bill or its cap', () => {
    expect(price([line({})], { discount: disc({ kind: 'fixed', value: 999999 }), taxIncluded: true }).total).toBe(0)
    expect(price([line({ price: 1000000 })], { discount: disc({ value: 5000, max_off: 20000 }), taxIncluded: true }).discount).toBe(20000)
  })
  test('code rules', () => {
    const at = (d: Partial<Discount>, buyer: any = null) => price([line({})], { discount: disc(d), taxIncluded: true, buyer }).couponError
    expect(at({ min_subtotal: 15000 })).toBe('Add ₹50 more to use this code.'); expect(at({ ends_at: new Date(0) })).toMatch(/expired/); expect(at({ usage_limit: 1, used: 1 })).toMatch(/fully used/)
    expect(at({ first_order: true }, { ordersBefore: 1, usesOfCode: 0 })).toMatch(/first orders/); expect(at({ per_customer: 1 }, { ordersBefore: 0, usesOfCode: 1 })).toMatch(/already used/); expect(at({})).toBeNull()
  })
  test('splits always add up', () => { for (let i = 0; i < 300; i++) { const w = Array.from({ length: 1 + (i % 7) }, () => Math.floor(Math.random() * 1e6)), a = Math.floor(Math.random() * w.reduce((x, y) => x + y, 0)); expect(allocate(a, w).reduce((x, y) => x + y, 0)).toBe(w.some(Boolean) ? a : 0) } })
  test('clothing is taxed at 5% up to ₹2,500 a piece and 18% above, after any discount', () => {
    expect([262500, 262600].map((p) => rateOf(BY_PRICE, p, true))).toEqual([500, 1800]); expect([250000, 250001].map((p) => rateOf(BY_PRICE, p, false))).toEqual([500, 1800]); expect(rateOf(1800, 100, true)).toBe(1800)
    const r = price([line({ price: 299900, taxBps: BY_PRICE, qty: 2 }), line({ variantId: 2, price: 99900, taxBps: BY_PRICE })], { taxIncluded: true, shipping: 11800 })
    expect(r.lines.map((l) => [l.taxBps, l.tax])).toEqual([[1800, taxInside(599800, 1800)], [500, taxInside(99900, 500)]]); expect(r.feeBps).toBe(1800); expect(taxInside(r.shipping, r.feeBps)).toBe(1800)
    // 15% off brings each piece under the line, so the rate drops with it.
    expect(price([line({ price: 299900, taxBps: BY_PRICE })], { taxIncluded: true, discount: disc({ value: 1500 }) }).lines[0]!.taxBps).toBe(500)
  })
  test('the last use of a limited code cannot be spent twice', async () => {
    await db`insert into discounts (store_id, code, kind, value, usage_limit) values (${A.store.id}, 'ONCE', 'fixed', 10000, 1)`
    const p = await addProduct(A.store, A.outletId, { stock: 20 }), v = await variantId(A.store, p.id)
    const ins = await Promise.all(Array.from({ length: 6 }, (_, i) => order(A.store, [{ v, q: 1 }], { coupon: 'once', phone: `96${30000000 + i}` })))
    expect((await Promise.allSettled(ins.map((i) => placeOrder(A.store, i)))).filter((x) => x.status === 'fulfilled').length).toBe(1)
  })
})

describe('delivery', () => {
  const shop = (o: Partial<Outlet>): Outlet => ({ id: 1, store_id: 1, handle: 'a', name: 'A', kind: 'own', about: '', logo: null, phone: null, address: {}, pincode: '721139', lat: 22.4, lng: 87.74, hours: {}, is_open: true, prep_min: 12, commission_bps: 0, position: 0, active: true, rights: [], upi: null, ...o })
  const zone = (o: Partial<Zone>): Zone => ({ id: 1, name: 'Z', kind: 'india', mode: 'courier', outlet_id: null, radius_km: null, pincodes: [], fee: 5000, free_above: null, min_order: 0, eta: '3 days', eta_min: null, cod: true, try_at_door: false, position: 0, active: true, ...o })
  test('same-day only inside the radius, courier everywhere', () => {
    const z = [zone({}), zone({ id: 2, kind: 'radius', mode: 'local', radius_km: 8, eta_min: 60, fee: 4900 })]
    expect(quotes(z, [shop({})], { pincode: '721139', lat: 22.41, lng: 87.75 }, 'Asia/Kolkata').map((x) => x.mode)).toEqual(['local', 'courier'])
    expect(quotes(z, [shop({})], { pincode: '700001', lat: 22.57, lng: 88.36 }, 'Asia/Kolkata').map((x) => x.mode)).toEqual(['courier'])
    expect(quotes([zone({ kind: 'pincodes', pincodes: ['7211*'] })], [shop({})], { pincode: '721139' }, 'Asia/Kolkata')).toHaveLength(1)
  })
  test('same-day is offered only when shops in reach hold every item', () => {
    const near = shop({ id: 1, name: 'Near', lat: 22.4, lng: 87.74 }), next = shop({ id: 2, name: 'Next', lat: 22.42, lng: 87.76 }), far = shop({ id: 3, name: 'Far', lat: 22.9, lng: 88.3 })
    const z = [zone({}), zone({ id: 2, kind: 'radius', mode: 'local', radius_km: 8, eta_min: 60 }), zone({ id: 3, mode: 'pickup', eta: 'Ready in 2 hours' })], place = { pincode: '721139', lat: 22.401, lng: 87.741 }, L = [line({ variantId: 1 }), line({ variantId: 2 })]
    const ways = (stock: [number, number][]) => quotes(z, [near, next, far], place, 'Asia/Kolkata', new Date(), { lines: L, stock: stock.map(([v, o]) => ({ variant_id: v, outlet_id: o, qty: 1 })) })
    expect(ways([[1, 1], [2, 1]]).map((x) => x.mode)).toEqual(['local', 'courier', 'pickup'])
    expect(ways([[1, 1], [2, 2]]).map((x) => [x.mode, x.shops])).toEqual([['local', [1, 2]], ['courier', null]])
    expect(ways([[1, 1], [2, 3]]).map((x) => x.mode)).toEqual(['courier'])
    expect(ways([[1, 3], [2, 3]]).find((x) => x.mode === 'pickup')).toMatchObject({ shops: [3], eta: 'Ready in 2 hours at Far' })
  })
  test('an order for the same day is never packed by a shop out of reach', async () => {
    const S = await makeStore('Reach'); await db`update outlets set lat = 22.4, lng = 87.74, pincode = '721139' where store_id = ${S.store.id}`
    const [far] = await db`insert into outlets (store_id, handle, name, lat, lng, pincode) values (${S.store.id}, 'far', 'Far', 22.9, 88.3, '711101') returning id`
    await db`insert into zones (store_id, name, kind, mode, radius_km, fee, eta_min) values (${S.store.id}, 'Same day', 'radius', 'local', 8, 4900, 60)`
    const p = await addProduct(S.store, S.outletId, { variants: [{ price: 99900, stock: { [S.outletId]: 1, [far!.id]: 5 } }] }), v = await variantId(S.store, p.id), at = { lat: 22.41, lng: 87.75 }
    const see = (n: number) => tenant(S.store.id, (q) => buildCheckout(q, S.store, { items: [{ v, q: n }], place: { pincode: '721139', ...at } }))
    expect((await see(1)).quotes.map((x) => x.mode)).toEqual(['local', 'courier'])
    const two = await see(2); expect(two.quotes.map((x) => x.mode)).toEqual(['courier']); expect(two.hint).toMatch(/Same-day is off/); expect(two.problem).toBeNull()
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 1 }], at)); expect(o.mode).toBe('local'); expect((await db`select outlet_id from fulfilments where order_id = ${o.id}`)[0]!.outlet_id).toBe(S.outletId)
    expect((await placeOrder(S.store, await order(S.store, [{ v, q: 1 }], { ...at, phone: '9400000001' }))).order.mode).toBe('courier')
  })
  test('a closed shop promises its next opening time', () => {
    const sat11pm = new Date('2026-12-26T17:30:00Z'), h = { 0: [600, 1260], 1: [600, 1260] } as any
    expect(openState(shop({ hours: h }), 'Asia/Kolkata', sat11pm).label).toBe('Opens tomorrow at 10 AM')
    const [x] = quotes([zone({ kind: 'radius', mode: 'local', radius_km: 9, eta_min: 60 })], [shop({ hours: h })], { pincode: '721139' }, 'Asia/Kolkata', sat11pm)
    expect(x!.eta).toBe('Tomorrow, from 10 AM'); expect(x!.promiseAt!.toISOString()).toBe('2026-12-27T05:30:00.000Z')
  })
  test('one shop packs everything when it can; otherwise the order splits', () => {
    const a = shop({ id: 1, lat: 22.4, lng: 87.7 }), b = shop({ id: 2, lat: 22.9, lng: 88.3 }), L = [line({ variantId: 1, qty: 2 }), line({ variantId: 2, qty: 1 })], place = { pincode: '1', lat: 22.4, lng: 87.7 }
    expect(route(L, [a, b], [{ variant_id: 1, outlet_id: 1, qty: 2 }, { variant_id: 1, outlet_id: 2, qty: 5 }, { variant_id: 2, outlet_id: 2, qty: 1 }], place)).toMatchObject([{ outletId: 2 }])
    expect(route(L, [a, b], [{ variant_id: 1, outlet_id: 1, qty: 2 }, { variant_id: 2, outlet_id: 2, qty: 1 }], place)).toHaveLength(2)
    expect(route(L, [a, b], [{ variant_id: 1, outlet_id: 1, qty: 2 }], place)).toHaveProperty('short')
  })
  test('the whole local journey, with one item handed back at the door', async () => {
    const S = await makeStore('Local'); await db`update outlets set lat = 22.4, lng = 87.74, pincode = '721139' where store_id = ${S.store.id}`
    await db`insert into zones (store_id, name, kind, mode, radius_km, fee, eta_min, try_at_door) values (${S.store.id}, 'Same day', 'radius', 'local', 8, 4900, 60, true)`
    const [r1, r2] = await db`insert into riders (store_id, name, phone) values (${S.store.id}, 'Ravi', '919800000001'), (${S.store.id}, 'Sona', '919800000002') returning id`
    const p1 = await addProduct(S.store, S.outletId, { price: 100000, stock: 3 }), p2 = await addProduct(S.store, S.outletId, { title: 'Two', price: 50000, stock: 3 }), v1 = await variantId(S.store, p1.id), v2 = await variantId(S.store, p2.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v: v1, q: 1 }, { v: v2, q: 1 }], { lat: 22.41, lng: 87.75 }))
    expect(o).toMatchObject({ mode: 'local', try_at_door: true, total: 154900 })
    const [f] = await db`select id, otp from fulfilments where order_id = ${o.id}`
    await advance(S.store.id, f!.id, 'accepted', 'shop')
    const took = await Promise.allSettled([assignRider(S.store.id, f!.id, r1!.id, 'rider:Ravi'), assignRider(S.store.id, f!.id, r2!.id, 'rider:Sona')])
    expect(took.filter((x) => x.status === 'fulfilled').length).toBe(1)
    await advance(S.store.id, f!.id, 'packed', 'shop'); expect((await advance(S.store.id, f!.id, 'picked', 'rider')).order.status).toBe('shipped')
    await expect(advance(S.store.id, f!.id, 'delivered', 'rider', { otp: '0' })).rejects.toThrow(/code/)
    const [item] = await db`select id from order_items where order_id = ${o.id} and variant_id = ${v2}`
    const done = await advance(S.store.id, f!.id, 'delivered', 'rider', { otp: f!.otp, returned: { [item!.id]: 1 } })
    expect(done.order).toMatchObject({ status: 'delivered', payment_status: 'paid', total: 104900 }); expect(await stockOf(S.store, v2)).toBe(3); expect(await stockOf(S.store, v1)).toBe(2)
    await expect(advance(S.store.id, f!.id, 'accepted', 'x')).rejects.toThrow()
  })
  test('status words', () => {
    expect(orderStatusFrom(['packed', 'accepted'])).toBe('confirmed'); expect(orderStatusFrom(['packed', 'packed'])).toBe('packed'); expect(orderStatusFrom(['delivered', 'picked'])).toBe('shipped'); expect(orderStatusFrom(['delivered', 'returned'])).toBe('delivered')
    expect(courierStatus('Undelivered - customer not available')).toBe('failed'); expect(courierStatus('RTO Initiated')).toBe('returned'); expect(courierStatus('Out For Delivery')).toBe('picked'); expect(courierStatus('Delivered')).toBe('delivered')
    expect(stateFromPin('721139')).toBe('West Bengal'); expect(stateFromPin('400001')).toBe('Maharashtra'); expect(km(22.4, 87.74, 22.57, 88.36)).toBeCloseTo(66.4, 0)
  })
})

describe('catalogue', () => {
  test('search understands stems, spellings and typos', async () => {
    const S = await makeStore('Search')
    for (const t of ['Banarasi silk saree', 'Linen shirts for men', 'Royal blue sherwani', 'Leather handbag', 'Kids cotton frock']) await addProduct(S.store, S.outletId, { title: t })
    const find = (s: string) => tenant(S.store.id, (q) => search(q, S.store.id, s)).then((r) => r.cards.map((c) => c.title))
    expect(await find('sari')).toEqual(['Banarasi silk saree']); expect(await find('shirt')).toEqual(['Linen shirts for men']); expect(await find('sherw')).toEqual(['Royal blue sherwani'])
    expect(await find('shervani')).toEqual(['Royal blue sherwani']); expect(await find('handbg')).toEqual(['Leather handbag']); expect(await find('banarsi')).toEqual(['Banarasi silk saree']); expect(await find("'; drop table products; --")).toEqual([]); expect(await find('!!!')).toEqual([])
  })
  test('the admin finds things by any words, in any order, and by code or phone number', async () => {
    const S = await makeStore('Find'), a = await addProduct(S.store, S.outletId, { title: 'Teal handloom silk saree', variants: [{ price: 100, sku: 'TS-01', barcode: '8901234' }] }), b = await addProduct(S.store, S.outletId, { title: 'Teal cotton 100% kurta' })
    const ids = (t: string) => tenant(S.store.id, (q) => q`select id from products where id in ${productIds(q, S.store.id, t)} order by id`).then((r) => r.map((x) => x.id))
    expect(await ids('silk teal')).toEqual([a.id]); expect(await ids('teal')).toEqual([a.id, b.id]); expect(await ids('TS-01')).toEqual([a.id]); expect(await ids('8901234')).toEqual([a.id]); expect(await ids('100%')).toEqual([b.id]); expect(await ids('teal_')).toEqual([])
    await placeOrder(S.store, await order(S.store, [{ v: await variantId(S.store, b.id), q: 1 }], { name: 'Riya Sen', phone: '98300 45678' }))
    const people = (t: string) => tenant(S.store.id, (q) => q`select name from my_customers where true ${hasWords(q, 'find', t)}`).then((r) => r.length)
    for (const t of ['sen riya', '+91 98300 45678', '098300-45678', '45678']) expect(await people(t)).toBe(1)
    expect(await people('sen asha')).toBe(0)
  })
  test('names that are taken get the next free address', async () => {
    const S = await makeStore('Same name'), made: string[] = []
    for (let i = 0; i < 4; i++) made.push((await addProduct(S.store, S.outletId, { title: 'Red saree' })).handle)
    expect(made).toEqual(['red-saree', 'red-saree-2', 'red-saree-3', 'red-saree-4'])
  })
  test('smart collections follow the products', async () => {
    const S = await makeStore('Smart'), c = await tenant(S.store.id, (q) => saveCollection(q, S.store.id, { title: 'Under 1000 cotton', description: '', kind: 'smart', sort: 'new', active: true, rules: { match: 'all', rules: [{ field: 'price', op: 'lt', value: '1000' }, { field: 'tag', op: 'is', value: 'cotton' }] } }, null))
    const p = await addProduct(S.store, S.outletId, { title: 'A', price: 50000, tags: ['cotton'] }); await addProduct(S.store, S.outletId, { title: 'B', price: 150000, tags: ['cotton'] })
    const names = async () => (await tenant(S.store.id, (q) => listCards(q, S.store.id, { collectionId: c.id }))).map((x) => x.title)
    expect(await names()).toEqual(['A'])
    await tenant(S.store.id, (q) => saveProduct(q, S.store.id, { title: 'A', status: 'active', tags: [], variants: [{ price: 50000 }] }, p.id, 't')); expect(await names()).toEqual([])
  })
  test('renaming keeps the old link working', async () => {
    const p = await addProduct(A.store, A.outletId, { title: 'Old name here' })
    await tenant(A.store.id, (q) => saveProduct(q, A.store.id, { title: 'New', handle: 'new-name', status: 'active', variants: [{ price: 100 }] }, p.id, 't'))
    expect((await db`select to_path from redirects where store_id = ${A.store.id} and from_path = ${'/p/' + p.handle}`)[0]!.to_path).toBe('/p/new-name')
  })
  test('reads a Shopify export', () => {
    const csv = 'Handle,Title,Body (HTML),Vendor,Type,Tags,Published,Option1 Name,Option1 Value,Variant SKU,Variant Grams,Variant Inventory Qty,Variant Price,Variant Compare At Price,Image Src,Status\r\ntee,"Tee, soft","<p>Nice &amp; soft</p>",Acme,T-shirt,"cotton, new",TRUE,Size,S,T-S,200,5,499.00,799.00,https://cdn.example.com/a.jpg,active\r\ntee,,,,,,,,M,T-M,200,3,499.00,,https://cdn.example.com/b.jpg,\r\n,,,,,,,,,,,,,,,\r\nbad,No price,,,,,,,,,,,,,,active'
    const { items, errors } = readImport(csv, 7)
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({ title: 'Tee, soft', description: 'Nice & soft', brand: 'Acme', tags: ['cotton', 'new'], options: [{ name: 'Size', values: ['S', 'M'] }], imageUrls: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'] })
    expect(items[0]!.variants).toMatchObject([{ o1: 'S', price: 49900, mrp: 79900, stock: { 7: 5 } }, { o1: 'M', price: 49900 }]); expect(errors).toEqual([{ row: 5, message: '"No price" has no price on this row.' }])
  })
  test('CSV export is safe to open in Excel', () => { expect(toCsv(['a'], [['=cmd()'], ['say "hi", ok'], [-5]])).toBe('\uFEFFa\r\n\'=cmd()\r\n"say ""hi"", ok"\r\n-5'); expect(parseCsv('a,b\n"x\ny",2')).toEqual([{ a: 'x\ny', b: '2' }]) })
})

describe('web addresses', () => {
  test('a domain works with and without www, and nobody else gets a certificate', async () => {
    const S = await makeStore('Domains'), T = await makeStore('Other'), add = (h: string, id: number, primary = false) => db`insert into domains (hostname, store_id, status, is_primary, verify_token) values (${h}, ${id}, 'active', ${primary}, 'x')`
    await add('kantha.co.in', S.store.id, true); await add('www.mati.in', S.store.id); await add('mati.in', T.store.id, true); await db`insert into domains (hostname, store_id, verify_token) values ('waiting.in', ${S.store.id}, 'x')`; forgetHosts()
    expect(await resolveHost('kantha.co.in')).toEqual({ slug: S.store.slug, primary: 'kantha.co.in' }); expect(await resolveHost('www.kantha.co.in')).toEqual({ slug: S.store.slug, primary: 'kantha.co.in' })
    // When the two halves belong to two stores, each keeps its own.
    expect((await resolveHost('mati.in'))!.slug).toBe(T.store.slug); expect((await resolveHost('www.mati.in'))!.slug).toBe(S.store.slug)
    for (const h of ['waiting.in', 'stranger.in', 'www.stranger.in', 'shop.kantha.co.in', 'nobody.storely.test']) expect(await tlsAllowed(h, resolveHost)).toBe(false)
    for (const h of ['www.kantha.co.in', 'storely.test', 'www.storely.test', `${S.store.slug}.storely.test`]) expect(await tlsAllowed(h, resolveHost)).toBe(true)
    expect(['brand.in', 'www.brand.in', 'brand.co.in', 'shop.brand.in', 'www.shop.brand.in'].map(twin)).toEqual(['www.brand.in', 'brand.in', 'www.brand.co.in', null, null]); expect(['brand.in', 'www.brand.co.in', 'a.b.brand.in'].map(label)).toEqual(['@', 'www', 'a.b'])
  })
})

describe('accounts and jobs', () => {
  test('wrong passwords are limited', async () => {
    for (let i = 0; i < 8; i++) await expect(signIn(B.user.email, 'nope', undefined, '9.9.9.9')).rejects.toThrow('Email or password is wrong.')
    await expect(signIn(B.user.email, 'correct horse battery', undefined, '9.9.9.9')).rejects.toThrow(/Too many tries/)
    expect(await signIn(A.user.email.toUpperCase(), 'correct horse battery', undefined, '9.9.9.8')).toHaveProperty('user')
  })
  test('one-time codes work once and stop after five guesses', async () => {
    const c = await makeOtp('customer', '919800000009', A.store.id, '8.8.8.8')
    await expect(useOtp('customer', '919800000009', B.store.id, c)).rejects.toThrow(/expired/)
    await useOtp('customer', '919800000009', A.store.id, c); await expect(useOtp('customer', '919800000009', A.store.id, c)).rejects.toThrow()
    const d = await makeOtp('customer', '919800000008', A.store.id, '8.8.8.8'), bad = d === '000000' ? '111111' : '000000'
    await Promise.allSettled(Array.from({ length: 12 }, () => useOtp('customer', '919800000008', A.store.id, bad)))
    await expect(useOtp('customer', '919800000008', A.store.id, d)).rejects.toThrow(/expired/)
  })
  test('authenticator codes match the RFC 6238 test vector', () => { const s = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; expect(totpAt(s, 1)).toBe('287082'); expect(checkTotp(s, '081804', 1111111109000)).toBe(true); expect(checkTotp(s, '081805', 1111111109000)).toBe(false) })
  test('jobs run once across many workers, retry on failure, and roll back with their transaction', async () => {
    await db`delete from jobs`
    let runs = 0, tries = 0
    for (let i = 0; i < 40; i++) await enqueue(db, null, 'ok')
    await enqueue(db, null, 'bad'); await enqueue(db, null, 'dup', {}, { dedupe: 'x' }); await enqueue(db, null, 'dup', {}, { dedupe: 'x' })
    await tenant(A.store.id, async (q) => { await enqueue(q, A.store.id, 'never'); throw new Error('roll back') }).catch(() => {})
    let dup = 0
    const h = { ok: async () => { runs++ }, bad: async () => { tries++; throw new Error('boom') }, dup: async () => { dup++ } }
    await Promise.all([runJobs(h), runJobs(h), runJobs(h)])
    expect([runs, tries, dup]).toEqual([40, 1, 1])
    const [b] = await db`select last_error, run_at > now() as later from jobs where kind = 'bad'`; expect(b).toMatchObject({ last_error: 'boom', later: true })
    expect((await db`select 1 from jobs where kind = 'never'`).length).toBe(0)
  })
  test('checkout refuses what it cannot do', async () => {
    const p = await addProduct(A.store, A.outletId, { stock: 2 }), v = await variantId(A.store, p.id)
    const c = await tenant(A.store.id, (q) => buildCheckout(q, A.store, { items: [{ v, q: 5 }], place: { pincode: '721139' } })); expect(c.problem).toMatch(/Only 2/)
    await expect(placeOrder(A.store, await order(A.store, [{ v, q: 1 }], { phone: '123' }))).rejects.toMatchObject({ field: 'phone' })
    await expect(placeOrder(A.store, await order(A.store, [{ v, q: 1 }], { expectedTotal: 1 }))).rejects.toThrow(/total changed/)
    const other = await addProduct(B.store, B.outletId); await expect(placeOrder(A.store, await order(A.store, [{ v: await variantId(B.store, other.id), q: 1 }]))).rejects.toThrow(/empty/)
  })
  test('small things people type', () => { expect(['98300 11223', '+91-98300-11223', '09830011223', '123', '5830011223', '+1 415 555 2671'].map(phone)).toEqual(['919830011223', '919830011223', '919830011223', null, null, '14155552671']); expect([99900, 1245000, 32000000, 1100000000].map(moneyShort)).toEqual(['₹999', '₹12.5K', '₹3.2L', '₹1.1Cr']) })
})
