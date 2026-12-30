// Everything the assistant and other AI apps can look up or change in a shop. Each tool names the permission it needs, checks its own input,
// and goes through the same functions as the screens. A tool with a `preview` changes something: a person sees that preview and decides.
import { z } from 'zod'
import type { Perm } from './auth.ts'
import { dashboard, leftOver, profit, type Range } from './analytics.ts'
import { forecast } from './buying.ts'
import { changePrices, planPrices, saveCollection, saveProduct, setStock, variantsOf } from './catalog.ts'
import { read, tenant, UserError, type Q } from './db.ts'
import { hasWords, productIds } from './find.ts'
import { money, moneyRound, phonePretty, plural, slugify } from './format.ts'
import { campaignList, READY, saveCampaign, where as groupWhere } from './marketing.ts'
import { saveOffer, switchOffer } from './offers.ts'
import { advance, fullOrder, payMethods, RISK, RISKY } from './orders.ts'
import { offerText } from './pricing.ts'
import { returnList } from './returns.ts'
import { replyReview, reviewList } from './reviews.ts'
import { seoAudit } from './seo.ts'
import { assertRoom, audit, primaryDomain, storeUrl, usage } from './stores.ts'
import { ORDER_STATUS, PAY_STATUS, type Discount, type Product, type Store } from './types.ts'

/** `touch` tells the web app which pages changed. */
export type Ctx = { store: Store; actor: string; can: (p: Perm) => boolean; touch: (t: { products?: number[]; store?: boolean }) => void }
export type Preview = { title: string; lines: string[]; more?: number }
type Def<I extends z.ZodType> = { title: string; doing: string; about: string; perm: Perm; input: I; run: (c: Ctx, i: z.infer<I>) => Promise<unknown>; preview?: (c: Ctx, i: z.infer<I>) => Promise<Preview> }
export type AnyTool = Def<any>
const tool = <I extends z.ZodType>(d: Def<I>): AnyTool => d as AnyTool

/** Tools speak rupees, because that is how people and models read prices. The database keeps paise. */
const rs = (p: number | null | undefined) => (p == null ? null : Math.round(Number(p)) / 100), toPaise = (r: number) => Math.round(r * 100)
const DAY = z.string().regex(/^\d{4}-\d\d-\d\d$/).describe('A day, as YYYY-MM-DD'), LIMIT = z.number().int().min(1).max(50).optional().describe('How many rows at most. 15 if left out.'), ID = z.number().int().positive()
const PERIOD = z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).describe('How many days back, today included')
const since = (q: Q, col: string, from?: string, to?: string) => q`${from ? q`and ${q(col)} >= ${from + 'T00:00:00+05:30'}::timestamptz` : q``} ${to ? q`and ${q(col)} < ${to + 'T00:00:00+05:30'}::timestamptz + interval '1 day'` : q``}`
const day = (d: Date | string | null | undefined) => (d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ') : null)
const names = async (c: Ctx, ids: number[]) => (await read(c.store.id, (q) => [q<{ id: number; title: string }[]>`select id, title from products where store_id = ${c.store.id} and id = any(${ids}::bigint[]) order by title`]))[0]
function missing(x: unknown, what: string): asserts x { if (!x) throw new UserError(`There is no ${what} with this number.`) }
const lines = (xs: string[], n = 12) => ({ lines: xs.slice(0, n), more: Math.max(0, xs.length - n) || undefined })
const offerIn = (i: { code: string; title?: string; kind: 'percent' | 'fixed' | 'free_shipping'; value?: number; min_order?: number; max_off?: number; from?: string; until?: string; first_order_only?: boolean; once_per_customer?: boolean; automatic?: boolean; show_on_product_pages?: boolean; collection_ids?: number[]; product_ids?: number[] }) => ({
  code: i.code, title: i.title ?? '', kind: i.kind, value: i.kind === 'percent' ? Math.round((i.value ?? 0) * 100) : toPaise(i.value ?? 0), min_subtotal: toPaise(i.min_order ?? 0), max_off: i.max_off ? toPaise(i.max_off) : null, usage_limit: null, per_customer: i.once_per_customer ? 1 : null, first_order: !!i.first_order_only, automatic: !!i.automatic, listed: !!i.show_on_product_pages,
  starts_at: i.from ? new Date(`${i.from}T00:00:00+05:30`) : null, ends_at: i.until ? new Date(`${i.until}T23:59:00+05:30`) : null, active: true, collections: i.collection_ids ?? [], products: i.product_ids ?? [],
})
const OFFER = z.object({ code: z.string().describe('What shoppers type, 3 to 24 letters and numbers, such as DIWALI10'), title: z.string().max(80).optional().describe('A note for the shop team'), kind: z.enum(['percent', 'fixed', 'free_shipping']), value: z.number().positive().optional().describe('percent: 10 means 10%. fixed: rupees. Leave out for free_shipping.'), min_order: z.number().min(0).optional().describe('Smallest order in rupees'), max_off: z.number().positive().optional().describe('percent only: the most it can take off, in rupees'),
  from: DAY.optional(), until: DAY.optional().describe('Last day it works'), first_order_only: z.boolean().optional(), once_per_customer: z.boolean().optional(), automatic: z.boolean().optional().describe('Applied without typing the code'), show_on_product_pages: z.boolean().optional(), collection_ids: z.array(ID).optional().describe('Only for these collections'), product_ids: z.array(ID).optional().describe('Only for these products') })

export const TOOLS: Record<string, AnyTool> = {
  // ───── Look things up ─────
  shop_numbers: tool({
    title: 'Sales numbers', doing: 'Reading the sales numbers', perm: 'analytics', input: z.object({ days: PERIOD }),
    about: 'Sales, orders, visitors, best sellers, where visitors came from, what people searched for, and payment methods, for the last 1, 7, 30 or 90 days, next to the same number of days before. Use it for "how are we doing" and any question about totals. Sales are what customers paid minus refunds, without cancelled orders and gift cards.',
    run: async (c, { days }) => {
      const d = await dashboard(c.store.id, days as Range, c.store.timezone), per = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null)
      return {
        days, sales: rs(d.now.sales), orders: d.now.orders, visitors: d.now.visitors, average_order: d.now.orders ? rs(d.now.sales / d.now.orders) : null, visitors_who_ordered_percent: per(d.funnel.orders, d.funnel.visitors),
        before: { sales: rs(d.prev.sales), orders: d.prev.orders, visitors: d.prev.visitors }, by_day: days > 1 ? d.series.map((p) => [p.day, rs(p.sales), p.orders, p.visitors]) : undefined, by_day_columns: days > 1 ? ['day', 'sales', 'orders', 'visitors'] : undefined,
        steps: { looked_at_a_product: d.funnel.product, added_to_bag: d.funnel.cart, started_checkout: d.funnel.checkout, ordered_online: d.funnel.orders }, best_sellers: d.top.map((t) => ({ product_id: t.id, title: t.title, pieces: t.units, sales: rs(t.sales) })), visitors_came_from: d.sources.map((s) => ({ from: s.key, visitors: s.n })),
        searched_for: d.terms.map((t) => ({ words: t.key, times: t.n, products_found: t.found })), paid_by: d.pay.map((p) => ({ method: p.key, orders: p.n, sales: rs(p.sales) })), orders_waiting_now: d.open, on_the_site_now: d.live,
      }
    },
  }),
  profit: tool({
    title: 'Profit', doing: 'Working out the profit', perm: 'analytics', input: z.object({ days: PERIOD }),
    about: 'What is left after GST, the cost of goods, riders, partner shops and rewards, in total and per product. It does not know rent, salaries, adverts or courier bills. "sales_without_cost" is sales of products that have no cost price entered, so the profit is too high by their cost.',
    run: async (c, { days }) => { const { total: t, products } = await profit(c.store.id, days, c.store.timezone, 25); return { days, left_over: rs(leftOver(t)), sales: rs(t.sales), gst: rs(t.tax), cost_of_goods: rs(t.cost), sales_without_cost: rs(t.unknown), discounts_given: rs(t.discount), delivery_charged: rs(t.delivery), riders: rs(t.riders), partner_shops: rs(t.partners), rewards: rs(t.rewards), pieces_sold: t.units, pieces_returned: t.back, products: products.map((p) => ({ product_id: p.id, title: p.title, pieces: p.units, returned: p.back, sales: rs(p.sales), cost: rs(p.cost), left_over: p.cost == null ? null : rs(p.sales - p.tax - p.cost) })) } },
  }),
  find_orders: tool({
    title: 'Orders', doing: 'Looking through the orders', perm: 'orders',
    input: z.object({ text: z.string().max(80).optional().describe('Order number, name, phone or email'), status: z.enum(['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned', 'pending']).optional().describe('new: not accepted yet. pending: online payment not finished.'), unpaid: z.boolean().optional(), needs_attention: z.boolean().optional().describe('Something went wrong or needs a look in the last 14 days'), from: DAY.optional(), to: DAY.optional(), limit: LIMIT }),
    about: 'Lists orders, newest first. Use order for everything about one of them.',
    run: async (c, i) => {
      const id = c.store.id, [rows, [n]] = await read(id, (q) => {
        const w = q`o.store_id = ${id} ${i.status ? q`and o.status = ${i.status}` : q`and o.status <> 'pending'`} ${i.unpaid ? q`and o.payment_status = 'unpaid' and o.status <> 'cancelled'` : q``} ${i.text ? hasWords(q, 'find', i.text) : q``} ${since(q, 'o.created_at', i.from, i.to)} ${i.needs_attention ? q`and o.id in (select e.order_id from order_events e where e.store_id = ${id} and e.kind = 'attention' and e.created_at > now() - interval '14 days')` : q``}`
        return [q`select o.number, o.name, o.address ->> 'city' as city, o.status, o.payment_status, o.payment_method, o.mode, o.total, o.risk, o.created_at, (select string_agg(x.qty || ' × ' || x.title, ', ' order by x.id) from order_items x where x.store_id = o.store_id and x.order_id = o.id) as items from my_orders o where ${w} order by o.created_at desc, o.id desc limit ${i.limit ?? 15}`, q`select count(*)::int as n, coalesce(sum(total), 0)::bigint as total from (select total from my_orders o where ${w} limit 5000) x`]
      })
      return { found: n!.n, total: rs(n!.total), orders: rows.map((o: any) => ({ number: o.number, when: day(o.created_at), name: o.name, city: o.city, status: ORDER_STATUS[o.status as 'new'].label, paid: PAY_STATUS[o.payment_status as 'paid'].label, by: o.payment_method, delivery: o.mode, total: rs(o.total), items: String(o.items ?? '').slice(0, 160), ...(o.risk >= RISKY ? { check_first: true } : {}) })) }
    },
  }),
  order: tool({
    title: 'One order', doing: 'Opening the order', perm: 'orders', input: z.object({ number: ID }), about: 'Everything about one order: items, address, payment, parcels and what happened so far.',
    run: async (c, { number }) => {
      const o = await tenant(c.store.id, (q) => fullOrder(q, c.store.id, { number })); missing(o, 'order')
      return { number: o.number, placed: day(o.created_at), status: ORDER_STATUS[o.status].label, name: o.name, phone: phonePretty(o.phone), email: o.email, address: [o.address.line1, o.address.line2, o.address.landmark, o.address.city, o.address.state, o.pincode].filter(Boolean).join(', '), delivery: o.mode, promised: o.eta, paid: PAY_STATUS[o.payment_status].label, by: o.payment_method, subtotal: rs(o.subtotal), discount: rs(o.discount), code: o.coupon, delivery_charge: rs(o.shipping + o.cod_fee), store_credit: rs(o.credit), total: rs(o.total), refunded: rs(o.refunded), customer_note: o.note || null, staff_note: o.staff_note || null, worth_checking: o.flags.map((f) => RISK[f.split(':')[0]!]?.replace('#', f.split(':')[1] ?? '')).filter(Boolean),
        items: o.items.map((i) => ({ product_id: i.product_id, title: i.title, option: i.variant || null, sku: i.sku, pieces: i.qty, returned: i.returned, total: rs(i.total) })), parcels: o.parcels.map((p) => ({ from: p.outlet, status: p.status, rider: p.rider, courier: p.courier, tracking: p.awb })), history: o.events.slice(0, 12).map((e) => `${day(e.created_at)}: ${e.message}`) }
    },
  }),
  find_products: tool({
    title: 'Products', doing: 'Looking through the products', perm: 'products',
    input: z.object({ text: z.string().max(80).optional().describe('Name, exact SKU or barcode'), status: z.enum(['active', 'draft', 'archived']).optional().describe('active if left out'), stock: z.enum(['low', 'out']).optional(), collection_id: ID.optional(), order_by: z.enum(['best_sellers', 'slowest', 'newest', 'cheapest', 'dearest', 'best_rated', 'biggest_discount']).optional(), limit: LIMIT }),
    about: 'Lists products with price, stock and what sold in the last 30 days. Prices are in rupees. mrp is the crossed-out price.',
    run: async (c, i) => {
      const id = c.store.id, by = { best_sellers: 'p.sold desc, p.id desc', slowest: 'p.sold, p.stock desc, p.id desc', newest: 'p.published_at desc, p.id desc', cheapest: 'p.price, p.id', dearest: 'p.price desc, p.id desc', best_rated: 'p.rated desc, p.id desc', biggest_discount: 'p.off_pct desc, p.id desc' }[i.order_by ?? 'best_sellers']
      const [rows, [n]] = await read(id, (q) => {
        const w = q`p.store_id = ${id} and p.status = ${i.status ?? 'active'} ${i.stock === 'low' ? q`and p.low` : i.stock === 'out' ? q`and not p.in_stock` : q``} ${i.text ? q`and p.id in ${productIds(q, id, i.text)}` : q``} ${i.collection_id ? q`and p.id in (select product_id from collection_products where store_id = ${id} and collection_id = ${i.collection_id})` : q``}`
        return [q`select p.id, p.handle, p.title, p.type, p.brand, p.price, p.price_max, p.mrp, p.stock, p.in_stock, p.sold, p.rating_n, p.rating_sum from products p where ${w} order by ${q.unsafe(by)} limit ${i.limit ?? 15}`, q`select count(*)::int as n from (select 1 from products p where ${w} limit 20000) x`]
      })
      return { found: n!.n, products: rows.map((p: any) => ({ id: p.id, title: p.title, type: p.type, brand: p.brand, price: rs(p.price), up_to: p.price_max > p.price ? rs(p.price_max) : undefined, mrp: rs(p.mrp), pieces_in_stock: p.stock, sold_out: !p.in_stock || undefined, sold_30_days: p.sold, stars: p.rating_n ? Math.round((p.rating_sum / p.rating_n) * 10) / 10 : null, reviews: p.rating_n })) }
    },
  }),
  product: tool({
    title: 'One product', doing: 'Opening the product', perm: 'products', input: z.object({ id: ID }), about: 'Everything about one product: text, tags, search title, and each size or colour with its own price, cost and stock per shop.',
    run: async (c, { id }) => {
      const s = c.store.id, [[p], vs, st, cs] = await read(s, (q) => [q<Product[]>`select * from products where store_id = ${s} and id = ${id}`, variantsOf(q, s, id), q`select i.variant_id, o.id as outlet_id, o.name, i.qty from inventory i join variants v on v.store_id = i.store_id and v.id = i.variant_id join outlets o on o.store_id = i.store_id and o.id = i.outlet_id where i.store_id = ${s} and v.product_id = ${id} order by o.position, o.id`, q`select c.id, c.title from collection_products cp join collections c on c.store_id = cp.store_id and c.id = cp.collection_id where cp.store_id = ${s} and cp.product_id = ${id} and c.handle <> 'all'`] as const)
      missing(p, 'product')
      return { id, title: p.title, status: p.status, description: p.description, type: p.type, brand: p.brand, tags: p.tags, details: Object.fromEntries(p.attrs), photos: p.images.length, photos_without_description: p.images.filter((x) => !x.alt).length, search_title: p.seo_title, search_description: p.seo_description, sold_30_days: p.sold, collections: cs.map((x: any) => ({ id: x.id, title: x.title })), options: vs.map((v) => ({ variant_id: v.id, option: v.title === 'Default' ? null : v.title, sku: v.sku, price: rs(v.price), mrp: rs(v.mrp), cost: rs(v.cost), stock: st.filter((x: any) => x.variant_id === v.id).map((x: any) => ({ shop_id: x.outlet_id, shop: x.name, pieces: x.qty })) })) }
    },
  }),
  find_customers: tool({
    title: 'Customers', doing: 'Looking through the customers', perm: 'customers',
    input: z.object({ text: z.string().max(80).optional().describe('Name, phone or email'), group: z.enum(Object.keys(READY) as [string, ...string[]]).optional().describe(Object.entries(READY).map(([k, g]) => `${k}: ${g.hint}`).join('. ')), order_by: z.enum(['spent', 'newest']).optional(), limit: LIMIT }),
    about: 'Lists customers with their orders and what they spent. "found" is how many match in all.',
    run: async (c, i) => {
      const id = c.store.id, [rows, [n]] = await read(id, (q) => {
        const w = q`${groupWhere(q, id, i.group ? READY[i.group]!.rules : [])} ${i.text ? hasWords(q, 'find', i.text) : q``}`
        return [q`select c.id, c.name, c.phone, c.orders_n, c.spent, c.last_order_at, c.credit, c.news_ok, c.tags, c.addresses -> 0 ->> 'city' as city from my_customers c where ${w} order by ${i.order_by === 'newest' ? q`c.created_at desc, c.id desc` : q`c.spent desc, c.id desc`} limit ${i.limit ?? 15}`, q`select count(*)::int as n, count(*) filter (where news_ok)::int as news from my_customers c where ${w}`]
      })
      return { found: n!.n, said_yes_to_news: n!.news, customers: rows.map((r: any) => ({ id: r.id, name: r.name, phone: phonePretty(r.phone), city: r.city, orders: r.orders_n, spent: rs(r.spent), last_order: day(r.last_order_at)?.slice(0, 10) ?? null, store_credit: rs(r.credit) || undefined, tags: r.tags.length ? r.tags : undefined })) }
    },
  }),
  stock_forecast: tool({
    title: 'What runs out next', doing: 'Working out what runs out next', perm: 'products', input: z.object({ cover_days: z.number().int().min(7).max(180).optional().describe('For how many days the new stock should last. 30 if left out.') }),
    about: 'Products that will run out, from how fast they sold in the last 30 days, with how many pieces to order. Use it for questions about reordering.',
    run: async (c, i) => { const rows = await tenant(c.store.id, (q) => forecast(q, c.store.id, { cover: i.cover_days ?? 30, limit: 25 })); return { products: rows.map((r) => ({ product_id: r.product_id, variant_id: r.variant_id, title: r.title, option: r.variant === 'Default' ? null : r.variant, sold_30_days: r.sold, in_stock: r.have, on_the_way: r.coming, days_left: r.days, order: r.order, cost_each: rs(r.cost) })) } },
  }),
  offers: tool({
    title: 'Offers', doing: 'Reading the offers', perm: 'discounts', input: z.object({}), about: 'Every discount code and automatic offer, how often each was used, and whether it is on.',
    run: async (c) => { const [rows] = await read(c.store.id, (q) => [q<(Discount & { sales: number })[]>`select d.*, coalesce((select sum(o.total) from orders o where o.store_id = d.store_id and o.created_at > now() - interval '90 days' and o.status not in ('pending', 'cancelled') and o.coupon = d.code), 0)::bigint as sales from discounts d where d.store_id = ${c.store.id} order by d.active desc, d.id desc limit 40`]); return { offers: rows.map((d) => ({ id: d.id, code: d.code, title: d.title || null, what: offerText(d), automatic: d.automatic, on: d.active, used: d.used, limit: d.usage_limit, from: day(d.starts_at)?.slice(0, 10) ?? null, until: day(d.ends_at)?.slice(0, 10) ?? null, order_value_90_days: rs(d.sales) })) } },
  }),
  reviews: tool({
    title: 'Reviews', doing: 'Reading the reviews', perm: 'products', input: z.object({ status: z.enum(['waiting', 'shown', 'hidden']).optional(), stars: z.number().int().min(1).max(5).optional(), limit: LIMIT }), about: 'What customers wrote about products, newest first. waiting: not shown yet, somebody has to decide.',
    run: async (c, i) => { const [rows] = await read(c.store.id, (q) => [reviewList(q, c.store.id, { status: i.status, stars: i.stars, limit: i.limit ?? 15 })]); return { reviews: rows.map((r) => ({ id: r.id, product: r.title, product_id: r.product_id, stars: r.stars, name: r.name, text: r.body.slice(0, 500), when: day(r.created_at)?.slice(0, 10), status: r.status, reply: r.reply })) } },
  }),
  returns: tool({
    title: 'Returns', doing: 'Reading the returns', perm: 'orders', input: z.object({ status: z.enum(['asked', 'approved', 'picked', 'received', 'closed', 'refused']).optional().describe('asked: waiting for an answer. received: came back, money not settled yet.'), limit: LIMIT }), about: 'Returns and exchanges customers asked for, newest first, with the reason.',
    run: async (c, i) => { const [rows] = await read(c.store.id, (q) => [returnList(q, c.store.id, { status: i.status ? [i.status] : undefined, limit: i.limit ?? 15 })]); return { returns: rows.map((r) => ({ id: r.id, order: r.number, name: r.name, wants: r.wants, reason: r.reason, note: r.note || null, pieces: r.pieces, amount: rs(r.amount), status: r.status, when: day(r.created_at)?.slice(0, 10) })) } },
  }),
  collections: tool({
    title: 'Collections', doing: 'Reading the collections', perm: 'products', input: z.object({}), about: 'The groups products are sorted into on the website, with their numbers and sizes.',
    run: async (c) => { const [rows] = await read(c.store.id, (q) => [q`select c.id, c.title, c.kind, c.active, (select count(*)::int from collection_products cp where cp.store_id = c.store_id and cp.collection_id = c.id) as n from collections c where c.store_id = ${c.store.id} and c.handle <> 'all' order by c.position, c.id limit 100`]); return { collections: rows.map((r: any) => ({ id: r.id, title: r.title, fills_itself: r.kind === 'smart', products: r.n, on: r.active })) } },
  }),
  campaigns: tool({
    title: 'Campaigns', doing: 'Reading the campaigns', perm: 'discounts', input: z.object({}), about: 'WhatsApp and email campaigns with how many people got them, clicks, orders and sales.',
    run: async (c) => { const [rows] = await read(c.store.id, (q) => [campaignList(q, c.store.id)]); return { campaigns: rows.slice(0, 30).map((x) => ({ id: x.id, name: x.name, channel: x.channel, status: x.status, sent: x.sent, failed: x.failed, clicks: x.clicks, orders: x.orders, sales: rs(x.sales), started: day(x.started_at)?.slice(0, 10) ?? null })) } },
  }),
  shop_setup: tool({
    title: 'How the shop is set up', doing: 'Checking the setup', perm: 'settings', input: z.object({}), about: 'What is connected and what is still missing: payments, WhatsApp, web address, delivery, rules, and gaps that cost Google visitors. Use it for "what should I do next" and questions about settings.',
    run: async (c) => {
      const s = c.store, [pay, seo, [x], domain, u] = await Promise.all([tenant(s.id, (q) => payMethods(q, s.id)), tenant(s.id, (q) => seoAudit(q, s.id)), read(s.id, (q) => [q`select exists (select 1 from integrations where store_id = ${s.id} and kind = 'whatsapp' and enabled) as whatsapp, exists (select 1 from integrations where store_id = ${s.id} and kind = 'courier' and enabled) as courier, (select count(*)::int from zones where store_id = ${s.id} and active) as zones, (select count(*)::int from outlets where store_id = ${s.id} and active) as shops, (select count(*)::int from products where store_id = ${s.id} and status = 'draft') as drafts, (select count(*)::int from customers where store_id = ${s.id} and news_ok) as news`]).then((r) => r[0] as any[]), primaryDomain(s.id), usage(s)])
      return { address: storeUrl(s, domain), own_domain: domain, ways_to_pay: pay.map((m) => m.label), takes_online_payments: pay.some((m) => m.online), whatsapp_connected: x.whatsapp, courier_connected: x.courier, delivery_areas: x.zones, shops: x.shops, products_live: seo.live, drafts: x.drafts, products_without_photo: seo.photo, products_hardly_described: seo.words, products_with_undescribed_photos: seo.alt, titles_too_long_for_google: seo.title, hidden_from_google: !!s.seo.hidden, search_title: s.seo.title ?? null, search_description: s.seo.description ?? null, returns_open_days: s.settings.returnDays, rewards_on: s.settings.rewards.on, reviews_on: s.settings.reviews.on, gift_cards_on: s.settings.gifts.on, people_who_want_news: x.news, plan: u.plan.name, trial_days_left: u.trialDaysLeft }
    },
  }),

  // ───── Change things. A person sees the preview and says yes first ─────
  change_prices: tool({
    title: 'Change prices', doing: 'Working out the new prices', perm: 'products',
    input: z.object({ product_ids: z.array(ID).min(1).max(200), percent: z.number().min(-90).max(500).optional().describe('-10 takes 10% off, 5 adds 5%. Use percent or price, not both.'), price: z.number().positive().optional().describe('One new price in rupees for every size and colour of these products'), end_in_9: z.boolean().optional().describe('Round so prices end in 9, such as ₹1,349'), keep_old_price_as_mrp: z.boolean().optional().describe('Show the old price crossed out next to a lower new one') }),
    about: 'Changes the price of up to 200 products. Find their numbers with find_products first.',
    preview: async (c, i) => { const m = await tenant(c.store.id, (q) => planPrices(q, c.store.id, { productIds: i.product_ids, percent: i.percent, set: i.price == null ? null : toPaise(i.price), ends9: i.end_in_9, keepOld: i.keep_old_price_as_mrp })); if (!m.length) throw new UserError('No price would change.'); return { title: `Change ${plural(m.length, 'price')}`, ...lines(m.map((x) => `${x.title}${x.variant ? ` (${x.variant})` : ''}: ${money(x.price)} to ${money(x.to)}`)) } },
    run: async (c, i) => { const r = await tenant(c.store.id, async (q) => { const r = await changePrices(q, c.store.id, { productIds: i.product_ids, percent: i.percent, set: i.price == null ? null : toPaise(i.price), ends9: i.end_in_9, keepOld: i.keep_old_price_as_mrp }); await audit(q, c.store.id, c.actor, 'changed prices of', 'product', null, { products: r.productIds.length, percent: i.percent, price: i.price }); return r }); c.touch({ products: r.productIds }); return { changed: r.moves.length, products: r.productIds.length } },
  }),
  set_stock: tool({
    title: 'Set stock', doing: 'Getting the stock ready', perm: 'products',
    input: z.object({ items: z.array(z.object({ variant_id: ID, shop_id: ID.optional().describe('Leave out when there is one shop'), pieces: z.number().int().min(0).max(100000) })).min(1).max(100) }), about: 'Sets how many pieces of a size or colour a shop has. Look the product up first for variant_id and shop_id.',
    preview: async (c, i) => { const rows = await stockRows(c, i.items); return { title: `Set the stock of ${plural(rows.length, 'item')}`, ...lines(rows.map((r) => `${r.title}${r.variant ? ` (${r.variant})` : ''}, ${r.shop}: ${r.qty} to ${r.to}`)) } },
    run: async (c, i) => { const rows = await stockRows(c, i.items); await tenant(c.store.id, async (q) => { for (const r of rows) await setStock(q, c.store.id, r.id, r.outlet, r.to, 'count', c.actor) }); c.touch({ products: [...new Set(rows.map((r) => r.product_id))] }); return { changed: rows.length } },
  }),
  edit_product: tool({
    title: 'Change a product', doing: 'Writing the changes', perm: 'products',
    input: z.object({ id: ID, title: z.string().min(2).max(200).optional(), description: z.string().max(8000).optional().describe('Plain text. Blank line between paragraphs, "- " for lists, **bold**. No HTML.'), type: z.string().max(60).optional(), brand: z.string().max(60).optional(), tags: z.array(z.string().max(60)).max(40).optional().describe('Replaces all tags'), search_title: z.string().max(120).optional().describe('For Google, up to 60 letters'), search_description: z.string().max(320).optional().describe('For Google, up to 155 letters'), status: z.enum(['active', 'draft', 'archived']).optional() }),
    about: 'Changes the words, tags, search text or status of one product. Leave out what stays the same. Never invent facts such as fabric, size or origin: use what the product already says.',
    preview: async (c, i) => { const [p] = await names(c, [i.id]); missing(p, 'product'); const L: [keyof typeof i, string][] = [['title', 'Name'], ['status', 'Status'], ['type', 'Type'], ['brand', 'Brand'], ['tags', 'Tags'], ['search_title', 'Search title'], ['search_description', 'Search description'], ['description', 'Description']], xs = L.filter(([k]) => i[k] !== undefined).map(([k, l]) => `${l}: ${k === 'tags' ? i.tags!.join(', ') : k === 'status' ? { active: 'live', draft: 'hidden', archived: 'archived' }[i.status!] : i[k]}`); if (!xs.length) throw new UserError('Nothing to change.'); return { title: `Change "${p.title}"`, lines: xs } },
    run: async (c, i) => {
      const s = c.store.id, [[p], vs] = await read(s, (q) => [q<Product[]>`select * from products where store_id = ${s} and id = ${i.id}`, q`select id, o1, o2, o3, sku, barcode, price, mrp, cost, weight_g, track, backorder, image from variants where store_id = ${s} and product_id = ${i.id} order by position`] as const); missing(p, 'product')
      if (i.status && i.status !== 'archived' && p.status === 'archived') await assertRoom(c.store, 'products')
      await tenant(s, async (q) => { await saveProduct(q, s, { ...p, title: i.title ?? p.title, description: i.description ?? p.description, type: i.type ?? p.type, brand: i.brand ?? p.brand, tags: i.tags ?? p.tags, status: i.status ?? p.status, seo_title: i.search_title ?? p.seo_title, seo_description: i.search_description ?? p.seo_description, variants: vs as any }, i.id, c.actor); await audit(q, s, c.actor, 'changed', 'product', i.id, { title: i.title ?? p.title }) })
      c.touch({ products: [i.id] }); return { saved: true }
    },
  }),
  add_product: tool({
    title: 'Add a product', doing: 'Writing the product', perm: 'products',
    input: z.object({ title: z.string().min(2).max(200), description: z.string().max(8000).optional(), price: z.number().positive().describe('Rupees'), mrp: z.number().positive().optional(), type: z.string().max(60).optional(), brand: z.string().max(60).optional(), tags: z.array(z.string().max(60)).max(40).optional(), sizes: z.array(z.string().max(40)).max(40).optional(), colours: z.array(z.string().max(40)).max(40).optional() }),
    about: 'Adds a product as a draft. Photos and stock are added by the person on the product page, and then it can go live.',
    preview: async (_c, i) => ({ title: `Add "${i.title}" as a draft`, lines: [`Price: ${money(toPaise(i.price))}`, i.mrp ? `MRP: ${money(toPaise(i.mrp))}` : '', i.sizes?.length ? `Sizes: ${i.sizes.join(', ')}` : '', i.colours?.length ? `Colours: ${i.colours.join(', ')}` : '', i.type ? `Type: ${i.type}` : '', i.tags?.length ? `Tags: ${i.tags.join(', ')}` : '', i.description ?? ''].filter(Boolean) }),
    run: async (c, i) => {
      await assertRoom(c.store, 'products'); const sizes = i.sizes?.length ? i.sizes : [null], colours = i.colours?.length ? i.colours : [null], options = [...(i.sizes?.length ? [{ name: 'Size', values: i.sizes }] : []), ...(i.colours?.length ? [{ name: 'Colour', values: i.colours }] : [])]
      const p = await tenant(c.store.id, async (q) => { const p = await saveProduct(q, c.store.id, { title: i.title, description: i.description, type: i.type, brand: i.brand, tags: i.tags, status: 'draft', options, variants: sizes.flatMap((a) => colours.map((b) => ({ o1: a ?? b, o2: a ? b : null, price: toPaise(i.price), mrp: i.mrp ? toPaise(i.mrp) : null }))) }, null, c.actor); await audit(q, c.store.id, c.actor, 'added', 'product', p.id, { title: p.title }); return p })
      return { id: p.id, page: `/products/${p.id}` }
    },
  }),
  make_offer: tool({
    title: 'Make an offer', doing: 'Writing the offer', perm: 'discounts', input: OFFER, about: 'Makes a discount code or an automatic offer. It works as soon as the person says yes, or from the start day.',
    preview: async (c, i) => { const o = offerIn(i), scope = [i.product_ids?.length ? plural(i.product_ids.length, 'product') : '', i.collection_ids?.length ? plural(i.collection_ids.length, 'collection') : ''].filter(Boolean).join(' and '); return { title: `Offer ${i.code.toUpperCase()}`, lines: [offerText({ ...o, rule: {} } as any), i.max_off ? `At most ${money(toPaise(i.max_off))} off` : '', scope ? `Only for ${scope}` : 'For the whole shop', i.automatic ? 'Applied by itself' : 'Shoppers type the code', i.once_per_customer ? 'Once for each customer' : '', i.from || i.until ? `${i.from ? `From ${i.from}` : 'From now'}${i.until ? ` until ${i.until}` : ''}` : 'From now, with no end date', i.show_on_product_pages ? 'Shown on product pages' : ''].filter(Boolean) } },
    run: async (c, i) => { const id = await tenant(c.store.id, (q) => saveOffer(q, c.store.id, offerIn(i), null, c.actor)); c.touch({ store: true }); return { id, code: i.code.toUpperCase() } },
  }),
  switch_offer: tool({
    title: 'Turn an offer on or off', doing: 'Getting the offer ready', perm: 'discounts', input: z.object({ id: ID, on: z.boolean() }), about: 'Turns an existing offer on or off. The numbers come from offers.',
    preview: async (c, i) => { const [[d]] = await read(c.store.id, (q) => [q<Discount[]>`select * from discounts where store_id = ${c.store.id} and id = ${i.id}`]); missing(d, 'offer'); return { title: `Turn ${d.code} ${i.on ? 'on' : 'off'}`, lines: [offerText(d)] } },
    run: async (c, i) => { const d = await tenant(c.store.id, (q) => switchOffer(q, c.store.id, i.id, i.on, c.actor)); missing(d, 'offer'); c.touch({ store: true }); return { code: d.code, on: d.active } },
  }),
  write_campaign: tool({
    title: 'Write a campaign', doing: 'Writing the campaign', perm: 'discounts',
    input: z.object({ name: z.string().min(2).max(80).describe('For the shop team'), channel: z.enum(['whatsapp', 'email']), group: z.enum(Object.keys(READY) as [string, ...string[]]).describe(Object.entries(READY).map(([k, g]) => `${k}: ${g.hint}`).join('. ')), subject: z.string().max(120).optional().describe('Email only'), message: z.string().min(5).max(3000).describe('Short and warm. {name} becomes the first name, {store} the shop, {code} the offer code.'), offer_code: z.string().max(24).optional().describe('A code that already exists'), link: z.string().max(200).optional().describe('A page of the shop, such as /c/all or /p/red-saree'), button: z.string().max(30).optional() }),
    about: 'Writes a campaign and keeps it as a draft. Nothing is sent: the person opens the campaign, checks it and sends it.',
    preview: async (_c, i) => ({ title: `Draft campaign "${i.name}"`, lines: [`${i.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} to: ${READY[i.group]!.label}`, i.subject ? `Subject: ${i.subject}` : '', i.message, i.offer_code ? `Code: ${i.offer_code}` : ''].filter(Boolean) }),
    run: async (c, i) => { const x = await tenant(c.store.id, (q) => saveCampaign(q, c.store.id, { name: i.name, channel: i.channel, audience: i.group, subject: i.subject ?? i.name, body: i.message, image: null, link: i.link ?? '/c/all', button: i.button ?? 'Shop now', code: i.offer_code ?? null, template: null }, null, c.actor)); return { id: x.id, page: `/campaigns/${x.id}`, sent: false } },
  }),
  reply_review: tool({
    title: 'Answer a review', doing: 'Writing the answer', perm: 'products', input: z.object({ id: ID, text: z.string().min(2).max(1000) }), about: 'Puts the shop\'s public answer under a review. Thank them, answer what they said, and never argue or promise money.',
    preview: async (c, i) => { const [[r]] = await read(c.store.id, (q) => [q`select r.name, r.stars, r.body, p.title from reviews r join products p on p.store_id = r.store_id and p.id = r.product_id where r.store_id = ${c.store.id} and r.id = ${i.id}`]); missing(r, 'review'); return { title: `Answer ${r.name}'s ${r.stars}-star review of "${r.title}"`, lines: [r.body ? `They wrote: ${String(r.body).slice(0, 300)}` : 'They wrote no words.', `Your answer: ${i.text}`] } },
    run: async (c, i) => { const [[r]] = await read(c.store.id, (q) => [q`select product_id from reviews where store_id = ${c.store.id} and id = ${i.id}`]); missing(r, 'review'); await tenant(c.store.id, (q) => replyReview(q, c.store.id, i.id, i.text)); c.touch({ products: [r.product_id] }); return { saved: true } },
  }),
  note_on_order: tool({
    title: 'Write a note on an order', doing: 'Writing the note', perm: 'orders', input: z.object({ number: ID, note: z.string().min(2).max(500) }), about: 'Adds a note that only the shop team sees.',
    preview: async (_c, i) => ({ title: `Note on order #${i.number}`, lines: [i.note] }),
    run: async (c, i) => { const [r] = await tenant(c.store.id, (q) => q`update orders set staff_note = trim(both E'\n' from staff_note || E'\n' || ${i.note}) where store_id = ${c.store.id} and number = ${i.number} returning id`); missing(r, 'order'); return { saved: true } },
  }),
  accept_orders: tool({
    title: 'Accept orders', doing: 'Getting the orders ready', perm: 'orders', input: z.object({ numbers: z.array(ID).min(1).max(100) }), about: 'Accepts new orders, so the shop starts packing. Only orders with status new.',
    preview: async (c, i) => { const [rows] = await read(c.store.id, (q) => [q`select number, name, total, risk from orders where store_id = ${c.store.id} and number = any(${i.numbers}::int[]) and status = 'new' order by number`]); if (!rows.length) throw new UserError('None of these orders is waiting to be accepted.'); return { title: `Accept ${plural(rows.length, 'order')}`, ...lines(rows.map((r: any) => `#${r.number}, ${r.name}, ${money(r.total)}${r.risk >= RISKY ? ' (worth a call first)' : ''}`)) } },
    run: async (c, i) => { const [ps] = await read(c.store.id, (q) => [q`select f.id, o.number from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id where o.store_id = ${c.store.id} and o.number = any(${i.numbers}::int[]) and o.status = 'new' and f.status = 'new' order by o.number`]), failed: string[] = []; for (const p of ps) try { c.touch({ products: (await advance(c.store.id, p.id, 'accepted', c.actor)).productIds }) } catch (e) { failed.push(`#${p.number}: ${e instanceof UserError ? e.message : 'could not be changed'}`) } return { accepted: ps.length - failed.length, failed } },
  }),
  make_collection: tool({
    title: 'Make a collection', doing: 'Putting the collection together', perm: 'products', input: z.object({ title: z.string().min(2).max(120), description: z.string().max(2000).optional(), product_ids: z.array(ID).min(1).max(500) }), about: 'Makes a new collection page with these products, in this order.',
    preview: async (c, i) => { const rows = await names(c, i.product_ids); if (!rows.length) throw new UserError('None of these products exists.'); return { title: `Collection "${i.title}"`, ...lines([...(i.description ? [i.description] : []), ...rows.map((r) => r.title)]) } },
    run: async (c, i) => { const x = await tenant(c.store.id, async (q) => { const x = await saveCollection(q, c.store.id, { title: i.title, description: i.description ?? '', kind: 'manual', sort: 'featured', active: true, products: i.product_ids }, null); await audit(q, c.store.id, c.actor, 'added', 'collection', x.title); return x }); c.touch({ store: true, products: i.product_ids }); return { id: x.id, page: `/collections/${x.id}`, on_the_website: `/c/${x.handle}` } },
  }),
  write_post: tool({
    title: 'Write a blog post', doing: 'Writing the post', perm: 'storefront', input: z.object({ title: z.string().min(5).max(120), summary: z.string().max(300), text: z.string().min(100).max(20000).describe('"## " for headings, blank lines between paragraphs, "- " for lists, **bold**, [links](/c/all). No HTML.') }), about: 'Writes a blog post and keeps it as a draft for the person to check and publish. Use facts from the shop. Never invent facts about products.',
    preview: async (_c, i) => ({ title: `Draft post "${i.title}"`, lines: [i.summary, i.text] }),
    run: async (c, i) => { const [r] = await tenant(c.store.id, async (q) => { const base = slugify(i.title) || 'post', taken = await q`select 1 from pages where store_id = ${c.store.id} and handle = ${base}`; const r = await q`insert into pages (store_id, handle, title, body, excerpt, kind, published) values (${c.store.id}, ${taken.length ? `${base}-${Date.now().toString(36)}` : base}, ${i.title}, ${i.text}, ${i.summary}, 'post', false) returning id`; await audit(q, c.store.id, c.actor, 'added', 'post', i.title); return r }); return { id: r!.id, page: `/blog/${r!.id}`, published: false } },
  }),
}
async function stockRows(c: Ctx, items: { variant_id: number; shop_id?: number; pieces: number }[]) {
  const s = c.store.id, [vs, shops, have] = await read(s, (q) => [q`select v.id, v.product_id, v.title as variant, p.title from variants v join products p on p.store_id = v.store_id and p.id = v.product_id where v.store_id = ${s} and v.id = any(${items.map((i) => i.variant_id)}::bigint[])`, q`select id, name from outlets where store_id = ${s} and active order by position, id`, q`select variant_id, outlet_id, qty from inventory where store_id = ${s} and variant_id = any(${items.map((i) => i.variant_id)}::bigint[])`] as const)
  return items.map((i) => {
    const v = vs.find((x: any) => x.id === i.variant_id), shop = i.shop_id ? shops.find((x: any) => x.id === i.shop_id) : shops.length === 1 ? shops[0] : null
    missing(v, 'size or colour'); if (!shop) throw new UserError(`Say which shop: ${shops.map((x: any) => `${x.name} (${x.id})`).join(', ')}.`)
    return { id: v.id as number, product_id: v.product_id as number, title: v.title as string, variant: v.variant === 'Default' ? '' : (v.variant as string), outlet: shop.id as number, shop: shop.name as string, qty: (have.find((h: any) => h.variant_id === v.id && h.outlet_id === shop.id)?.qty as number) ?? 0, to: i.pieces }
  })
}

export const isTool = (n: string): boolean => Object.hasOwn(TOOLS, n)
/** The JSON schema that AI apps read. */
export const schemaOf = (t: AnyTool) => { const { $schema: _s, ...s } = z.toJSONSchema(t.input, { io: 'input' }) as any; return { ...s, additionalProperties: false } as Record<string, unknown> }
/** Input that does not fit the schema comes back as a sentence the model can act on. */
export function checkInput(t: AnyTool, raw: unknown) {
  const r = t.input.safeParse(raw ?? {})
  if (r.success) return r.data
  throw new UserError(`The input does not fit: ${r.error.issues.slice(0, 4).map((i: any) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
}
export async function runTool(c: Ctx, name: string, raw: unknown): Promise<unknown> {
  const t = isTool(name) ? TOOLS[name]! : null
  if (!t) throw new UserError(`There is no tool called ${name}.`)
  if (!c.can(t.perm)) throw new UserError('The role of this person does not allow this. Only the store owner can change roles.')
  return t.run(c, checkInput(t, raw))
}
export async function previewTool(c: Ctx, name: string, raw: unknown): Promise<Preview> {
  const t = isTool(name) ? TOOLS[name]! : null
  if (!t?.preview) throw new UserError(`There is no tool called ${name}.`)
  if (!c.can(t.perm)) throw new UserError('The role of this person does not allow this. Only the store owner can change roles.')
  return t.preview(c, checkInput(t, raw))
}
export { moneyRound }
