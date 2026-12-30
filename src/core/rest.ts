// The API for other software: one table of what it can do. The router, the input checks and the OpenAPI file all come from this table,
// so the documentation can never say something else than the code.
import { z } from 'zod'
import { meter, type Perm } from './auth.ts'
import { saveProduct, setStock } from './catalog.ts'
import { sha256 } from './crypto.ts'
import { json, read, tenant, UserError, type Q } from './db.ts'
import { env } from './env.ts'
import { hasWords, productIds } from './find.ts'
import { phone as normPhone } from './format.ts'
import { saveHook, TOPICS, type Topic } from './hooks.ts'
import { bearer, whoseKey, type Caller } from './keys.ts'
import { advance, cancelOrder, event, fullOrder, staffOrder } from './orders.ts'
import { dashboard } from './analytics.ts'
import { saveOffer, switchOffer } from './offers.ts'
import { returnList, type ReturnStatus } from './returns.ts'
import { replyReview, reviewList } from './reviews.ts'
import { customerOut, loadProducts, offerOut, orderOut, returnOut, reviewOut, type CustomerRow } from './shapes.ts'
import { assertRoom, audit, primaryDomain, storeUrl } from './stores.ts'
import type { Discount, FulfilmentStatus, Product } from './types.ts'

type Ctx = Caller & { base: string; actor: string; touch: (t: { products?: number[]; store?: boolean }) => void }
type Route = { m: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; perm: Perm | null; tag: string; title: string; about?: string; query?: z.ZodObject; body?: z.ZodObject; run: (c: Ctx, a: { p: Record<string, string>; q: any; b: any }) => Promise<unknown> }
class Gone extends Error {}
const gone = (what: string): never => { throw new Gone(`There is no ${what} with this number.`) }

const n = z.number().int(), money = n.min(0).max(1e9), S = (max: number) => z.string().trim().max(max)
const page = { limit: z.coerce.number().int().min(1).max(100).optional().describe('How many, 50 if left out'), after: z.string().max(200).optional().describe('The "next" value of the page before') }
const cur = { out: (at: Date | string, id: number) => Buffer.from(`${typeof at === 'string' ? at : at.toISOString()}|${id}`).toString('base64url'), in: (s?: string) => { if (!s) return null; const [at, id] = Buffer.from(s, 'base64url').toString().split('|'); if (!at || !/^\d+$/.test(id ?? '') || Number.isNaN(Date.parse(at))) throw new UserError('"after" is not a value this API gave you.', 'after'); return { at, id: Number(id) } } }
const paged = <T,>(rows: { cur: string; id: number }[], limit: number, data: T[]) => ({ data: data.slice(0, limit), next: rows.length > limit ? cur.out(rows[limit - 1]!.cur, rows[limit - 1]!.id) : null })
const WHEN = z.iso.datetime({ offset: true }).optional()

const VARIANT = z.object({ id: n.optional().describe('Of an existing variant. Without it, a variant with the same options is updated, or a new one added.'), options: z.array(S(80)).max(3).optional().describe('One value for each option of the product, in order'), sku: S(80).nullish(), barcode: S(40).nullish(), price: money, mrp: money.nullish(), cost: money.nullish(), weight_g: n.min(0).max(1e6).optional(), tracks_stock: z.boolean().optional(), sells_when_empty: z.boolean().optional() })
const PRODUCT = { title: S(200).min(1), description: S(20_000).optional(), brand: S(120).nullish(), type: S(120).nullish(), status: z.enum(['active', 'draft', 'archived']).optional(), tags: z.array(S(60)).max(40).optional(), options: z.array(z.object({ name: S(40).min(1), values: z.array(S(80).min(1)).min(1).max(60) })).max(3).optional(), variants: z.array(VARIANT).min(1).max(150), attributes: z.record(S(60), S(300)).optional(), hsn: S(12).nullish(), gst_bps: n.min(-1).max(4000).nullish().describe('1800 is 18%. Null uses the store\'s own rate.'), search_title: S(120).nullish(), search_description: S(320).nullish(), image_urls: z.array(z.url()).max(12).optional().describe('Public https links. We copy the photos within a minute.') }
const variantIn = (v: any) => ({ id: v.id, o1: v.options?.[0] ?? null, o2: v.options?.[1] ?? null, o3: v.options?.[2] ?? null, sku: v.sku, barcode: v.barcode, price: v.price, mrp: v.mrp, cost: v.cost, weight_g: v.weight_g, track: v.tracks_stock, backorder: v.sells_when_empty })
const images = async (q: Q, s: number, id: number, urls?: string[]) => { if (urls?.length) await q`insert into jobs (store_id, kind, payload) values (${s}, 'image.import', ${json({ productId: id, urls })})` }
const one = async (c: Ctx, id: number) => (await tenant(c.store.id, (q) => loadProducts(q, c.store.id, [id], c.base)))[0] ?? gone('product')
const order = async (c: Ctx, number: number) => { const o = await tenant(c.store.id, (q) => fullOrder(q, c.store.id, { number })); return o ?? gone('order') }
/** Moves every parcel of an order that can take this step, or the one that was named. */
const step = (from: FulfilmentStatus[], to: FulfilmentStatus) => async (c: Ctx, a: { p: Record<string, string>; b: any }) => {
  const o = await order(c, Number(a.p.number)), ps = o.parcels.filter((p) => (a.b?.parcel_id ? p.id === a.b.parcel_id : from.includes(p.status)))
  if (!ps.length) throw new UserError(`No parcel of this order can take this step now. They are: ${o.parcels.map((p) => p.status).join(', ') || 'none'}.`)
  for (const p of ps) { if (to === 'picked' && p.status === 'new') await advance(c.store.id, p.id, 'accepted', c.actor); if (to === 'picked' && ['new', 'accepted'].includes(p.status)) await advance(c.store.id, p.id, 'packed', c.actor); c.touch({ products: (await advance(c.store.id, p.id, to, c.actor, { skipOtp: true, ...(to === 'picked' ? { courier: a.b?.courier || null, awb: a.b?.tracking_number || null, trackingUrl: a.b?.tracking_url || null } : {}) })).productIds }) }
  return orderOut(await order(c, o.number), c.base)
}

export const ROUTES: Route[] = [
  { m: 'GET', path: '/store', perm: null, tag: 'Store', title: 'Your store', about: 'Also the quickest way to test a key.', run: async (c) => ({ name: c.store.name, url: c.base, currency: c.store.currency, timezone: c.store.timezone, status: c.store.status, key: { name: c.name, may: c.perms } }) },
  { m: 'GET', path: '/shops', perm: null, tag: 'Store', title: 'Shops and stock rooms', run: async (c) => ({ data: (await read(c.store.id, (q) => [q`select id, name, kind, phone, address, pincode, is_open from outlets where store_id = ${c.store.id} and active order by position, id`]))[0].map((o: any) => ({ ...o, address: { ...o.address, pincode: o.pincode }, pincode: undefined })) }) },
  {
    m: 'GET', path: '/products', perm: 'products', tag: 'Products', title: 'List products', about: 'Changed last first. To keep a copy up to date, ask with changed_since, or use the product.saved webhook.', query: z.object({ ...page, status: z.enum(['active', 'draft', 'archived']).optional(), text: S(80).optional().describe('Words in the name, or an exact SKU or barcode'), changed_since: WHEN }),
    run: async (c, { q: x }) => { const s = c.store.id, lim = x.limit ?? 50, a = cur.in(x.after); return tenant(s, async (q) => { const rows = await q<{ id: number; cur: string }[]>`select p.id, p.updated_at::text as cur from products p where p.store_id = ${s} ${x.status ? q`and p.status = ${x.status}` : q``} ${x.text ? q`and p.id in ${productIds(q, s, x.text)}` : q``} ${x.changed_since ? q`and p.updated_at >= ${x.changed_since}::timestamptz` : q``} ${a ? q`and (p.updated_at, p.id) < (${a.at}::timestamptz, ${a.id})` : q``} order by p.updated_at desc, p.id desc limit ${lim + 1}`; return paged(rows, lim, await loadProducts(q, s, rows.slice(0, lim).map((r) => r.id), c.base)) }) },
  },
  { m: 'GET', path: '/products/{id}', perm: 'products', tag: 'Products', title: 'One product', run: (c, { p }) => one(c, Number(p.id)) },
  {
    m: 'POST', path: '/products', perm: 'products', tag: 'Products', title: 'Add a product', about: 'A new product starts as a draft unless you send status "active". Stock is set with POST /stock.', body: z.object(PRODUCT),
    run: async (c, { b }) => { if (b.status !== 'archived') await assertRoom(c.store, 'products'); const p = await tenant(c.store.id, async (q) => { const p = await saveProduct(q, c.store.id, { ...b, status: b.status ?? 'draft', tax_bps: b.gst_bps, seo_title: b.search_title, seo_description: b.search_description, attrs: Object.entries(b.attributes ?? {}) as [string, string][], variants: b.variants.map(variantIn) }, null, c.actor); await images(q, c.store.id, p.id, b.image_urls); await audit(q, c.store.id, c.actor, 'added', 'product', p.id, { title: p.title }); return p }); c.touch({ products: [p.id] }); return one(c, p.id) },
  },
  {
    m: 'PATCH', path: '/products/{id}', perm: 'products', tag: 'Products', title: 'Change a product', about: 'Send only what changes. If you send variants, send all of them: the ones you leave out are deleted.', body: z.object(PRODUCT).partial(),
    run: async (c, { p: { id }, b }) => {
      const s = c.store.id, pid = Number(id)
      await tenant(s, async (q) => {
        const [old] = await q<Product[]>`select * from products where store_id = ${s} and id = ${pid}`; if (!old) return gone('product')
        const vs = b.variants ? b.variants.map(variantIn) : await q`select id, o1, o2, o3, sku, barcode, price, mrp, cost, weight_g, track, backorder, image from variants where store_id = ${s} and product_id = ${pid} order by position`, has = (k: string) => Object.hasOwn(b, k)
        await saveProduct(q, s, { ...old, ...Object.fromEntries((['title', 'description', 'brand', 'type', 'status', 'tags', 'options', 'hsn'] as const).filter(has).map((k) => [k, b[k]])), ...(has('gst_bps') ? { tax_bps: b.gst_bps } : {}), ...(has('search_title') ? { seo_title: b.search_title } : {}), ...(has('search_description') ? { seo_description: b.search_description } : {}), ...(b.attributes ? { attrs: Object.entries(b.attributes) as [string, string][] } : {}), variants: vs as any }, pid, c.actor)
        await images(q, s, pid, b.image_urls); await audit(q, s, c.actor, 'changed', 'product', pid, { title: b.title ?? old.title })
      })
      c.touch({ products: [pid] }); return one(c, pid)
    },
  },
  {
    m: 'POST', path: '/stock', perm: 'products', tag: 'Products', title: 'Set stock', about: 'Up to 500 items at once, by variant_id or sku. Send "pieces" for a counted number, or "change" to add or take away.', body: z.object({ items: z.array(z.object({ variant_id: n.optional(), sku: S(80).optional(), shop_id: n.optional().describe('Needed when the store has more than one shop'), pieces: n.min(0).max(1e6).optional(), change: n.min(-1e6).max(1e6).optional() })).min(1).max(500) }),
    run: async (c, { b }) => {
      const s = c.store.id, r = await tenant(s, async (q) => {
        const shops = await q`select id from outlets where store_id = ${s} and active order by position, id`, vs = await q`select id, sku, product_id from variants where store_id = ${s} and (id = any(${b.items.map((i: any) => i.variant_id ?? 0)}::bigint[])) union select id, sku, product_id from variants where store_id = ${s} and sku = any(${b.items.map((i: any) => i.sku ?? '').filter(Boolean)}::text[])`
        const failed: { index: number; message: string }[] = [], ids = new Set<number>()
        for (const [index, i] of b.items.entries()) {
          const v = vs.find((x) => (i.variant_id ? x.id === i.variant_id : i.sku && x.sku === i.sku)), shop = i.shop_id ?? (shops.length === 1 ? shops[0]!.id : null)
          if (!v) { failed.push({ index, message: 'There is no such variant.' }); continue } if (!shops.some((x) => x.id === shop)) { failed.push({ index, message: 'Send the shop_id of one of your shops.' }); continue } if ((i.pieces == null) === (i.change == null)) { failed.push({ index, message: 'Send either pieces or change.' }); continue }
          const [h] = i.change == null ? [] : await q`select qty from inventory where store_id = ${s} and variant_id = ${v.id} and outlet_id = ${shop} for update`
          await setStock(q, s, v.id, shop, i.pieces ?? (h?.qty ?? 0) + i.change, 'api', c.actor); ids.add(v.product_id)
        }
        return { failed, ids: [...ids] }
      })
      c.touch({ products: r.ids }); return { updated: b.items.length - r.failed.length, failed: r.failed }
    },
  },
  {
    m: 'GET', path: '/orders', perm: 'orders', tag: 'Orders', title: 'List orders', about: 'Newest first. Orders that still wait for an online payment are left out unless you ask for status "pending".', query: z.object({ ...page, status: z.enum(['pending', 'new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned']).optional(), text: S(80).optional().describe('Number, name, phone or email'), placed_since: WHEN, placed_before: WHEN }),
    run: async (c, { q: x }) => { const s = c.store.id, lim = Math.min(50, x.limit ?? 25), a = cur.in(x.after); return tenant(s, async (q) => { const rows = await q<{ id: number; cur: string }[]>`select o.id, o.created_at::text as cur from my_orders o where o.store_id = ${s} ${x.status ? q`and o.status = ${x.status}` : q`and o.status <> 'pending'`} ${x.text ? hasWords(q, 'find', x.text) : q``} ${x.placed_since ? q`and o.created_at >= ${x.placed_since}::timestamptz` : q``} ${x.placed_before ? q`and o.created_at < ${x.placed_before}::timestamptz` : q``} ${a ? q`and (o.created_at, o.id) < (${a.at}::timestamptz, ${a.id})` : q``} order by o.created_at desc, o.id desc limit ${lim + 1}`, out = []; for (const r of rows.slice(0, lim)) out.push(orderOut((await fullOrder(q, s, { id: r.id }))!, c.base)); return paged(rows, lim, out) }) },
  },
  { m: 'GET', path: '/orders/{number}', perm: 'orders', tag: 'Orders', title: 'One order', run: async (c, { p }) => orderOut(await order(c, Number(p.number)), c.base) },
  {
    m: 'POST', path: '/orders', perm: 'orders', tag: 'Orders', title: 'Make an order', about: 'For orders from a phone call, a marketplace or a till. Prices, stock and delivery follow the same rules as the website. Send an Idempotency-Key, so a repeated request does not make a second order.',
    body: z.object({ items: z.array(z.object({ variant_id: n, quantity: n.min(1).max(99) })).min(1).max(60), name: S(80).min(2), phone: S(20), email: z.email().nullish(), address: z.object({ line1: S(200).min(5), line2: S(200).optional(), landmark: S(120).optional(), city: S(60).min(1), state: S(60).optional(), pincode: S(6) }), payment: S(20).describe('cod, upi, or an online company you use, such as razorpay. The customer then gets a payment link.'), discount_code: S(40).optional(), extra_discount: money.optional(), delivery_charge: money.optional().describe('Instead of the store\'s own'), note: S(500).optional(), source: S(40).optional().describe('Where it came from, such as "Amazon"') }),
    run: async (c, { b }) => { const r = await staffOrder(c.store, { items: b.items.map((i: any) => ({ v: i.variant_id, q: i.quantity })), name: b.name, phone: b.phone, email: b.email, address: b.address, payment: b.payment, coupon: b.discount_code, extraOff: b.extra_discount, shippingIs: b.delivery_charge ?? null, note: b.note, source: b.source ?? c.name, staff: c.actor }); c.touch({ products: r.productIds }); return orderOut(await order(c, r.order.number), c.base) },
  },
  { m: 'POST', path: '/orders/{number}/accept', perm: 'orders', tag: 'Orders', title: 'Accept', body: z.object({ parcel_id: n.optional() }), run: step(['new'], 'accepted') },
  { m: 'POST', path: '/orders/{number}/ship', perm: 'orders', tag: 'Orders', title: 'Send', about: 'Marks the parcels as handed to the courier and tells the customer.', body: z.object({ courier: S(60).optional(), tracking_number: S(80).optional(), tracking_url: z.url().optional(), parcel_id: n.optional() }), run: step(['new', 'accepted', 'packed'], 'picked') },
  { m: 'POST', path: '/orders/{number}/deliver', perm: 'orders', tag: 'Orders', title: 'Mark delivered', body: z.object({ parcel_id: n.optional() }), run: step(['picked'], 'delivered') },
  { m: 'POST', path: '/orders/{number}/cancel', perm: 'orders', tag: 'Orders', title: 'Cancel', about: 'Puts the stock back. Money already paid is not sent back by this call: refund it from the order page.', body: z.object({ reason: S(200).min(3) }), run: async (c, { p, b }) => { const o = await order(c, Number(p.number)), r = await cancelOrder(c.store.id, { id: o.id }, b.reason, c.actor); c.touch({ products: r.productIds }); return orderOut(await order(c, o.number), c.base) } },
  { m: 'POST', path: '/orders/{number}/notes', perm: 'orders', tag: 'Orders', title: 'Add a line to the history', about: 'Only your team sees it.', body: z.object({ text: S(400).min(2) }), run: async (c, { p, b }) => { const o = await order(c, Number(p.number)); await tenant(c.store.id, (q) => event(q, c.store.id, o.id, 'note', b.text, c.actor)); return { saved: true } } },
  { m: 'GET', path: '/returns', perm: 'orders', tag: 'Orders', title: 'Returns and exchanges', query: z.object({ status: z.enum(['asked', 'approved', 'picked', 'received', 'closed', 'refused', 'withdrawn']).optional(), limit: page.limit, before: z.coerce.number().int().optional().describe('Only ids below this one') }), run: async (c, { q: x }) => { const [rows] = await read(c.store.id, (q) => [returnList(q, c.store.id, { status: x.status ? [x.status as ReturnStatus] : undefined, limit: x.limit ?? 50, before: x.before })]); return { data: rows.map(returnOut) } } },
  {
    m: 'GET', path: '/customers', perm: 'customers', tag: 'Customers', title: 'List customers', query: z.object({ ...page, text: S(80).optional().describe('Name, phone or email'), joined_since: WHEN }),
    run: async (c, { q: x }) => { const s = c.store.id, lim = x.limit ?? 50, a = cur.in(x.after), [rows] = await read(s, (q) => [q<(CustomerRow & { cur: string })[]>`select c.id, c.name, c.phone, c.email, c.addresses, c.orders_n, c.spent, c.last_order_at, c.credit, c.news_ok, c.tags, c.notes, c.created_at, c.created_at::text as cur from my_customers c where c.store_id = ${s} ${x.text ? hasWords(q, 'find', x.text) : q``} ${x.joined_since ? q`and c.created_at >= ${x.joined_since}::timestamptz` : q``} ${a ? q`and (c.created_at, c.id) < (${a.at}::timestamptz, ${a.id})` : q``} order by c.created_at desc, c.id desc limit ${lim + 1}`]); return paged(rows, lim, rows.map(customerOut)) },
  },
  { m: 'GET', path: '/customers/{id}', perm: 'customers', tag: 'Customers', title: 'One customer', run: async (c, { p }) => { const [[r]] = await read(c.store.id, (q) => [q<CustomerRow[]>`select * from customers where store_id = ${c.store.id} and id = ${Number(p.id) || 0}`]); return r ? customerOut(r) : gone('customer') } },
  { m: 'PATCH', path: '/customers/{id}', perm: 'customers', tag: 'Customers', title: 'Tags and note of a customer', body: z.object({ tags: z.array(S(40)).max(20).optional(), note: S(2000).optional() }), run: async (c, { p, b }) => { const [r] = await tenant(c.store.id, (q) => q<CustomerRow[]>`update customers set tags = coalesce(${b.tags ?? null}::text[], tags), notes = coalesce(${b.note ?? null}, notes) where store_id = ${c.store.id} and id = ${Number(p.id) || 0} returning *`); return r ? customerOut(r) : gone('customer') } },
  { m: 'GET', path: '/collections', perm: 'products', tag: 'Products', title: 'Collections', about: 'The groups products are sorted into on the website.', run: async (c) => { const [rows] = await read(c.store.id, (q) => [q`select c.id, c.handle, c.title, c.kind, c.active as shown, (select count(*)::int from collection_products cp where cp.store_id = c.store_id and cp.collection_id = c.id) as products from collections c where c.store_id = ${c.store.id} order by c.position, c.id`]); return { data: rows.map((r: any) => ({ ...r, url: `${c.base}/c/${r.handle}` })) } } },
  { m: 'GET', path: '/reviews', perm: 'products', tag: 'Reviews', title: 'List reviews', about: 'Newest first.', query: z.object({ status: z.enum(['waiting', 'shown', 'hidden']).optional(), stars: z.coerce.number().int().min(1).max(5).optional(), product_id: z.coerce.number().int().optional(), limit: page.limit, before: z.coerce.number().int().optional().describe('Only ids below this one') }), run: async (c, { q: x }) => { const [rows] = await read(c.store.id, (q) => [reviewList(q, c.store.id, { status: x.status, stars: x.stars, productId: x.product_id, limit: x.limit ?? 50, before: x.before })]); return { data: rows.map(reviewOut) } } },
  { m: 'POST', path: '/reviews/{id}/reply', perm: 'products', tag: 'Reviews', title: 'Answer a review', about: 'Shoppers see the answer below the review. An empty text takes it away again.', body: z.object({ text: S(1000) }), run: async (c, { p, b }) => { const id = Number(p.id) || 0; c.touch({ products: [await tenant(c.store.id, (q) => replyReview(q, c.store.id, id, b.text))] }); const [rows] = await read(c.store.id, (q) => [reviewList(q, c.store.id, { before: id + 1, limit: 1 })]); return rows[0]?.id === id ? reviewOut(rows[0]) : gone('review') } },
  { m: 'GET', path: '/offers', perm: 'discounts', tag: 'Offers', title: 'List offers', about: 'Discount codes and automatic offers, the ones that are on first.', run: async (c) => { const [rows] = await read(c.store.id, (q) => [q<Discount[]>`select * from discounts where store_id = ${c.store.id} order by active desc, id desc limit 500`]); return { data: rows.map(offerOut) } } },
  {
    m: 'POST', path: '/offers', perm: 'discounts', tag: 'Offers', title: 'Make an offer', about: 'It works from now on, or from starts_at. For one-off codes, set usage_limit to 1.',
    body: z.object({ code: S(24).min(3), title: S(80).optional(), kind: z.enum(['percent', 'fixed', 'free_shipping']), percent: z.number().min(1).max(90).optional().describe('For kind "percent"'), amount: money.optional().describe('For kind "fixed"'), min_order: money.optional(), max_off: money.optional(), usage_limit: n.min(1).max(1e6).optional(), per_customer: n.min(1).max(1000).optional(), first_order_only: z.boolean().optional(), automatic: z.boolean().optional().describe('Applies without a code'), starts_at: WHEN, ends_at: WHEN }),
    run: async (c, { b }) => { const s = c.store.id, id = await tenant(s, (q) => saveOffer(q, s, { code: b.code, title: b.title ?? '', kind: b.kind, value: b.kind === 'percent' ? Math.round((b.percent ?? 0) * 100) : (b.amount ?? 0), min_subtotal: b.min_order ?? 0, max_off: b.max_off ?? null, usage_limit: b.usage_limit ?? null, per_customer: b.per_customer ?? null, first_order: !!b.first_order_only, automatic: !!b.automatic, starts_at: b.starts_at ? new Date(b.starts_at) : null, ends_at: b.ends_at ? new Date(b.ends_at) : null, active: true, collections: [], products: [] }, null, c.actor)); c.touch({ store: true }); const [[r]] = await read(s, (q) => [q<Discount[]>`select * from discounts where store_id = ${s} and id = ${id}`]); return offerOut(r!) },
  },
  { m: 'PATCH', path: '/offers/{id}', perm: 'discounts', tag: 'Offers', title: 'Turn an offer on or off', body: z.object({ active: z.boolean() }), run: async (c, { p, b }) => { const s = c.store.id, id = Number(p.id) || 0; if (!(await tenant(s, (q) => switchOffer(q, s, id, b.active, c.actor)))) gone('offer'); c.touch({ store: true }); const [[r]] = await read(s, (q) => [q<Discount[]>`select * from discounts where store_id = ${s} and id = ${id}`]); return offerOut(r!) } },
  { m: 'GET', path: '/reports/days', perm: 'analytics', tag: 'Reports', title: 'Sales day by day', about: 'Orders without the cancelled ones, sales after refunds, and visitors. The days are the store\'s own.', query: z.object({ days: z.coerce.number().int().min(1).max(90).optional().describe('How many days up to today, 30 if left out') }), run: async (c, { q: x }) => { const d = await dashboard(c.store.id, (x.days ?? 30) as Parameters<typeof dashboard>[1], c.store.timezone); return { data: d.series.map((r) => ({ day: r.day, orders: r.orders, sales: r.sales, visitors: r.visitors })), total: d.now, before: { sales: Number(d.prev.sales), orders: d.prev.orders, visitors: d.prev.visitors }, best_sellers: d.top.map((t) => ({ product_id: t.id, title: t.title, pieces: t.units, sales: Number(t.sales) })) } } },
  { m: 'GET', path: '/webhooks', perm: 'orders', tag: 'Webhooks', title: 'Your webhooks', run: async (c) => ({ data: [...(await read(c.store.id, (q) => [q`select id, url, topics, note, active, last_ok_at, last_error from webhooks where store_id = ${c.store.id} order by id`]))[0]] }) },
  { m: 'POST', path: '/webhooks', perm: 'orders', tag: 'Webhooks', title: 'Add a webhook', about: 'The answer holds the signing secret. It is shown only this once.', body: z.object({ url: z.url(), topics: z.array(z.enum(Object.keys(TOPICS) as [Topic, ...Topic[]])).min(1), note: S(120).optional() }), run: async (c, { b }) => { const need: Record<string, Perm> = { product: 'products', stock: 'products', review: 'products', customer: 'customers' }, no = b.topics.map((t: string) => need[t.split('.')[0]!] ?? 'orders').find((p: Perm) => !c.perms.includes(p)); if (no) throw new UserError(`This key may not see ${no}, so it cannot hear about them.`, 'topics'); const r = await tenant(c.store.id, (q) => saveHook(q, c.store.id, b, null)); return { id: r.id, secret: r.secret } } },
  { m: 'DELETE', path: '/webhooks/{id}', perm: 'orders', tag: 'Webhooks', title: 'Remove a webhook', run: async (c, { p }) => { const [r] = await tenant(c.store.id, (q) => q`delete from webhooks where store_id = ${c.store.id} and id = ${Number(p.id) || 0} returning id`); return r ? { removed: true } : gone('webhook') } },
]

// ───────────── Answering a request ─────────────
export type Sent = { status: number; body: unknown; headers?: Record<string, string> }
const no = (status: number, code: string, message: string, field?: string): Sent => ({ status, body: { error: { code, message, ...(field ? { field } : {}) } } })
const MATCH = ROUTES.map((r) => ({ r, re: new RegExp(`^${r.path.replace(/\{(\w+)\}/g, '(?<$1>[\\w-]{1,40})')}$`) }))
const EACH = 600
export async function rest(req: Request, path: string, touch: Ctx['touch']): Promise<Sent> {
  const key = bearer(req.headers), who = await whoseKey(key)
  if (!who) return no(401, 'no_key', 'Send your key as "Authorization: Bearer sk_…". Keys are made in the admin under Settings, For developers.')
  const m = await meter(`api:${who.store.id}:${who.id}`, EACH, 60), headers: Record<string, string> = { 'X-RateLimit-Limit': String(EACH), 'X-RateLimit-Remaining': String(m.left), 'X-RateLimit-Reset': String(m.wait) }
  const done = (s: Sent): Sent => ({ ...s, headers: { ...headers, ...s.headers } })
  if (!m.ok) return done({ ...no(429, 'too_many', `At most ${EACH} requests a minute. Wait ${m.wait} seconds.`), headers: { 'Retry-After': String(m.wait) } })
  const hits = MATCH.map((x) => ({ ...x, at: x.re.exec(path) })).filter((x) => x.at), hit = hits.find((x) => x.r.m === req.method)
  if (!hit) return done(hits.length ? { ...no(405, 'wrong_method', `Use ${hits.map((x) => x.r.m).join(' or ')} here.`), headers: { Allow: hits.map((x) => x.r.m).join(', ') } } : no(404, 'no_such_address', `There is nothing at ${path}. The list is at ${env.appUrl}/docs/api.`))
  const { r } = hit
  if (r.perm && !who.perms.includes(r.perm)) return done(no(403, 'not_allowed', `This key may not use ${r.perm}. Make a key that may.`))
  if (r.m !== 'GET' && who.locked) return done(no(402, 'plan_ended', 'The plan of this store has ended, so nothing can be changed.'))
  const url = new URL(req.url); let b: unknown, raw = ''
  if (r.body) { raw = await req.text(); if (raw.length > 2_000_000) return done(no(413, 'too_large', 'Send at most 2 MB.')); try { b = raw ? JSON.parse(raw) : {} } catch { return done(no(400, 'not_json', 'The body is not valid JSON.')) } }
  const bad = (e: z.ZodError) => { const i = e.issues[0]!; return done(no(422, 'invalid', `${i.path.join('.') || 'The input'}: ${i.message}`, i.path.join('.') || undefined)) }
  const Q0 = r.query?.safeParse(Object.fromEntries(url.searchParams)), B0 = r.body?.safeParse(b)
  if (Q0 && !Q0.success) return bad(Q0.error); if (B0 && !B0.success) return bad(B0.error)

  // The same key and the same body within a day: give the first answer again.
  const idem = r.m === 'POST' ? req.headers.get('idempotency-key')?.slice(0, 120) || null : null, hash = idem && sha256(`${path}\n${raw}`).toString('base64url'), s = who.store.id
  if (idem) {
    const [mine] = await tenant(s, (q) => q`insert into api_replies (store_id, key_id, idem, hash) values (${s}, ${who.id}, ${idem}, ${hash}) on conflict do nothing returning 1`)
    if (!mine) { const [old] = await tenant(s, (q) => q`select hash, status, body from api_replies where store_id = ${s} and key_id = ${who.id} and idem = ${idem}`); if (old && old.hash !== hash) return done(no(422, 'key_reused', 'This Idempotency-Key was used for a different request.')); return done(old?.status ? { status: old.status, body: old.body, headers: { 'Idempotent-Replay': 'true' } } : no(409, 'still_working', 'The first request with this Idempotency-Key is still being worked on.')) }
  }
  let out: Sent
  try { out = { status: r.m === 'POST' && ['/products', '/orders', '/webhooks'].includes(r.path) ? 201 : 200, body: await r.run({ ...who, base: storeUrl(who.store, await primaryDomain(s)), actor: `${who.name} (key)`, touch }, { p: { ...hit.at!.groups }, q: Q0?.data, b: B0?.data }) } }
  catch (e) { if (e instanceof Gone) out = no(404, 'not_found', e.message); else if (e instanceof UserError) out = no(422, 'refused', e.message, e.field); else { console.error('[api]', e); out = no(500, 'our_fault', 'Something went wrong on our side. Nothing was changed. Try again.') } }
  if (idem) await tenant(s, (q) => (out.status >= 500 ? q`delete from api_replies where store_id = ${s} and key_id = ${who.id} and idem = ${idem}` : q`update api_replies set status = ${out.status}, body = ${json(out.body)} where store_id = ${s} and key_id = ${who.id} and idem = ${idem}`))
  return done(out)
}

// ───────────── The OpenAPI file ─────────────
const schema = (z0: z.ZodType) => { const { $schema: _s, ...x } = z.toJSONSchema(z0, { io: 'input' }) as any; return x }
export function openapi() {
  const paths: Record<string, any> = {}
  for (const r of ROUTES) {
    const names = [...r.path.matchAll(/\{(\w+)\}/g)].map((x) => x[1]!), qs = r.query ? schema(r.query) : null
    ;(paths[r.path] ??= {})[r.m.toLowerCase()] = {
      tags: [r.tag], summary: r.title, ...(r.about ? { description: r.about } : {}), operationId: `${r.m.toLowerCase()}${r.path.replace(/[{}]/g, '').split(/[/-]/).map((x) => x.replace(/^./, (y) => y.toUpperCase())).join('')}`, ...(r.perm ? { 'x-permission': r.perm } : {}),
      parameters: [...names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'integer' } })), ...Object.entries((qs?.properties ?? {}) as Record<string, any>).map(([name, sc]) => ({ name, in: 'query', required: false, description: sc.description, schema: { ...sc, description: undefined } })), ...(r.m === 'POST' ? [{ name: 'Idempotency-Key', in: 'header', required: false, description: 'Any text of yours. The same key and body within a day give the first answer again.', schema: { type: 'string', maxLength: 120 } }] : [])],
      ...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(r.body) } } } } : {}), responses: { '200': { description: 'Done' }, '401': { $ref: '#/components/responses/Error' }, '403': { $ref: '#/components/responses/Error' }, '404': { $ref: '#/components/responses/Error' }, '422': { $ref: '#/components/responses/Error' }, '429': { $ref: '#/components/responses/Error' } },
    }
  }
  return { openapi: '3.1.0', info: { title: `${env.platformName} API`, version: '1.0.0', description: 'Amounts are whole paise: 129900 is ₹1,299. Times are ISO 8601. Lists give "next"; send it back as "after" for the page that follows.' }, servers: [{ url: `${env.appUrl}/api/v1` }], security: [{ key: [] }], paths, components: { securitySchemes: { key: { type: 'http', scheme: 'bearer' } }, responses: { Error: { description: 'What went wrong, in words', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, field: { type: 'string' } }, required: ['code', 'message'] } } } } } } } } }
}
export { normPhone }
