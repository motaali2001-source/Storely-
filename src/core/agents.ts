// Lets AI apps such as Claude and ChatGPT search one shop, check delivery and fill a bag. The person always pays on the shop's own checkout.
// The catalogue tools follow the Universal Commerce Protocol (ucp.dev), so any agent that knows it can use every shop here.
import { limit } from './auth.ts'
import { listCards, search } from './catalog.ts'
import { db, json, read, tenant, UserError, type Q } from './db.ts'
import { token } from './crypto.ts'
import { date, hm, money, phone as normPhone } from './format.ts'
import { validPin } from './geo.ts'
import { cartLink } from './handlers.ts'
import type { McpServer, McpTool, Out } from './mcp.ts'
import { buildCheckout, cleanItems, fullOrder, payMethods } from './orders.ts'
import { offerText } from './pricing.ts'
import { abs, plain } from './seo.ts'
import { ORDER_STATUS, type Discount, type Img, type Option, type Outlet, type Store } from './types.ts'

export const UCP = '2026-08-25'
const DOCS = `https://ucp.dev/${UCP}`
/** What agents read first: /.well-known/ucp */
export const ucpProfile = (url: string) => ({
  ucp: {
    version: UCP, services: { 'dev.ucp.shopping': [{ version: UCP, spec: `${DOCS}/specification/overview`, transport: 'mcp', schema: `${DOCS}/services/shopping/mcp.openrpc.json`, endpoint: `${url}/mcp` }] },
    capabilities: { 'dev.ucp.shopping.catalog.search': [{ version: UCP, spec: `${DOCS}/specification/shopping/catalog/search`, schema: `${DOCS}/schemas/shopping/catalog_search.json` }], 'dev.ucp.shopping.catalog.lookup': [{ version: UCP, spec: `${DOCS}/specification/shopping/catalog/lookup`, schema: `${DOCS}/schemas/shopping/catalog_lookup.json` }] }, payment_handlers: {},
  },
})
const head = (what: 'search' | 'lookup') => ({ version: UCP, capabilities: { [`dev.ucp.shopping.catalog.${what}`]: [{ version: UCP }] } })

type Shop = Pick<Store, 'id' | 'name' | 'status' | 'timezone' | 'settings' | 'phone' | 'email' | 'theme' | 'seo'> & { url: string; outlets: Pick<Outlet, 'name' | 'address' | 'phone' | 'hours' | 'is_open' | 'pincode'>[]; collections: { handle: string; title: string }[] }
type Row = { id: number; handle: string; title: string; description: string; brand: string | null; type: string | null; options: Option[]; images: Img[]; price: number; price_max: number; mrp: number | null; rating_n: number; rating_sum: number; in_stock: boolean; variants: { id: number; title: string; o: (string | null)[]; sku: string | null; price: number; mrp: number | null; ok: boolean; image: number | null }[] }
const inr = (amount: number) => ({ amount, currency: 'INR' })
const rows = (q: Q, s: number, ids: number[]) => q<Row[]>`select p.id, p.handle, p.title, p.description, p.brand, p.type, p.options, p.images, p.price, p.price_max, p.mrp, p.rating_n, p.rating_sum, p.in_stock, v.list as variants
  from products p join lateral (select jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'o', jsonb_build_array(v.o1, v.o2, v.o3), 'sku', v.sku, 'price', v.price, 'mrp', v.mrp, 'image', v.image, 'ok', not v.track or v.backorder or coalesce((select sum(greatest(i.qty, 0)) from inventory i join outlets o on o.store_id = i.store_id and o.id = i.outlet_id and o.active where i.store_id = v.store_id and i.variant_id = v.id), 0) > 0) order by v.position, v.id) as list from variants v where v.store_id = p.store_id and v.product_id = p.id) v on true
  where p.store_id = ${s} and p.status = 'active' and p.id = any(${ids}::bigint[]) order by array_position(${ids}::bigint[], p.id)`
const variantOut = (s: Shop, p: Row, v: Row['variants'][number]) => ({
  id: `v${v.id}`, ...(v.sku ? { sku: v.sku } : {}), title: v.title === 'Default' ? p.title : v.title, description: { plain: v.title === 'Default' ? p.title : `${p.title}, ${v.title}` }, price: inr(v.price), ...(v.mrp ? { list_price: inr(v.mrp) } : {}), availability: { available: v.ok, status: v.ok ? 'in_stock' : 'out_of_stock' },
  options: p.options.map((o, i) => ({ name: o.name, label: v.o[i] ?? '' })).filter((o) => o.label), ...(v.image != null && p.images[v.image] ? { media: [{ type: 'image', url: abs(s.url, `${p.images[v.image]!.src}/960.webp`) }] } : {}), seller: { name: s.name, links: [{ type: 'refund_policy', url: `${s.url}/pages/returns` }] },
})
const productOut = (s: Shop, p: Row, full: boolean) => ({
  id: `p${p.id}`, handle: p.handle, title: p.title, description: { plain: plain(p.description || p.title, full ? 4000 : 300) }, url: `${s.url}/p/${p.handle}`, ...(p.type ? { categories: [{ value: p.type, taxonomy: 'merchant' }] } : {}), price_range: { min: inr(p.price), max: inr(p.price_max) }, media: p.images.slice(0, full ? 8 : 1).map((i) => ({ type: 'image', url: abs(s.url, `${i.src}/960.webp`), ...(i.alt ? { alt_text: i.alt } : {}) })),
  options: p.options.map((o, n) => ({ name: o.name, values: o.values.map((label) => ({ label, ...(full ? { exists: p.variants.some((v) => v.o[n] === label), available: p.variants.some((v) => v.o[n] === label && v.ok) } : {}) })) })),
  variants: p.variants.slice(0, full ? 100 : 12).map((v) => variantOut(s, p, v)), ...(p.rating_n ? { rating: { value: Math.round((p.rating_sum / p.rating_n) * 10) / 10, scale_max: 5, count: p.rating_n } } : {}),
})
/** The same in words, for the model that reads it. */
const inWords = (s: Shop, p: Row, full = false) => `${p.title}${p.brand ? ` by ${p.brand}` : ''} (p${p.id}): ${money(p.price)}${p.price_max > p.price ? ` to ${money(p.price_max)}` : ''}${p.mrp && p.mrp > p.price ? `, MRP ${money(p.mrp)}` : ''}${p.rating_n ? `, ${Math.round((p.rating_sum / p.rating_n) * 10) / 10} of 5 from ${p.rating_n} reviews` : ''}. ${p.in_stock ? 'In stock' : 'Sold out'}. ${s.url}/p/${p.handle}\n  ${p.variants.slice(0, full ? 100 : 12).map((v) => `v${v.id}${v.title === 'Default' ? '' : ` ${v.title}`}${v.price !== p.price ? ` ${money(v.price)}` : ''}${v.ok ? '' : ' (sold out)'}`).join('; ')}${full && p.description ? `\n${plain(p.description, 2500)}` : ''}`

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties: { ...properties, meta: { type: 'object', description: 'Protocol details of the calling app. Optional.' } }, required })
const ITEMS = { type: 'array', maxItems: 30, items: { type: 'object', properties: { variant_id: { type: 'string', description: 'Starts with v, from the catalogue tools' }, quantity: { type: 'integer', minimum: 1, maximum: 99 } }, required: ['variant_id'] } }
const LIST = (s: Shop): McpTool[] => [
  { name: 'search_catalog', title: 'Search products', readOnly: true, description: `Searches everything ${s.name} sells. Use it whenever someone looks for something to buy here. Results have prices in paise (₹1 = 100), sizes and colours with stock, photos and a link.`, inputSchema: obj({ query: { type: 'string', description: 'What they look for, such as "red cotton saree". Leave out to browse best sellers.' }, filters: { type: 'object', properties: { price: { type: 'object', description: 'In paise', properties: { min: { type: 'integer' }, max: { type: 'integer' } } }, categories: { type: 'array', items: { type: 'string' }, description: `Collections: ${s.collections.filter((c) => c.handle !== 'all').slice(0, 25).map((c) => c.handle).join(', ')}` } } }, pagination: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 25 }, cursor: { type: 'string' } } }, catalog: { type: 'object', description: 'The same fields, for apps that wrap them.' } }) },
  { name: 'lookup_catalog', title: 'Look up products', readOnly: true, description: 'Gets several products at once by number (p12), size or colour number (v34), SKU, or product link.', inputSchema: obj({ ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 25 }, catalog: { type: 'object' } }) },
  { name: 'get_product', title: 'Open a product', readOnly: true, description: 'Everything about one product: the full description, all photos, and every size and colour with its stock.', inputSchema: obj({ id: { type: 'string', description: 'p12, v34, a SKU or a product link' }, selected: { type: 'array', items: { type: 'object' }, description: 'Options already chosen, such as [{"name":"Size","label":"M"}]' }, catalog: { type: 'object' } }) },
  { name: 'check_delivery', title: 'Check delivery', readOnly: true, description: 'Whether, how fast and for how much the shop delivers to an Indian PIN code. With items it also checks that the shops near there have them.', inputSchema: obj({ pincode: { type: 'string', description: 'Six digits' }, items: ITEMS }, ['pincode']) },
  { name: 'about_shop', title: 'About the shop', readOnly: true, description: 'Ways to pay, returns, offers that run now, shop addresses, opening hours and how to reach a person.', inputSchema: obj({}) },
  { name: 'make_bag', title: 'Fill a bag', description: 'Puts products in a bag and gives a link. The person opens the link, enters the address and pays on the shop\'s own website. Nothing is ordered before that. Ask which size or colour they want first.', inputSchema: obj({ items: ITEMS, code: { type: 'string', description: 'A discount code, if they have one' } }, ['items']) },
  { name: 'track_order', title: 'Track an order', readOnly: true, description: 'Where an order is. Needs the order number and the mobile number it was ordered with. Ask the person for both.', inputSchema: obj({ number: { type: 'string' }, phone: { type: 'string' } }, ['number', 'phone']) },
]
const say = (text: string, data?: unknown): Out => ({ text, ...(data === undefined ? {} : { data }) }), num = (x: unknown, kind: 'p' | 'v') => { const m = new RegExp(`^${kind}?(\\d{1,15})$`).exec(String(x ?? '').trim()); return m ? Number(m[1]) : 0 }
const itemsOf = (x: unknown) => cleanItems((Array.isArray(x) ? x : []).map((i: any) => ({ v: num(i?.variant_id, 'v'), q: Number(i?.quantity) || 1 })))
/** p12, v34, a link, a handle or a SKU → products, with the one variant each id meant. */
async function find(q: Q, s: Shop, ids: string[]) {
  const asked = ids.slice(0, 25).map((raw) => { const t = String(raw).trim(), h = /\/p\/([a-z0-9-]+)/.exec(t)?.[1] ?? (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(t) ? t : null); return { raw: t, p: /^p\d+$/.test(t) ? num(t, 'p') : 0, v: /^v\d+$/.test(t) ? num(t, 'v') : 0, h } })
  const hits = await q`select id, null::bigint as v, 'p' || id as key from products where store_id = ${s.id} and id = any(${asked.map((a) => a.p)}::bigint[]) union all select id, null, 'h' || handle from products where store_id = ${s.id} and handle = any(${asked.map((a) => a.h).filter((x): x is string => !!x)}::text[])
    union all select product_id, id, 'v' || id from variants where store_id = ${s.id} and id = any(${asked.map((a) => a.v)}::bigint[]) union all select product_id, id, 's' || sku from variants where store_id = ${s.id} and sku = any(${asked.map((a) => a.raw)}::text[])`
  const got = asked.map((a) => ({ ...a, hit: hits.find((h) => h.key === `p${a.p}` || (a.h && h.key === `h${a.h}`) || h.key === `v${a.v}` || h.key === `s${a.raw}`) }))
  return { got, list: await rows(q, s.id, [...new Set(got.flatMap((g) => (g.hit ? [g.hit.id as number] : [])))]) }
}

export function agentShop(s: Shop, o: { ip: string }): McpServer {
  const store = s as unknown as Store, note = (key: string) => void db`select bump(${s.id}, 'agent', ${key})`.then(() => {}, () => {})
  const calls: Record<string, (a: any) => Promise<Out>> = {
    async search_catalog(raw) {
      const a = raw.catalog && typeof raw.catalog === 'object' ? { ...raw, ...raw.catalog } : raw, text = String(a.query ?? '').slice(0, 120), n = Math.max(1, Math.min(25, Number(a.pagination?.limit) || 10)), from = Math.max(0, Math.min(2000, Number(Buffer.from(String(a.pagination?.cursor ?? ''), 'base64url').toString()) || 0))
      const f = { min: Number(a.filters?.price?.min) || undefined, max: Number(a.filters?.price?.max) || undefined }, cats = (Array.isArray(a.filters?.categories) ? a.filters.categories : []).map((x: unknown) => String(x).toLowerCase()), c = cats.length ? s.collections.find((x) => cats.includes(x.handle) || cats.includes(x.title.toLowerCase())) : null
      const r = await tenant(s.id, async (q) => {
        let ids: number[], total: number
        if (text) { const hit = await search(q, s.id, text, c ? 200 : n + 1, from, f); ids = hit.cards.map((x) => x.id); total = hit.total; if (c) { const ok = new Set((await q`select product_id from collection_products x join collections k on k.store_id = x.store_id and k.id = x.collection_id where x.store_id = ${s.id} and k.handle = ${c.handle} and x.product_id = any(${ids}::bigint[])`).map((x) => x.product_id as number)); ids = ids.filter((x) => ok.has(x)); total = ids.length } }
        else { const [k] = c ? await q`select id from collections where store_id = ${s.id} and handle = ${c.handle}` : []; const cards = await listCards(q, s.id, { collectionId: k?.id ?? null, filters: f, sort: c ? 'featured' : 'best', limit: n + 1, offset: from }); ids = cards.map((x) => x.id); total = from + ids.length }
        return { list: await rows(q, s.id, ids.slice(0, n)), more: ids.length > n, total }
      })
      note('asked')
      return say(r.list.length ? `${r.total > r.list.length ? `Showing ${r.list.length}${text ? ` of ${r.total}` : ''}` : `${r.list.length} found`} at ${s.name}:\n${r.list.map((p) => `- ${inWords(s, p)}`).join('\n')}` : `${s.name} has nothing for "${text}". Try other or fewer words.`, { ucp: head('search'), products: r.list.map((p) => productOut(s, p, false)), pagination: { has_next_page: r.more, ...(r.more ? { cursor: Buffer.from(String(from + n)).toString('base64url') } : {}), ...(text ? { total_count: r.total } : {}) } })
    },
    async lookup_catalog(raw) {
      const ids = (raw.catalog?.ids ?? raw.ids ?? []) as string[]
      if (!Array.isArray(ids) || !ids.length || ids.length > 25) return { text: 'Give 1 to 25 ids.', bad: true }
      const r = await tenant(s.id, (q) => find(q, s, ids)); note('asked')
      const lost = r.got.filter((g) => !g.hit || !r.list.some((p) => p.id === g.hit!.id))
      return say([...r.list.map((p) => `- ${inWords(s, p)}`), ...lost.map((g) => `- ${g.raw}: not found`)].join('\n'), {
        ucp: head('lookup'), products: r.list.map((p) => { const mine = r.got.filter((g) => g.hit?.id === p.id), pick = p.variants.find((v) => mine.some((g) => g.hit!.v === v.id)) ?? p.variants.find((v) => v.ok) ?? p.variants[0]!; return { ...productOut(s, p, false), variants: [{ ...variantOut(s, p, pick), inputs: mine.map((g) => ({ id: g.raw, match: g.hit!.v === pick.id ? 'exact' : 'featured' })) }] } }),
        ...(lost.length ? { messages: lost.map((g) => ({ type: 'info', code: 'not_found', content: g.raw })) } : {}),
      })
    },
    async get_product(raw) {
      const id = String(raw.catalog?.id ?? raw.id ?? ''), r = await tenant(s.id, (q) => find(q, s, [id])), p = r.list[0]; note('asked')
      if (!p) return say(`There is no product "${id}" here.`, { ucp: { ...head('lookup'), status: 'error' }, messages: [{ type: 'error', code: 'not_found', content: 'The requested product does not exist', severity: 'unrecoverable' }] })
      const want = (Array.isArray(raw.catalog?.selected ?? raw.selected) ? (raw.catalog?.selected ?? raw.selected) : []) as { name?: string; label?: string }[], fits = p.variants.filter((v) => want.every((w) => { const i = p.options.findIndex((x) => x.name.toLowerCase() === String(w?.name).toLowerCase()); return i < 0 || String(v.o[i]).toLowerCase() === String(w.label).toLowerCase() }))
      return say(inWords(s, { ...p, variants: fits.length ? fits : p.variants }, true), { ucp: head('lookup'), product: { ...productOut(s, { ...p, variants: fits.length ? fits : p.variants }, true), options: productOut(s, p, true).options, ...(want.length ? { selected: want } : {}) } })
    },
    async check_delivery(a) {
      const pin = String(a.pincode ?? '').replace(/\s/g, '')
      if (!validPin(pin)) return { text: 'That is not an Indian PIN code. It has six digits.', bad: true }
      const c = await tenant(s.id, (q) => buildCheckout(q, store, { items: itemsOf(a.items), place: { pincode: pin } })); note('asked')
      return say(c.quotes.length ? `${s.name} delivers to ${pin}:\n${c.quotes.map((x) => `- ${x.name}: ${x.eta}, ${x.fee ? money(x.fee) : 'free'}${x.fee && x.freeAbove ? `, free from ${money(x.freeAbove)}` : ''}${x.mode === 'pickup' ? ' (collect it)' : ''}${x.tryAtDoor ? ', try it at the door' : ''}${x.cod ? ', pay on delivery possible' : ''}`).join('\n')}${c.hint ? `\n${c.hint}` : ''}` : (c.priced.lines.length && c.problem) || `${s.name} does not deliver to ${pin}.`, { pincode: pin, delivers: !!c.quotes.length, options: c.quotes.map((x) => ({ name: x.name, kind: x.mode, when: x.eta, fee: inr(x.fee), free_from: x.freeAbove == null ? null : inr(x.freeAbove), pay_on_delivery: x.cod !== false })) })
    },
    async about_shop() {
      const [pay, [offers]] = await Promise.all([tenant(s.id, (q) => payMethods(q, s.id)), read(s.id, (q) => [q<Discount[]>`select * from discounts where store_id = ${s.id} and active and (automatic or listed) and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()) and (usage_limit is null or used < usage_limit) order by automatic desc, id desc limit 10`])]), r = s.settings; note('asked')
      const shops = s.outlets.filter((x) => x.address.line1).slice(0, 12).map((x) => ({ name: x.name, address: [x.address.line1, x.address.line2, x.address.city, x.pincode].filter(Boolean).join(', '), hours: Object.entries(x.hours).map(([d, [a, b]]) => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][Number(d)]} ${hm(a)} to ${hm(b)}`) }))
      const d = { name: s.name, about: s.theme.footer.about || s.seo.description || null, website: s.url, ways_to_pay: pay.map((m) => m.label), returns: r.returnDays ? `Within ${r.returnDays} days of delivery${r.exchange ? ', or another size or colour instead' : ''}` : 'No returns', offers: offers.map((x) => ({ code: x.automatic ? null : x.code, what: offerText(x) })), shops, phone: s.phone, email: s.email, pages: s.theme.footer.links.map((l) => ({ title: l.label, url: /^https?:/.test(l.href) ? l.href : `${s.url}${l.href}` })) }
      return say([`${d.name}, ${d.website}`, d.about, `Pay by: ${d.ways_to_pay.join(', ')}`, `Returns: ${d.returns}`, d.offers.length ? `Offers now: ${d.offers.map((x) => `${x.what}${x.code ? ` with code ${x.code}` : ''}`).join('; ')}` : '', shops.length ? `Shops:\n${shops.map((x) => `- ${x.name}, ${x.address}${x.hours.length ? ` (${x.hours.join(', ')})` : ''}`).join('\n')}` : '', [d.phone, d.email].filter(Boolean).join(', ')].filter(Boolean).join('\n'), d)
    },
    async make_bag(a) {
      const items = itemsOf(a.items), code = String(a.code ?? '').trim().slice(0, 40)
      if (!items.length) return { text: 'Say which items, with the variant_id of the size or colour (it starts with v).', bad: true }
      if (s.status !== 'active') return { text: `${s.name} is not taking orders right now.`, bad: true }
      await limit(`agentbag:${s.id}:${o.ip}`, 300, 3600)
      const t = token(18), c = await tenant(s.id, async (q) => { const c = await buildCheckout(q, store, { items, coupon: code }); if (c.priced.lines.length) await q`insert into carts (store_id, token, lines, value, coupon) values (${s.id}, ${t}, ${json(c.priced.lines.map((l) => ({ v: l.variantId, q: l.qty })))}, ${c.priced.subtotal}, ${c.priced.coupon ?? null})`; return c })
      if (!c.priced.lines.length) return { text: 'None of these items is for sale here. Search again for their numbers.', bad: true }
      const link = `${cartLink(s.url, s.id, t)}&utm_source=ai-app`; note('bag')
      const short = c.priced.lines.filter((l) => !l.ok)
      return say(`The bag is ready: ${c.priced.lines.map((l) => `${l.qty} × ${l.title}${l.variant ? ` (${l.variant})` : ''} at ${money(l.price)}`).join(', ')}. ${c.priced.discount ? `Discount ${money(c.priced.discount)}. ` : ''}${c.priced.couponError && code ? `The code did not work: ${c.priced.couponError} ` : ''}Total ${money(c.priced.total)} before delivery.${short.length ? ` Not enough stock for: ${short.map((l) => l.title).join(', ')}.` : ''}\nThey finish the order here: ${link}`, { checkout_url: link, items: c.priced.lines.map((l) => ({ variant_id: `v${l.variantId}`, title: l.title, option: l.variant || null, quantity: l.qty, price: inr(l.price), enough_stock: l.ok })), discount: inr(c.priced.discount), total_before_delivery: inr(c.priced.total) })
    },
    async track_order(a) {
      await limit(`find:${s.id}:${o.ip}`, 30, 600)
      const n = Number(String(a.number ?? '').replace(/\D/g, '')), ph = normPhone(a.phone)
      if (!n || !ph) return { text: 'I need the order number and the 10-digit mobile number it was ordered with.', bad: true }
      await limit(`find:${s.id}:${ph}`, 12, 3600)
      const x = await tenant(s.id, async (q) => { const [r] = await q`select id from orders where store_id = ${s.id} and number = ${n} and phone = ${ph}`; return r ? fullOrder(q, s.id, { id: r.id }) : null })
      if (!x) return { text: 'There is no order with this number and mobile number.', bad: true }
      const by = x.parcels.map((p) => ({ status: p.status, courier: p.courier, tracking: p.awb, link: p.tracking_url })), d = { number: x.number, placed: date(x.created_at), status: ORDER_STATUS[x.status].label, promised: x.eta, items: x.items.map((i) => `${i.qty} × ${i.title}${i.variant ? ` (${i.variant})` : ''}`), parcels: by }
      return say(`Order #${d.number} from ${d.placed}: ${d.status}.${x.eta && !['delivered', 'cancelled', 'returned'].includes(x.status) ? ` Promised: ${x.eta}.` : ''} ${d.items.join(', ')}.${by.some((p) => p.tracking) ? ` ${by.filter((p) => p.tracking).map((p) => `${p.courier ?? 'Courier'} ${p.tracking}${p.link ? ` ${p.link}` : ''}`).join(', ')}.` : ''}`, d)
    },
  }
  return {
    name: `shop-${s.id}`, title: s.name, shared: true, list: () => LIST(s),
    instructions: `This is the shop ${s.name}${s.seo.description ? ` (${s.seo.description})` : ''} at ${s.url}. Search its products, check delivery to a PIN code, and fill a bag. The person pays on the shop's own website through the link from make_bag. Prices in structured data are in paise, 100 to the rupee. Always show prices in rupees and give product links.`,
    onHello: (client) => client && note(`app:${client.slice(0, 40)}`),
    call: async (name, args) => { if (!Object.hasOwn(calls, name)) return null; try { return await calls[name]!(args) } catch (e) { if (e instanceof UserError) return { text: e.message, bad: true }; console.error('[agent]', e); return { text: 'Something went wrong on our side. Try again in a moment.', bad: true } } },
  }
}
