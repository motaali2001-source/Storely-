// Filtered and sorted views. Rendered per request, and kept out of Google so it only indexes the clean collection pages.
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { countCards, listCards } from '#core/catalog.ts'
import { read } from '#core/db.ts'
import { Listing, readFilters, type Params } from '#store/listing.tsx'
import { Crumbs, ctx, gone } from '#store/server.tsx'
import { getCollection, getFacets, PAGE } from '#web/data.ts'

export const generateStaticParams = () => [{ handle: '__' }]
type P = { params: Promise<{ handle: string }>; searchParams: Promise<Params> }
export async function generateMetadata({ params }: P): Promise<Metadata> { const { store } = await ctx(), c = await getCollection(store.id, (await params).handle); return { title: c?.title, robots: { index: false, follow: true }, alternates: { canonical: `${store.url}/c/${c?.handle}` } } }
export default async function Browse({ params, searchParams }: P) {
  const c = await ctx(), { handle } = await params, col = await getCollection(c.store.id, handle)
  if (!col) return gone(c, `/c/${handle}`)
  return <div className="wrap"><Crumbs base={c.base} items={[[col.title]]} /><header className="title"><h1>{col.title}</h1></header><Suspense fallback={<div style={{ minHeight: '80vh' }} aria-busy />}><Results id={c.store.id} base={c.base} col={col} searchParams={searchParams} /></Suspense></div>
}
async function Results({ id, base, col, searchParams }: { id: number; base: string; col: { id: number; handle: string; sort: string }; searchParams: Promise<Params> }) {
  const sp = await searchParams, f = readFilters(sp), cid = col.handle === 'all' ? null : col.id, path = `/c/${col.handle}`
  const [facets, [cards, [n]]] = await Promise.all([getFacets(id, col), read(id, (q) => [listCards(q, id, { collectionId: cid, filters: f, sort: f.sort === 'featured' ? col.sort : f.sort, limit: PAGE, offset: (f.page - 1) * PAGE }), countCards(q, id, { collectionId: cid, filters: f })] as const)])
  const qs = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).filter((x) => x != null && k !== 'page').map((x) => [k, x!])))
  return <Listing cards={[...cards]} total={n!.n} facets={facets} base={base} path={path} sort={f.sort} page={f.page} active={f} linkFor={(p) => { const u = new URLSearchParams(qs); if (p > 1) u.set('page', String(p)); return `${base}${path}?${u}` }} />
}
