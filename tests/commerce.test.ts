// Offers, store credit, gift cards, counter sales, reviews, returns, stock alerts and purchase orders.
import { beforeAll, describe, expect, it } from 'vitest'
import { askAlert, takeAlerts, wanted } from '#core/alerts.ts'
import { code128, countStock, findVariants, forecast, fullPurchase, ownBarcode, purchaseText, receivePurchase, savePurchase, saveSupplier, transferStock } from '#core/buying.ts'
import { saveCollection } from '#core/catalog.ts'
import { accountByEmail, accountByPhone, accountOrders } from '#core/customers.ts'
import { db, tenant } from '#core/db.ts'
import { handlers } from '#core/handlers.ts'
import { advance, buildCheckout, cancelOrder, counterSale, fullOrder, markPaid, orderGiftCard, placeOrder, refund } from '#core/orders.ts'
import { partnerDues, riderDues, settle, toCollect } from '#core/payouts.ts'
import { discountSplit, nudge, price, type Line } from '#core/pricing.ts'
import { askReturn, collectReturn, decideReturn, receiveReturn, returnable, settleReturn } from '#core/returns.ts'
import { needsLook, ratingOf, reviewsOf, setReview, writeReview } from '#core/reviews.ts'
import { storeById } from '#core/stores.ts'
import { giftCode, giveCredit, makeGiftCard, redeemGiftCard, refCode, rewardOrder } from '#core/wallet.ts'
import type { Discount, Store } from '#core/types.ts'
import { addProduct, makeStore, order, stockOf, variantId } from './helpers.ts'

let store: Store, outlet: number
const set = async (settings: object) => { await db`update stores set settings = settings || ${db.json(settings as any)} where id = ${store.id}`; store = (await storeById(store.id))! }
const nothing = async () => null
const customer = async (phone: string) => (await db`select * from customers where store_id = ${store.id} and phone = ${phone}`)[0]!
const deliver = async (number: number) => { const o = (await tenant(store.id, (q) => fullOrder(q, store.id, { number })))!; for (const p of o.parcels) { await advance(store.id, p.id, 'packed', 'test'); await advance(store.id, p.id, 'picked', 'test'); await advance(store.id, p.id, 'delivered', 'test', { skipOtp: true }) } return (await tenant(store.id, (q) => fullOrder(q, store.id, { number })))! }
beforeAll(async () => {
  const m = await makeStore('Commerce'); store = m.store; outlet = m.outletId
  await db`insert into integrations (store_id, kind, provider, enabled) values (${store.id}, 'payment', 'cod', true) on conflict (store_id, kind, provider) do update set enabled = true`
  await db`insert into zones (store_id, name, kind, mode, fee, free_above, eta) select ${store.id}, 'All India', 'india', 'courier', 5000, null, '3 to 5 days' where not exists (select 1 from zones where store_id = ${store.id})`
})

const line = (o: Partial<Line>): Line => ({ variantId: 1, productId: 1, outletId: null, handle: 'a', title: 'A', variant: '', sku: null, hsn: null, image: null, price: 10000, mrp: null, qty: 1, weight: 0, taxBps: 0, max: 99, ok: true, ...o })
const offer = (o: Partial<Discount>): Discount => ({ id: 1, code: 'X', title: '', kind: 'percent', value: 1000, min_subtotal: 0, max_off: null, usage_limit: null, used: 0, per_customer: null, first_order: false, automatic: false, starts_at: null, ends_at: null, active: true, rule: {}, collections: [], products: [], ...o })

describe('offers', () => {
  const two = [line({ variantId: 1, productId: 1, price: 50000, qty: 1 }), line({ variantId: 2, productId: 2, price: 20000, qty: 2 })]
  it('gives the cheapest pieces free', () => {
    expect(discountSplit(offer({ kind: 'bxgy', rule: { buy: 2, get: 1, off: 10000 } }), two)).toEqual([0, 20000])
    expect(discountSplit(offer({ kind: 'bxgy', rule: { buy: 1, get: 1, off: 5000 } }), two)).toEqual([0, 10000])
  })
  it('counts the free ones again for every full set', () => expect(discountSplit(offer({ kind: 'bxgy', rule: { buy: 1, get: 1 } }), [line({ price: 10000, qty: 5 })])).toEqual([20000]))
  it('gives more off for more pieces, and picks the best step', () => {
    const d = offer({ kind: 'tiers', rule: { steps: [[2, 500], [3, 1000]] } })
    expect(discountSplit(d, [line({ qty: 1 })])).toEqual([0]); expect(discountSplit(d, [line({ qty: 2 })])).toEqual([1000]); expect(discountSplit(d, [line({ qty: 4 })])).toEqual([4000])
  })
  it('touches only the products it is for', () => {
    const p = price(two, { discount: offer({ products: [2] }), taxIncluded: true })
    expect(p.lines.map((l) => l.discount)).toEqual([0, 4000]); expect(p.total).toBe(86000)
    expect(price(two, { discount: offer({ products: [9] }), taxIncluded: true }).couponError).toBe('This code is for other products.')
    expect(price([line({ collections: [7] })], { discount: offer({ collections: [7] }), taxIncluded: true }).discount).toBe(1000)
  })
  it('says what is missing', () => {
    expect(price([line({ qty: 2 })], { discount: offer({ kind: 'bxgy', rule: { buy: 2, get: 1 } }), taxIncluded: true }).couponError).toBe('Add 1 more to get 1 free.')
    expect(nudge(offer({ title: 'Buy 2 get 1', kind: 'bxgy', rule: { buy: 2, get: 1 } }), [line({ qty: 2 })])).toBe('Buy 2 get 1: add 1 more to get 1 free')
    expect(nudge(offer({ kind: 'bxgy', rule: { buy: 2, get: 1 } }), [line({ qty: 3 })])).toBeNull()
    expect(nudge(offer({ kind: 'tiers', rule: { steps: [[2, 500], [3, 1000]] } }), [line({ qty: 2 })])).toBe('add 1 more piece for 10% off')
  })
  it('never takes off more than the bill, whatever staff type', () => { const p = price(two, { extraOff: 99_999_999, taxIncluded: true }); expect(p.total).toBe(0); expect(p.lines.every((l) => l.total >= 0)).toBe(true) })
  it('adds a staff discount on top and keeps every line exact', () => { const p = price(two, { discount: offer({}), extraOff: 1234, taxIncluded: true }); expect(p.discount).toBe(9000 + 1234); expect(p.lines.reduce((a, l) => a + l.total, 0)).toBe(p.total) })
  it('applies an offer on a collection by itself, to the right items only', async () => {
    const a = await addProduct(store, outlet, { title: 'Sale kurta', price: 100000 }), b = await addProduct(store, outlet, { title: 'New kurta', price: 100000 })
    const c = await tenant(store.id, (q) => saveCollection(q, store.id, { title: 'Sale', description: '', kind: 'manual', sort: 'featured', active: true, products: [a.id] }, null))
    await db`insert into discounts (store_id, code, title, kind, value, automatic, collections) values (${store.id}, 'AUTO-SALE', 'Sale', 'percent', 2000, true, ${[c.id]}::bigint[])`
    const items = [{ v: await variantId(store, a.id), q: 1 }, { v: await variantId(store, b.id), q: 1 }], r = await tenant(store.id, (q) => buildCheckout(q, store, { items }))
    expect(r.priced.discount).toBe(20000); expect(r.priced.lines.find((l) => l.productId === b.id)!.discount).toBe(0)
    await db`delete from discounts where store_id = ${store.id}`
  })
})

describe('store credit', () => {
  const asCustomer = async (phone: string, credit: number) => { await db`insert into customers (store_id, name, phone) values (${store.id}, 'Asha Roy', ${phone}) on conflict (store_id, phone) where phone is not null do nothing`; const c = await customer(phone); if (credit) await tenant(store.id, (q) => giveCredit(q, store.id, { customerId: c.id, amount: credit, kind: 'manual' })); return c.id as number }
  it('pays part of an order, and the rider collects only the rest', async () => {
    const p = await addProduct(store, outlet, { price: 100000 }), v = await variantId(store, p.id), id = await asCustomer('919830000001', 30000)
    const i = await order(store, [{ v, q: 1 }], { phone: '9830000001', customerId: id, useCredit: true })
    const quote = await tenant(store.id, (q) => buildCheckout(q, store, { ...i, place: { pincode: '721139' } }))
    expect(quote.credit).toBe(30000); expect(quote.due).toBe(quote.priced.total - 30000)
    const { order: o } = await placeOrder(store, { ...i, expectedTotal: quote.due })
    expect(o.credit).toBe(30000); expect((await customer('919830000001')).credit).toBe(0)
    const full = await deliver(o.number)
    expect(full.payment_status).toBe('paid'); expect(full.payments.filter((x) => x.kind === 'charge').map((x) => [x.gateway, x.amount]).sort()).toEqual([['cod', o.total - 30000], ['credit', 30000]])
  })
  it('pays a whole order without any payment method', async () => {
    const p = await addProduct(store, outlet, { price: 20000 }), v = await variantId(store, p.id), id = await asCustomer('919830000002', 100000)
    const { order: o, online } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000002', customerId: id, useCredit: true, payment: '' }))
    expect(online).toBe(false); expect([o.payment_method, o.payment_status, o.status, o.cod_fee]).toEqual(['credit', 'paid', 'new', 0]); expect((await customer('919830000002')).credit).toBe(100000 - o.total)
    await cancelOrder(store.id, { id: o.id }, 'Changed my mind.', 'test')
    expect((await customer('919830000002')).credit).toBe(100000); expect((await db`select payment_status, refunded from orders where id = ${o.id}`)[0]).toEqual({ payment_status: 'refunded', refunded: o.total })
  })
  it('cannot be spent twice by two orders at the same moment', async () => {
    const p = await addProduct(store, outlet, { price: 40000, stock: 50 }), v = await variantId(store, p.id), id = await asCustomer('919830000003', 45000)
    const made = await Promise.allSettled(await Promise.all(Array.from({ length: 6 }, async () => order(store, [{ v, q: 1 }], { phone: '9830000003', customerId: id, useCredit: true, payment: 'cod' }))).then((xs) => xs.map((x) => placeOrder(store, x))))
    const used = made.filter((m) => m.status === 'fulfilled').reduce((a, m) => a + (m as any).value.order.credit, 0)
    expect(used).toBe(45000); expect((await customer('919830000003')).credit).toBe(0)
  })
  it('can pay for a parcel to someone else, and comes back to the person who paid', async () => {
    const p = await addProduct(store, outlet, { price: 40000 }), v = await variantId(store, p.id), id = await asCustomer('919830000004', 45000)
    const { order: o } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830099999', customerId: id, useCredit: true }))
    expect([o.customer_id, o.phone]).toEqual([id, '919830099999']); expect((await customer('919830000004')).credit).toBe(0)
    await cancelOrder(store.id, { id: o.id }, '', 'test'); expect((await customer('919830000004')).credit).toBe(45000)
  })
  it('goes back first to where the money came from, then to credit', async () => {
    const p = await addProduct(store, outlet, { price: 100000 }), v = await variantId(store, p.id), id = await asCustomer('919830000005', 30000), sent: number[] = []
    const { order: o } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000005', customerId: id, useCredit: true }))
    await deliver(o.number)
    await refund(store.id, o.number, o.total, { reason: 'Test', restock: false, actor: 'test' }, async (_o, _c, amount) => { sent.push(amount); return 'x' })
    expect(sent).toEqual([o.total - 30000]); expect((await customer('919830000005')).credit).toBe(30000)
  })
  it('can be the refund, if the customer prefers it', async () => {
    const p = await addProduct(store, outlet, { price: 50000 }), v = await variantId(store, p.id)
    const { order: o } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000006' })); await deliver(o.number)
    let asked = 0; await refund(store.id, o.number, 50000, { reason: '', restock: false, actor: 'test', to: 'credit' }, async () => { asked++; return null })
    expect(asked).toBe(0); expect((await customer('919830000006')).credit).toBe(50000)
  })
  it('splits what each rider collects when an order comes in two parcels', () => {
    const items = [{ id: 1, fulfilment_id: 10, total: 40000, qty: 1, returned: 0 }, { id: 2, fulfilment_id: 11, total: 60000, qty: 1, returned: 0 }], o = { payment_status: 'unpaid' as const, shipping: 5000, cod_fee: 0, credit: 50000 }
    expect([toCollect(o, items, [10, 11], 10), toCollect(o, items, [10, 11], 11)]).toEqual([0, 55000])
    expect(toCollect({ ...o, credit: 0 }, items, [10, 11], 10)).toBe(45000)
  })
})

describe('whose account is it', () => {
  const orders = (id: number) => tenant(store.id, async (q) => (await accountOrders(q, store.id, id)).map((o) => o.number))
  it('never shows a stranger someone else’s orders, however the phone and email are typed', async () => {
    const p = await addProduct(store, outlet, { price: 30000, stock: 50 }), v = await variantId(store, p.id), buy = async (phone: string, email?: string) => (await placeOrder(store, await order(store, [{ v, q: 1 }], { phone, email }))).order
    // Asha orders without an email. A stranger then orders with her number and his own email, and signs in with it.
    const hers = await buy('9830000081'), his = await buy('9830000081', 'stranger@example.com'), stranger = await accountByEmail(store.id, 'stranger@example.com')
    expect(await orders(stranger)).toEqual([his.number]); expect(hers.customer_id).not.toBe(stranger)
    // The other way round: he claims the number first, then she orders. Her order and her credit stay out of his account.
    const first = await buy('9830000082', 'early@example.com'), early = await accountByEmail(store.id, 'early@example.com'); expect(first.customer_id).toBe(early)
    const later = await buy('9830000082'); expect(later.customer_id).not.toBe(early); expect(await orders(early)).toEqual([first.number])
    // She proves the number with a WhatsApp code and sees every order placed with it.
    const me = await accountByPhone(store.id, '919830000082', null); expect(me).toBe(later.customer_id); expect((await orders(me)).sort()).toEqual([first.number, later.number].sort())
  })
  it('keeps one account for someone who signs in, orders, and signs in again', async () => {
    const p = await addProduct(store, outlet, { price: 30000 }), v = await variantId(store, p.id), id = await accountByEmail(store.id, 'new@example.com'); expect(await accountByEmail(store.id, 'new@example.com')).toBe(id)
    const { order: o } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000083', customerId: id })); expect(o.customer_id).toBe(id); expect((await customer('919830000083')).id).toBe(id)
    expect(await accountByPhone(store.id, '919830000083', id)).toBe(id); expect(await orders(id)).toEqual([o.number])
  })
})

describe('rewards and friends', () => {
  it('thanks both sides once, after the return window, and never for a returned order', async () => {
    await set({ rewards: { on: true, back: 500, review: 0, give: 10000, get: 15000 } })
    const p = await addProduct(store, outlet, { price: 100000, stock: 30 }), v = await variantId(store, p.id)
    await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000011', name: 'Riya Sen' }))
    const riya = await customer('919830000011'), code = (await tenant(store.id, (q) => refCode(q, store.id, riya.id)))!
    expect(code).toMatch(/^RIYA-[A-Z2-9]{4}$/); expect(await tenant(store.id, (q) => refCode(q, store.id, riya.id))).toBe(code)
    // Her own number cannot use it, and neither can someone who has ordered before.
    await expect(placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000011', coupon: code }))).rejects.toThrow(/could not find/)
    const { order: o } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000012', name: 'Mita Das', coupon: code.toLowerCase() }))
    expect(o.discount).toBe(10000); expect(o.referrer_id).toBe(riya.id)
    await expect(placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000012', coupon: code }))).rejects.toThrow(/first/)
    await rewardOrder(store, o.id); expect((await customer('919830000012')).credit).toBe(0)        // not delivered yet
    await deliver(o.number); await rewardOrder(store, o.id); await rewardOrder(store, o.id)
    expect((await customer('919830000012')).credit).toBe(4500); expect((await customer('919830000011')).credit).toBe(15000)
    expect((await db`select count(*)::int as n from jobs where store_id = ${store.id} and kind = 'order.reward' and dedupe = ${`order.reward:${o.id}`}`)[0]!.n).toBe(1)
    const { order: back } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000013', coupon: code })); await deliver(back.number)
    await refund(store.id, back.number, back.total, { reason: '', restock: true, actor: 'test' }, nothing); await rewardOrder(store, back.id)
    expect((await customer('919830000013')).credit).toBe(0); expect((await customer('919830000011')).credit).toBe(15000)
    await set({ rewards: { on: false, back: 0, review: 0, give: 0, get: 0 } })
  })
})

describe('gift cards', () => {
  it('works once, is stored encrypted, and lands in store credit', async () => {
    await db`insert into customers (store_id, name, phone) values (${store.id}, 'Gopa', '919830000021')`; const c = await customer('919830000021')
    const { card, code } = await tenant(store.id, (q) => makeGiftCard(q, store.id, { amount: 50000, toName: 'Gopa', toEmail: 'gopa@example.com' }))
    expect(code).toMatch(/^GIFT-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/); expect(giftCode(store.id, card)).toBe(code); expect(JSON.stringify(card)).not.toContain(code)
    const tries = await Promise.allSettled([redeemGiftCard(store.id, c.id, code.toLowerCase().replaceAll('-', ' ')), redeemGiftCard(store.id, c.id, code)])
    expect(tries.filter((t) => t.status === 'fulfilled').length).toBe(1); expect((await customer('919830000021')).credit).toBe(50000)
    await expect(redeemGiftCard(store.id, c.id, 'GIFT-AAAA-BBBB-CCCC')).rejects.toThrow(/do not know/)
  })
  it('starts working when it is paid for, and is not counted as a sale twice', async () => {
    await set({ gifts: { on: true, amounts: [50000] } })
    await db`insert into integrations (store_id, kind, provider, enabled, secrets) values (${store.id}, 'payment', 'razorpay', true, 'x') on conflict (store_id, kind, provider) do update set enabled = true, secrets = 'x'`
    const o = await orderGiftCard(store, { amount: 50000, name: 'Asha Roy', phone: '9830000022', toName: 'Tuli', toEmail: 'tuli@example.com', message: 'Happy birthday', payment: 'razorpay' })
    const [g] = await db`select * from gift_cards where store_id = ${store.id} and order_id = ${o.id}`, code = giftCode(store.id, g as any)
    expect(g!.status).toBe('waiting'); await expect(redeemGiftCard(store.id, (await customer('919830000022')).id, code)).rejects.toThrow(/do not know/)
    await markPaid(store.id, o.id, { gateway: 'razorpay', gatewayOrderId: 'go_1', paymentId: 'gp_1', amount: 50000 })
    const [paid] = await db`select status, payment_status from orders where id = ${o.id}`; expect(paid).toEqual({ status: 'delivered', payment_status: 'paid' })
    expect((await customer('919830000022')).spent).toBe(0)
    await redeemGiftCard(store.id, (await customer('919830000022')).id, code)
    await expect(refund(store.id, o.number, 50000, { reason: '', restock: false, actor: 'test' }, nothing)).rejects.toThrow(/already been used/)
    await db`delete from integrations where store_id = ${store.id} and provider = 'razorpay'`
  })
})

describe('the counter', () => {
  it('sells, takes stock, counts as paid and delivered, and corrects a wrong count', async () => {
    const p = await addProduct(store, outlet, { price: 60000, stock: 1 }), v = await variantId(store, p.id)
    const { order: o } = await counterSale(store, { outletId: outlet, items: [{ v, q: 1 }], paidBy: 'cash', staff: 'Rina', extraOff: 1000 })
    expect([o.status, o.payment_status, o.mode, o.total, o.customer_id, o.staff]).toEqual(['delivered', 'paid', 'counter', 59000, null, 'Rina']); expect(await stockOf(store, v)).toBe(0)
    const { order: more } = await counterSale(store, { outletId: outlet, items: [{ v, q: 2 }], paidBy: 'upi', ref: 'UTR1', staff: 'Rina', name: 'Bina', phone: '9830000031' })
    expect(await stockOf(store, v)).toBe(0); expect(more.name).toBe('Bina'); expect((await customer('919830000031')).orders_n).toBe(1)
    expect((await db`select reason, delta from stock_moves where store_id = ${store.id} and variant_id = ${v} order by id`).map((r) => [r.reason, r.delta])).toEqual([['edit', 1], ['counter', -1], ['count', 2], ['counter', -2]])
  })
  it('knows that a partner shop keeps the money it takes at its own counter', async () => {
    const [x] = await db`insert into outlets (store_id, handle, name, kind, commission_bps, pincode) values (${store.id}, 'partner-1', 'Partner', 'partner', 1000, '721139') returning id`
    const p = await addProduct(store, x!.id, { price: 100000, stock: 5, outlet_id: x!.id }), v = await variantId(store, p.id)
    await counterSale(store, { outletId: x!.id, items: [{ v, q: 1 }], paidBy: 'cash', staff: 'Partner' })
    const [d] = await tenant(store.id, (q) => partnerDues(q, store.id, x!.id))
    expect([d!.earned, d!.cash]).toEqual([90000, 100000])
    const s = await tenant(store.id, (q) => settle(q, store.id, 'partner', x!.id, '', 'test')); expect(s.amount).toBe(-10000)       // they owe the brand its commission
  })
})

describe('reviews', () => {
  it('only takes them from people who got the product, and keeps the average right', async () => {
    const p = await addProduct(store, outlet, { title: 'Reviewed', price: 30000, stock: 10 }), v = await variantId(store, p.id)
    const { order: o } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000041' }))
    await expect(writeReview(store, { token: o.token, productId: p.id, stars: 5, body: 'Nice' })).rejects.toThrow(/once it has been delivered/)
    await deliver(o.number); await writeReview(store, { token: o.token, productId: p.id, stars: 5, body: 'Nice' }); await writeReview(store, { token: o.token, productId: p.id, stars: 3, body: 'Colour faded after one wash' })
    const { order: o2 } = await placeOrder(store, await order(store, [{ v, q: 1 }], { phone: '9830000042' })); await deliver(o2.number)
    const spam = await writeReview(store, { token: o2.token, productId: p.id, stars: 5, body: 'Buy cheaper at www.example.com' }); expect(spam.review.status).toBe('waiting')
    const seen = () => tenant(store.id, async (q) => [await ratingOf(q, store.id, p.id), (await reviewsOf(q, store.id, p.id)).length] as const)
    expect(await seen()).toEqual([{ n: 1, avg: 3, stars: [0, 0, 1, 0, 0] }, 1])
    await tenant(store.id, (q) => setReview(q, store.id, spam.review.id, 'shown', '', 'test')); expect((await seen())[0].avg).toBe(4)
    await tenant(store.id, (q) => setReview(q, store.id, spam.review.id, 'hidden', 'Advertising', 'test')); expect((await db`select rating_n, rating_sum from products where store_id = ${store.id} and id = ${p.id}`)[0]).toEqual({ rating_n: 1, rating_sum: 3 })
    await expect(writeReview(store, { token: o.token, productId: p.id + 999, stars: 5, body: '' })).rejects.toThrow(/not in your order/)
  })
  it('holds back links, numbers and addresses, not ordinary words', () => { for (const s of ['call 98300 12345', 'see https://x.y', 'a@b.com', 'join t.me/abc']) expect(needsLook(s)).toBe(true); for (const s of ['Size 38 fits, bought 2 for 1,299', 'Great! 10/10', 'Delivered on 12-10-2026']) expect(needsLook(s)).toBe(false) })
})

describe('returns and exchanges', () => {
  const sizes = async () => { const p = await tenant(store.id, async (q) => (await import('#core/catalog.ts')).saveProduct(q, store.id, { title: `Shirt ${Math.random()}`, status: 'active', options: [{ name: 'Size', values: ['M', 'L'] }], variants: [{ o1: 'M', price: 80000, stock: { [outlet]: 5 } }, { o1: 'L', price: 80000, stock: { [outlet]: 5 } }] }, null, 'test')); return { p, m: await variantId(store, p.id, 0), l: await variantId(store, p.id, 1) } }
  it('goes from asked to money back, and puts the piece on the shelf again', async () => {
    const { m } = await sizes(), { order: o } = await placeOrder(store, await order(store, [{ v: m, q: 2 }], { phone: '9830000051' })), full = await deliver(o.number), it0 = full.items[0]!
    const r = await askReturn(store, { token: o.token, items: [{ i: it0.id, q: 1 }], wants: 'refund', reason: 'Size does not fit' }); expect(r.amount).toBe(80000)
    await expect(askReturn(store, { token: o.token, items: [{ i: it0.id, q: 5 }], wants: 'refund', reason: 'Again' })).resolves.toMatchObject({ amount: 80000 })       // only one piece was left to ask for
    await expect(askReturn(store, { token: o.token, items: [{ i: it0.id, q: 1 }], wants: 'refund', reason: 'Again' })).rejects.toThrow(/already on its way/)
    await expect(decideReturn(store.id, r.id, { ok: false }, 'test')).rejects.toThrow(/why/)
    const [rd] = await db`insert into riders (store_id, name, phone, fee) values (${store.id}, 'Raju', '919830000052', 3000) returning id`
    await decideReturn(store.id, r.id, { ok: true, how: 'pickup', outletId: outlet, riderId: rd!.id }, 'test'); await collectReturn(store.id, r.id, rd!.id, 'Raju')
    expect((await tenant(store.id, (q) => riderDues(q, store.id, rd!.id)))[0]).toMatchObject({ parcels: 1, earned: 3000, cash: 0 })
    await receiveReturn(store.id, r.id, { got: {}, restock: true }, 'test'); expect(await stockOf(store, m)).toBe(4)
    let sent = 0; const twice = await Promise.allSettled([1, 2].map(() => settleReturn(store, r.id, 'refund', 80000, 'test', async () => { sent++; return 'r1' })))
    expect(sent).toBe(1); expect(twice.filter((x) => x.status === 'fulfilled').length).toBe(1)
    expect((await db`select refunded, payment_status from orders where id = ${o.id}`)[0]).toEqual({ refunded: 80000, payment_status: 'part_refunded' })
    expect((await tenant(store.id, (q) => settle(q, store.id, 'rider', rd!.id, '', 'test'))).earned).toBe(3000); expect(await tenant(store.id, async (q) => (await riderDues(q, store.id, rd!.id)).length)).toBe(0)
  })
  it('exchanges a size: new order, nothing to pay, stock right on both', async () => {
    const { m, l } = await sizes(), { order: o } = await placeOrder(store, await order(store, [{ v: m, q: 1 }], { phone: '9830000053' })), full = await deliver(o.number)
    const can = await tenant(store.id, (q) => returnable(q, store, full)); expect(can.items[0]!.swaps.map((s) => s.title)).toEqual(['L'])
    const r = await askReturn(store, { token: o.token, items: [{ i: full.items[0]!.id, q: 1, to: l }], wants: 'exchange', reason: 'Size does not fit' })
    await decideReturn(store.id, r.id, { ok: true, how: 'shop', outletId: outlet }, 'test'); await receiveReturn(store.id, r.id, { got: {}, restock: true }, 'test')
    const x = await settleReturn(store, r.id, 'exchange', 0, 'test', nothing)
    expect([x.newOrder!.total, x.newOrder!.credit, x.newOrder!.payment_status, x.newOrder!.shipping]).toEqual([80000, 80000, 'paid', 0]); expect([await stockOf(store, m), await stockOf(store, l)]).toEqual([5, 4]); expect((await customer('919830000053')).credit).toBe(0)
    expect((await db`select status, settled_as, new_order_id from returns where id = ${r.id}`)[0]).toEqual({ status: 'closed', settled_as: 'exchange', new_order_id: x.newOrder!.id })
  })
  it('leaves everything as it was when the other size sells out in between', async () => {
    const { m, l } = await sizes(), { order: o } = await placeOrder(store, await order(store, [{ v: m, q: 1 }], { phone: '9830000054' })), full = await deliver(o.number)
    const r = await askReturn(store, { token: o.token, items: [{ i: full.items[0]!.id, q: 1, to: l }], wants: 'exchange', reason: 'Size does not fit' }); await receiveReturn(store.id, r.id, { got: {}, restock: true }, 'test')
    await db`update inventory set qty = 0 where store_id = ${store.id} and variant_id = ${l}`
    await expect(settleReturn(store, r.id, 'exchange', 0, 'test', nothing)).rejects.toThrow(/sold out/)
    expect((await db`select status from returns where id = ${r.id}`)[0]!.status).toBe('received'); expect((await customer('919830000054')).credit).toBe(0); expect((await db`select refunded from orders where id = ${o.id}`)[0]!.refunded).toBe(0)
    await settleReturn(store, r.id, 'credit', 80000, 'test', nothing); expect((await customer('919830000054')).credit).toBe(80000)
  })
  it('respects the window and products that cannot come back', async () => {
    const p = await addProduct(store, outlet, { title: 'Innerwear', tags: ['No returns'] }), { order: o } = await placeOrder(store, await order(store, [{ v: await variantId(store, p.id), q: 1 }], { phone: '9830000055' })), full = await deliver(o.number)
    await expect(askReturn(store, { token: o.token, items: [{ i: full.items[0]!.id, q: 1 }], wants: 'refund', reason: 'Changed my mind' })).rejects.toThrow(/cannot be returned/)
    await db`update orders set delivered_at = now() - interval '30 days' where id = ${o.id}`
    await expect(askReturn(store, { token: o.token, items: [{ i: full.items[0]!.id, q: 1 }], wants: 'refund', reason: 'Late' })).rejects.toThrow(/7 days/)
  })
})

describe('back in stock', () => {
  it('tells people in the order they asked, a few per piece', async () => {
    const p = await addProduct(store, outlet, { title: 'Wanted', stock: 0 }), v = await variantId(store, p.id)
    for (let i = 0; i < 7; i++) await tenant(store.id, (q) => askAlert(q, store.id, v, `98300001${60 + i}`))
    await tenant(store.id, (q) => askAlert(q, store.id, v, 'A@B.com')); await expect(tenant(store.id, (q) => askAlert(q, store.id, v, 'nope'))).rejects.toThrow(/mobile number or an email/)
    expect((await tenant(store.id, (q) => wanted(q, store.id)))[0]).toMatchObject({ variant_id: v, n: 8 }); expect(await takeAlerts(store.id, v)).toBeNull()
    await tenant(store.id, (q) => countStock(q, store.id, outlet, [{ v, qty: 1 }], 'test'))
    expect((await db`select count(*)::int as n from jobs where dedupe = ${`back:${store.id}:${v}`} and done_at is null`)[0]!.n).toBe(1)
    expect((await takeAlerts(store.id, v))!.contacts.length).toBe(3)
    await db`update inventory set qty = 10 where store_id = ${store.id} and variant_id = ${v}`; const rest = (await takeAlerts(store.id, v))!.contacts; expect(rest.length).toBe(5); expect(rest).toContain('a@b.com')
  })
})

describe('buying stock', () => {
  it('orders, receives in two parts, updates cost, and moves pieces between shops', async () => {
    const p = await addProduct(store, outlet, { title: 'Bought', stock: 0 }), v = await variantId(store, p.id), [two] = await db`insert into outlets (store_id, handle, name, pincode) values (${store.id}, 'second', 'Second shop', '700001') returning id`
    const po = await tenant(store.id, async (q) => { const s = await saveSupplier(q, store.id, { name: 'Surat Mills', phone: '9830000071' }, null); return savePurchase(q, store.id, { supplierId: s.id, outletId: outlet, items: [{ v, qty: 10, cost: 42000 }] }, null, 'test') })
    expect(po.total).toBe(420000)
    expect(await tenant(store.id, (q) => receivePurchase(q, store.id, po.id, { [v]: 6 }, 'test'))).toMatchObject({ pieces: 6, done: false }); expect(await tenant(store.id, (q) => receivePurchase(q, store.id, po.id, { [v]: 4 }, 'test'))).toMatchObject({ done: true })
    await expect(tenant(store.id, (q) => receivePurchase(q, store.id, po.id, { [v]: 4 }, 'test'))).rejects.toThrow(/already closed/)
    expect(await stockOf(store, v)).toBe(10); expect((await db`select cost from variants where id = ${v}`)[0]!.cost).toBe(42000)
    await tenant(store.id, (q) => transferStock(q, store.id, { from: outlet, to: two!.id, items: [{ v, qty: 4 }] }, 'test'))
    expect((await db`select qty from inventory where store_id = ${store.id} and variant_id = ${v} order by outlet_id`).map((r) => r.qty)).toEqual([6, 4])
    await expect(tenant(store.id, (q) => transferStock(q, store.id, { from: outlet, to: two!.id, items: [{ v, qty: 40 }] }, 'test'))).rejects.toThrow(/has only 6/)
    expect(purchaseText((await tenant(store.id, (q) => fullPurchase(q, store.id, po.id)))!, 'Shop')).toContain('10 × Bought')
  })
  it('works out what runs out next, counting what is already ordered', async () => {
    const p = await addProduct(store, outlet, { title: 'Fast seller', stock: 40 }), v = await variantId(store, p.id)
    await counterSale(store, { outletId: outlet, items: [{ v, q: 30 }], paidBy: 'cash', staff: 'test' })
    const f = (await tenant(store.id, (q) => forecast(q, store.id, { cover: 30, lead: 7 }))).find((x) => x.variant_id === v)!
    expect([f.sold, f.have, f.days, f.order]).toEqual([30, 10, 10, 27])
  })
  it('finds a piece by its barcode or code', async () => {
    const p = await tenant(store.id, async (q) => (await import('#core/catalog.ts')).saveProduct(q, store.id, { title: 'Scanned', status: 'active', variants: [{ price: 100, sku: 'SC-1', barcode: '8901234567890', stock: { [outlet]: 1 } }] }, null, 'test')), v = await variantId(store, p.id)
    for (const s of ['8901234567890', 'SC-1', 'scann']) expect((await tenant(store.id, (q) => findVariants(q, store.id, s)))[0]!.id).toBe(v)
    expect(ownBarcode(42)).toMatch(/^2\d{12}$/); expect(code128('ABC-123')!.w).toBe(11 * 9 + 13 + 20); expect(code128('ক')).toBeNull()
  })
})

describe('messages for all of this', () => {
  it('runs every new job without an error, and sends nothing when nothing is connected', async () => {
    const h = handlers(), jobs = await db`select id, store_id, kind, payload, attempts, max_attempts from jobs where store_id = ${store.id} and done_at is null and kind in ('return.tell', 'stock.back', 'order.reward', 'credit.tell', 'gift.send', 'review.ask', 'notify') order by id`
    expect(new Set(jobs.map((j) => j.kind)).size).toBeGreaterThanOrEqual(6)
    for (const j of jobs) await h[j.kind]!(j as any)
  })
})
