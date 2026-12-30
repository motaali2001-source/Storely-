// The control room, the counter and the rider's day.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { aiLeft } from '#core/assistant.ts'
import { finishPlan, recordPayment } from '#core/billing.ts'
import { findVariants } from '#core/buying.ts'
import { addFromShelf, billFor, closeTill, counterReturn, openTill, quoteSale, sellAt, shopDays, tillNow } from '#core/desk.ts'
import { db, tenant } from '#core/db.ts'
import { km } from '#core/geo.ts'
import { noticesFor } from '#core/notices.ts'
import { eraseCustomer } from '#core/customers.ts'
import { advance, assignRider, cancelOrder, counterSale, placeOrder, refund } from '#core/orders.ts'
import { askUs, closeNews, couponFor, endTicket, growth, needsHand, newsFor, openFor, partnerByCode, platform, readTicket, replyTicket, saveCoupon, saveExtras, saveNews, savePartner, savePlatform, snapshot, tellNews } from '#core/platform.ts'
import { assertAllows, storeById, usage } from '#core/stores.ts'
import { partnerDues } from '#core/payouts.ts'
import { bestTrip, duty, riderDays, tripLink, type Stop } from '#core/trip.ts'
import type { Outlet, Store } from '#core/types.ts'
import { addProduct, makeStore, order, stockOf, variantId } from './helpers.ts'

let store: Store, user: { id: number; name: string; email: string }, shop: Outlet
const load = async () => { store = (await storeById(store.id))!; shop = (await db`select * from outlets where store_id = ${store.id} order by id limit 1`)[0] as unknown as Outlet }
beforeAll(async () => { process.env.MAIL_TO_LOG = '1'; vi.spyOn(console, 'log').mockImplementation(() => {}); const m = await makeStore('Panels'); store = m.store; user = m.user; await db`insert into plans (id, name, price, yearly, product_limit, ai_limit, position) values ('tiny', 'Tiny', 100000, 1000000, 1, 5, 0) on conflict do nothing`; await db`update stores set plan_id = 'tiny' where id = ${store.id}`; await load() })

describe('extras for one store', () => {
  it('adds what the plan does not have, and only for that store', async () => {
    await expect(assertAllows(store, 'domain')).rejects.toThrow(); expect((await usage(store)).plan.product_limit).toBe(1); expect((await aiLeft(store)).limit).toBe(5)
    await saveExtras(store.id, { allows: ['domain'], product_limit: null, ai_limit: 50, why: 'Launch partner' }); await load(); await assertAllows(store, 'domain'); const u = await usage(store); expect([u.plan.product_limit, u.plan.staff_limit, u.plan.allows]).toEqual([null, null, ['domain']]); expect((await aiLeft(store)).limit).toBe(50)
    const other = await makeStore('Plain'); await expect(assertAllows({ ...other.store, plan_id: 'tiny' }, 'domain')).rejects.toThrow()
  })
})

describe('coupons, partners and growth', () => {
  const plan = { id: 'tiny', name: 'Tiny' }, C = { code: 'half', title: '', off_bps: 5000, plans: ['tiny'], period: null, times: 1, usage_limit: 2, ends_at: null, active: true }
  it('lowers the right payments, and only as often as allowed', async () => {
    await saveCoupon(C, true); await expect(saveCoupon(C, true)).rejects.toThrow(/already a code/); expect((await couponFor(store.id, ' Half ', plan, 'month'))!.off_bps).toBe(5000); expect(await couponFor(store.id, '', plan, 'month')).toBeNull(); await expect(couponFor(store.id, 'HALF', { id: 'pro', name: 'Pro' }, 'month')).rejects.toThrow(/not for the Pro plan/); await expect(couponFor(store.id, 'NOPE', plan, 'month')).rejects.toThrow()
    await db`insert into plan_payments (store_id, plan_id, period, months, amount, gateway_order_id, coupon, off) values (${store.id}, 'tiny', 'month', 1, 50000, 'ord_1', 'HALF', 50000)`; await finishPlan('ord_1', 'pay_1', 'test'); await finishPlan('ord_1', 'pay_1', 'webhook')
    expect((await db`select used from plan_coupons where code = 'HALF'`)[0]!.used).toBe(1); await expect(couponFor(store.id, 'HALF', plan, 'month')).rejects.toThrow(/already used/); await saveCoupon({ ...C, code: 'HALF', period: 'year' }, false); await expect(couponFor(store.id + 999, 'HALF', plan, 'month')).rejects.toThrow(/yearly/)
  })
  it('pays a partner once for each payment, and only while the deal runs', async () => {
    await savePartner({ name: 'Kolkata Web', email: null, phone: null, code: 'KolWeb', share_bps: 2000, months: 12, active: true, note: '' }, null); const p = (await partnerByCode('KOLWEB'))!; await db`update stores set partner_id = ${p.id} where id = ${store.id}`
    const ends = (d: number) => new Date(Date.now() + d * 864e5); await db.begin((q) => recordPayment(q, { storeId: store.id, planId: 'tiny', amount: 100000, ends: ends(70), how: 'Cash' }))
    await db`insert into plan_payments (store_id, plan_id, period, months, amount, gateway_order_id) values (${store.id}, 'tiny', 'month', 1, 90000, 'ord_2')`; await Promise.all([finishPlan('ord_2', 'pay_2', 'browser'), finishPlan('ord_2', 'pay_2', 'webhook')]); expect((await db`select amount from partner_earnings where partner_id = ${p.id} order by id`).map((r) => r.amount)).toEqual([20000, 18000])
    await db`update stores set created_at = now() - interval '13 months' where id = ${store.id}`; await db.begin((q) => recordPayment(q, { storeId: store.id, planId: 'tiny', amount: 100000, ends: ends(300), how: 'Cash' })); expect((await db`select count(*)::int as n from partner_earnings where partner_id = ${p.id}`)[0]!.n).toBe(2); await db`update stores set created_at = now() where id = ${store.id}`
  })
  it('splits each month into new, grown, shrunk and lost', async () => {
    await db`delete from plan_months`; const m = (n: number) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10) }
    for (const [back, id, v] of [[2, 901, 1000], [2, 902, 500], [1, 901, 1500], [1, 902, 200], [1, 903, 700], [0, 901, 1500], [0, 903, 0]] as const) await db`insert into plan_months (month, store_id, mrr) values (${m(back)}, ${id}, ${v})`
    const g = await growth(3); expect(g.map(({ start, fresh, up, down, lost, end, joined, left }) => [start, fresh, up, down, lost, end, joined, left])).toEqual([[0, 1500, 0, 0, 0, 1500, 2, 0], [1500, 700, 500, 300, 0, 2400, 1, 0], [2400, 0, 0, 0, 900, 1500, 0, 2]]); for (const r of g) expect(r.start + r.fresh + r.up - r.down - r.lost).toBe(r.end)
    await snapshot(); await snapshot(); expect((await db`select mrr from plan_months where store_id = ${store.id}`).length).toBe(1); expect((await db`select paying, mrr from platform_days`)[0]!.paying).toBeGreaterThan(0)
  })
  it('finds stores that need a hand', async () => { const m = await makeStore('Lost'); await db`update stores set created_at = now() - interval '6 days' where id = ${m.store.id}`; const hit = (await needsHand()).find((s) => s.id === m.store.id); expect(hit?.why[0]).toBe('No product after 6 days') })
})

describe('sign-up, announcements and support', () => {
  it('keeps the platform settings', async () => { expect((await platform()).trialDays).toBe(14); await savePlatform({ trialDays: 30 }); await savePlatform({ signup: false }); expect(await platform()).toMatchObject({ trialDays: 30, signup: false }); await savePlatform({ trialDays: 14, signup: true }) })
  it('opens a store for someone, who then takes it over with their own password', async () => {
    const s = await openFor({ store: 'Client Shop', owner: 'Mita', email: 'Mita@Example.com', phone: '9830012345', planId: 'tiny', days: 21, actor: 'Ops' }); expect((await db`select count(*)::int as n from members where store_id = ${s.id}`)[0]!.n).toBe(0); expect((await db`select email, role from invites where store_id = ${s.id}`)[0]).toEqual({ email: 'mita@example.com', role: 'owner' }); expect(Math.round((s.trial_ends_at!.getTime() - Date.now()) / 864e5)).toBe(21)
    const t = await openFor({ store: 'Second Shop', owner: '', email: user.email, planId: 'tiny', days: 7, actor: 'Ops' }); expect((await db`select role from members where store_id = ${t.id} and user_id = ${user.id}`)[0]!.role).toBe('owner')
  })
  it('shows news to the right plans until someone closes it, and rings once', async () => {
    const now = new Date(Date.now() - 1000); await saveNews({ title: 'New: assistant', body: 'Ask it anything.', href: '/assistant', tone: 'news', plans: ['tiny'], starts_at: now, ends_at: null }, null, 'Ops'); await saveNews({ title: 'Only for Pro', body: '', href: null, tone: 'news', plans: ['pro'], starts_at: now, ends_at: null }, null, 'Ops')
    const mine = await newsFor('tiny', user.id); expect(mine.map((n) => n.title)).toEqual(['New: assistant']); expect(await tellNews()).toBe(2); expect(await tellNews()).toBe(0); expect((await noticesFor(store.id, user.id, () => true)).filter((n) => n.kind === 'news').map((n) => n.title)).toEqual(['New: assistant']); await closeNews(mine[0]!.id, user.id); await closeNews(mine[0]!.id, user.id); expect((await newsFor('tiny', user.id)).length).toBe(0)
    await expect(saveNews({ title: 'Bad', body: '', href: 'javascript:alert(1)', tone: 'news', plans: [], starts_at: now, ends_at: null }, null, 'Ops')).rejects.toThrow(/link must start/)
  })
  it('keeps support conversations inside their store, and our own notes to ourselves', async () => {
    const id = await askUs(store, user as any, { subject: 'Domain does not work', body: 'It says waiting.' }), other = await makeStore('Nosy'), us = { fromUs: true, userId: user.id, name: 'Rahul' }
    await replyTicket(id, us, 'They pay on Friday', { private: true }); expect((await readTicket(id, store.id))!.messages.length).toBe(1); expect((await readTicket(id, null))!.messages.length).toBe(2); expect((await readTicket(id, null))!.status).toBe('open'); expect(await readTicket(id, other.store.id)).toBeNull()
    await replyTicket(id, us, 'Please add the CNAME.'); const t = (await readTicket(id, store.id))!; expect([t.status, t.owner, t.first_answer_at != null]).toEqual(['answered', 'Owner', true]); expect((await noticesFor(store.id, user.id, () => true)).some((n) => n.kind === 'support' && n.href === `/help/${id}`)).toBe(true)
    await expect(replyTicket(id, { fromUs: false, userId: 1, name: 'X', storeId: other.store.id }, 'Hello')).rejects.toThrow(/gone/); await replyTicket(id, { fromUs: false, userId: user.id, name: 'Owner', storeId: store.id }, 'It works now!'); expect((await readTicket(id, null))!.status).toBe('open'); expect((await endTicket(id, other.store.id, 1)).length).toBe(0); await endTicket(id, store.id, 5); expect((await readTicket(id, null))!).toMatchObject({ status: 'done', stars: 5 })
  })
})

describe('the counter', () => {
  it('knows what should be in the drawer, and asks why when it is not', async () => {
    const p = await addProduct(store, shop.id, { title: 'Scarf', price: 50000, stock: 20 }), v = await variantId(store, p.id), t = await tenant(store.id, (q) => openTill(q, store.id, shop.id, 200000, 'Asha')); expect(t.float).toBe(200000); await expect(tenant(store.id, (q) => openTill(q, store.id, shop.id, 0, 'Asha'))).rejects.toThrow(/already open/)
    const a = await counterSale(store, { outletId: shop.id, items: [{ v, q: 2 }], paidBy: 'cash', staff: 'Asha' }); await counterSale(store, { outletId: shop.id, items: [{ v, q: 1 }], paidBy: 'upi', staff: 'Asha' }); await refund(store.id, a.order.number, 50000, { reason: 'Colour', restock: false, actor: 'Asha' }, async () => null)
    const n = (await tenant(store.id, (q) => tillNow(q, store.id, shop.id)))!; expect([n.sales, n.upi, n.back, n.bills, n.now]).toEqual([100000, 50000, 50000, 2, 250000])
    await expect(tenant(store.id, (q) => closeTill(q, store.id, shop, 230000, '', 'Asha'))).rejects.toThrow(/₹200 less/); expect(await tenant(store.id, (q) => closeTill(q, store.id, shop, 230000, 'Tea for the team', 'Asha'))).toEqual({ expected: 250000, off: -20000 }); expect(await tenant(store.id, (q) => tillNow(q, store.id, shop.id))).toBeNull(); expect((await noticesFor(store.id, user.id, () => true))[0]!.title).toContain('₹200 short')
    const d = await tenant(store.id, (q) => shopDays(q, store.id, shop.id, 7, 'Asia/Kolkata')); expect(d.days.at(-1)).toMatchObject({ counter: 150000, online: 0, n: 2 }); expect(d.staff).toEqual([{ name: 'Asha', n: 2, sales: 150000, amount: NaN }]); expect(d.paid.map((x) => [x.how, x.amount])).toEqual([['cash', 100000], ['upi', 50000]])
  })
  it('opens a bill only for someone who also knows the phone number on it', async () => {
    const p = await addProduct(store, shop.id, { title: 'Stole', price: 70000 }), v = await variantId(store, p.id), a = await counterSale(store, { outletId: shop.id, items: [{ v, q: 1 }], phone: '9830055555', paidBy: 'cash', staff: 'Asha' }), find = (n: number, d: string, me: any = shop) => tenant(store.id, (q) => billFor(q, store.id, me, n, d))
    expect((await find(a.order.number, '5555')).id).toBe(a.order.id); await expect(find(a.order.number, '1234')).rejects.toThrow(/do not match/); await expect(find(a.order.number, '')).rejects.toThrow(/do not match/); await expect(find(99999, '5555')).rejects.toThrow(/no bill/); await expect(find(a.order.number, '5555', { id: 777, kind: 'partner' })).rejects.toThrow(/no bill/)
  })
  it('lets a shop add products only when the store allows it, as drafts unless it may go live', async () => {
    const i = { title: 'Terracotta lamp', price: 45000, option: 'Size', sizes: [{ name: 'S', qty: 3 }, { name: 'L', qty: 2 }], images: [{ src: '/media/1/abcdefghijabcdefghij', w: 1, h: 1 }] }; await expect(addFromShelf(store, shop, i, 'Asha')).rejects.toThrow(/not switched this on/)
    const d = await addFromShelf(store, { ...shop, rights: ['add'] }, i, 'Asha'); expect([d.status, d.stock, d.outlet_id, d.options[0]!.values]).toEqual(['draft', 5, null, ['S', 'L']]); const live = await addFromShelf(store, { ...shop, kind: 'partner', rights: ['add', 'live'] }, { ...i, sizes: [{ name: '·', qty: 4 }] }, 'Asha'); expect([live.status, live.stock, live.outlet_id, live.options]).toEqual(['active', 4, shop.id, []]); expect((await addFromShelf(store, { ...shop, rights: ['add', 'live'] }, { ...i, images: [] }, 'Asha')).status).toBe('draft')
    await db`update products set status = 'archived' where store_id = ${store.id} and outlet_id = ${shop.id}`
  })
})

describe('the rider', () => {
  const at = (key: string, lat: number, lng: number, after?: string): Stop => ({ key, lat, lng, after })
  it('finds the shortest order that picks up before it delivers', () => {
    // "near" is on the way to the shop, but its parcel is still lying there, so it has to come last.
    const me = { lat: 0, lng: 0 }, s = [at('near', 0, 0.01, 'shop'), at('far', 0.02, 0.03, 'shop'), at('mid', 0.01, 0.03, 'shop'), at('shop', 0, 0.03), at('drop', 0.02, 0.02)], t = bestTrip(me, s); expect(t.order).toEqual(['shop', 'mid', 'far', 'drop', 'near'])
    expect(t.km).toBeCloseTo(Math.round(1.3 * (km(0, 0, 0, 0.03) + km(0, 0.03, 0.02, 0.03) + km(0.02, 0.03, 0.02, 0.02) + km(0.02, 0.02, 0, 0.01)) * 10) / 10, 5); expect(bestTrip(me, s.map((x) => ({ ...x, after: null }))).order[0]).toBe('near')
    expect(bestTrip(null, []).order).toEqual([]); expect(bestTrip(me, [{ key: 'x', lat: null, lng: null, after: 'shop' }, at('shop', 1, 1), at('far', 2, 2)]).order).toEqual(['shop', 'x', 'far'])
  })
  it('is never worse than going in the given order, also with many stops', () => {
    let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647 / 10, stops: Stop[] = [at('s1', r(), r()), at('s2', r(), r()), ...Array.from({ length: 14 }, (_, i) => at(`h${i}`, r(), r(), i % 2 ? 's1' : 's2'))], long = (o: string[]) => o.reduce((a, k, i) => { const x = stops.find((s) => s.key === k)!, y = i ? stops.find((s) => s.key === o[i - 1])! : { lat: 0, lng: 0 }; return a + km(y.lat!, y.lng!, x.lat!, x.lng!) }, 0), t = bestTrip({ lat: 0, lng: 0 }, stops)
    expect(new Set(t.order).size).toBe(16); for (const s of stops) if (s.after) expect(t.order.indexOf(s.after)).toBeLessThan(t.order.indexOf(s.key)); expect(long(t.order)).toBeLessThan(long(stops.map((s) => s.key)) * 0.75); expect(tripLink(stops)).toMatch(/destination=.*waypoints=/)
  })
  it('counts hours, trips and money, and does not let anyone go home with a parcel', async () => {
    const [r] = await db`insert into riders (store_id, name, phone, fee) values (${store.id}, 'Bapi', '919830099999', 4000) returning id`, p = await addProduct(store, shop.id, { title: 'Ride', price: 90000, stock: 3 }), o = await placeOrder(store, await order(store, [{ v: await variantId(store, p.id), q: 1 }])), [f] = await db`select id from fulfilments where order_id = ${o.order.id}`, on = (x: boolean) => tenant(store.id, (q) => duty(q, store.id, r!.id, x))
    await on(true); await on(true); expect((await db`select count(*)::int as n from rider_shifts where rider_id = ${r!.id}`)[0]!.n).toBe(1); await advance(store.id, f!.id, 'accepted', 't'); await assignRider(store.id, f!.id, r!.id, 'Owner'); expect((await db`select payload from jobs where store_id = ${store.id} and kind = 'rider.tell' order by id desc limit 1`)[0]!.payload).toEqual({ parcel: f!.id, rider: r!.id })
    await advance(store.id, f!.id, 'packed', 't'); await advance(store.id, f!.id, 'picked', 't'); await expect(on(false)).rejects.toThrow(/still carry an order/); await advance(store.id, f!.id, 'delivered', 't', { skipOtp: true, cash: 90000, proof: { src: '/media/1/abcdefghijabcdefghij', w: 3, h: 4 } }); expect((await db`select proof from fulfilments where id = ${f!.id}`)[0]!.proof.w).toBe(3)
    await db`update rider_shifts set started_at = now() - interval '90 minutes' where rider_id = ${r!.id}`; await on(false); const d = (await tenant(store.id, (q) => riderDays(q, store.id, r!.id, 2, 'Asia/Kolkata'))); expect(d.reduce((a, x) => a + x.minutes, 0)).toBeGreaterThanOrEqual(89); expect(d.at(-1)).toMatchObject({ trips: 1, earned: 4000 }); expect(await stockOf(store, await variantId(store, p.id))).toBe(2)
  })
})

describe('selling and taking back at the counter', () => {
  it('shows the price the bill will have, and never makes a bill twice', async () => {
    const p = await addProduct(store, shop.id, { title: 'Kantha stole', price: 120000, stock: 5 }), v = await variantId(store, p.id); await db`insert into discounts (store_id, code, title, kind, value, automatic, active) values (${store.id}, 'STOLE10', 'Stole week', 'percent', 1000, true, true)`
    const items = [{ v, q: 2 }], q = await quoteSale(store, shop, { items, phone: '9830077777' }); expect([q.subtotal, q.discount, q.total, q.due, q.offer]).toEqual([240000, 24000, 216000, 216000, 'Stole week'])
    const key = 'a'.repeat(32), sale = () => sellAt(store, shop, { key, items, phone: '9830077777', name: 'Mita', paidBy: 'cash', staff: 'Asha', expectedTotal: q.total }), all = await Promise.all([sale(), sale(), sale()]); expect(new Set(all.map((x) => x.order.id)).size).toBe(1); expect(all.filter((x) => x.again).length).toBe(2); expect(await stockOf(store, v)).toBe(3); expect((await sale()).again).toBe(true)
    await expect(sellAt(store, shop, { key: 'b'.repeat(32), items, paidBy: 'cash', staff: 'Asha', expectedTotal: 1 })).rejects.toThrow(/price changed/); await db`delete from discounts where store_id = ${store.id}`
  })
  it('sells drafts and things that were counted wrong, but not what belongs to another shop', async () => {
    const [other] = await db`insert into outlets (store_id, handle, name, kind, commission_bps) values (${store.id}, 'didi', 'Didi Crafts', 'partner', 2000) returning *`, theirs = await addProduct(store, other!.id, { title: 'Dokra owl', price: 30000 }); await db`update products set outlet_id = ${other!.id} where id = ${theirs.id}`
    const v = await variantId(store, theirs.id), draft = await addProduct(store, shop.id, { title: 'New shawl', price: 80000, stock: 0 }); await db`update products set status = 'draft' where id = ${draft.id}`
    await expect(quoteSale(store, shop, { items: [{ v, q: 1 }] })).rejects.toThrow(/does not belong/); expect((await tenant(store.id, (q) => findVariants(q, store.id, 'dokra', { shop, outletId: shop.id }))).length).toBe(0); expect((await tenant(store.id, (q) => findVariants(q, store.id, 'dokra', { shop: other as any, outletId: other!.id }))).length).toBe(1)
    const s = await sellAt(store, shop, { items: [{ v: await variantId(store, draft.id), q: 1 }], paidBy: 'cash', staff: 'Asha' }); expect(s.order.total).toBe(80000)
    const b = await sellAt(store, other as any, { items: [{ v, q: 1 }], paidBy: 'cash', staff: 'Didi', phone: '9830088888' }), back = (o: object) => counterReturn(store, { ...(other as any), rights: ['returns', 'money'] }, { number: b.order.number, phone4: '8888', items: [], reason: 'Changed my mind', restock: true, as: 'refund', ...o }, 'Didi', async () => null), [it] = await db`select id from order_items where order_id = ${b.order.id}`
    expect((await tenant(store.id, (q) => partnerDues(q, store.id, other!.id)))[0]).toMatchObject({ earned: 24000, cash: 30000 }); const r = await back({ items: [{ i: it!.id, q: 1 }] }); expect([r.done, r.amount]).toEqual(['refund', 30000]); expect((await tenant(store.id, (q) => partnerDues(q, store.id, other!.id)))[0]).toMatchObject({ earned: 0, cash: 0 })
  })
  it('gives store credit at once, but leaves the money to the store when the shop may not give any', async () => {
    const p = await addProduct(store, shop.id, { title: 'Jute bag', price: 60000, stock: 5 }), v = await variantId(store, p.id), b = await sellAt(store, shop, { items: [{ v, q: 2 }], phone: '9830066666', name: 'Riya', paidBy: 'cash', staff: 'Asha' }), [it] = await db`select id from order_items where order_id = ${b.order.id}`
    const back = (as: 'refund' | 'credit', rights: any[]) => counterReturn(store, { ...shop, rights }, { number: b.order.number, phone4: '6666', items: [{ i: it!.id, q: 1 }], reason: 'Size does not fit', restock: true, as }, 'Asha', async () => null)
    await expect(back('credit', [])).rejects.toThrow(/not switched this on/); expect(await back('credit', ['returns'])).toMatchObject({ done: 'credit', amount: 60000 }); expect((await db`select credit from customers where store_id = ${store.id} and phone = '919830066666'`)[0]!.credit).toBe(60000); expect(await stockOf(store, v)).toBe(4)
    expect(await back('refund', ['returns'])).toMatchObject({ done: 'later' }); expect((await db`select status from returns where store_id = ${store.id} and order_id = ${b.order.id} order by id`).map((r) => r.status)).toEqual(['closed', 'received']); expect((await noticesFor(store.id, user.id, () => true))[0]!.title).toMatch(/give ₹600 back/); await expect(back('refund', ['returns'])).rejects.toThrow()
    // The credit pays for the next bill, and the drawer sees no money for it.
    const q = await quoteSale(store, shop, { items: [{ v, q: 1 }], phone: '9830066666', useCredit: true }); expect([q.balance, q.credit, q.due]).toEqual([60000, 60000, 0]); const n = await sellAt(store, shop, { items: [{ v, q: 1 }], phone: '9830066666', useCredit: true, paidBy: 'cash', staff: 'Asha', expectedTotal: 60000 }); expect([n.order.payment_method, n.order.credit]).toEqual(['credit', 60000])
  })
  it('ships the scanner file that belongs to the installed reader', async () => { const { ZXING_WASM_SHA256 } = await import('zxing-wasm/reader'); expect(createHash('sha256').update(readFileSync('public/scan/zxing_reader.wasm')).digest('hex')).toBe(ZXING_WASM_SHA256) })
})

describe('a customer who wants to be forgotten', () => {
  it('leaves the sums in the books and nothing about the person', async () => {
    const p = await addProduct(store, shop.id, { title: 'Shawl', price: 200000, stock: 5 }), v = await variantId(store, p.id), b = await sellAt(store, shop, { items: [{ v, q: 1 }], phone: '9830044444', name: 'Tuhina Pal', paidBy: 'cash', staff: 'Asha' }), [c] = await db`select id from customers where store_id = ${store.id} and phone = '919830044444'`
    await db`insert into reviews (store_id, product_id, order_id, customer_id, name, stars, body, images, status) values (${store.id}, ${p.id}, ${b.order.id}, ${c!.id}, 'Tuhina P.', 5, 'Lovely', '[{"src":"/media/1/abcdefghijabcdefghij","w":1,"h":1}]', 'shown')`; await db`insert into stock_alerts (store_id, variant_id, contact) values (${store.id}, ${v}, '919830044444')`; await db`insert into gift_cards (store_id, code_hash, sealed, last4, amount, to_name, to_phone, from_name, actor, status) values (${store.id}, 'h', 's', '1234', 50000, 'Tuhina', '919830044444', 'Asha', 't', 'active')`; await db`update fulfilments set proof = '{"src":"x","w":1,"h":1}' where order_id = ${b.order.id}`
    const other = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830044444' })); await expect(tenant(store.id, (q) => eraseCustomer(q, store.id, c!.id, 'Owner'))).rejects.toThrow(/on the way/); await cancelOrder(store.id, { id: other.order.id }, 'test', 't'); await tenant(store.id, (q) => eraseCustomer(q, store.id, c!.id, 'Owner'))
    const all = JSON.stringify([await db`select * from orders where store_id = ${store.id} and id in (${b.order.id}, ${other.order.id})`, await db`select * from reviews where store_id = ${store.id}`, await db`select * from gift_cards where store_id = ${store.id}`, await db`select * from stock_alerts where store_id = ${store.id}`, await db`select * from fulfilments where order_id = ${b.order.id}`, await db`select actor from order_events where order_id in (${b.order.id}, ${other.order.id})`]); expect(all).not.toMatch(/Tuhina|9830044444|abcdefghij/); expect((await db`select total from orders where id = ${b.order.id}`)[0]!.total).toBe(200000)
  })
})
