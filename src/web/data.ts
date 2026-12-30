// Cached reads for the storefront. Each result is stored under the store's own tags, so an edit in one shop
// rebuilds that shop's pages and nobody else's.
import { cacheLife, cacheTag } from 'next/cache'
import { countCards, facetCounts, listCards, productByHandle, related, together, variantsOf, type FacetRow } from '#core/catalog.ts'
import { read, tenant } from '#core/db.ts'
import { mailOn } from '#core/mail.ts'
import { payMethods } from '#core/orders.ts'
import { praise, ratingOf, reviewsOf } from '#core/reviews.ts'
import { primaryDomain, storeBySlug, storeUrl } from '#core/stores.ts'
import type { Card, Collection, Discount, Outlet, Store, Variant } from '#core/types.ts'
import { tag } from './cache.ts'

export type Site = { slug: string; base: string }
/** "rangmahal" is a store on its own host; "rangmahal~p" is the same store under /s/rangmahal. */
export const parseSite = (site: string): Site => { const [slug = '', mode] = decodeURIComponent(site).split('~'); return { slug, base: mode === 'p' ? `/s/${slug}` : '' } }

export type PublicOutlet = Pick<Outlet, 'id' | 'handle' | 'name' | 'about' | 'phone' | 'address' | 'pincode' | 'lat' | 'lng' | 'hours' | 'is_open' | 'kind'>
export type PublicStore = Pick<Store, 'id' | 'slug' | 'name' | 'status' | 'timezone' | 'email' | 'phone' | 'logo' | 'theme' | 'seo' | 'settings' | 'created_at' | 'legal_name' | 'gstin' | 'address'> & {
  url: string; outlets: PublicOutlet[]; collections: Pick<Collection, 'id' | 'handle' | 'title' | 'image'>[]; tryAtDoor: boolean; local: boolean
  whatsapp: boolean; online: boolean      // can send WhatsApp messages; takes payments online
  blog: boolean; mail: boolean            // has posts to read; can send email
}
export async function getStore(slug: string): Promise<PublicStore | null> {
  'use cache'
  cacheLife('max'); cacheTag(tag.slug(slug))
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null
  const s = await storeBySlug(slug)
  if (!s || s.status === 'closed') return null
  cacheTag(tag.store(s.id))
  const [outlets, collections, zones, links, [posts]] = await read(s.id, (q) => [
    q<PublicOutlet[]>`select id, handle, name, about, phone, address, pincode, lat, lng, hours, is_open, kind from outlets where store_id = ${s.id} and active order by position, id`,
    q<{ id: number; handle: string; title: string; image: string | null }[]>`select id, handle, title, image from collections where store_id = ${s.id} and active order by position, id limit 60`,
    q<{ local: boolean; door: boolean }[]>`select coalesce(bool_or(mode = 'local'), false) as local, coalesce(bool_or(mode = 'local' and try_at_door), false) as door from zones where store_id = ${s.id} and active`,
    q<{ whatsapp: boolean; online: boolean }[]>`select coalesce(bool_or(kind = 'whatsapp'), false) as whatsapp, coalesce(bool_or(kind = 'payment' and provider in ('razorpay', 'cashfree', 'payu', 'stripe')), false) as online from integrations where store_id = ${s.id} and enabled and secrets is not null`,
    q<{ blog: boolean }[]>`select exists (select 1 from pages where store_id = ${s.id} and kind = 'post' and published and published_at <= now()) as blog`,
  ] as const)
  const { id, name, status, timezone, email, phone, logo, theme, seo, settings, created_at, legal_name, gstin, address } = s
  return { id, slug, name, status, timezone, email, phone, logo, theme, seo, settings, created_at, legal_name, gstin, address, url: storeUrl(s, await primaryDomain(s.id)), outlets: [...outlets], collections: [...collections], tryAtDoor: zones[0]!.door, local: zones[0]!.local, ...links[0]!, blog: posts!.blog, mail: mailOn() }
}

export const PAGE = 24
export type CollectionView = Pick<Collection, 'id' | 'handle' | 'title' | 'description' | 'image' | 'sort' | 'seo_title' | 'seo_description'>
export async function getCollection(storeId: number, handle: string): Promise<CollectionView | null> {
  'use cache'
  cacheLife('max'); cacheTag(tag.store(storeId), tag.catalog(storeId))
  const [[c]] = await read(storeId, (q) => [q<CollectionView[]>`select id, handle, title, description, image, sort, seo_title, seo_description from collections where store_id = ${storeId} and handle = ${handle} and active`])
  return c ?? null
}
const cid = (c: Pick<Collection, 'id' | 'handle'>) => (c.handle === 'all' ? null : c.id)
export async function getListing(storeId: number, c: Pick<Collection, 'id' | 'handle' | 'sort'>, page = 1): Promise<{ cards: Card[]; total: number }> {
  'use cache'
  cacheLife('max'); cacheTag(tag.catalog(storeId))
  const [cards, [n]] = await read(storeId, (q) => [listCards(q, storeId, { collectionId: cid(c), sort: c.sort, limit: PAGE, offset: (page - 1) * PAGE }), countCards(q, storeId, { collectionId: cid(c) })] as const)
  return { cards: [...cards], total: n!.n }
}
export async function getFacets(storeId: number, c: Pick<Collection, 'id' | 'handle'>): Promise<FacetRow[]> {
  'use cache'
  cacheLife('max'); cacheTag(tag.catalog(storeId))
  return [...(await read(storeId, (q) => [facetCounts(q, storeId, cid(c))]))[0]]
}
export async function getRow(storeId: number, source: string, handle: string, limit: number): Promise<Card[]> {
  'use cache'
  cacheLife('max'); cacheTag(tag.catalog(storeId))
  const c = source === 'collection' && handle ? await getCollection(storeId, handle) : null
  const [cards] = await read(storeId, (q) => [listCards(q, storeId, { collectionId: c ? cid(c) : null, sort: source === 'best' ? 'best' : source === 'offers' ? 'off' : c ? c.sort : 'new', filters: source === 'offers' ? { off: 1 } : {}, limit })])
  return [...cards]
}
export async function getProduct(storeId: number, handle: string) {
  'use cache'
  cacheLife('max')
  const [[p]] = await read(storeId, (q) => [productByHandle(q, storeId, handle)])
  if (!p) { cacheTag(tag.catalog(storeId)); return null }
  cacheTag(tag.product(storeId, p.id))
  const [variants, homes] = await read(storeId, (q) => [variantsOf(q, storeId, p.id), q<{ id: number; handle: string; title: string }[]>`select c.id, c.handle, c.title from collection_products cp join collections c on c.store_id = cp.store_id and c.id = cp.collection_id where cp.store_id = ${storeId} and cp.product_id = ${p.id} and c.active and c.handle <> 'all' order by c.position limit 20`] as const)
  // The search vector is for Postgres only; leaving it out keeps the cached page small.
  const { search: _s, ...product } = p as typeof p & { search?: unknown }
  return { product, variants: [...variants].map(({ cost: _c, ...v }) => v) as Omit<Variant, 'cost'>[], homes: [...homes] }
}
export async function getRelated(storeId: number, p: { id: number; type: string | null; brand: string | null; tags: string[] }): Promise<Card[]> {
  'use cache'
  cacheLife('max'); cacheTag(tag.catalog(storeId))
  return [...(await read(storeId, (q) => [related(q, storeId, p, 4)]))[0]]
}
export async function getReviews(storeId: number, productId: number) {
  'use cache'
  cacheLife('max'); cacheTag(tag.product(storeId, productId))
  return tenant(storeId, async (q) => ({ rating: await ratingOf(q, storeId, productId), list: [...(await reviewsOf(q, storeId, productId, { limit: 6 }))].map(({ order_id, ...r }) => ({ ...r, bought: order_id != null })) }))
}
export async function getPraise(storeId: number, limit: number) {
  'use cache'
  cacheLife('days'); cacheTag(tag.catalog(storeId))
  return [...(await read(storeId, (q) => [praise(q, storeId, limit)]))[0]]
}
export async function getTogether(storeId: number, productId: number): Promise<Card[]> {
  'use cache'
  cacheLife('days'); cacheTag(tag.product(storeId, productId))
  return [...(await read(storeId, (q) => [together(q, storeId, productId)]))[0]]
}
export type OfferView = Pick<Discount, 'code' | 'title' | 'kind' | 'value' | 'min_subtotal' | 'max_off' | 'automatic' | 'first_order' | 'rule' | 'collections' | 'products'> & { starts: number | null; ends: number | null }
/** Offers a shopper may see: automatic ones, and codes the shop chose to show. */
export async function getOffers(storeId: number): Promise<OfferView[]> {
  'use cache'
  cacheLife('days'); cacheTag(tag.store(storeId))
  const [rows] = await read(storeId, (q) => [q<Discount[]>`select * from discounts where store_id = ${storeId} and active and (automatic or listed) and (ends_at is null or ends_at > now()) and (usage_limit is null or used < usage_limit) order by automatic desc, id desc limit 30`])
  return rows.map((d) => ({ code: d.code, title: d.title, kind: d.kind, value: d.value, min_subtotal: d.min_subtotal, max_off: d.max_off, automatic: d.automatic, first_order: d.first_order, rule: d.rule, collections: d.collections, products: d.products, starts: d.starts_at && new Date(d.starts_at).getTime(), ends: d.ends_at && new Date(d.ends_at).getTime() }))
}
export async function getOnlineMethods(storeId: number) {
  'use cache'
  cacheLife('days'); cacheTag(tag.store(storeId))
  return (await tenant(storeId, (q) => payMethods(q, storeId))).filter((m) => m.online).map(({ code, label }) => ({ code, label }))
}
export async function getPage(storeId: number, handle: string) {
  'use cache'
  cacheLife('max'); cacheTag(tag.store(storeId))
  const [[p]] = await read(storeId, (q) => [q<{ title: string; body: string; seo_title: string | null; seo_description: string | null; updated_at: Date }[]>`select title, body, seo_title, seo_description, updated_at from pages where store_id = ${storeId} and handle = ${handle} and kind = 'page' and published`])
  return p ?? null
}
export type PostView = { handle: string; title: string; excerpt: string; image: string | null; author: string; published_at: Date; updated_at: Date }
export const POSTS = 12
export async function getPosts(storeId: number, page = 1): Promise<{ posts: PostView[]; more: boolean }> {
  'use cache'
  cacheLife('hours'); cacheTag(tag.store(storeId))
  const [rows] = await read(storeId, (q) => [q<PostView[]>`select handle, title, case when excerpt <> '' then excerpt else left(body, 200) end as excerpt, image, author, published_at, updated_at from pages where store_id = ${storeId} and kind = 'post' and published and published_at <= now() order by published_at desc, id desc limit ${POSTS + 1} offset ${(page - 1) * POSTS}`])
  return { posts: rows.slice(0, POSTS), more: rows.length > POSTS }
}
export async function getPost(storeId: number, handle: string) {
  'use cache'
  cacheLife('hours'); cacheTag(tag.store(storeId))
  const [[p]] = await read(storeId, (q) => [q<(PostView & { body: string; seo_title: string | null; seo_description: string | null })[]>`select handle, title, excerpt, image, author, published_at, updated_at, body, seo_title, seo_description from pages where store_id = ${storeId} and handle = ${handle} and kind = 'post' and published and published_at <= now()`])
  return p ?? null
}
export async function getMove(storeId: number, path: string): Promise<string | null> {
  'use cache'
  cacheLife('max'); cacheTag(tag.catalog(storeId))
  const [[r]] = await read(storeId, (q) => [q<{ to_path: string }[]>`select to_path from redirects where store_id = ${storeId} and from_path = ${path}`])
  return r?.to_path ?? null
}
