// The order engine. Every change happens inside one tenant transaction that locks the order first,
// so a double tap, a webhook and a staff member can all act at once without corrupting anything.
import { isUnique, json, tenant, UserError, type Q } from './db.ts'
import { digits, sha256, token } from './crypto.ts'
import { moveStock } from './catalog.ts'
import { guest, member } from './customers.ts'
import { quotes, route, type Place, type Quote, type StockRow } from './delivery.ts'
import { money, phone as normPhone } from './format.ts'
import { stateFromPin, validPin } from './geo.ts'
import { enqueue } from './jobs.ts'
import { discountError, nudge, price, type Line, type Priced } from './pricing.ts'
import { audit } from './stores.ts'
import { friendOffer, giveCredit, makeGiftCard, wakeGiftCards } from './wallet.ts'
import { dueOf, ORDER_STATUS, type Address, type Discount, type Fulfilment, type FulfilmentStatus, type Img, type Order, type OrderItem, type OrderStatus, type Outlet, type Store, type Zone } from './types.ts'

export type CartItem = { v: number; q: number }
export const cleanItems = (x: unknown): CartItem[] => {
  const m = new Map<number, number>()
  for (const i of Array.isArray(x) ? x.slice(0, 60) : []) { const v = Number(i?.v), n = Math.floor(Number(i?.q)); if (Number.isSafeInteger(v) && v > 0 && n > 0) m.set(v, Math.min(99, (m.get(v) ?? 0) + n)) }
  return [...m].map(([v, q]) => ({ v, q }))
}

/** `counter`: a piece somebody holds in their hand can be sold, also when it is still a draft on the website. */
export async function cartLines(q: Q, store: Store, items: CartItem[], counter = false): Promise<Line[]> {
  if (!items.length) return []
  const rows = await q`select v.id, v.product_id, v.title as variant, v.sku, v.price, v.mrp, v.cost, v.weight_g, v.track, v.backorder, p.handle, p.title, p.hsn, p.tax_bps, p.outlet_id,
      coalesce(p.images -> v.image ->> 'src', p.images -> 0 ->> 'src') as image,
      coalesce((select sum(greatest(i.qty, 0)) from inventory i join outlets o on o.store_id = i.store_id and o.id = i.outlet_id and o.active
        where i.store_id = v.store_id and i.variant_id = v.id and (p.outlet_id is null and o.kind = 'own' or o.id = p.outlet_id)), 0)::int as qty
    from variants v join products p on p.store_id = v.store_id and p.id = v.product_id and ${counter ? q`p.status <> 'archived'` : q`p.status = 'active'`}
    where v.store_id = ${store.id} and v.id = any(${items.map((i) => i.v)}::bigint[])`
  const by = new Map(rows.map((r) => [r.id as number, r]))
  return items.flatMap((i) => {
    const r = by.get(i.v)
    if (!r) return []
    const max = !r.track || r.backorder ? Infinity : r.qty
    return [{ variantId: r.id, productId: r.product_id, outletId: r.outlet_id, handle: r.handle, title: r.title, variant: r.variant === 'Default' ? '' : r.variant, sku: r.sku, hsn: r.hsn, image: r.image,
      price: r.price, mrp: r.mrp, cost: r.cost, qty: i.q, weight: r.weight_g, taxBps: r.tax_bps ?? store.settings.taxBps, max, ok: i.q <= max } satisfies Line]
  })
}

export type PayMethod = { code: string; label: string; note: string; fee: number; online: boolean }
export async function payMethods(q: Q, storeId: number): Promise<(PayMethod & { max: number })[]> {
  const rows = await q`select provider, settings, secrets is not null as has_keys from integrations where store_id = ${storeId} and kind = 'payment' and enabled`
  const by = new Map(rows.map((r) => [r.provider as string, r]))
  const out: (PayMethod & { max: number })[] = []
  for (const [code, label, note] of [['razorpay', 'UPI, cards, netbanking', 'Pay securely with Razorpay'], ['cashfree', 'UPI, cards, netbanking', 'Pay securely with Cashfree'], ['payu', 'Cards, UPI, EMI', 'Pay securely with PayU'], ['stripe', 'International cards', 'Pay securely with Stripe']] as const)
    if (by.get(code)?.has_keys) out.push({ code, label: by.get(code)!.settings.label || label, note, fee: 0, online: true, max: 0 })
  const upi = by.get('upi'), cod = by.get('cod')
  if (upi?.settings.upiId) out.push({ code: 'upi', label: upi.settings.label || 'UPI to our shop', note: 'Scan a QR code or open your UPI app', fee: 0, online: false, max: 0 })
  if (cod) out.push({ code: 'cod', label: cod.settings.label || 'Pay on delivery', note: 'Cash or UPI when it arrives', fee: Number(cod.settings.fee) || 0, online: false, max: Number(cod.settings.max) || 0 })
  return out
}

const loadZones = (q: Q, storeId: number) => q<Zone[]>`select * from zones where store_id = ${storeId} and active order by position, id`
export const loadOutlets = (q: Q, storeId: number) => q<Outlet[]>`select * from outlets where store_id = ${storeId} and active order by position, id`

export type CheckoutInput = { items: CartItem[]; place?: Place | null; zoneId?: number | null; coupon?: string | null; payment?: string | null; phone?: string | null
  customerId?: number | null; useCredit?: boolean          // the signed-in customer, and whether to spend their store credit
  creditUpTo?: number                                      // an exchange may only spend what the old item was worth
  counter?: boolean                                        // sold over the counter
  plain?: boolean                                          // no automatic offers: an exchange keeps the price already agreed
  extraOff?: number; shippingIs?: number | null            // set by staff who write an order for someone
}
export type Checkout = { priced: Priced; quotes: Quote[]; quote: Quote | null; methods: PayMethod[]; discount: Discount | null; problem: string | null; hint: string | null; freeAbove: number | null
  balance: number; credit: number; due: number             // store credit they have, the part this order uses, and what is left to pay
  referrerId: number | null
}
const CREDIT: PayMethod = { code: 'credit', label: 'Store credit', note: 'Nothing more to pay', fee: 0, online: false }

/** The full bill for a cart. The checkout page, the final order and the cart drawer all use this one function. */
export async function buildCheckout(q: Q, store: Store, i: CheckoutInput, lock = false): Promise<Checkout> {
  const [lines, zones, outlets, methods] = [await cartLines(q, store, i.items, i.counter), await loadZones(q, store.id), await loadOutlets(q, store.id), await payMethods(q, store.id)]
  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0)
  const code = i.coupon?.trim(), ph = normPhone(i.phone)
  let discount: Discount | null = null, couponError: string | null = null, referrerId: number | null = null, more: string | null = null
  // Offers on a collection need to know which of these products are in it.
  const scoped = async (ds: Discount[]) => {
    const ids = [...new Set(ds.flatMap((d) => d.collections))]
    if (!ids.length || !lines.length) return
    const by = new Map((await q`select product_id, array_agg(collection_id) as c from collection_products where store_id = ${store.id} and product_id = any(${lines.map((l) => l.productId)}::bigint[]) and collection_id = any(${ids}::bigint[]) group by 1`).map((r) => [r.product_id as number, (r.c as unknown[]).map(Number)]))
    for (const l of lines) l.collections = by.get(l.productId) ?? []
  }
  if (code) {
    [discount = null] = await q<Discount[]>`select * from discounts where store_id = ${store.id} and code = ${code.toUpperCase()} ${lock ? q`for update` : q``}` as unknown as [Discount?]
    if (!discount) { const f = await friendOffer(q, store, code.toUpperCase(), ph, i.customerId); if (f) { discount = f.discount; referrerId = f.referrerId } }
    if (discount) await scoped([discount]); else couponError = 'We could not find that code.'
  } else if (!i.plain) {
    const autos = await q<Discount[]>`select * from discounts where store_id = ${store.id} and automatic and active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()) and (usage_limit is null or used < usage_limit) and not first_order and per_customer is null`
    await scoped(autos)
    const best = autos.map((d) => ({ d, off: discountError(d, lines, null) ? 0 : price(lines, { discount: d, taxIncluded: true }).discount || (d.kind === 'free_shipping' ? 1 : 0) })).sort((a, b) => b.off - a.off)[0]
    if (best?.off) discount = best.d
    more = autos.map((d) => nudge(d, lines)).find(Boolean) ?? null
  }
  let buyer = null
  if (discount && ph && (discount.first_order || discount.per_customer != null)) {
    const [b] = await q`select count(*) filter (where status not in ('cancelled', 'pending'))::int as before, count(*) filter (where status <> 'cancelled' and coupon = ${discount.code})::int as uses from orders where store_id = ${store.id} and phone = ${ph}`
    buyer = { ordersBefore: b!.before, usesOfCode: b!.uses }
  }
  const here = i.place && validPin(i.place.pincode) ? i.place : null
  const stock = here && lines.length ? await q<StockRow[]>`select variant_id, outlet_id, qty from inventory where store_id = ${store.id} and variant_id = any(${lines.map((l) => l.variantId)}::bigint[])` : []
  const all = here ? quotes(zones, outlets, here, store.timezone, new Date(), { lines, stock }) : []
  // Same-day reaches this address, but not with everything in this bag.
  const missed = !!here && !!lines.length && !all.some((x) => x.mode === 'local') && quotes(zones, outlets, here, store.timezone).some((x) => x.mode === 'local')
  const net = subtotal
  const ok = all.filter((x) => net >= x.minOrder)
  const quote = ok.find((x) => x.zoneId === i.zoneId) ?? ok[0] ?? null
  let usable: PayMethod[] = methods.filter((m) => (m.code !== 'cod' || (quote?.cod !== false && (!m.max || net <= m.max)))), wary = false
  if (ph && here && store.settings.cod.strikes > 0 && usable.some((m) => m.code === 'cod') && usable.length > 1) {
    const [s] = await q`select count(*)::int as n from orders where store_id = ${store.id} and phone = ${ph} and payment_method = 'cod' and status = 'returned'`
    if (s!.n >= store.settings.cod.strikes) { usable = usable.filter((m) => m.code !== 'cod'); wary = true }
  }
  const method = usable.find((m) => m.code === i.payment)
  const bill = (codFee: number) => price(lines, { discount, couponError, shipping: i.shippingIs ?? quote?.fee ?? 0, freeAbove: i.shippingIs != null ? null : (quote?.freeAbove ?? null), codFee, taxIncluded: store.settings.taxIncluded, buyer, extraOff: i.extraOff, nudge: more })
  const [cust] = i.customerId ? await q`select credit from customers where store_id = ${store.id} and id = ${i.customerId} ${lock ? q`for update` : q``}` : []
  const balance = Math.min(i.creditUpTo ?? Infinity, (cust?.credit as number | undefined) ?? 0)
  let priced = bill(0)
  const covered = !!i.useCredit && priced.total > 0 && balance >= priced.total
  if (covered) usable = [CREDIT]; else if (method?.code === 'cod' && method.fee) priced = bill(method.fee)
  const credit = i.useCredit ? Math.min(balance, priced.total) : 0
  let problem: string | null = null
  const bad = lines.find((l) => !l.ok)
  if (!lines.length) problem = 'Your bag is empty.'
  else if (bad) problem = bad.max > 0 ? `Only ${bad.max} of "${bad.title}" left. Lower the quantity to continue.` : `"${bad.title}"${bad.variant ? ` (${bad.variant})` : ''} just sold out. Remove it to continue.`
  else if (here && !all.length) problem = missed ? `The shops near ${here.pincode} do not have ${lines.length > 1 ? 'all of these' : 'this'} right now.` : `We do not deliver to ${here.pincode} yet.`
  else if (all.length && !ok.length) problem = `The minimum order for this address is ${money(Math.min(...all.map((x) => x.minOrder)))}.`
  const free = zones.map((z) => z.free_above).filter((x) => x != null) as number[]
  return { priced, quotes: all, quote, methods: usable, discount: priced.coupon ? discount : null, problem, balance, credit, due: priced.total - credit, referrerId: priced.coupon ? referrerId : null, hint: wary ? 'Pay on delivery is off for this number, because earlier parcels came back unpaid.' : missed && all.length ? `Same-day is off for this bag: the shops near you do not have ${lines.length > 1 ? 'every item' : 'it'} right now.` : null, freeAbove: quote ? quote.freeAbove : free.length ? Math.max(...free) : null }
}

/** One line in the story of an order. "attention" also rings the bell of everyone who handles orders. */
export const event = (q: Q, storeId: number, orderId: number, kind: string, message: string, actor = 'system') => (kind !== 'attention'
  ? q`insert into order_events (store_id, order_id, kind, message, actor) values (${storeId}, ${orderId}, ${kind}, ${message}, ${actor})`
  : q`with e as (insert into order_events (store_id, order_id, kind, message, actor) values (${storeId}, ${orderId}, ${kind}, ${message}, ${actor})), n as (insert into notices (store_id, kind, title, body, href, perm) select ${storeId}, 'attention', 'Order #' || number || ' needs a look', left(${message}::text, 400), '/orders/' || number, 'orders' from orders where store_id = ${storeId} and id = ${orderId} returning id)
      insert into jobs (store_id, kind, payload) select ${storeId}, 'notice.push', jsonb_build_object('id', id) from n`)
const tell = (q: Q, storeId: number, orderId: number, ev: string) => enqueue(q, storeId, 'notify', { orderId, event: ev }, { dedupe: `notify:${orderId}:${ev}` })

export type PlaceInput = CheckoutInput & {
  cartToken: string; name: string; phone: string; email?: string | null; address: Address; lat?: number | null; lng?: number | null
  payment: string; note?: string; whatsappOk?: boolean; source?: string | null; campaignId?: number | null; expectedTotal?: number | null
  staff?: string | null                                   // set when someone in the shop writes the order down
}
export type Placed = { order: Order; online: boolean; productIds: number[]; existing: boolean }

export async function placeOrder(store: Store, i: PlaceInput): Promise<Placed> {
  const name = i.name.trim().replace(/\s+/g, ' ').slice(0, 80), ph = normPhone(i.phone), pin = i.address.pincode ?? ''
  if (name.length < 2) throw new UserError('Enter your name.', 'name')
  if (!ph) throw new UserError('Enter a 10-digit mobile number.', 'phone')
  if (i.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(i.email)) throw new UserError('Check your email address.', 'email')
  if (!validPin(pin)) throw new UserError('Enter a 6-digit PIN code.', 'pincode')
  if ((i.address.line1 ?? '').trim().length < 5) throw new UserError('Enter your house number and street.', 'line1')
  if (!i.address.city?.trim()) throw new UserError('Enter your town or city.', 'city')
  return tenant(store.id, (q) => place(q, store, { ...i, name, phone: ph }))
}
/** An order someone in the shop writes down for a caller. Same checks and prices as the website, plus the staff member's own discount and delivery charge. */
export async function staffOrder(store: Store, i: Omit<PlaceInput, 'cartToken'> & { staff: string }): Promise<Placed> {
  const cartToken = token(18)
  await tenant(store.id, (q) => q`insert into carts (store_id, token, lines) values (${store.id}, ${cartToken}, ${json(i.items)})`)
  return placeOrder(store, { ...i, cartToken })
}
/** The part inside the transaction. An exchange uses it too, so the return and the new order are saved together. */
export async function place(q: Q, store: Store, i: PlaceInput): Promise<Placed> {
    const { name, phone: ph } = i, pin = i.address.pincode ?? '', address: Address = { ...i.address, state: i.address.state || stateFromPin(pin) }, place: Place = { pincode: pin, lat: i.lat, lng: i.lng }
    // One cart makes one order. A second tap waits here, then gets the order the first tap made.
    const [cart] = await q`select stage, order_id from carts where store_id = ${store.id} and token = ${i.cartToken} for update`
    if (!cart) throw new UserError('Your bag has expired. Add your items again.')
    if (cart.stage === 'ordered' && cart.order_id) {
      const [order] = await q<Order[]>`select * from orders where store_id = ${store.id} and id = ${cart.order_id}`
      if (order) return { order, online: order.status === 'pending', productIds: [], existing: true }
    }
    const c = await buildCheckout(q, store, { ...i, place, phone: ph }, true)
    if (c.problem) throw new UserError(c.problem)
    // A code that no longer applies stops the order, unless the shopper already saw and accepted the price without it.
    if (i.coupon?.trim() && c.priced.couponError && i.expectedTotal !== c.due) throw new UserError(c.priced.couponError, 'coupon')
    if (!c.quote) throw new UserError(`We do not deliver to ${pin} yet.`, 'pincode')
    const method = c.credit > 0 && c.due === 0 ? CREDIT : c.methods.find((m) => m.code === i.payment)
    if (!method) throw new UserError(c.hint && i.payment === 'cod' ? c.hint : 'Pick a way to pay.', 'payment')
    if (i.expectedTotal != null && i.expectedTotal !== c.due) throw new UserError(`The total changed to ${money(c.due)}. Check your order and confirm again.`)

    const lines = c.priced.lines
    const outlets = await loadOutlets(q, store.id)
    const stock = await q<StockRow[]>`select variant_id, outlet_id, qty from inventory where store_id = ${store.id} and variant_id = any(${lines.map((l) => l.variantId)}::bigint[]) order by variant_id, outlet_id for update`
    const shops = c.quote.shops, parcels = route(lines, shops ? outlets.filter((o) => shops.includes(o.id)) : outlets, stock, place, c.quote.outletId)
    if ('short' in parcels) throw new UserError(shops ? `"${parcels.short.title}" was just taken at the shop near you. Check the delivery options again.` : `"${parcels.short.title}" just sold out. Remove it to continue.`)

    const who = { phone: ph, name, email: i.email, whatsappOk: i.whatsappOk ?? true, address }, custId = (i.customerId && (await member(q, store.id, i.customerId, who))) || (await guest(q, store.id, who))
    const [{ n: number }] = await q`update stores set next_order_no = next_order_no + 1 where id = ${store.id} returning next_order_no - 1 as n` as unknown as [{ n: number }]
    const online = method.online, p = c.priced, paidUp = method === CREDIT, risk = method.code === 'cod' ? await codRisk(q, store.id, { phone: ph, due: c.due, line1: address.line1 ?? '' }) : { risk: 0, flags: [] }
    const [order] = await q<Order[]>`insert into orders ${q({
      store_id: store.id, number, token: token(18), customer_id: custId, name, phone: ph, email: i.email?.toLowerCase() || null, address: json(address), pincode: pin, lat: i.lat ?? null, lng: i.lng ?? null,
      status: online ? 'pending' : 'new', payment_method: method.code, mode: c.quote.mode, zone_name: c.quote.name, eta: c.quote.eta, promise_at: c.quote.promiseAt, try_at_door: c.quote.tryAtDoor && !online,
      subtotal: p.subtotal, discount: p.discount, shipping: p.shipping, cod_fee: p.codFee, tax: p.tax, fee_bps: p.feeBps, total: p.total, coupon: p.coupon, note: (i.note ?? '').slice(0, 500), source: i.source?.slice(0, 60) || null, whatsapp_ok: i.whatsappOk ?? true,
      credit: c.credit, referrer_id: c.referrerId, staff: i.staff ?? null, campaign_id: i.campaignId ?? null, risk: risk.risk, flags: risk.flags, payment_status: paidUp ? 'paid' : 'unpaid', paid_at: paidUp ? new Date() : null,
      // A payment link sent by the shop stays open for two days; a shopper at the checkout gets 45 minutes.
      expires_at: online ? new Date(Date.now() + (i.staff ? 48 * 60 : 45) * 60000) : null,
    } as any)} returning *`
    const oid = order!.id
    if (c.credit) await spendCredit(q, store.id, order!)

    const moves = parcels.flatMap((x) => x.lines.map((l) => ({ variantId: l.line.variantId, outletId: x.outletId, delta: -l.qty, title: l.line.title }))).sort((a, b) => a.variantId - b.variantId || a.outletId - b.outletId)
    for (const m of moves) if (!(await moveStock(q, store.id, m, 'order', `#${number}`, 'shopper'))) throw new UserError(`"${m.title}" just sold out. Remove it to continue.`)

    for (const parcel of parcels) {
      const from = outlets.find((x) => x.id === parcel.outletId)!
      const [f] = await q`insert into fulfilments (store_id, order_id, outlet_id, status, otp, partner, commission_bps) values (${store.id}, ${oid}, ${parcel.outletId}, ${online ? 'waiting' : 'new'}, ${c.quote.mode === 'courier' ? null : digits(4)}, ${from.kind === 'partner'}, ${from.commission_bps}) returning id`
      for (const { line: l, qty } of parcel.lines) {
        const src = lines.find((x) => x.variantId === l.variantId)!, share = (v: number) => (qty === src.qty ? v : Math.round((v * qty) / src.qty))
        await q`insert into order_items ${q({ store_id: store.id, order_id: oid, fulfilment_id: f!.id, outlet_id: parcel.outletId, product_id: l.productId, variant_id: l.variantId, title: l.title, variant: l.variant, sku: l.sku, image: l.image, hsn: l.hsn, price: l.price, mrp: l.mrp, cost: l.cost ?? null, qty, discount: share(src.discount), tax_bps: l.taxBps, tax: share(src.tax), total: share(src.total) } as any)}`
      }
    }
    if (c.discount?.id) await q`update discounts set used = used + 1 where store_id = ${store.id} and id = ${c.discount.id}`
    await q`update carts set stage = 'ordered', order_id = ${oid}, updated_at = now() where store_id = ${store.id} and token = ${i.cartToken}`
    await event(q, store.id, oid, 'placed', `Order placed${i.staff ? ` by ${i.staff}` : ''}. ${method.label}, ${money(c.due || p.total)}${c.credit && c.due ? `, and ${money(c.credit)} from store credit` : ''}.`, i.staff ?? name)
    if (risk.risk >= RISKY) await event(q, store.id, oid, 'attention', `Check before you send this: ${risk.flags.map((f) => RISK[f.split(':')[0]!]?.replace('#', f.split(':')[1] ?? '')).filter(Boolean).join(', ')}.`)
    if (online) await enqueue(q, store.id, 'order.expire', { orderId: oid }, { at: new Date(order!.expires_at!.getTime() + 60000), dedupe: `expire:${oid}` })
    else await confirmed(q, store.id, order!)
    return { order: order!, online, productIds: [...new Set(lines.map((l) => l.productId))], existing: false }
}

/** Store credit is taken when the order is made, so the same rupee cannot pay for two orders. */
async function spendCredit(q: Q, storeId: number, o: Order) {
  await giveCredit(q, storeId, { customerId: o.customer_id!, amount: -o.credit, kind: 'order', orderId: o.id, note: `Order #${o.number}`, actor: 'customer' })
  await q`insert into payments (store_id, order_id, gateway, amount, status) values (${storeId}, ${o.id}, 'credit', ${o.credit}, 'paid')`
}

// ───────────── Pay-on-delivery orders worth a call before sending ─────────────
export const RISKY = 50
export const RISK: Record<string, string> = { first: 'first order from this number', high: 'high value', refused: '# earlier parcels came back', many: '# orders from this number today', address: 'the address looks incomplete' }
async function codRisk(q: Q, storeId: number, o: { phone: string; due: number; line1: string }) {
  const [r] = await q`select count(*) filter (where status <> 'cancelled')::int as before, count(*) filter (where status = 'returned')::int as back, count(*) filter (where created_at > now() - interval '1 day' and status <> 'cancelled')::int as today from (select status, created_at from orders where store_id = ${storeId} and phone = ${o.phone} order by id desc limit 50) x`, isFirst = !r!.before
  const flags = [isFirst && 'first', o.due >= 500_000 && 'high', r!.back > 0 && `refused:${r!.back}`, r!.today >= 3 && `many:${r!.today + 1}`, !/\d/.test(o.line1) && o.line1.length < 12 && 'address'].filter((x): x is string => !!x)
  return { risk: Math.min(100, (isFirst ? 20 : 0) + (o.due >= 500_000 ? 30 : 0) + r!.back * 40 + (r!.today >= 3 ? 40 : 0) + (flags.includes('address') ? 20 : 0)), flags }
}

// ───────────── Sold over the counter, and orders with nothing to deliver ─────────────
export type CounterInput = { outletId: number; items: CartItem[]; coupon?: string | null; extraOff?: number; name?: string; phone?: string | null; paidBy: 'cash' | 'upi' | 'card'; ref?: string | null; staff: string; useCredit?: boolean; note?: string
  key?: string                                             // made by the till for each bill, so pressing twice or a lost answer never makes two
  expectedTotal?: number | null                            // what the till showed
}
/** A sale in the shop: paid, handed over and out of stock in one step. */
export async function counterSale(store: Store, i: CounterInput): Promise<{ order: Order; productIds: number[]; again?: boolean }> {
  if (i.phone && !normPhone(i.phone)) throw new UserError('Enter a 10-digit mobile number, or leave it empty.', 'phone')
  const tok = i.key ? sha256(`${store.id}:till:${i.key}`).toString('base64url').slice(0, 24) : token(18), before = (q: Q) => q<Order[]>`select * from orders where store_id = ${store.id} and token = ${tok}`
  try { return await tenant(store.id, (q) => sell(q, store, i, tok)) } catch (e) { if (!i.key || !isUnique(e)) throw e; const [order] = await tenant(store.id, before); if (!order) throw e; return { order, productIds: [], again: true } }
}
async function sell(q: Q, store: Store, i: CounterInput, tok: string): Promise<{ order: Order; productIds: number[]; again?: boolean }> {
    const [old] = i.key ? await q<Order[]>`select * from orders where store_id = ${store.id} and token = ${tok}` : []
    if (old) return { order: old, productIds: [], again: true }
    const ph = normPhone(i.phone) ?? null, [shop] = await q<Outlet[]>`select * from outlets where store_id = ${store.id} and id = ${i.outletId}`
    if (!shop) throw new UserError('Shop not found.')
    const known = ph ? { id: await guest(q, store.id, { phone: ph, name: i.name?.trim() || null }) } : null, typed = (i.name ?? '').trim().slice(0, 80), name = typed || (known && ((await q`select name from customers where store_id = ${store.id} and id = ${known.id}`)[0]?.name as string)) || 'Walk-in customer'
    const c = await buildCheckout(q, store, { items: i.items, coupon: i.coupon, phone: ph, extraOff: i.extraOff, customerId: known?.id, useCredit: !!i.useCredit && !!known, counter: true }, true), p = c.priced
    if (!p.lines.length) throw new UserError('Add something to the bill first.')
    if (i.coupon?.trim() && p.couponError) throw new UserError(p.couponError, 'coupon')
    if (i.expectedTotal != null && i.expectedTotal !== p.total) throw new UserError(`The price changed to ${money(p.total)}. Look at the bill again.`, 'total')
    const [{ n: number }] = await q`update stores set next_order_no = next_order_no + 1 where id = ${store.id} returning next_order_no - 1 as n` as unknown as [{ n: number }], now = new Date()
    const [order] = await q<Order[]>`insert into orders ${q({ store_id: store.id, number, token: tok, customer_id: known?.id ?? null, name, phone: ph ?? '', address: json(shop.address), pincode: shop.pincode, status: 'delivered', payment_method: c.due === 0 && c.credit ? 'credit' : i.paidBy, payment_status: 'paid', mode: 'counter', zone_name: shop.name, eta: '', subtotal: p.subtotal, discount: p.discount, shipping: 0, cod_fee: 0, tax: p.tax, fee_bps: p.feeBps, total: p.total, credit: c.credit, referrer_id: c.referrerId, coupon: p.coupon, note: (i.note ?? '').slice(0, 500), source: 'counter', whatsapp_ok: !!ph, staff: i.staff, paid_at: now, delivered_at: now } as any)} returning *`
    const oid = order!.id, [f] = await q`insert into fulfilments (store_id, order_id, outlet_id, status, partner, commission_bps, cash, delivered_at) values (${store.id}, ${oid}, ${shop.id}, 'delivered', ${shop.kind === 'partner'}, ${shop.commission_bps}, ${shop.kind === 'partner' ? c.due : null}, now()) returning id`
    for (const l of [...p.lines].sort((a, b) => a.variantId - b.variantId)) {
      const m = { variantId: l.variantId, outletId: shop.id, delta: -l.qty }
      if (!(await moveStock(q, store.id, m, 'counter', `#${number}`, i.staff))) {
        // The piece is in the customer's hand, so the count was wrong, not the sale. Correct the count first and keep a note of it.
        const [h] = await q`select qty from inventory where store_id = ${store.id} and variant_id = ${l.variantId} and outlet_id = ${shop.id}`
        await moveStock(q, store.id, { ...m, delta: l.qty - (h?.qty ?? 0) }, 'count', `Sold at the counter, more than the count said`, i.staff); await moveStock(q, store.id, m, 'counter', `#${number}`, i.staff)
      }
      await q`insert into order_items ${q({ store_id: store.id, order_id: oid, fulfilment_id: f!.id, outlet_id: shop.id, product_id: l.productId, variant_id: l.variantId, title: l.title, variant: l.variant, sku: l.sku, image: l.image, hsn: l.hsn, price: l.price, mrp: l.mrp, cost: l.cost ?? null, qty: l.qty, discount: l.discount, tax_bps: l.taxBps, tax: l.tax, total: l.total } as any)}`
    }
    if (c.credit) await spendCredit(q, store.id, order!)
    if (c.due) await q`insert into payments (store_id, order_id, gateway, amount, status, gateway_payment_id) values (${store.id}, ${oid}, ${i.paidBy}, ${c.due}, 'paid', ${i.ref?.slice(0, 60) || null})`
    if (c.discount?.id) await q`update discounts set used = used + 1 where store_id = ${store.id} and id = ${c.discount.id}`
    await event(q, store.id, oid, 'placed', `Sold at ${shop.name}. ${money(p.total)}, ${({ cash: 'cash', upi: 'UPI', card: 'card' } as const)[i.paidBy]}.`, i.staff)
    if (known) await q`update customers set orders_n = orders_n + 1, spent = spent + ${p.total}, last_order_at = now() where store_id = ${store.id} and id = ${known.id}`
    await q`select bump(${store.id}, 'order', 'counter', 1, ${p.total})`
    if (ph) await tell(q, store.id, oid, 'receipt')
    await afterDelivery(q, store.id, oid)
    return { order: order!, productIds: [...new Set(p.lines.map((l) => l.productId))] }
}

export type GiftOrder = { amount: number; name: string; phone: string; email?: string | null; toName: string; toEmail?: string | null; toPhone?: string | null; message?: string; payment: string; source?: string | null; customerId?: number | null }
/** A gift card bought online. The card is made and sent the moment the payment arrives. */
export async function orderGiftCard(store: Store, i: GiftOrder): Promise<Order> {
  const name = i.name.trim().slice(0, 80), ph = normPhone(i.phone), mail = i.toEmail?.trim().toLowerCase() || null, to = normPhone(i.toPhone)
  if (!store.settings.gifts.on) throw new UserError('This shop does not sell gift cards.')
  if (!Number.isInteger(i.amount) || i.amount < 10000 || i.amount > 5_000_000) throw new UserError('Choose an amount from ₹100 to ₹50,000.', 'amount')
  if (name.length < 2) throw new UserError('Enter your name.', 'name'); if (!ph) throw new UserError('Enter a 10-digit mobile number.', 'phone')
  if (!mail && !to) throw new UserError('Enter their email or mobile number, so we can send the card.', 'to')
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) throw new UserError('Check their email address.', 'to')
  return tenant(store.id, async (q) => {
    const method = (await payMethods(q, store.id)).find((m) => m.code === i.payment && m.online)
    if (!method) throw new UserError('Gift cards need an online payment.', 'payment')
    const custId = (i.customerId && (await member(q, store.id, i.customerId, { phone: ph, name }))) || (await guest(q, store.id, { phone: ph, name, email: i.email }))
    const [{ n: number }] = await q`update stores set next_order_no = next_order_no + 1 where id = ${store.id} returning next_order_no - 1 as n` as unknown as [{ n: number }]
    // GST is due when the card is spent on goods, not when it is bought, so the card itself carries none.
    const [order] = await q<Order[]>`insert into orders ${q({ store_id: store.id, number, token: token(18), customer_id: custId, name, phone: ph, email: i.email?.toLowerCase() || null, status: 'pending', payment_method: method.code, mode: 'digital', zone_name: 'Gift card', eta: 'Sent as soon as you pay', subtotal: i.amount, total: i.amount, source: i.source?.slice(0, 60) || null, expires_at: new Date(Date.now() + 45 * 60000) } as any)} returning *`
    await q`insert into order_items ${q({ store_id: store.id, order_id: order!.id, title: 'Gift card', variant: i.toName.trim() ? `For ${i.toName.trim().slice(0, 60)}` : '', price: i.amount, qty: 1, total: i.amount } as any)}`
    await makeGiftCard(q, store.id, { amount: i.amount, toName: i.toName.trim(), toEmail: mail, toPhone: to, fromName: name, message: i.message, orderId: order!.id, actor: 'customer', waiting: true })
    await event(q, store.id, order!.id, 'placed', `Gift card for ${money(i.amount)} ordered.`, name)
    await enqueue(q, store.id, 'order.expire', { orderId: order!.id }, { at: new Date(Date.now() + 46 * 60000), dedupe: `expire:${order!.id}` })
    return order!
  })
}
/** What follows a delivery: a question about how they like it, and thanks in store credit once the return window has closed. */
export const afterDelivery = (q: Q, storeId: number, orderId: number) => q`insert into jobs (store_id, kind, payload, run_at, dedupe)
  select s.id, k.kind, jsonb_build_object('orderId', ${orderId}::bigint), now() + make_interval(days => k.days), k.kind || ':' || ${orderId}::bigint from stores s
    cross join lateral (values ('order.reward', greatest(0, coalesce((s.settings ->> 'returnDays')::int, 7)), coalesce((s.settings -> 'rewards' ->> 'on')::boolean, false)),
      ('review.ask', coalesce((s.settings -> 'reviews' ->> 'ask')::int, 4), coalesce((s.settings -> 'reviews' ->> 'on')::boolean, true) and coalesce((s.settings -> 'reviews' ->> 'ask')::int, 4) > 0)) k (kind, days, wanted)
    where s.id = ${storeId} and k.wanted on conflict do nothing`

/** Runs once per order, when it becomes real: placed with COD/UPI, or paid online. */
async function confirmed(q: Q, storeId: number, o: Order) {
  if (o.mode === 'digital') {
    // A gift card is money held for later. It counts as a sale when it is spent, so it must not count twice.
    await q`update orders set status = 'delivered', delivered_at = now() where store_id = ${storeId} and id = ${o.id}`
    await wakeGiftCards(q, storeId, o.id)
  } else {
    await q`update customers set orders_n = orders_n + 1, spent = spent + ${o.total}, last_order_at = now() where store_id = ${storeId} and id = ${o.customer_id}`
    await q`select bump(${storeId}, 'order', ${o.source ?? 'direct'}, 1, ${o.total})`
    await tell(q, storeId, o.id, 'placed')
  }
  await tell(q, storeId, o.id, 'merchant_new')
}

const lockOrder = async (q: Q, storeId: number, by: { id?: number; number?: number }) => {
  const [o] = await q<Order[]>`select * from orders where store_id = ${storeId} and ${by.id ? q`id = ${by.id}` : q`number = ${by.number!}`} for update`
  if (!o) throw new UserError('Order not found.')
  return o
}

/** Safe to call twice: the browser's return and the gateway's webhook usually both arrive. */
export async function markPaid(storeId: number, orderId: number, p: { gateway: string; gatewayOrderId?: string | null; paymentId?: string | null; amount?: number | null; actor?: string }) {
  return tenant(storeId, async (q) => {
    const o = await lockOrder(q, storeId, { id: orderId })
    if (o.payment_status !== 'unpaid') return { order: o, changed: false }
    const due = dueOf(o)
    if (p.amount != null && p.amount < due) {
      await event(q, storeId, o.id, 'payment', `Received ${money(p.amount)} but ${money(due)} was due. Not marked as paid.`)
      return { order: o, changed: false }
    }
    const [hit] = p.gatewayOrderId ? await q`update payments set status = 'paid', gateway_payment_id = ${p.paymentId ?? null}, error = null, updated_at = now() where store_id = ${storeId} and gateway = ${p.gateway} and gateway_order_id = ${p.gatewayOrderId} returning id` : []
    if (!hit) await q`insert into payments (store_id, order_id, gateway, amount, status, gateway_order_id, gateway_payment_id) values (${storeId}, ${o.id}, ${p.gateway}, ${p.amount ?? due}, 'paid', ${p.gatewayOrderId ?? null}, ${p.paymentId ?? null})`
    let status: OrderStatus = o.status
    if (o.status === 'pending') status = 'new'
    else if (o.status === 'cancelled') status = (await rebook(q, storeId, o)) ? 'new' : 'cancelled'
    const [order] = await q<Order[]>`update orders set payment_status = 'paid', paid_at = now(), status = ${status}, expires_at = null, cancelled_at = ${status === 'cancelled' ? o.cancelled_at : null}, updated_at = now() where store_id = ${storeId} and id = ${o.id} returning *`
    await event(q, storeId, o.id, 'payment', `${money(p.amount ?? due)} received${p.gateway === 'cod' ? ' on delivery' : ` by ${p.gateway === 'upi' ? 'UPI' : p.gateway}`}${p.paymentId ? ` (ref ${p.paymentId})` : ''}.`, p.actor ?? 'system')
    if (status === 'new' && o.status !== 'new') {
      await q`update fulfilments set status = 'new', updated_at = now() where store_id = ${storeId} and order_id = ${o.id} and status in ('waiting', 'cancelled')`
      await confirmed(q, storeId, order!)
    }
    if (status === 'cancelled') await event(q, storeId, o.id, 'attention', 'Paid after the order had expired and an item is out of stock now. Refund the customer or arrange the item.')
    return { order: order!, changed: true }
  })
}
async function rebook(q: Q, storeId: number, o: Order) {
  // The store credit went back when the order expired. It has to be there again for the order to return.
  if (o.credit) {
    const [c] = await q`select credit from customers where store_id = ${storeId} and id = ${o.customer_id} for update`
    if ((c?.credit ?? 0) < o.credit) return false
  }
  const items = await q<OrderItem[]>`select * from order_items where store_id = ${storeId} and order_id = ${o.id} order by variant_id, outlet_id`
  const taken: OrderItem[] = []
  for (const it of items) {
    if (it.variant_id && (await moveStock(q, storeId, { variantId: it.variant_id, outletId: it.outlet_id!, delta: -it.qty }, 'order', `#${o.number}`, 'system'))) { taken.push(it); continue }
    for (const t of taken) await moveStock(q, storeId, { variantId: t.variant_id!, outletId: t.outlet_id!, delta: t.qty }, 'undo', `#${o.number}`, 'system')
    return false
  }
  if (o.credit) { await spendCredit(q, storeId, o); await q`update orders set refunded = greatest(0, refunded - ${o.credit}) where store_id = ${storeId} and id = ${o.id}` }
  return true
}

export async function markPaymentFailed(storeId: number, orderId: number, gateway: string, gatewayOrderId: string | null, why: string) {
  await tenant(storeId, async (q) => {
    if (gatewayOrderId) await q`update payments set status = 'failed', error = ${why.slice(0, 300)}, updated_at = now() where store_id = ${storeId} and gateway = ${gateway} and gateway_order_id = ${gatewayOrderId} and status = 'created'`
    await event(q, storeId, orderId, 'payment', `Payment did not go through: ${why.slice(0, 200)}`)
  })
}

async function restock(q: Q, storeId: number, o: Order, items: { variant_id: number | null; outlet_id: number | null; qty: number }[], reason: string, actor: string) {
  for (const it of [...items].sort((a, b) => (a.variant_id ?? 0) - (b.variant_id ?? 0) || (a.outlet_id ?? 0) - (b.outlet_id ?? 0)))
    if (it.variant_id && it.outlet_id && it.qty > 0) await moveStock(q, storeId, { variantId: it.variant_id, outletId: it.outlet_id, delta: it.qty }, reason, `#${o.number}`, actor)
}

export async function cancelOrder(storeId: number, by: { id?: number; number?: number }, reason: string, actor: string, onlyIfPending = false) {
  return tenant(storeId, async (q) => {
    const o = await lockOrder(q, storeId, by)
    if (o.status === 'cancelled') return { order: o, productIds: [] as number[] }
    if (onlyIfPending && (o.status !== 'pending' || (o.expires_at && o.expires_at > new Date()))) return { order: o, productIds: [] as number[] }
    if (['delivered', 'returned'].includes(o.status)) throw new UserError('A delivered order cannot be cancelled. Refund it instead.')
    const items = await q<OrderItem[]>`select i.* from order_items i join fulfilments f on f.store_id = i.store_id and f.id = i.fulfilment_id where i.store_id = ${storeId} and i.order_id = ${o.id} and f.status <> 'cancelled'`
    await restock(q, storeId, o, items, 'cancel', actor)
    await q`update fulfilments set status = 'cancelled', updated_at = now() where store_id = ${storeId} and order_id = ${o.id}`
    if (o.status !== 'pending') await q`update customers set orders_n = greatest(orders_n - 1, 0), spent = greatest(spent - ${o.total - o.refunded}, 0) where store_id = ${storeId} and id = ${o.customer_id}`
    if (o.coupon) await q`update discounts set used = greatest(used - 1, 0) where store_id = ${storeId} and code = ${o.coupon}`
    if (o.mode === 'digital') await q`update gift_cards set status = 'void' where store_id = ${storeId} and order_id = ${o.id} and status = 'waiting'`
    // Store credit is ours to give back at once. Money paid through a gateway is refunded separately, by a person.
    const back = Math.min(o.credit, o.total - o.refunded)
    if (back > 0) {
      await giveCredit(q, storeId, { customerId: o.customer_id!, amount: back, kind: 'undo', orderId: o.id, note: `Order #${o.number} cancelled`, actor })
      await q`insert into payments (store_id, order_id, gateway, kind, amount, status) values (${storeId}, ${o.id}, 'credit', 'refund', ${back}, 'done')`
    }
    const gone = o.refunded + Math.max(0, back)
    const [order] = await q<Order[]>`update orders set status = 'cancelled', cancelled_at = now(), expires_at = null, refunded = ${gone}, payment_status = ${o.payment_status === 'unpaid' ? 'unpaid' : gone >= o.total ? 'refunded' : gone > 0 ? 'part_refunded' : o.payment_status}, updated_at = now() where store_id = ${storeId} and id = ${o.id} returning *`
    await event(q, storeId, o.id, 'status', `Order cancelled. ${reason}${back > 0 ? ` ${money(back)} went back to their store credit.` : ''}`.trim(), actor)
    if (o.status !== 'pending') await tell(q, storeId, o.id, 'cancelled')
    if (o.payment_status === 'paid' && o.total > gone) await event(q, storeId, o.id, 'attention', `This order was paid. Refund ${money(o.total - gone)} to the customer.`)
    return { order: order!, productIds: items.map((x) => x.product_id!).filter(Boolean) }
  })
}

// ───────────── Packing and delivery ─────────────
const NEXT: Record<FulfilmentStatus, FulfilmentStatus[]> = {
  waiting: [], new: ['accepted', 'packed', 'picked', 'delivered'], accepted: ['packed', 'picked', 'delivered'], packed: ['picked', 'delivered', 'accepted'], picked: ['delivered', 'failed', 'returned'],
  failed: ['picked', 'returned', 'delivered'], delivered: ['returned'], returned: [], cancelled: [],
}
export function orderStatusFrom(fs: FulfilmentStatus[]): OrderStatus {
  const live = fs.filter((s) => s !== 'cancelled')
  if (!live.length) return 'cancelled'
  if (live.every((s) => s === 'waiting')) return 'pending'
  if (live.every((s) => s === 'returned')) return 'returned'
  if (live.every((s) => s === 'delivered' || s === 'returned')) return 'delivered'
  if (live.some((s) => ['picked', 'delivered', 'failed'].includes(s))) return 'shipped'
  if (live.every((s) => s === 'packed')) return 'packed'
  return live.some((s) => ['accepted', 'packed'].includes(s)) ? 'confirmed' : 'new'
}
const SAY: Partial<Record<FulfilmentStatus, string>> = { accepted: 'accepted the order', packed: 'packed', picked: 'picked up and on the way', delivered: 'delivered', failed: 'could not be delivered', returned: 'returned to the shop' }

export type Advance = { riderId?: number | null; riderFee?: number; courier?: string | null; awb?: string | null; trackingUrl?: string | null; provider?: string | null; providerRef?: string | null; labelUrl?: string | null; note?: string; otp?: string | null; returned?: Record<string, number>; cash?: number | null; proof?: Img | null; skipOtp?: boolean }

/** Moves one parcel forward and lets the order's own status, payment and messages follow from it. */
export async function advance(storeId: number, fulfilmentId: number, to: FulfilmentStatus, actor: string, x: Advance = {}) {
  return tenant(storeId, async (q) => {
    const [ref] = await q`select order_id from fulfilments where store_id = ${storeId} and id = ${fulfilmentId}`
    if (!ref) throw new UserError('Parcel not found.')
    const o = await lockOrder(q, storeId, { id: ref.order_id })
    const [f] = await q<(Fulfilment & { outlet: string })[]>`select f.*, o.name as outlet from fulfilments f join outlets o on o.store_id = f.store_id and o.id = f.outlet_id where f.store_id = ${storeId} and f.id = ${fulfilmentId}`
    if (f!.status === to) return { order: o, fulfilment: f!, productIds: [] as number[], refundDue: 0 }
    if (!NEXT[f!.status].includes(to)) throw new UserError(`This parcel is ${f!.status}, so it cannot be marked ${to}.`)
    if (to === 'delivered' && f!.otp && !x.skipOtp && x.otp !== f!.otp) throw new UserError('That code does not match. Ask the customer for the 4-digit code on their order page.', 'otp')

    const stamp = { accepted: 'accepted_at', packed: 'packed_at', picked: 'picked_at', delivered: 'delivered_at' }[to as string]
    const patch: Record<string, unknown> = { status: to, updated_at: new Date(), ...(stamp ? { [stamp]: new Date() } : {}) }
    if (x.riderId !== undefined) patch.rider_id = x.riderId
    if (x.riderFee !== undefined) patch.rider_fee = x.riderFee
    for (const [k, c] of [['courier', 'courier'], ['awb', 'awb'], ['trackingUrl', 'tracking_url'], ['provider', 'provider'], ['providerRef', 'provider_ref'], ['labelUrl', 'label_url']] as const) if (x[k] !== undefined) patch[c] = x[k]
    const productIds: number[] = []
    let credit = 0

    if (to === 'delivered' && x.returned && Object.values(x.returned).some((n) => n > 0)) {
      const items = await q<OrderItem[]>`select * from order_items where store_id = ${storeId} and fulfilment_id = ${f!.id} order by variant_id`
      for (const it of items) {
        const n = Math.min(it.qty, Math.max(0, Math.floor(x.returned[String(it.id)] ?? 0)))
        if (!n) continue
        credit += Math.round((it.total * n) / it.qty)
        await q`update order_items set returned = ${n} where store_id = ${storeId} and id = ${it.id}`
        await restock(q, storeId, o, [{ ...it, qty: n }], 'door return', actor)
        if (it.product_id) productIds.push(it.product_id)
        await event(q, storeId, o.id, 'return', `Handed back at the door: ${n} × ${it.title}${it.variant ? ` (${it.variant})` : ''}.`, actor)
      }
      if (items.every((it) => (x.returned![String(it.id)] ?? 0) >= it.qty)) patch.status = 'returned'
    }
    if (to === 'returned') {
      const items = await q<OrderItem[]>`select * from order_items where store_id = ${storeId} and fulfilment_id = ${f!.id}`
      await restock(q, storeId, o, items.map((it) => ({ ...it, qty: it.qty - it.returned })), 'return', actor)
      await q`update order_items set returned = qty where store_id = ${storeId} and fulfilment_id = ${f!.id}`
      productIds.push(...items.map((it) => it.product_id!).filter(Boolean))
    }
    if (x.cash !== undefined && x.cash !== null) patch.cash = x.cash
    if (x.proof) patch.proof = json(x.proof)
    const [saved] = await q<Fulfilment[]>`update fulfilments set ${q(patch as any)} where store_id = ${storeId} and id = ${f!.id} returning *`
    const all = await q<{ status: FulfilmentStatus }[]>`select status from fulfilments where store_id = ${storeId} and order_id = ${o.id}`
    const status = orderStatusFrom(all.map((r) => r.status)), unpaid = o.payment_status === 'unpaid'
    const total = unpaid ? Math.max(0, o.total - credit) : o.total, extra = unpaid ? Math.max(0, o.credit - total) : 0, due = Math.max(0, total - o.credit)
    // They handed back so much that the store credit alone covers the rest: the difference goes back to them.
    if (extra) await giveCredit(q, storeId, { customerId: o.customer_id!, amount: extra, kind: 'undo', orderId: o.id, note: `Order #${o.number}, handed back at the door`, actor })
    const collected = status === 'delivered' && unpaid && o.payment_method === 'cod'
    const [order] = await q<Order[]>`update orders set status = ${status}, total = ${total}, credit = credit - ${extra}, updated_at = now(), delivered_at = ${status === 'delivered' ? (o.delivered_at ?? new Date()) : o.delivered_at},
      payment_status = ${collected ? 'paid' : o.payment_status}, paid_at = ${collected ? new Date() : o.paid_at} where store_id = ${storeId} and id = ${o.id} returning *`
    if (collected) {
      await q`insert into payments (store_id, order_id, gateway, amount, status) values (${storeId}, ${o.id}, 'cod', ${due}, 'paid')`
      await event(q, storeId, o.id, 'payment', `${money(due)} collected on delivery.`, actor)
      // Staff closed the delivery for a rider who did not use the app: the cash is still with that rider. A partner shop keeps what it takes at its own counter.
      if ((saved!.rider_id || (o.mode === 'pickup' && (f as any).partner)) && saved!.cash == null) await q`update fulfilments set cash = ${due} - coalesce((select sum(cash) from fulfilments where store_id = ${storeId} and order_id = ${o.id}), 0) where store_id = ${storeId} and id = ${f!.id}`
    }
    if (credit && unpaid) await q`update customers set spent = greatest(spent - ${credit}, 0) where store_id = ${storeId} and id = ${o.customer_id}`
    if (credit && !unpaid) await event(q, storeId, o.id, 'attention', `Refund ${money(credit)} for items handed back at the door.`)
    const via = to === 'picked' && (saved!.courier || saved!.awb) ? ` with ${saved!.courier ?? 'courier'}${saved!.awb ? `, tracking number ${saved!.awb}` : ''}` : ''
    await event(q, storeId, o.id, 'parcel', `${all.length > 1 || to === 'accepted' ? `${f!.outlet}: ` : ''}${SAY[to] ?? to}${via}.${x.note ? ` ${x.note}` : ''}`.replace(/^./, (c) => c.toUpperCase()), actor)
    if (status !== o.status || to === 'picked') { const ev = { shipped: 'shipped', delivered: 'delivered' }[status as string]; if (ev && (status !== o.status)) await tell(q, storeId, o.id, ev) }
    if (status === 'delivered' && o.status !== 'delivered') await afterDelivery(q, storeId, o.id)
    if (to === 'packed' && o.mode === 'local') await enqueue(q, storeId, 'rider.tell', { parcel: f!.id, rider: saved!.rider_id }, { dedupe: `rider:${storeId}:${f!.id}` })
    return { order: order!, fulfilment: saved!, productIds, refundDue: unpaid ? 0 : credit }
  })
}

export async function assignRider(storeId: number, fulfilmentId: number, riderId: number | null, actor: string) {
  return tenant(storeId, async (q) => {
    const [r] = riderId ? await q`select id, name, fee from riders where store_id = ${storeId} and id = ${riderId} and status = 'active'` : []
    if (riderId && !r) throw new UserError('That rider is not active.')
    // Two riders tapping "Take" together: the row lock lets exactly one through.
    const [f] = await q`update fulfilments set rider_id = ${riderId}, rider_fee = ${r?.fee ?? 0}, updated_at = now() where store_id = ${storeId} and id = ${fulfilmentId} and status in ('new', 'accepted', 'packed') ${actor.startsWith('rider:') ? q`and rider_id is null` : q``} returning order_id`
    if (!f) throw new UserError('Another rider has already taken this delivery.')
    await event(q, storeId, f.order_id, 'parcel', r ? `${r.name} will deliver this.` : 'Rider removed.', actor.replace(/^rider:/, ''))
    if (r && !actor.startsWith('rider:')) await enqueue(q, storeId, 'rider.tell', { parcel: fulfilmentId, rider: r.id })
  })
}

type Charge = { gateway: string; gateway_payment_id: string; gateway_order_id: string | null }
const setRefunded = async (q: Q, storeId: number, o: Order, refunded: number) => {
  await q`update orders set refunded = ${refunded}, payment_status = ${refunded >= o.total ? 'refunded' : refunded > 0 ? 'part_refunded' : 'paid'}, updated_at = now() where store_id = ${storeId} and id = ${o.id}`
  if (o.mode !== 'digital') await q`update customers set spent = greatest(spent - ${refunded - o.refunded}, 0) where store_id = ${storeId} and id = ${o.customer_id}`
}
/**
 * Three short steps: set the amount aside, ask the gateway with no database connection held, then save the answer.
 * Two refunds pressed together can never pay out more than came in. If the gateway does not answer, the refund stays
 * "pending" for the shop to check, because sending it again could pay the customer twice.
 */
export async function refund(storeId: number, number: number, amount: number, o: { reason: string; restock: boolean | Record<string, number>; actor: string; to?: 'source' | 'credit' }, send: (order: Order, charge: Charge | null, amount: number, key: string) => Promise<string | null>) {
  const kept = await tenant(storeId, async (q) => {
    const order = await lockOrder(q, storeId, { number })
    if (!['paid', 'part_refunded'].includes(order.payment_status)) throw new UserError('This order has not been paid, so there is nothing to refund.')
    if (order.mode === 'digital') {
      const cards = await q`update gift_cards set status = 'void' where store_id = ${storeId} and order_id = ${order.id} and status = 'active' returning id`
      if (!cards.length) throw new UserError('This gift card has already been used, so the money cannot go back.')
    }
    const left = order.total - order.refunded
    if (amount <= 0 || amount > left) throw new UserError(`You can refund up to ${money(left)}.`, 'amount')
    const [charge] = await q<Charge[]>`select gateway, gateway_payment_id, gateway_order_id from payments where store_id = ${storeId} and order_id = ${order.id} and kind = 'charge' and status = 'paid' and gateway_payment_id is not null and gateway <> 'credit' order by id desc limit 1`
    // What was paid with store credit can only go back as store credit; the rest goes back the way it came, unless the customer prefers credit.
    const [m] = await q`select coalesce(sum(case when kind = 'charge' then amount else -amount end), 0)::int as n from payments where store_id = ${storeId} and order_id = ${order.id} and gateway <> 'credit' and status in ('paid', 'pending', 'done')`
    const money$ = o.to === 'credit' ? 0 : Math.min(amount, Math.max(0, order.credit ? m!.n : amount)), credit = amount - money$
    if (credit) {
      if (!order.customer_id) throw new UserError('This sale has no customer on it, so there is nobody to give store credit to.')
      await giveCredit(q, storeId, { customerId: order.customer_id, amount: credit, kind: 'refund', orderId: order.id, note: `Order #${order.number}. ${o.reason}`.trim(), actor: o.actor })
      await q`insert into payments (store_id, order_id, gateway, kind, amount, status) values (${storeId}, ${order.id}, 'credit', 'refund', ${credit}, 'done')`
      await event(q, storeId, order.id, 'payment', `${money(credit)} given as store credit. ${o.reason}`.trim(), o.actor)
    }
    const [p] = money$ ? await q`insert into payments (store_id, order_id, gateway, kind, amount, status) values (${storeId}, ${order.id}, ${charge?.gateway ?? order.payment_method}, 'refund', ${money$}, 'pending') returning id` : []
    await setRefunded(q, storeId, order, order.refunded + amount)
    return { order, charge: charge ?? null, id: (p?.id ?? 0) as number, amount: money$ }
  })
  let ref: string | null = null, unsure: string | null = null
  try { if (kept.amount) ref = await send(kept.order, kept.charge, kept.amount, `r${storeId}-${kept.id}`) } catch (e: any) {
    if (!e.unsure) { await closeRefund(storeId, kept.id, false, o.actor, String(e.message)); throw e }
    unsure = String(e.message)
  }
  return tenant(storeId, async (q) => {
    const order = await lockOrder(q, storeId, { number }), productIds: number[] = []
    if (kept.id) await q`update payments set status = ${unsure ? 'pending' : 'done'}, gateway_payment_id = ${ref}, error = ${unsure}, updated_at = now() where store_id = ${storeId} and id = ${kept.id}`
    // Cancelling an order already put its items back, so a refund afterwards must not do it a second time.
    if (o.restock && order.status !== 'cancelled') {
      const items = await q<OrderItem[]>`select * from order_items where store_id = ${storeId} and order_id = ${order.id} and returned < qty order by id`
      const back = items.map((it) => ({ ...it, n: Math.min(it.qty - it.returned, o.restock === true ? it.qty : Math.max(0, Math.floor(Number((o.restock as Record<string, number>)[it.id]) || 0))) })).filter((it) => it.n > 0)
      await restock(q, storeId, order, back.map((it) => ({ ...it, qty: it.n })), 'refund', o.actor)
      for (const it of back) await q`update order_items set returned = returned + ${it.n} where store_id = ${storeId} and id = ${it.id}`
      if (back.length && o.restock !== true) await event(q, storeId, order.id, 'return', `Back in stock: ${back.map((it) => `${it.n} × ${it.title}${it.variant ? ` (${it.variant})` : ''}`).join(', ')}.`, o.actor)
      productIds.push(...back.map((x) => x.product_id!).filter(Boolean))
    }
    if (kept.amount) await event(q, storeId, order.id, unsure ? 'attention' : 'payment', unsure ? `Refund of ${money(kept.amount)}: ${unsure} Check it on their website, then confirm it here.` : `Refunded ${money(kept.amount)}${ref ? ` (ref ${ref})` : ''}. ${o.reason}`.trim(), o.actor)
    await audit(q, storeId, o.actor, 'refunded', 'order', order.number, { amount, reason: o.reason })
    return { productIds, unsure }
  })
}
/** Settles a refund the gateway refused, or one it never answered. If it did not go through, the amount can be refunded again. */
export async function closeRefund(storeId: number, paymentId: number, went: boolean, actor: string, why = '') {
  await tenant(storeId, async (q) => {
    const [ref] = await q`select order_id from payments where store_id = ${storeId} and id = ${paymentId}`
    const order = ref && (await lockOrder(q, storeId, { id: ref.order_id }))
    const [p] = await q`update payments set status = ${went ? 'done' : 'failed'}, error = ${why.slice(0, 300) || null}, updated_at = now() where store_id = ${storeId} and id = ${paymentId} and kind = 'refund' and status = 'pending' returning amount`
    if (!order || !p) throw new UserError('This refund is already settled.')
    if (!went) await setRefunded(q, storeId, order, Math.max(0, order.refunded - p.amount))
    await event(q, storeId, order.id, 'payment', went ? `Refund of ${money(p.amount)} confirmed.` : `Refund of ${money(p.amount)} did not go through${why ? `: ${why}` : '.'}`, actor)
  })
}

// ───────────── Reading one order ─────────────
export type FullOrder = Order & { items: OrderItem[]; parcels: (Fulfilment & { outlet: string; outlet_phone: string | null; outlet_address: Address; rider: string | null; rider_phone: string | null; rider_lat: number | null; rider_lng: number | null; rider_seen: Date | null })[]; events: { id: number; kind: string; message: string; actor: string; created_at: Date }[]; payments: { id: number; gateway: string; kind: string; amount: number; status: string; gateway_payment_id: string | null; error: string | null; created_at: Date }[] }
export async function fullOrder(q: Q, storeId: number, by: { number?: number; token?: string; id?: number }): Promise<FullOrder | null> {
  const [o] = await q<Order[]>`select * from orders where store_id = ${storeId} and ${by.token ? q`token = ${by.token}` : by.id ? q`id = ${by.id}` : q`number = ${by.number ?? 0}`}`
  if (!o) return null
  const [items, parcels, events, payments] = await Promise.all([
    q<OrderItem[]>`select * from order_items where store_id = ${storeId} and order_id = ${o.id} order by id`,
    q`select f.*, x.name as outlet, x.phone as outlet_phone, x.address as outlet_address, r.name as rider, r.phone as rider_phone, r.lat as rider_lat, r.lng as rider_lng, r.seen_at as rider_seen
      from fulfilments f join outlets x on x.store_id = f.store_id and x.id = f.outlet_id left join riders r on r.store_id = f.store_id and r.id = f.rider_id where f.store_id = ${storeId} and f.order_id = ${o.id} order by f.id`,
    q`select id, kind, message, actor, created_at from order_events where store_id = ${storeId} and order_id = ${o.id} order by id desc limit 100`,
    q`select id, gateway, kind, amount, status, gateway_payment_id, error, created_at from payments where store_id = ${storeId} and order_id = ${o.id} order by id desc`,
  ])
  return { ...o, items: [...items], parcels: [...parcels] as any, events: [...events] as any, payments: [...payments] as any }
}
export const statusLabel = (s: OrderStatus) => ORDER_STATUS[s].label
