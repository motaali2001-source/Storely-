import { token } from './crypto.ts'
import { json, UserError, type Q } from './db.ts'
import { slugify } from './format.ts'
import type { Card, Collection, Img, Option, Product, Rules, Store, Variant } from './types.ts'

// ───────────── Reading: shopper listings ─────────────
const cardCols = (q: Q) => q`p.id, p.handle, p.title, p.brand, p.price, p.price_max, p.mrp, p.off_pct, p.in_stock, p.rating_n, p.rating_sum, p.images -> 0 as image, p.images -> 1 as image2`

export const SORTS = { featured: 'Featured', new: 'Newest', best: 'Best selling', rated: 'Best rated', price: 'Price, low to high', '-price': 'Price, high to low', off: 'Biggest discount' } as const
export type Sort = keyof typeof SORTS
export type Filters = { facets?: Record<string, string[]>; brands?: string[]; min?: number; max?: number; inStock?: boolean; off?: number }

const picked = (q: Q, f: Filters) => q`${Object.entries(f.facets ?? {}).filter(([, v]) => v.length).map(([k, v]) => q`and p.facets && ${v.map((x) => `${k}:${x}`)}::text[]`).reduce((a, b) => q`${a} ${b}`, q``)}
  ${f.brands?.length ? q`and p.brand = any(${f.brands}::text[])` : q``}
  ${f.min != null ? q`and p.price >= ${f.min}` : q``} ${f.max != null ? q`and p.price <= ${f.max}` : q``}
  ${f.inStock ? q`and p.in_stock` : q``} ${f.off ? q`and p.off_pct >= ${f.off}` : q``}`
const where = (q: Q, storeId: number, f: Filters = {}) => q`p.store_id = ${storeId} and p.status = 'active' ${picked(q, f)}`

const order = (q: Q, sort: string, inCollection: boolean) =>
  sort === 'price' ? q`p.price, p.id` : sort === '-price' ? q`p.price desc, p.id desc` : sort === 'best' ? q`p.sold desc, p.id desc` : sort === 'rated' ? q`p.rated desc, p.id desc`
    : sort === 'off' ? q`p.off_pct desc, p.id desc` : sort === 'featured' && inCollection ? q`cp.position, cp.product_id desc` : q`p.published_at desc, p.id desc`

/** `collectionId: null` means every live product. */
export function listCards(q: Q, storeId: number, o: { collectionId?: number | null; filters?: Filters; sort?: string; limit?: number; offset?: number }) {
  const cid = o.collectionId ?? null
  return q<Card[]>`select ${cardCols(q)} from my_products p
    ${cid ? q`join collection_products cp on cp.store_id = p.store_id and cp.product_id = p.id and cp.collection_id = ${cid}` : q``}
    where ${where(q, storeId, o.filters)} order by ${order(q, o.sort ?? 'featured', !!cid)} limit ${o.limit ?? 24} offset ${o.offset ?? 0}`
}
export function countCards(q: Q, storeId: number, o: { collectionId?: number | null; filters?: Filters }) {
  const cid = o.collectionId ?? null
  return q<{ n: number }[]>`select count(*)::int as n from my_products p
    ${cid ? q`join collection_products cp on cp.store_id = p.store_id and cp.product_id = p.id and cp.collection_id = ${cid}` : q``}
    where ${where(q, storeId, o.filters)}`
}
export type FacetRow = { kind: 'facet' | 'brand' | 'price'; name: string; n: number }
/** Filter choices with counts. Computed once per collection and cached until the catalogue changes. */
export function facetCounts(q: Q, storeId: number, collectionId: number | null) {
  return q<FacetRow[]>`with set as materialized (select p.facets, p.brand, p.price from products p
      ${collectionId ? q`join collection_products cp on cp.store_id = p.store_id and cp.product_id = p.id and cp.collection_id = ${collectionId}` : q``}
      where p.store_id = ${storeId} and p.status = 'active')
    (select 'facet' as kind, f as name, count(*)::int as n from set, unnest(facets) f group by f order by n desc limit 120)
    union all (select 'brand', brand, count(*)::int from set where brand is not null group by brand order by 3 desc limit 40)
    union all (select 'price', 'min', coalesce(min(price), 0) from set) union all (select 'price', 'max', coalesce(max(price), 0) from set)`
}

export const productByHandle = (q: Q, storeId: number, handle: string) => q<Product[]>`select * from products where store_id = ${storeId} and handle = ${handle} and status = 'active'`
export const variantsOf = (q: Q, storeId: number, productId: number) => q<Variant[]>`select v.*, coalesce((select sum(greatest(i.qty, 0)) from inventory i
    join outlets o on o.store_id = i.store_id and o.id = i.outlet_id and o.active where i.store_id = v.store_id and i.variant_id = v.id), 0)::int as qty
  from variants v where v.store_id = ${storeId} and v.product_id = ${productId} order by v.position, v.id`

export const related = (q: Q, storeId: number, p: Pick<Product, 'id' | 'type' | 'brand' | 'tags'>, limit = 8) => q<Card[]>`select ${cardCols(q)} from (
    select p.*, (p.type is not distinct from ${p.type})::int * 3 + (p.brand is not distinct from ${p.brand})::int + cardinality(array(select unnest(p.tags) intersect select unnest(${p.tags}::text[]))) as score
    from (select * from products where store_id = ${storeId} and status = 'active' and in_stock and id <> ${p.id} order by published_at desc, id desc limit 300) p
  ) p order by score desc, sold desc, id desc limit ${limit}`

/** Tiles for products a phone remembers: saved, or looked at lately. Same order as asked. */
export const cardsByIds = (q: Q, storeId: number, ids: number[]) => q<Card[]>`select ${cardCols(q)} from products p where p.store_id = ${storeId} and p.id = any(${ids}::bigint[]) and p.status = 'active' order by array_position(${ids}::bigint[], p.id)`
/** What people put in the same bag, from the last 400 orders with this product. Two orders can be chance, so it takes at least two. */
export const together = (q: Q, storeId: number, productId: number, limit = 4) => q<Card[]>`with last as materialized (select distinct order_id from (select order_id from order_items where store_id = ${storeId} and product_id = ${productId} order by id desc limit 400) x),
    w as (select i.product_id, count(distinct i.order_id)::int as n from last l join order_items i on i.store_id = ${storeId} and i.order_id = l.order_id where i.product_id is not null and i.product_id <> ${productId} group by 1 having count(distinct i.order_id) >= 2 order by n desc limit 20)
  select ${cardCols(q)} from w join products p on p.store_id = ${storeId} and p.id = w.product_id where p.status = 'active' and p.in_stock order by w.n desc, p.sold desc limit ${limit}`

// ───────────── Search ─────────────
// Words Indian shoppers spell in more than one way.
const SAME = [['saree', 'sari'], ['kurta', 'kurtha'], ['kurti', 'kurtis'], ['lehenga', 'lehnga', 'ghagra'], ['salwar', 'shalwar'], ['sherwani', 'shervani'], ['dupatta', 'chunni', 'odhni'], ['tshirt', 'tee'], ['jeans', 'denim'], ['trouser', 'pant', 'pants'],
  ['sandal', 'chappal', 'slipper'], ['mobile', 'phone'], ['earphone', 'headphone', 'earbuds'], ['purse', 'handbag'], ['watch', 'ghadi'], ['blanket', 'kambal'], ['spice', 'masala'], ['kids', 'children'], ['grey', 'gray'], ['colour', 'color']]
const syn = new Map(SAME.flatMap((g) => g.map((w) => [w, g] as const)))
export const searchWords = (s: string) => s.toLowerCase().replace(/t[\s-]shirt/g, 'tshirt').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim().split(' ').filter(Boolean).slice(0, 8)
export function tsquery(input: string) {
  return searchWords(input).map((w) => { const g = syn.get(w) ?? (w.endsWith('s') ? syn.get(w.slice(0, -1)) : undefined); return `(${[...new Set([w, ...(g ?? [])])].map((x) => `${x}:*`).join(' | ')})` }).join(' & ')
}
/** Ranks at most 2,000 matches, so a one-letter search stays as quick as a precise one. */
export function searchCards(q: Q, storeId: number, input: string, limit = 24, offset = 0, f: Filters = {}) {
  return q<(Card & { full: number })[]>`with hits as materialized (select p.* from my_products p where p.store_id = ${storeId} and p.search @@ to_tsquery('english', ${tsquery(input)}) and p.status = 'active' ${picked(q, f)} limit 2000)
    select ${cardCols(q)}, count(*) over ()::int as full from hits p
    order by ts_rank_cd(p.search, to_tsquery('english', ${tsquery(input)})) * (case when p.in_stock then 1 else 0.2 end) + ln(p.sold + 1) * 0.04 desc, p.id desc limit ${limit} offset ${offset}`
}
/** Catches typos: "shervani", "handbg". Runs only when the exact search finds nothing. */
export function fuzzyCards(q: Q, storeId: number, input: string, limit = 24, f: Filters = {}) {
  const s = searchWords(input).join(' ')
  return q<(Card & { full: number })[]>`select ${cardCols(q)}, count(*) over ()::int as full from my_products p
    where p.store_id = ${storeId} and p.title %> ${s} and p.status = 'active' ${picked(q, f)} order by word_similarity(${s}, p.title) desc, p.sold desc limit ${limit}`
}
export async function search(q: Q, storeId: number, input: string, limit = 24, offset = 0, f: Filters = {}) {
  // One letter matches half the shop, so it is not a search yet.
  if (searchWords(input).join('').length < 2) return { cards: [] as Card[], total: 0, fuzzy: false }
  const exact = await searchCards(q, storeId, input, limit, offset, f)
  if (exact.length || offset) return { cards: [...exact] as Card[], total: exact[0]?.full ?? 0, fuzzy: false }
  await q`select set_config('pg_trgm.word_similarity_threshold', '0.38', true)`
  const near = await fuzzyCards(q, storeId, input, limit, f)
  return { cards: [...near] as Card[], total: near[0]?.full ?? 0, fuzzy: true }
}

// ───────────── Writing: products ─────────────
export type VariantInput = {
  id?: number | null; o1?: string | null; o2?: string | null; o3?: string | null; sku?: string | null; barcode?: string | null; price: number; mrp?: number | null; cost?: number | null
  weight_g?: number; track?: boolean; backorder?: boolean; image?: number | null; stock?: Record<string, number>
}
export type ProductInput = {
  title: string; handle?: string; description?: string; brand?: string | null; type?: string | null; status: Product['status']; tags?: string[]; options?: Option[]; images?: Img[]; attrs?: [string, string][]
  hsn?: string | null; tax_bps?: number | null; seo_title?: string | null; seo_description?: string | null; outlet_id?: number | null; collections?: number[]; variants: VariantInput[]
}

export async function freeHandle(q: Q, table: 'products' | 'collections' | 'pages', storeId: number, wanted: string, selfId?: number) {
  const base = slugify(wanted) || 'item', tries = [base, ...Array.from({ length: 60 }, (_, i) => `${base}-${i + 2}`)]
  const taken = new Set((await q`select handle from ${q(table)} where store_id = ${storeId} and handle = any(${tries}::text[]) ${selfId ? q`and id <> ${selfId}` : q``}`).map((r) => r.handle))
  return tries.find((t) => !taken.has(t)) ?? `${base}-${token(4).toLowerCase().replace(/[^a-z0-9]/g, '0')}`
}
/** Brands, types and tags to suggest while typing, from the 2,000 products changed last. */
export const suggestions = (q: Q, storeId: number) => q<{ brands: string[]; types: string[]; tags: string[] }[]>`with recent as materialized (select brand, type, tags from products where store_id = ${storeId} order by updated_at desc, id desc limit 2000)
  select array(select distinct brand from recent where brand is not null order by 1 limit 100) as brands, array(select distinct type from recent where type is not null order by 1 limit 100) as types, array(select distinct unnest(tags) from recent order by 1 limit 150) as tags`
export async function moved(q: Q, storeId: number, from: string, to: string) {
  await q`delete from redirects where store_id = ${storeId} and from_path = ${to}`
  await q`update redirects set to_path = ${to} where store_id = ${storeId} and to_path = ${from}`
  await q`insert into redirects (store_id, from_path, to_path) values (${storeId}, ${from}, ${to}) on conflict (store_id, from_path) do update set to_path = excluded.to_path`
}

const variantTitle = (v: VariantInput) => [v.o1, v.o2, v.o3].filter(Boolean).join(' / ') || 'Default'

export async function saveProduct(q: Q, storeId: number, input: ProductInput, id: number | null, actor: string): Promise<Product> {
  const title = input.title.trim()
  if (!title) throw new UserError('Give the product a name.', 'title')
  if (!input.variants.length) throw new UserError('Add a price.', 'price')
  if (input.variants.length > 150) throw new UserError('A product can have up to 150 combinations.', 'options')
  const seen = new Set<string>()
  for (const v of input.variants) {
    const k = variantTitle(v)
    if (seen.has(k)) throw new UserError(`"${k}" is listed twice.`, 'options')
    seen.add(k)
    if (v.price < 0 || v.price > 1e9) throw new UserError('Check the prices.', 'price')
  }
  const [old] = id ? await q<Product[]>`select * from products where store_id = ${storeId} and id = ${id} for update` : []
  if (id && !old) throw new UserError('This product no longer exists.')
  const handle = await freeHandle(q, 'products', storeId, input.handle || old?.handle || title, id ?? undefined)
  const row = {
    title, handle, description: input.description ?? '', brand: input.brand?.trim() || null, type: input.type?.trim() || null, status: input.status,
    tags: [...new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 40), options: json(input.options ?? []), images: json(input.images ?? []), attrs: json(input.attrs ?? []),
    hsn: input.hsn || null, tax_bps: input.tax_bps ?? null, seo_title: input.seo_title || null, seo_description: input.seo_description || null, outlet_id: input.outlet_id ?? null,
    updated_at: new Date(), published_at: input.status === 'active' ? (old?.published_at ?? new Date()) : (old?.published_at ?? null),
  }
  const [p] = old
    ? await q<Product[]>`update products set ${q(row as any)} where store_id = ${storeId} and id = ${old.id} returning *`
    : await q<Product[]>`insert into products ${q({ store_id: storeId, ...row } as any)} returning *`
  if (old && old.handle !== handle) await moved(q, storeId, `/p/${old.handle}`, `/p/${handle}`)

  const kept: number[] = []
  const existing = old ? await q`select id, o1, o2, o3 from variants where store_id = ${storeId} and product_id = ${old.id}` : []
  const byKey = new Map(existing.map((v) => [variantTitle(v as any), v.id as number]))
  const ids = new Set(existing.map((v) => v.id as number))
  for (const [i, v] of input.variants.entries()) {
    const vid = v.id && ids.has(v.id) ? v.id : byKey.get(variantTitle(v))
    const vr = {
      title: variantTitle(v), o1: v.o1 || null, o2: v.o2 || null, o3: v.o3 || null, sku: v.sku?.trim() || null, barcode: v.barcode?.trim() || null, price: v.price,
      mrp: v.mrp && v.mrp > v.price ? v.mrp : null, cost: v.cost ?? null, weight_g: v.weight_g ?? 0, track: v.track ?? true, backorder: v.backorder ?? false, image: v.image ?? null, position: i,
    }
    const [saved] = vid && !kept.includes(vid)
      ? await q`update variants set ${q(vr as any)} where store_id = ${storeId} and id = ${vid} returning id`
      : await q`insert into variants ${q({ store_id: storeId, product_id: p!.id, ...vr } as any)} returning id`
    kept.push(saved!.id)
    for (const [outlet, qty] of Object.entries(v.stock ?? {})) await setStock(q, storeId, saved!.id, Number(outlet), qty, 'edit', actor)
  }
  if (old) await q`delete from variants where store_id = ${storeId} and product_id = ${p!.id} and not (id = any(${kept}::bigint[]))`
  if (input.collections) {
    await q`delete from collection_products cp using collections c where cp.store_id = ${storeId} and cp.product_id = ${p!.id} and c.store_id = cp.store_id and c.id = cp.collection_id and c.kind = 'manual' and not (c.id = any(${input.collections}::bigint[]))`
    if (input.collections.length) await q`insert into collection_products (store_id, collection_id, product_id, position) select ${storeId}, c.id, ${p!.id}, 0 from collections c where c.store_id = ${storeId} and c.kind = 'manual' and c.id = any(${input.collections}::bigint[]) on conflict do nothing`
  }
  await syncSmart(q, storeId, { productId: p!.id })
  return (await q<Product[]>`select * from products where store_id = ${storeId} and id = ${p!.id}`)[0]!
}

// ───────────── New prices for many products at once ─────────────
export type PriceMove = { variant_id: number; product_id: number; title: string; variant: string; price: number; mrp: number | null; to: number; toMrp: number | null }
export type PriceRule = { productIds: number[]; percent?: number | null; set?: number | null; ends9?: boolean; keepOld?: boolean }
/** What the new prices would be. Showing them first and saving them use the same sums, so nobody gets a surprise. */
export async function planPrices(q: Q, storeId: number, r: PriceRule): Promise<PriceMove[]> {
  if (!r.productIds.length) throw new UserError('Pick at least one product.')
  if (r.productIds.length > 500) throw new UserError('Change at most 500 products at a time.')
  if ((r.percent == null) === (r.set == null)) throw new UserError('Enter a percentage or a new price.', 'value')
  if (r.percent != null && !(r.percent >= -90 && r.percent <= 500 && r.percent !== 0)) throw new UserError('Enter a percentage from -90 to 500.', 'value')
  if (r.set != null && !(r.set >= 100 && r.set <= 1e9)) throw new UserError('Enter a price of ₹1 or more.', 'value')
  const rows = await q`select v.id, v.product_id, p.title, v.title as variant, v.price, v.mrp from products p join variants v on v.store_id = p.store_id and v.product_id = p.id where p.store_id = ${storeId} and p.id = any(${r.productIds}::bigint[]) order by p.title, p.id, v.position`
  return rows.map((v) => {
    let to = r.set ?? Math.max(100, Math.round((v.price * (100 + r.percent!)) / 10000) * 100)
    if (r.ends9 && to >= 2000) to = Math.max(900, Math.round((to - 900) / 1000) * 1000 + 900)
    const mrp = r.keepOld && to < v.price ? Math.max(v.mrp ?? 0, v.price) : v.mrp
    return { variant_id: v.id, product_id: v.product_id, title: v.title, variant: v.variant === 'Default' ? '' : v.variant, price: v.price, mrp: v.mrp, to, toMrp: mrp && mrp > to ? mrp : null } as PriceMove
  }).filter((m) => m.to !== m.price || m.toMrp !== m.mrp)
}
export async function changePrices(q: Q, storeId: number, r: PriceRule): Promise<{ moves: PriceMove[]; productIds: number[] }> {
  const moves = await planPrices(q, storeId, r), productIds = [...new Set(moves.map((m) => m.product_id))]
  if (moves.length) {
    await q`update variants v set price = x.price, mrp = x.mrp from unnest(${moves.map((m) => m.variant_id)}::bigint[], ${moves.map((m) => m.to)}::int[], ${moves.map((m) => m.toMrp)}::int[]) as x (id, price, mrp) where v.store_id = ${storeId} and v.id = x.id`
    await q`update products set updated_at = now() where store_id = ${storeId} and id = any(${productIds}::bigint[])`
    await syncSmart(q, storeId, { productIds })
  }
  return { moves, productIds }
}

// ───────────── Stock ─────────────
export async function setStock(q: Q, storeId: number, variantId: number, outletId: number, qty: number, reason: string, actor: string) {
  const n = Math.max(-1e6, Math.min(1e6, Math.round(qty)))
  await q`with old as (select qty from inventory where store_id = ${storeId} and variant_id = ${variantId} and outlet_id = ${outletId} for update),
      up as (insert into inventory (store_id, variant_id, outlet_id, qty) values (${storeId}, ${variantId}, ${outletId}, ${n})
        on conflict (store_id, variant_id, outlet_id) do update set qty = excluded.qty, updated_at = now() returning qty)
    insert into stock_moves (store_id, variant_id, outlet_id, delta, reason, actor)
      select ${storeId}, ${variantId}, ${outletId}, up.qty - coalesce((select qty from old), 0), ${reason}, ${actor} from up where up.qty <> coalesce((select qty from old), 0)`
  if (n > 0) await wake(q, storeId, variantId)
}
/** Anyone waiting for this size or colour gets a message soon after the piece arrives. One look at a tiny index. */
const wake = (q: Q, storeId: number, variantId: number) => q`insert into jobs (store_id, kind, payload, run_at, dedupe) select ${storeId}, 'stock.back', jsonb_build_object('variantId', ${variantId}::bigint), now() + interval '2 minutes', ${`back:${storeId}:${variantId}`}
  where exists (select 1 from stock_alerts where store_id = ${storeId} and variant_id = ${variantId} and sent_at is null) on conflict do nothing`
/** Takes or returns stock. Taking fails (returns false) rather than going below zero, whatever else is happening at that moment. */
export async function moveStock(q: Q, storeId: number, m: { variantId: number; outletId: number; delta: number }, reason: string, ref: string, actor: string): Promise<boolean> {
  const [v] = await q`select track, backorder from variants where store_id = ${storeId} and id = ${m.variantId}`
  if (!v) return m.delta > 0
  if (!v.track) return true
  await q`insert into inventory (store_id, variant_id, outlet_id) values (${storeId}, ${m.variantId}, ${m.outletId}) on conflict do nothing`
  const [r] = await q`update inventory set qty = qty + ${m.delta}, updated_at = now() where store_id = ${storeId} and variant_id = ${m.variantId} and outlet_id = ${m.outletId}
    and (${m.delta > 0 || v.backorder} or qty + ${m.delta} >= 0) returning qty`
  if (!r) return false
  await q`insert into stock_moves (store_id, variant_id, outlet_id, delta, reason, ref, actor) values (${storeId}, ${m.variantId}, ${m.outletId}, ${m.delta}, ${reason}, ${ref}, ${actor})`
  if (m.delta > 0) await wake(q, storeId, m.variantId)
  return true
}

// ───────────── Collections ─────────────
const ruleSql = (q: Q, r: Rules['rules'][number]) => {
  const v = r.value.trim(), n = Math.round(Number(v) * (r.field === 'price' ? 100 : 1)) || 0
  switch (r.field) {
    case 'tag': return r.op === 'not' ? q`not (p.tags @> ${[v]}::text[])` : q`p.tags @> ${[v]}::text[]`
    case 'brand': return r.op === 'not' ? q`p.brand is distinct from ${v}` : q`p.brand = ${v}`
    case 'type': return r.op === 'not' ? q`p.type is distinct from ${v}` : q`p.type = ${v}`
    case 'title': return q`p.title ilike ${'%' + v.replace(/[%_\\]/g, '\\$&') + '%'}`
    case 'price': return r.op === 'gt' ? q`p.price > ${n}` : q`p.price < ${n}`
    case 'off': return q`p.off_pct >= ${n}`
  }
}
/** Smart collections are stored as plain membership rows, so opening one costs the same as a manual collection. */
export async function syncSmart(q: Q, storeId: number, only: { productId?: number; productIds?: number[]; collectionId?: number } = {}) {
  const cs = await q<Collection[]>`select * from collections where store_id = ${storeId} and kind = 'smart' and handle <> 'all' ${only.collectionId ? q`and id = ${only.collectionId}` : q``}`
  for (const c of cs) {
    const rules = c.rules.rules.filter((r) => r.value.trim())
    const match = !rules.length ? q`false` : rules.map((r) => ruleSql(q, r)).reduce((a, b) => (c.rules.match === 'any' ? q`${a} or ${b}` : q`${a} and ${b}`))
    const scope = only.productId ? q`and p.id = ${only.productId}` : only.productIds ? q`and p.id = any(${only.productIds}::bigint[])` : q``
    await q`delete from collection_products cp using products p where cp.store_id = ${storeId} and cp.collection_id = ${c.id} and p.store_id = cp.store_id and p.id = cp.product_id ${scope} and not coalesce(${match}, false)`
    await q`insert into collection_products (store_id, collection_id, product_id) select ${storeId}, ${c.id}, p.id from my_products p where p.store_id = ${storeId} ${scope} and (${match}) on conflict do nothing`
  }
}
export async function saveCollection(q: Q, storeId: number, i: Pick<Collection, 'title' | 'description' | 'kind' | 'sort' | 'active'> & { handle?: string; image?: string | null; rules?: Rules; seo_title?: string | null; seo_description?: string | null; products?: number[] }, id: number | null) {
  if (!i.title.trim()) throw new UserError('Give the collection a name.', 'title')
  const [old] = id ? await q<Collection[]>`select * from collections where store_id = ${storeId} and id = ${id}` : []
  const handle = old?.handle === 'all' ? 'all' : await freeHandle(q, 'collections', storeId, i.handle || old?.handle || i.title, id ?? undefined)
  const row = { title: i.title.trim(), handle, description: i.description, image: i.image ?? null, kind: old?.handle === 'all' ? 'smart' : i.kind, rules: json(i.rules ?? { match: 'all', rules: [] }), sort: i.sort, active: i.active, seo_title: i.seo_title || null, seo_description: i.seo_description || null, updated_at: new Date() }
  const [c] = old ? await q<Collection[]>`update collections set ${q(row as any)} where store_id = ${storeId} and id = ${old.id} returning *`
    : await q<Collection[]>`insert into collections ${q({ store_id: storeId, ...row, position: 100 } as any)} returning *`
  if (old && old.handle !== handle) await moved(q, storeId, `/c/${old.handle}`, `/c/${handle}`)
  if (c!.kind === 'smart') await syncSmart(q, storeId, { collectionId: c!.id })
  else if (i.products) {
    await q`delete from collection_products where store_id = ${storeId} and collection_id = ${c!.id}`
    if (i.products.length) await q`insert into collection_products (store_id, collection_id, product_id, position) select ${storeId}, ${c!.id}, p.id, x.n::int from unnest(${i.products}::bigint[]) with ordinality x (id, n) join products p on p.store_id = ${storeId} and p.id = x.id on conflict do nothing`
  }
  return c!
}

// ───────────── CSV ─────────────
/** Rows keep their real position in the file, so an error message points at the line you see in Excel. */
function csvRows(text: string): { n: number; cells: string[] }[] {
  const rows: { n: number; cells: string[] }[] = []; let row: string[] = [], cell = '', quoted = false, n = 0
  const end = () => { n++; row.push(cell); cell = ''; if (row.some((c) => c.trim())) rows.push({ n, cells: row }); row = [] }
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!
    if (quoted) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch }
    else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; end() }
    else cell += ch
  }
  end()
  return rows
}
export function parseCsvRows(text: string): { n: number; data: Record<string, string> }[] {
  const rows = csvRows(text), head = (rows.shift()?.cells ?? []).map((h) => h.trim().toLowerCase())
  return rows.map((r) => ({ n: r.n, data: Object.fromEntries(head.map((h, i) => [h, (r.cells[i] ?? '').trim()])) }))
}
export const parseCsv = (text: string) => parseCsvRows(text).map((r) => r.data)
/** Leading = + - @ would run as a formula when the file is opened in Excel, so those cells get a quote mark. */
export const csvCell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export const toCsv = (head: string[], rows: unknown[][]) => '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')

export type ImportItem = ProductInput & { handle: string; imageUrls: string[]; row: number }
/** Reads our own export and Shopify's product export, so a brand can move over with one file. */
export function readImport(text: string, outletId: number): { items: ImportItem[]; errors: { row: number; message: string }[] } {
  const rows = parseCsvRows(text), errors: { row: number; message: string }[] = [], byHandle = new Map<string, ImportItem>()
  const pick = (r: Record<string, string>, ...keys: string[]) => { for (const k of keys) if (r[k]) return r[k]!; return '' }
  const cash = (v: string) => { const n = Number(v.replace(/[₹,\s]/g, '')); return v && Number.isFinite(n) ? Math.round(n * 100) : null }
  if (!rows.length) return { items: [], errors: [{ row: 1, message: 'The file has no rows.' }] }
  let last = ''
  rows.forEach(({ n: row, data: r }) => {
    const title = pick(r, 'title', 'name', 'product'), handle = slugify(pick(r, 'handle', 'url handle')) || (title ? slugify(title) : last)
    if (!handle) return void errors.push({ row, message: 'No title or handle.' })
    last = handle
    let p = byHandle.get(handle)
    if (!p) {
      if (!title) return void errors.push({ row, message: `The first row for "${handle}" needs a title.` })
      const status = pick(r, 'status').toLowerCase(), published = pick(r, 'published', 'published on online store').toLowerCase()
      const names = [1, 2, 3].map((n) => pick(r, `option${n} name`)).filter((n) => n && n.toLowerCase() !== 'title')
      p = {
        row, handle, title, description: pick(r, 'body (html)', 'description', 'body').replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim(),
        brand: pick(r, 'vendor', 'brand') || null, type: pick(r, 'type', 'product type', 'category') || null, tags: pick(r, 'tags').split(',').map((t) => t.trim()).filter(Boolean),
        status: status === 'archived' ? 'archived' : status === 'draft' || published === 'false' ? 'draft' : 'active', options: names.map((name) => ({ name, values: [] })), variants: [], imageUrls: [], images: [],
        hsn: pick(r, 'hsn', 'hsn code') || null, seo_title: pick(r, 'seo title') || null, seo_description: pick(r, 'seo description') || null,
      }
      byHandle.set(handle, p)
    }
    const img = pick(r, 'image src', 'product image url', 'image', 'image url')
    if (/^https:\/\//.test(img) && !p.imageUrls.includes(img)) p.imageUrls.push(img)
    const cost = cash(pick(r, 'variant price', 'price', 'selling price'))
    if (cost == null) { if (!img || !p.variants.length) errors.push({ row, message: `"${p.title}" has no price on this row.` }); return }
    const opts = p.options!.map((o, n) => { const v = pick(r, `option${n + 1} value`); if (v && !o.values.includes(v)) o.values.push(v); return v || null })
    p.variants.push({
      o1: opts[0] ?? null, o2: opts[1] ?? null, o3: opts[2] ?? null, sku: pick(r, 'variant sku', 'sku') || null, barcode: pick(r, 'variant barcode', 'barcode').replace(/^'/, '') || null, price: cost,
      mrp: cash(pick(r, 'variant compare at price', 'compare-at price', 'mrp')), cost: cash(pick(r, 'cost per item', 'cost')), weight_g: Math.round(Number(pick(r, 'variant grams', 'weight value (grams)', 'weight')) || 0),
      backorder: pick(r, 'variant inventory policy', 'continue selling when out of stock').toLowerCase() === 'continue', stock: { [outletId]: Math.round(Number(pick(r, 'variant inventory qty', 'inventory quantity', 'stock', 'qty')) || 0) },
    })
  })
  const items = [...byHandle.values()].filter((p) => p.variants.length)
  return { items, errors }
}
