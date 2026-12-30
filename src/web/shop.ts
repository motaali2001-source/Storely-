// What a shopper's browser may ask for. Every function gets the store from the address, never from the request body.
import 'server-only'
import { ownPhotos } from '#core/images.ts'
import { headers } from 'next/headers'
import { askAlert } from '#core/alerts.ts'
import { limit, makeOtp, useOtp } from '#core/auth.ts'
import { sourceOf, track, type Hit } from '#core/analytics.ts'
import { cardsByIds, search } from '#core/catalog.ts'
import { askNews, campaignOf, clicked, joinNews, leaveNews } from '#core/marketing.ts'
import { enqueue } from '#core/jobs.ts'
import { getConn } from '#core/connect.ts'
import { token, verify } from '#core/crypto.ts'
import { accountByEmail, accountByPhone, accountOrders } from '#core/customers.ts'
import { json, read, tenant, UserError, type Q } from '#core/db.ts'
import { phone as normPhone } from '#core/format.ts'
import { validPin } from '#core/geo.ts'
import { sendMail } from '#core/mail.ts'
import { buildCheckout, cancelOrder, cleanItems, event, orderGiftCard, placeOrder, type Checkout } from '#core/orders.ts'
import { askReturn, withdrawReturn } from '#core/returns.ts'
import { reviewsOf, writeReview } from '#core/reviews.ts'
import type { Address, Img, Order, Store } from '#core/types.ts'
import { redeemGiftCard, refCode } from '#core/wallet.ts'
import { sendCode } from '#core/whatsapp.ts'
import { kick, passBy } from './action.ts'
import { drop, purgeProducts, soon, tag } from './cache.ts'
import type { PublicStore } from './data.ts'
import { begin } from './pay.ts'
import { ip, signInAs, signOut, whoIs } from './session.ts'

const tidy = (s: unknown, n = 200) => String(s ?? '').trim().slice(0, n)
const okToken = (t: unknown): t is string => typeof t === 'string' && /^[\w-]{20,40}$/.test(t)
const summary = (c: Checkout) => ({
  lines: c.priced.lines.map((l) => ({ v: l.variantId, q: l.qty, handle: l.handle, title: l.title, variant: l.variant, image: l.image, price: l.price, mrp: l.mrp, max: l.max === Infinity ? null : l.max, ok: l.ok, total: l.gross })),
  items: c.priced.items, subtotal: c.priced.subtotal, savings: c.priced.savings, discount: c.priced.discount, coupon: c.priced.coupon, couponTitle: c.priced.couponTitle, couponError: c.priced.couponError, freeShipping: c.priced.freeShipping, nudge: c.priced.nudge,
  shipping: c.priced.shipping, codFee: c.priced.codFee, tax: c.priced.tax, total: c.priced.total, balance: c.balance, credit: c.credit, due: c.due, problem: c.priced.lines.length ? c.problem : null, hint: c.hint, freeAbove: c.freeAbove,
  quotes: c.quotes.map(({ outletId: _o, promiseAt: _p, shops: _s, ...q }) => q), zone: c.quote?.zoneId ?? null, tryAtDoor: c.quote?.tryAtDoor ?? false, methods: c.methods,
})
export type CheckoutView = ReturnType<typeof summary>
const mine = async (s: PublicStore) => (await whoIs('customer', s.id))?.subject_id ?? null
/** Only photos this server stored for this shop. */
const photos = (s: PublicStore, x: unknown): Img[] => ownPhotos(s.id, x)
async function sayYes(q: Q, storeId: number, id: number) { const [c] = await q`update customers set news_ok = true, news_at = now() where store_id = ${storeId} and id = ${id} and not news_ok returning id`; if (c) await enqueue(q, storeId, 'automation.one', { kind: 'welcome', customerId: id }, { dedupe: `auto:${storeId}:welcome:${id}` }) }
const placeOf = (p: any) => (p && validPin(p.pincode) ? { pincode: String(p.pincode), lat: Number.isFinite(p.lat) ? Number(p.lat) : null, lng: Number.isFinite(p.lng) ? Number(p.lng) : null } : null)

export const shop: Record<string, (s: PublicStore, b: any) => Promise<unknown>> = {
  /** Prices the bag and saves it, so it can be picked up later on another phone. */
  async bag(s, b) {
    const items = cleanItems(b.items), coupon = tidy(b.coupon, 40)
    return tenant(s.id, async (q) => {
      const c = await buildCheckout(q, s as unknown as Store, { items, coupon })
      let t = okToken(b.token) ? b.token : null
      if (t) { const [r] = await q`update carts set lines = ${json(items)}, value = ${c.priced.subtotal}, coupon = ${coupon || null}, updated_at = now() where store_id = ${s.id} and token = ${t} and stage <> 'ordered' returning token`; if (!r) t = null }
      if (!t && items.length) { t = token(18); await q`insert into carts (store_id, token, lines, value, coupon) values (${s.id}, ${t}, ${json(items)}, ${c.priced.subtotal}, ${coupon || null})` }
      return { token: t ?? '', summary: summary(c) }
    })
  },
  async restore(s, b) {
    if (!okToken(b.token) || !verify(`cart:${s.id}:${b.token}`, b.sig)) throw new UserError('This link is not valid.')
    const [[c]] = await read(s.id, (q) => [q`select lines, coupon from carts where store_id = ${s.id} and token = ${b.token} and stage <> 'ordered'`])
    return c ? { items: cleanItems(c.lines), coupon: c.coupon } : {}
  },
  /** The live bill on the checkout page. */
  async quote(s, b) {
    const items = cleanItems(b.items), ph = normPhone(b.phone), me = await mine(s)
    return tenant(s.id, async (q) => {
      const c = await buildCheckout(q, s as unknown as Store, { items, coupon: tidy(b.coupon, 40), place: placeOf(b.place), zoneId: Number(b.zone) || null, payment: tidy(b.payment, 20), phone: ph, customerId: me, useCredit: !!b.credit })
      if (okToken(b.token) && ph && items.length) await q`update carts set stage = 'checkout', name = ${tidy(b.name, 80) || null}, phone = ${ph}, email = ${tidy(b.email, 120) || null}, whatsapp_ok = ${!!b.remind}, value = ${c.priced.subtotal}, updated_at = now() where store_id = ${s.id} and token = ${b.token} and stage <> 'ordered'`
      return summary(c)
    })
  },
  async pin(s, b) {
    const pin = tidy(b.pincode, 6)
    if (!validPin(pin)) throw new UserError('Enter a 6-digit PIN code.')
    const c = await tenant(s.id, (q) => buildCheckout(q, s as unknown as Store, { items: cleanItems([{ v: b.v, q: 1 }]), place: { pincode: pin } }))
    if (!c.quotes.length) throw new UserError(c.priced.lines.length && c.problem ? c.problem : `We do not deliver to ${pin} yet.`)
    return { hint: c.hint, quotes: c.quotes.map((x) => ({ name: x.name, eta: x.eta, fee: x.fee, freeAbove: x.freeAbove, mode: x.mode, tryAtDoor: x.tryAtDoor })) }
  },
  async order(s, b) {
    await limit(`order:${s.id}:${await ip()}`, 15, 600)
    if (s.status !== 'active') throw new UserError('This shop is not taking orders right now.')
    const a: Address = { line1: tidy(b.address?.line1), line2: tidy(b.address?.line2), landmark: tidy(b.address?.landmark, 120), city: tidy(b.address?.city, 60), state: tidy(b.address?.state, 60), pincode: tidy(b.address?.pincode, 6) }, p = placeOf({ ...b.place, pincode: a.pincode })
    const h = await headers()
    const r = await placeOrder(s as unknown as Store, { items: cleanItems(b.items), cartToken: tidy(b.token, 40), name: tidy(b.name, 80), phone: tidy(b.phone, 20), email: tidy(b.email, 120) || null, address: a, lat: p?.lat, lng: p?.lng, zoneId: Number(b.zone) || null, coupon: tidy(b.coupon, 40), payment: tidy(b.payment, 20), note: tidy(b.note, 500), whatsappOk: true, source: sourceOf(tidy(b.source?.ref, 300), tidy(b.source?.utm, 60), h.get('host') ?? ''), expectedTotal: Number.isInteger(b.total) ? b.total : null, customerId: await mine(s), useCredit: !!b.credit, campaignId: campaignOf(s.id, tidy(b.cp, 60)) })
    if (b.news && !r.existing && r.order.customer_id) await tenant(s.id, (q) => sayYes(q, s.id, r.order.customer_id!))
    purgeProducts(s.id, r.productIds); kick()
    return { next: r.online || r.order.payment_method === 'upi' ? `/pay/${r.order.token}` : `/o/${r.order.token}?new=1` }
  },
  async find(s, b) {
    await limit(`find:${s.id}:${await ip()}`, 12, 600)
    const n = Number(tidy(b.number, 12).replace(/\D/g, '')), ph = normPhone(b.phone)
    const [[o]] = await read(s.id, (q) => [q`select token from orders where store_id = ${s.id} and number = ${n || 0} and phone = ${ph ?? ''}`])
    if (!o) throw new UserError('We could not find that order. Check the number and the mobile you ordered with.')
    return { token: o.token }
  },
  async cancel(s, b) {
    const [[o]] = await read(s.id, (q) => [q`select id, status from orders where store_id = ${s.id} and token = ${tidy(b.token, 40)}`])
    if (!o) throw new UserError('Order not found.')
    if (!['pending', 'new'].includes(o.status)) throw new UserError('The shop has started on this order, so it cannot be cancelled here. Call or message them.')
    const r = await cancelOrder(s.id, { id: o.id }, 'Cancelled by the customer.', 'customer'); purgeProducts(s.id, r.productIds); kick()
    return { ok: true }
  },
  async sendback(s, b) {
    await limit(`sendback:${s.id}:${await ip()}`, 8, 3600)
    const wants = ['refund', 'credit', 'exchange'].includes(b.wants) ? b.wants : 'refund'
    await askReturn(s as unknown as Store, { token: tidy(b.token, 40), wants, reason: tidy(b.reason, 120), note: tidy(b.note, 600), images: photos(s, b.images), items: (Array.isArray(b.items) ? b.items : []).slice(0, 60).map((x: any) => ({ i: Number(x?.i) || 0, q: Number(x?.q) || 0, to: Number(x?.to) || null })) }); kick()
    return { ok: true }
  },
  async keep(s, b) { await withdrawReturn(s.id, tidy(b.token, 40), Number(b.id) || 0); return { ok: true } },
  async review(s, b) {
    await limit(`review:${s.id}:${await ip()}`, 20, 3600)
    const r = await writeReview(s as unknown as Store, { token: tidy(b.token, 40), productId: Number(b.product) || 0, stars: Number(b.stars) || 0, body: tidy(b.body, 2000), images: photos(s, b.images), name: tidy(b.name, 40) })
    // She will look for it at once, so the page without it must not come up again.
    if (r.review.status === 'shown') drop(tag.product(s.id, r.review.product_id)); soon(tag.catalog(s.id)); kick()
    return { shown: r.review.status === 'shown', earned: r.earned }
  },
  async alert(s, b) {
    await limit(`alert:${s.id}:${await ip()}`, 20, 3600)
    await tenant(s.id, (q) => askAlert(q, s.id, Number(b.v) || 0, tidy(b.contact, 120)))
    return { ok: true }
  },
  /** What this phone may know about the person signed in on it. */
  async me(s) {
    const id = await mine(s)
    if (!id) return { me: null }
    const [[c]] = await read(s.id, (q) => [q`select name, email, phone, credit, saved, addresses -> 0 as address from customers where store_id = ${s.id} and id = ${id}`])
    return { me: c ?? null }
  },
  /** Saved products follow the person to their other phone once they sign in. */
  async save(s, b) {
    const id = await mine(s), ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((x: number) => Number.isSafeInteger(x) && x > 0))].slice(0, 200) as number[]
    if (!id) return { saved: ids }
    return tenant(s.id, async (q) => ({ saved: (await q`update customers set saved = ${b.merge ? q`(select coalesce(array_agg(x order by n), '{}') from (select x, min(n) as n from unnest(${ids}::bigint[] || saved) with ordinality t (x, n) group by x order by 2 limit 200) y)` : q`${ids}::bigint[]`} where store_id = ${s.id} and id = ${id} returning saved`)[0]?.saved ?? ids }))
  },
  async redeem(s, b) {
    const id = await mine(s)
    if (!id) throw new UserError('Sign in first, so the money goes to your account.')
    // Eight tries an hour against a 60-bit code: guessing one would take longer than the universe has existed.
    await limit(`gift:${s.id}:${id}`, 8, 3600); await limit(`gift:${s.id}:${await ip()}`, 20, 3600)
    return redeemGiftCard(s.id, id, tidy(b.code, 40))
  },
  async giftorder(s, b) {
    await limit(`order:${s.id}:${await ip()}`, 15, 600)
    if (s.status !== 'active') throw new UserError('This shop is not taking orders right now.')
    const to = tidy(b.to, 120), o = await orderGiftCard(s as unknown as Store, { amount: Math.round(Number(b.amount) || 0), name: tidy(b.name, 80), phone: tidy(b.phone, 20), email: tidy(b.email, 120) || null, toName: tidy(b.toName, 80), toEmail: to.includes('@') ? to : null, toPhone: to.includes('@') ? null : to, message: tidy(b.message, 400), payment: tidy(b.payment, 20), customerId: await mine(s) })
    kick()
    return { next: `/pay/${o.token}` }
  },
  /** "News and offers": the shop's own list. The first email asks for a yes, so nobody can be signed up by someone else. */
  async join(s, b) { await limit(`join:${s.id}:${await ip()}`, 8, 3600); await askNews(s as unknown as Store, tidy(b.email, 120)); kick(); return { ok: true } },
  async news(s, b) {
    const ok = b.e ? await joinNews(s.id, tidy(b.e, 120).toLowerCase(), tidy(b.s, 80)) : await leaveNews(s.id, Number(b.c) || 0, tidy(b.s, 80), !!b.on)
    if (!ok) throw new UserError('This link is not valid any more.')
    kick(); return { ok: true }
  },
  /** Someone arrived from a campaign. */
  async campaign(s, b) { return { ok: !!(await clicked(s.id, tidy(b.cp, 60))) } },
  async profile(s, b) {
    const id = await mine(s), born = /^\d{4}-\d\d-\d\d$/.test(b.born) && new Date(b.born) < new Date() && b.born > '1900' ? String(b.born) : null
    if (!id) throw new UserError('Sign in first.')
    await tenant(s.id, async (q) => { const [was] = await q`select news_ok from customers where store_id = ${s.id} and id = ${id}`; await q`update customers set name = coalesce(${tidy(b.name, 80) || null}, name), born = ${born}, news_ok = ${!!b.news}, news_at = case when news_ok = ${!!b.news} then news_at else now() end where store_id = ${s.id} and id = ${id}`; if (b.news && !was?.news_ok) await enqueue(q, s.id, 'automation.one', { kind: 'welcome', customerId: id }, { dedupe: `auto:${s.id}:welcome:${id}` }) })
    kick(); return { ok: true }
  },
  async leave(s) { await signOut('customer', s.id); return { ok: true } },
  /** Opens the payment page of the brand's gateway. */
  async pay(s, b) {
    await limit(`pay:${s.id}:${await ip()}`, 20, 600)
    const [[o]] = await read(s.id, (q) => [q<Order[]>`select * from orders where store_id = ${s.id} and token = ${tidy(b.token, 40)}`])
    if (!o || o.status !== 'pending') throw new UserError('This order is not waiting for a payment.')
    try { const { view, redirect } = await begin(s.id, o, b.path ? `/s/${s.slug}` : ''); return { view, redirect } } catch (e) { console.error('[pay]', e); throw new UserError('We could not open the payment page. Try again, or choose pay on delivery.') }
  },
  /** Direct UPI has no gateway to confirm it, so the shop checks its own account. */
  async claim(s, b) {
    await tenant(s.id, async (q) => {
      const [o] = await q`select id, name from orders where store_id = ${s.id} and token = ${tidy(b.token, 40)} and payment_method = 'upi' and payment_status = 'unpaid'`
      if (!o) throw new UserError('This order is not waiting for a UPI payment.')
      await event(q, s.id, o.id, 'attention', `Says they paid by UPI${b.ref ? `, reference ${tidy(b.ref, 40)}` : ''}. Check your account, then mark the order paid.`, o.name)
    })
    return { ok: true }
  },
  async hit(s, b) {
    const kind = ['view', 'product', 'cart', 'checkout', 'search'].includes(b.kind) ? (b.kind as Hit['kind']) : 'view'
    await track(s.id, { kind, path: tidy(b.path, 120).replace(/^\/s\/[^/]+/, '').replace(/^\/(o|pay)\/.*/, '/$1') || '/', sid: tidy(b.sid, 16) || 'x', first: !!b.first, source: sourceOf(tidy(b.ref, 300), tidy(b.utm, 60), (await headers()).get('host') ?? ''), device: b.phone ? 'phone' : 'computer', productId: Number(b.productId) || undefined, term: tidy(b.term, 60), found: Math.min(1e6, Number(b.found) || 0) }); passBy()
    return { ok: true }
  },
  async code(s, b) {
    const mail = tidy(b.to, 120).toLowerCase(), ph = mail.includes('@') ? null : normPhone(mail)
    if (ph && s.whatsapp) {
      const code = await makeOtp('customer', ph, s.id, await ip()), wa = await tenant(s.id, (q) => getConn(q, s.id, 'whatsapp', 'meta')), r = wa && (await sendCode(wa, ph, code))
      if (!r?.ok) throw new UserError('WhatsApp did not take the message. Use your email instead.', 'to')
      return { ok: true }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) throw new UserError(s.whatsapp ? 'Enter your email address or 10-digit mobile number.' : 'Check your email address.', 'to')
    const code = await makeOtp('customer', mail, s.id, await ip())
    // The same answer for everyone, so nobody can use this to find out who shops where.
    await sendMail({ to: mail, from: s.name, subject: `${code} is your ${s.name} sign-in code`, text: `Your sign-in code is ${code}.\n\nIt works for 10 minutes. If you did not ask for it, ignore this email.` })
    return { ok: true }
  },
  async signin(s, b) {
    const mail = tidy(b.to, 120).toLowerCase(), ph = mail.includes('@') ? null : normPhone(mail)
    await useOtp('customer', ph ?? mail, s.id, tidy(b.code, 8))
    await signInAs('customer', ph ? await accountByPhone(s.id, ph, await mine(s)) : await accountByEmail(s.id, mail), s.id)
    return { ok: true }
  },
}
export async function suggest(s: PublicStore, raw: string) {
  const q0 = tidy(raw, 60)
  const r = await tenant(s.id, (q) => search(q, s.id, q0, 6)), w = q0.toLowerCase()
  return { cards: r.cards, total: r.total, fuzzy: r.fuzzy, collections: s.collections.filter((c) => c.handle !== 'all' && c.title.toLowerCase().includes(w)).slice(0, 3).map(({ handle, title }) => ({ handle, title })) }
}
/** Everything on the account page: orders, store credit with its history, and the code to share with friends. */
export async function account(s: PublicStore) {
  const id = await mine(s)
  if (!id) return null
  return tenant(s.id, async (q) => {
    const [c] = await q<{ name: string | null; email: string | null; phone: string | null; credit: number; news_ok: boolean; born: string | null }[]>`select name, email, phone, credit, news_ok, born::text as born from customers where store_id = ${s.id} and id = ${id}`
    if (!c) return null
    const r = s.settings.rewards, orders = await accountOrders(q, s.id, id), moves = await q<{ id: number; amount: number; kind: string; note: string; created_at: Date }[]>`select id, amount, kind, note, created_at from credit_moves where store_id = ${s.id} and customer_id = ${id} order by id desc limit 20`
    // A friend's code is a thank-you between customers, so it starts with the first order.
    const code = r.on && r.give > 0 && orders.some((o) => !['pending', 'cancelled'].includes(o.status)) ? await refCode(q, s.id, id) : null
    return { ...c, orders: [...orders], moves: [...moves], code }
  })
}
const idList = (raw: string | null) => (raw ?? '').split(',').map(Number).filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, 60)
/** Answers that are the same for every shopper, so they can be cached close to them. */
export const open: Record<string, (s: PublicStore, p: URLSearchParams) => Promise<unknown>> = {
  suggest: (s, p) => suggest(s, p.get('q') ?? ''),
  cards: async (s, p) => { const ids = idList(p.get('ids')); return { cards: ids.length ? [...(await read(s.id, (q) => [cardsByIds(q, s.id, ids)]))[0]] : [] } },
  reviews: async (s, p) => ({ list: [...(await read(s.id, (q) => [reviewsOf(q, s.id, Number(p.get('p')) || 0, { limit: 10, before: Number(p.get('before')) || undefined, stars: Number(p.get('stars')) || undefined, photos: p.get('photos') === '1' })]))[0]].map(({ order_id, ...r }) => ({ ...r, bought: order_id != null })) }),
}
