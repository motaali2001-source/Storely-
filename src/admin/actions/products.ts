'use server'
import { redirect } from 'next/navigation'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { changePrices, planPrices, readImport, saveCollection, saveProduct, setStock, type PriceRule } from '#core/catalog.ts'
import { tenant, UserError } from '#core/db.ts'
import { enqueue } from '#core/jobs.ts'
import { assertRoom, audit } from '#core/stores.ts'
import type { Product } from '#core/types.ts'
import { attempt, kick, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { edit } from '#web/session.ts'

const S = (n: number) => z.string().trim().max(n), opt = S(120).nullish()
const image = z.object({ src: z.string().max(300).regex(/^(\/media\/|https:\/\/)/), w: z.number().int().positive(), h: z.number().int().positive(), alt: S(200).optional(), tone: z.string().max(9).optional() })
const product = z.object({
  title: S(200), handle: S(80).optional(), description: S(20_000).default(''), brand: opt, type: opt, status: z.enum(['active', 'draft', 'archived']), tags: z.array(S(60)).max(40).default([]),
  options: z.array(z.object({ name: S(40).min(1), values: z.array(S(80).min(1)).min(1).max(60) })).max(3).default([]), images: z.array(image).max(20).default([]), attrs: z.array(z.tuple([S(60), S(300)])).max(40).default([]),
  hsn: S(12).nullish(), tax_bps: z.number().int().min(-1).max(4000).nullish(), seo_title: S(120).nullish(), seo_description: S(320).nullish(), outlet_id: z.number().int().nullish(), collections: z.array(z.number().int()).max(100).optional(),
  variants: z.array(z.object({ id: z.number().int().nullish(), o1: opt, o2: opt, o3: opt, sku: S(80).nullish(), barcode: S(40).nullish(), price: z.number().int().min(0).max(1e9), mrp: z.number().int().min(0).max(1e9).nullish(), cost: z.number().int().min(0).max(1e9).nullish(), weight_g: z.number().int().min(0).max(1e6).optional(), track: z.boolean().optional(), backorder: z.boolean().optional(), image: z.number().int().min(0).nullish(), stock: z.record(z.string(), z.number().int()).optional() })).min(1).max(150),
})
const parse = <T,>(schema: z.ZodType<T>, raw: string): T => { const r = schema.safeParse(JSON.parse(raw)); if (!r.success) { const i = r.error.issues[0]!; throw new UserError(`Check ${i.path.filter((x) => typeof x === 'string').join(' ') || 'the form'}: ${i.message.toLowerCase()}.`) } return r.data }

export async function putProduct(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'products'), input = parse(product, str(f, 'data'))
    if (!id && input.status !== 'archived') await assertRoom(s.store, 'products')
    const p = await tenant(s.store.id, async (q) => {
      const p = await saveProduct(q, s.store.id, input as any, id, s.actor)
      await audit(q, s.store.id, s.actor, id ? 'changed' : 'added', 'product', p.id, { title: p.title, price: p.price })
      if (p.status === 'active') await enqueue(q, s.store.id, 'indexnow', { paths: [`/p/${p.handle}`] }, { dedupe: `index:${s.store.id}:${p.id}` })
      return p
    })
    now(tag.catalog(s.store.id), tag.product(s.store.id, p.id)); kick(); refresh()
    return id ? 'Product saved' : { ok: 'Product added', data: { to: `/admin/${slug}/products/${p.id}?new=1` } }
  })
}
export async function bulkProducts(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'products'), to = str(f, 'to'), ids = f.getAll('id').map(Number).filter(Boolean).slice(0, 200)
    if (!ids.length) throw new UserError('Tick at least one product first.')
    if (!['active', 'draft', 'archived'].includes(to)) throw new UserError('Unknown choice.')
    const rows = await tenant(s.store.id, async (q) => { const rows = await q<Product[]>`update products set status = ${to}, published_at = case when ${to} = 'active' then coalesce(published_at, now()) else published_at end, updated_at = now() where store_id = ${s.store.id} and id = any(${ids}::bigint[]) returning id, handle`; await audit(q, s.store.id, s.actor, `set ${to}`, 'product', null, { ids }); await enqueue(q, s.store.id, 'indexnow', { paths: rows.map((r) => `/p/${r.handle}`) }); return rows })
    now(tag.catalog(s.store.id), ...rows.map((r) => tag.product(s.store.id, r.id))); refresh()
    return `${rows.length} ${rows.length === 1 ? 'product' : 'products'} updated`
  })
}
const rule = (x: any): PriceRule => ({ productIds: (Array.isArray(x?.productIds) ? x.productIds : []).map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0).slice(0, 500), percent: x?.percent == null ? null : Number(x.percent), set: x?.set == null ? null : Math.round(Number(x.set)), ends9: !!x?.ends9, keepOld: !!x?.keepOld })
/** What the new prices would be, before anyone says yes. */
export async function seePrices(slug: string, x: unknown): Promise<State> { return attempt(async () => { const s = await edit(slug, 'products'), m = await tenant(s.store.id, (q) => planPrices(q, s.store.id, rule(x))); return { data: { n: m.length, list: m.slice(0, 40).map(({ title, variant, price, to }) => ({ title, variant, price, to })) } } }) }
export async function putPrices(slug: string, x: unknown): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'products'), r = rule(x), d = await tenant(s.store.id, async (q) => { const d = await changePrices(q, s.store.id, r); await audit(q, s.store.id, s.actor, 'changed prices of', 'product', null, { products: d.productIds.length, percent: r.percent, price: r.set }); return d })
    now(tag.catalog(s.store.id), ...d.productIds.map((p) => tag.product(s.store.id, p))); return `${d.moves.length} ${d.moves.length === 1 ? 'price' : 'prices'} changed`
  })
}
export async function dropProduct(slug: string, id: number): Promise<State> {
  let ok = false
  const r = await attempt(async () => {
    const s = await edit(slug, 'products')
    await tenant(s.store.id, async (q) => { const [p] = await q`delete from products where store_id = ${s.store.id} and id = ${id} returning title, handle`; if (!p) throw new UserError('Already deleted.'); await audit(q, s.store.id, s.actor, 'deleted', 'product', id, p); await enqueue(q, s.store.id, 'indexnow', { paths: [`/p/${p.handle}`] }) })
    now(tag.catalog(s.store.id), tag.product(s.store.id, id)); ok = true
  })
  if (ok) redirect(`/admin/${slug}/products`)
  return r
}
export async function putStock(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'products'), cells = [...f.entries()].filter(([k]) => k.startsWith('q:')).map(([k, v]) => { const [, variant, outlet] = k.split(':'); return { variant: Number(variant), outlet: Number(outlet), qty: String(v).trim() === '' ? 0 : Number(v) } })
    if (cells.some((c) => !Number.isInteger(c.qty) || Math.abs(c.qty) > 1e6)) throw new UserError('Stock must be whole numbers.')
    const changed = await tenant(s.store.id, async (q) => {
      const old = new Map((await q`select variant_id, outlet_id, qty from inventory where store_id = ${s.store.id} and variant_id = any(${cells.map((c) => c.variant)}::bigint[])`).map((r) => [`${r.variant_id}:${r.outlet_id}`, r.qty as number]))
      const diff = cells.filter((c) => (old.get(`${c.variant}:${c.outlet}`) ?? 0) !== c.qty)
      for (const c of diff) await setStock(q, s.store.id, c.variant, c.outlet, c.qty, 'count', s.actor)
      return diff.length ? (await q`select distinct product_id from variants where store_id = ${s.store.id} and id = any(${diff.map((c) => c.variant)}::bigint[])`).map((r) => r.product_id as number) : []
    })
    if (changed.length) now(tag.catalog(s.store.id), ...changed.map((p) => tag.product(s.store.id, p)))
    refresh()
    return changed.length ? `Stock updated for ${changed.length} ${changed.length === 1 ? 'product' : 'products'}` : 'Nothing had changed'
  })
}
const collection = z.object({ title: S(120), handle: S(80).optional(), description: S(3000).default(''), image: z.string().max(300).nullish(), kind: z.enum(['manual', 'smart']), sort: z.enum(['featured', 'new', 'best', 'price', '-price', 'off']), active: z.boolean(), seo_title: S(120).nullish(), seo_description: S(320).nullish(),
  rules: z.object({ match: z.enum(['all', 'any']), rules: z.array(z.object({ field: z.enum(['tag', 'brand', 'type', 'title', 'price', 'off']), op: z.enum(['is', 'not', 'has', 'gt', 'lt']), value: S(120) })).max(12) }), products: z.array(z.number().int()).max(5000).optional() })
export async function putCollection(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'products'), input = parse(collection, str(f, 'data'))
    const c = await tenant(s.store.id, async (q) => { const c = await saveCollection(q, s.store.id, input as any, id); await audit(q, s.store.id, s.actor, id ? 'changed' : 'added', 'collection', c.id, { title: c.title }); await enqueue(q, s.store.id, 'indexnow', { paths: [`/c/${c.handle}`] }); return c })
    now(tag.store(s.store.id), tag.catalog(s.store.id)); kick(); refresh()
    return id ? 'Collection saved' : { ok: 'Collection added', data: { to: `/admin/${slug}/collections/${c.id}` } }
  })
}
export async function dropCollection(slug: string, id: number): Promise<State> {
  let ok = false
  const r = await attempt(async () => { const s = await edit(slug, 'products'); await tenant(s.store.id, async (q) => { const [c] = await q`delete from collections where store_id = ${s.store.id} and id = ${id} and handle <> 'all' returning title`; if (!c) throw new UserError('This collection cannot be deleted.'); await audit(q, s.store.id, s.actor, 'deleted', 'collection', id, c) }); now(tag.store(s.store.id), tag.catalog(s.store.id)); ok = true })
  if (ok) redirect(`/admin/${slug}/collections`)
  return r
}
export async function orderCollections(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), ids = str(f, 'ids').split(',').map(Number).filter(Boolean); await tenant(s.store.id, (q) => q`update collections c set position = x.n::int from unnest(${ids}::bigint[]) with ordinality x (id, n) where c.store_id = ${s.store.id} and c.id = x.id`); now(tag.store(s.store.id)); refresh(); return 'Order saved' })
}
export async function importProducts(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'products'), file = f.get('file')
    if (!(file instanceof File) || !file.size) throw new UserError('Pick a CSV file first.', 'file')
    if (file.size > 12e6) throw new UserError('That file is larger than 12 MB. Split it in two.', 'file')
    const [o] = await tenant(s.store.id, (q) => q`select id from outlets where store_id = ${s.store.id} and active order by position, id limit 1`), { items, errors } = readImport(await file.text(), o!.id)
    if (items.length > 2000) throw new UserError('Import up to 2,000 products at a time.', 'file')
    if (!str(f, 'go')) return { data: { ready: items.length, variants: items.reduce((a, i) => a + i.variants.length, 0), photos: items.reduce((a, i) => a + i.imageUrls.length, 0), sample: items.slice(0, 6).map((i) => ({ title: i.title, price: i.variants[0]!.price, n: i.variants.length })), errors: errors.slice(0, 20), more: Math.max(0, errors.length - 20) } }
    const have = new Map((await tenant(s.store.id, (q) => q`select id, handle from products where store_id = ${s.store.id} and handle = any(${items.map((i) => i.handle)})`)).map((r) => [r.handle as string, r.id as number]))
    await assertRoom(s.store, 'products', items.filter((i) => !have.has(i.handle)).length)
    let done = 0; const failed = [...errors]
    for (const { imageUrls, row, ...i } of items) try {
      await tenant(s.store.id, async (q) => { const id = have.get(i.handle) ?? null, keep = id ? (await q<Product[]>`select images from products where store_id = ${s.store.id} and id = ${id}`)[0]!.images : []; const p = await saveProduct(q, s.store.id, { ...i, images: keep }, id, s.actor); if (imageUrls.length && !keep.length) await enqueue(q, s.store.id, 'image.import', { productId: p.id, urls: imageUrls }) }); done++
    } catch (e) { failed.push({ row, message: e instanceof UserError ? e.message : `"${i.title}" could not be saved.` }) }
    await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, 'imported', 'product', null, { products: done })); now(tag.catalog(s.store.id)); kick()
    return { ok: `${done} ${done === 1 ? 'product' : 'products'} imported`, data: { done, errors: failed.slice(0, 20), more: Math.max(0, failed.length - 20) } }
  })
}
