// Refunds, rider and partner accounts, plan limits, and what a theme may contain.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { finishPlan, fits, planHookOk } from '#core/billing.ts'
import { api } from '#core/connect.ts'
import { hmacHex } from '#core/crypto.ts'
import { GST_CODE, STATES } from '#core/geo.ts'
import { bill, gstMonth, placeOfSupply, sellerCode, splitTax } from '#core/gst.ts'
import { taxInside } from '#core/pricing.ts'
import { db, tenant } from '#core/db.ts'
import { handlers } from '#core/handlers.ts'
import { enqueue, runJobs } from '#core/jobs.ts'
import { advance, assignRider, cancelOrder, closeRefund, markPaid, placeOrder, refund } from '#core/orders.ts'
import { partnerDues, riderDues, settle, toCollect } from '#core/payouts.ts'
import { assertAllows, assertRoom, storeById, usage } from '#core/stores.ts'
import { contrast, onColor, PRESETS, readTheme, safeHref } from '#core/themes.ts'
import type { Plan } from '#core/types.ts'
import { addProduct, makeStore, order, stockOf, variantId } from './helpers.ts'

let S: Awaited<ReturnType<typeof makeStore>>
const orderOf = async (id: number) => (await db`select * from orders where id = ${id}`)[0]!
const itemsOf = (id: number) => db`select * from order_items where order_id = ${id} order by id`
const parcelsOf = (id: number) => db`select * from fulfilments where order_id = ${id} order by id`
beforeAll(async () => {
  await db`insert into plans (id, name, position, price, yearly, product_limit, staff_limit, outlet_limit, allows) values ('small', 'Small', 0, 49900, 499000, 2, 1, 1, '{}'), ('big', 'Big', 2, 149900, 1499000, null, null, null, '{domain,riders,reminders,partners}') on conflict do nothing`
  S = await makeStore('Money')
  await db`update outlets set lat = 22.4, lng = 87.74, pincode = '721139' where store_id = ${S.store.id}`
  await db`insert into zones (store_id, name, kind, mode, radius_km, fee, eta_min, try_at_door) values (${S.store.id}, 'Same day', 'radius', 'local', 8, 4900, 60, true)`
})
afterAll(() => db.end())
const near = { lat: 22.41, lng: 87.75 }

describe('refunds', () => {
  test('part of an order: only the picked items go back on the shelf', async () => {
    const [a, b] = [await addProduct(S.store, S.outletId, { price: 100000, stock: 5 }), await addProduct(S.store, S.outletId, { price: 50000, stock: 5 })], [va, vb] = [await variantId(S.store, a.id), await variantId(S.store, b.id)]
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v: va, q: 2 }, { v: vb, q: 1 }]))
    await markPaid(S.store.id, o.id, { gateway: 'upi', amount: o.total })
    const [i1] = await itemsOf(o.id)
    let asked = 0
    await refund(S.store.id, o.number, 100000, { reason: 'Too big', restock: { [i1!.id]: 1 }, actor: 't' }, async (_o, _c, n) => { asked = n; return 'rfnd_1' })
    expect(asked).toBe(100000); expect(await stockOf(S.store, va)).toBe(4); expect(await stockOf(S.store, vb)).toBe(4)
    expect(await orderOf(o.id)).toMatchObject({ refunded: 100000, payment_status: 'part_refunded' })
    // Asking for the same piece again cannot put more back than was sold.
    await refund(S.store.id, o.number, 100, { reason: '', restock: { [i1!.id]: 9 }, actor: 't' }, async () => null)
    expect(await stockOf(S.store, va)).toBe(5)
    await expect(refund(S.store.id, o.number, o.total, { reason: '', restock: false, actor: 't' }, async () => null)).rejects.toThrow(/up to/)
  })
  test('after a cancellation the items are not counted twice', async () => {
    const p = await addProduct(S.store, S.outletId, { stock: 3 }), v = await variantId(S.store, p.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 2 }]))
    await markPaid(S.store.id, o.id, { gateway: 'upi', amount: o.total }); await cancelOrder(S.store.id, { id: o.id }, '', 't')
    expect(await stockOf(S.store, v)).toBe(3)
    await refund(S.store.id, o.number, o.total, { reason: '', restock: true, actor: 't' }, async () => null)
    expect(await stockOf(S.store, v)).toBe(3); expect((await orderOf(o.id)).payment_status).toBe('refunded')
  })
  test('if the gateway refuses, nothing is recorded', async () => {
    const p = await addProduct(S.store, S.outletId, { stock: 3 }), v = await variantId(S.store, p.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 1 }]))
    await markPaid(S.store.id, o.id, { gateway: 'upi', amount: o.total })
    await expect(refund(S.store.id, o.number, 5000, { reason: '', restock: true, actor: 't' }, async () => { throw new Error('gateway down') })).rejects.toThrow('gateway down')
    expect(await orderOf(o.id)).toMatchObject({ refunded: 0, payment_status: 'paid' }); expect(await stockOf(S.store, v)).toBe(2)
  })
  test('if the gateway never answers, the refund waits for the shop instead of being sent twice', async () => {
    const p = await addProduct(S.store, S.outletId, { stock: 3 }), v = await variantId(S.store, p.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 1 }])), sid = S.store.id, silent = async () => { throw Object.assign(new Error('api.razorpay.com did not answer in time.'), { unsure: true }) }
    await markPaid(sid, o.id, { gateway: 'upi', amount: o.total }); const r = await refund(sid, o.number, o.total, { reason: '', restock: false, actor: 't' }, silent); expect(r.unsure).toMatch(/did not answer/)
    const one = async () => (await db`select id, status from payments where store_id = ${sid} and order_id = ${o.id} and kind = 'refund' order by id desc limit 1`)[0]!
    expect(await one()).toMatchObject({ status: 'pending' }); await expect(refund(sid, o.number, 100, { reason: '', restock: false, actor: 't' }, async () => 'x')).rejects.toThrow()
    // It turns out the money never left, so the full amount can be refunded again.
    await closeRefund(sid, (await one()).id, false, 't'); expect(await orderOf(o.id)).toMatchObject({ refunded: 0, payment_status: 'paid' }); await expect(closeRefund(sid, (await one()).id, true, 't')).rejects.toThrow(/already settled/)
    await refund(sid, o.number, o.total, { reason: '', restock: false, actor: 't' }, silent); await closeRefund(sid, (await one()).id, true, 't'); expect(await orderOf(o.id)).toMatchObject({ refunded: o.total, payment_status: 'refunded' })
    expect((await db`select spent from customers where store_id = ${sid} and id = ${o.customer_id}`)[0]!.spent).toBeGreaterThanOrEqual(0)
  })
  test('two refunds pressed together cannot pay out more than was received', async () => {
    const p = await addProduct(S.store, S.outletId, { stock: 3 }), v = await variantId(S.store, p.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 1 }]))
    await markPaid(S.store.id, o.id, { gateway: 'upi', amount: o.total })
    const go = () => refund(S.store.id, o.number, o.total, { reason: '', restock: false, actor: 't' }, async () => 'x')
    expect((await Promise.allSettled([go(), go(), go()])).filter((r) => r.status === 'fulfilled').length).toBe(1)
    expect((await orderOf(o.id)).refunded).toBe(o.total)
  })
})

describe('cash at the door', () => {
  const o = { payment_status: 'unpaid' as const, shipping: 4900, cod_fee: 1000 }, it = [{ id: 1, fulfilment_id: 7, total: 100000, qty: 2, returned: 0 }, { id: 2, fulfilment_id: 8, total: 30000, qty: 1, returned: 0 }]
  test('charges ride on the first parcel, returned pieces come off, nothing kept means nothing paid', () => {
    expect(toCollect(o, it, [7, 8], 7)).toBe(105900); expect(toCollect(o, it, [7, 8], 8)).toBe(30000)
    expect(toCollect(o, it, [7, 8], 7) + toCollect(o, it, [7, 8], 8)).toBe(130000 + 5900)
    expect(toCollect(o, it, [7, 8], 7, { 1: 1 })).toBe(55900); expect(toCollect(o, it, [7, 8], 7, { 1: 2 })).toBe(0); expect(toCollect(o, it, [7, 8], 7, { 1: 99 })).toBe(0)
    expect(toCollect({ ...o, payment_status: 'paid' }, it, [7, 8], 7)).toBe(0)
  })
  test('a rider is settled once, even when the button is pressed twice', async () => {
    const [r] = await db`insert into riders (store_id, name, phone, fee) values (${S.store.id}, 'Raju', '919800000077', 4000) returning id`
    const p = await addProduct(S.store, S.outletId, { price: 100000, stock: 9 }), v = await variantId(S.store, p.id)
    for (let i = 0; i < 2; i++) {
      const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 1 }], { ...near, phone: `95${30000000 + i}` })), [f] = await parcelsOf(o.id)
      await assignRider(S.store.id, f!.id, r!.id, 'staff'); await advance(S.store.id, f!.id, 'packed', 't'); await advance(S.store.id, f!.id, 'picked', 't')
      // The first is closed from the rider's phone, the second by staff on the rider's behalf.
      await advance(S.store.id, f!.id, 'delivered', 't', i ? { skipOtp: true } : { otp: f!.otp, cash: 104900 })
    }
    const due = await tenant(S.store.id, (q) => riderDues(q, S.store.id, r!.id)); expect(due).toMatchObject([{ parcels: 2, earned: 8000, cash: 209800 }])
    const press = () => tenant(S.store.id, (q) => settle(q, S.store.id, 'rider', r!.id, '', 't')), done = await Promise.allSettled([press(), press(), press()])
    expect(done.filter((x) => x.status === 'fulfilled').length).toBe(1)
    expect(await db`select parcels, amount from payouts where store_id = ${S.store.id} and kind = 'rider'`).toMatchObject([{ parcels: 2, amount: 8000 - 209800 }])
    expect(await tenant(S.store.id, (q) => riderDues(q, S.store.id, r!.id))).toHaveLength(0)
  })
  test('a partner is owed the sale minus the commission of that day, without returned pieces', async () => {
    const [x] = await db`insert into outlets (store_id, handle, name, kind, commission_bps, lat, lng, pincode) values (${S.store.id}, 'potli', 'Potli Ghar', 'partner', 1500, 22.4, 87.74, '721139') returning id`
    const p = await addProduct(S.store, S.outletId, { outlet_id: x!.id, variants: [{ price: 100000, stock: { [x!.id]: 5 } }] }), v = await variantId(S.store, p.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 2 }], near)), [f] = await parcelsOf(o.id), [i] = await itemsOf(o.id)
    expect(f).toMatchObject({ outlet_id: x!.id, commission_bps: 1500 })
    await db`update outlets set commission_bps = 9000 where store_id = ${S.store.id} and id = ${x!.id}`
    await advance(S.store.id, f!.id, 'packed', 't'); await advance(S.store.id, f!.id, 'picked', 't'); await advance(S.store.id, f!.id, 'delivered', 't', { otp: f!.otp, returned: { [i!.id]: 1 } })
    expect(await tenant(S.store.id, (q) => partnerDues(q, S.store.id, x!.id))).toMatchObject([{ parcels: 1, earned: 85000 }])
    expect(await tenant(S.store.id, (q) => settle(q, S.store.id, 'partner', x!.id, 'by UPI', 't'))).toMatchObject({ amount: 85000 })
    await expect(tenant(S.store.id, (q) => settle(q, S.store.id, 'partner', x!.id, '', 't'))).rejects.toThrow(/nothing to settle/)
  })
})

describe('GST', () => {
  const seller = { gstin: '19ABCDE1234F1Z5', address: { state: 'West Bengal' } }
  test('CGST and SGST inside the state, IGST outside, UTGST in union territories', () => {
    expect(splitTax(101, '19', '19')).toEqual([{ name: 'CGST', amount: 51 }, { name: 'SGST', amount: 50 }]); expect(splitTax(100, '19', '27')).toEqual([{ name: 'IGST', amount: 100 }]); expect(splitTax(100, '04', '04')[1]!.name).toBe('UTGST')
    expect(placeOfSupply(seller, { address: {}, pincode: '400053', mode: 'courier' })).toBe('Maharashtra'); expect(placeOfSupply(seller, { address: { state: 'Kerala' }, pincode: '682001', mode: 'pickup' })).toBe('West Bengal'); expect(sellerCode({ gstin: null, address: { state: 'Goa' } } as any)).toBe('30')
    expect(new Set(STATES.map((s) => GST_CODE[s])).size).toBe(STATES.length)
  })
  test('the invoice adds up to what the customer paid, and the month adds up to the invoices', async () => {
    const T = await makeStore('Tax'), sid = T.store.id; await db`update stores set gstin = '19ABCDE1234F1Z5', address = '{"state":"West Bengal"}', settings = settings || '{"taxBps": -1}' where id = ${sid}`; const s = (await storeById(sid))!; await db`update integrations set settings = '{"fee": 0, "max": 0}' where store_id = ${sid}`
    const a = await addProduct(s, T.outletId, { hsn: '6204', variants: [{ price: 299900, stock: { [T.outletId]: 9 } }] }), b = await addProduct(s, T.outletId, { hsn: '6211', variants: [{ price: 49900, stock: { [T.outletId]: 9 } }] }), [va, vb] = [await variantId(s, a.id), await variantId(s, b.id)]
    const buy = async (items: { v: number; q: number }[], pincode: string, phone: string) => (await placeOrder(s, await order(s, items, { phone, address: { line1: '12 Station Road', city: 'Town', pincode } }))).order
    const home = await buy([{ v: vb, q: 1 }], '721139', '9300000001'), away = await buy([{ v: va, q: 2 }, { v: vb, q: 2 }], '400053', '9300000002')
    await markPaid(sid, away.id, { gateway: 'upi', amount: away.total }); const [i1] = await itemsOf(away.id)
    // One of the two comes back with a full refund, and ₹100 more is given for the trouble.
    await refund(sid, away.number, 299900 + 10000, { reason: '', restock: { [i1!.id]: 1 }, actor: 't' }, async () => null)
    const bills = await Promise.all([home, away].map(async (o) => bill(s, (await orderOf(o.id)) as any, (await itemsOf(o.id)) as any)))
    expect(bills[0]).toMatchObject({ fees: 6000, adjust: 0, due: 55900, state: 'West Bengal' }); expect(bills[0]!.taxes.map((t) => t.name)).toEqual(['CGST', 'SGST'])
    expect(bills[1]).toMatchObject({ adjust: -10000, state: 'Maharashtra', code: '27', due: 299900 + 99800 - 10000 }); expect(bills[1]!.taxes.map((t) => t.name)).toEqual(['IGST'])
    // Half of a two-piece line may differ from a one-piece line by a single paisa.
    expect(Math.abs(bills[1]!.tax - taxInside(299900, 1800) - taxInside(99800, 500))).toBeLessThanOrEqual(1)
    for (const x of bills) { expect(x.taxable + x.tax + x.adjust).toBe(x.due); expect(x.taxes.reduce((n, t) => n + t.amount, 0)).toBe(x.tax) }
    const month = new Date(Date.now() + 198e5).toISOString().slice(0, 7), m = await tenant(sid, (q) => gstMonth(q, s, month))
    expect(m.total.taxable).toBe(bills[0]!.taxable + bills[1]!.taxable); expect(m.total.igst + m.total.cgst + m.total.sgst).toBe(bills[0]!.tax + bills[1]!.tax); expect(m.total.igst).toBe(bills[1]!.tax)
    expect(m.states.map((r) => [r.state, r.bps])).toEqual(expect.arrayContaining([['Maharashtra', 1800], ['Maharashtra', 500], ['West Bengal', 500]])); expect(m.hsn.map((r) => r.hsn).sort()).toEqual(['6204', '6211', 'Delivery'])
    expect((await tenant(sid, (q) => gstMonth(q, s, '2020-01'))).states).toEqual([])
  })
})

describe('a busy minute', () => {
  test('waiting for a second connection, or another company, while holding one is refused', async () => {
    await expect(tenant(S.store.id, async () => db`select 1`)).rejects.toThrow(/inside tenant/); await expect(tenant(S.store.id, async () => storeById(S.store.id))).rejects.toThrow(/inside tenant/)
    await expect(tenant(S.store.id, async () => tenant(S.store.id, (q) => q`select 1`))).rejects.toThrow(/inside tenant/); await expect(tenant(S.store.id, async () => api('https://example.com'))).rejects.toThrow(/another server inside tenant/)
    expect((await db`select 1 as x`)[0]!.x).toBe(1)
  })
  test('40 order messages at once do not freeze the server', async () => {
    const p = await addProduct(S.store, S.outletId, { stock: 3 }), v = await variantId(S.store, p.id), { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 1 }]))
    await db`delete from jobs`; for (let i = 0; i < 40; i++) await enqueue(db, S.store.id, 'notify', { orderId: o.id, event: 'placed' })
    const r = await Promise.race([runJobs(handlers(), { batch: 20 }), new Promise((ok) => setTimeout(() => ok('stuck'), 8000))])
    expect(r).not.toBe('stuck'); expect((await db`select count(*)::int as n from jobs where done_at is null`)[0]!.n).toBe(0)
  })
})

describe('margins', () => {
  test('a sale remembers what the piece cost that day', async () => {
    const p = await addProduct(S.store, S.outletId, { variants: [{ price: 100000, cost: 60000, stock: { [S.outletId]: 5 } }] }), v = await variantId(S.store, p.id)
    const { order: o } = await placeOrder(S.store, await order(S.store, [{ v, q: 2 }])); await db`update variants set cost = 90000 where id = ${v}`
    expect((await itemsOf(o.id))[0]).toMatchObject({ cost: 60000, qty: 2 })
  })
})

describe('plans', () => {
  test('limits and extras follow the plan', async () => {
    const T = await makeStore('Plan'); await db`update stores set plan_id = 'small' where id = ${T.store.id}`; const s = (await storeById(T.store.id))!
    await expect(assertAllows(s, 'domain')).rejects.toThrow(/Big plan/); await expect(assertRoom(s, 'staff')).rejects.toThrow(/allows 1/)
    await addProduct(s, T.outletId); await addProduct(s, T.outletId); await expect(assertRoom(s, 'products')).rejects.toThrow(/allows 2/)
    await db`update stores set plan_id = 'big' where id = ${s.id}`; const big = (await storeById(s.id))!
    await assertAllows(big, 'domain'); await assertRoom(big, 'products', 5000)
    await addProduct(s, T.outletId); const [small] = (await db`select * from plans where id = 'small'`) as unknown as [Plan]
    await expect(fits(big, small)).rejects.toThrow(/allows 2 products \(you have 3\)/)
  })
  test('a payment counts once, and paying early keeps the days left', async () => {
    const T = await makeStore('Pay'), left = new Date(Date.now() + 10 * 864e5)
    await db`update stores set renews_at = ${left} where id = ${T.store.id}`
    await db`insert into plan_payments (store_id, plan_id, period, amount, gateway_order_id) values (${T.store.id}, 'big', 'month', 149900, ${'plan_' + T.store.id})`
    const r = await Promise.all([1, 2, 3].map(() => finishPlan(`plan_${T.store.id}`, 'pay_x', 't')))
    expect(r.filter(Boolean).length).toBe(1)
    const s = (await storeById(T.store.id))!, days = (s.renews_at!.getTime() - left.getTime()) / 864e5
    expect(s).toMatchObject({ plan_id: 'big', status: 'active', trial_ends_at: null }); expect(days).toBeGreaterThan(27.9); expect(days).toBeLessThan(31.1)
  })
  test('an unpaid store is locked after three days of grace, not before', async () => {
    const T = await makeStore('Late'), end = async (d: number) => { await db`update stores set trial_ends_at = ${new Date(Date.now() - d * 864e5)} where id = ${T.store.id}`; return (await usage((await storeById(T.store.id))!)).locked }
    expect([await end(-1), await end(2.9), await end(3.1)]).toEqual([false, false, true])
  })
  test('the platform webhook needs its secret', () => {
    process.env.PLATFORM_RAZORPAY_WEBHOOK_SECRET = 'w'; expect(planHookOk('{}', hmacHex('w', '{}'))).toBe(true); expect(planHookOk('{ }', hmacHex('w', '{}'))).toBe(false)
    delete process.env.PLATFORM_RAZORPAY_WEBHOOK_SECRET; expect(planHookOk('{}', hmacHex('', '{}'))).toBe(false)
  })
})

describe('themes', () => {
  test('links that could run code come out empty', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', '//evil.example', 'vbscript:x', 'java\tscript:x']) expect(safeHref(bad)).toBe('')
    expect(['/c/all', 'https://x.in/a', 'tel:+91', 'c/all', '#top', ''].map(safeHref)).toEqual(['/c/all', 'https://x.in/a', 'tel:+91', '/c/all', '#top', ''])
  })
  test('only known parts of a sent theme survive', () => {
    const t = readTheme({ preset: 'nope', colors: { bg: 'red;}body{display:none', accent: '#F3AD0B' }, font: 'comic', radius: 9999, ratio: '9/1', menu: Array.from({ length: 99 }, (_, i) => ({ label: `m${i}`, href: 'javascript:1' })), footer: { about: 'x'.repeat(9999), instagram: 'javascript:1' },
      sections: [{ id: 'a"><script>', type: 'hero', title: 'T', href: 'javascript:1', image: 'javascript:1', layout: 'evil', onclick: 'x' }, { id: 'b', type: 'script', src: 'x' }, { id: 'c', type: 'products', limit: 1e9, source: 'x' }] })
    expect(t).toMatchObject({ preset: 'neel', font: 'anek', radius: 28, ratio: '4/5' }); expect(t.colors).toMatchObject({ bg: '#ffffff', accent: '#f3ad0b' }); expect(t.menu).toHaveLength(12); expect(t.menu[0]!.href).toBe('/'); expect(t.footer.about).toHaveLength(600); expect(t.footer.instagram).toBeUndefined()
    expect(t.sections.map((s) => s.type)).toEqual(['hero', 'products']); expect(t.sections[0]).toEqual({ id: 'ascript', type: 'hero', image: '', title: 'T', text: '', button: '', href: '', layout: 'split' }); expect(t.sections[1]).toMatchObject({ limit: 16, source: 'new' })
    for (const junk of [null, 7, 'x', [], { sections: 'x', menu: {}, colors: null }]) expect(() => readTheme(junk)).not.toThrow()
  })
  test('every preset is easy to read', () => {
    for (const p of Object.values(PRESETS)) { expect(contrast(p.colors.ink, p.colors.bg)).toBeGreaterThan(7); expect(contrast(p.colors.ink, p.colors.soft)).toBeGreaterThan(7); expect(contrast(onColor(p.colors.accent), p.colors.accent)).toBeGreaterThan(4.5) }
  })
})
