import type { Metadata } from 'next'
import { crumbs, listLd, plain } from '#core/seo.ts'
import { A } from '#store/link.tsx'
import { Listing } from '#store/listing.tsx'
import { Crumbs, ctx, gone, Json } from '#store/server.tsx'
import { getCollection, getFacets, getListing } from '#web/data.ts'

export const ensureStatic = 'navigation'
export const generateStaticParams = () => [{ handle: '__', page: [] }]
type P = { params: Promise<{ handle: string; page?: string[] }> }
const load = async ({ params }: P) => {
  const c = await ctx(), { handle, page } = await params, n = page?.length ? Number(page[0]) : 1, col = await getCollection(c.store.id, handle)
  if (!col || (page?.length ?? 0) > 1 || !Number.isInteger(n) || n < 1 || (page?.length && n < 2)) return gone(c, `/c/${handle}`)
  return { ...c, col, n }
}
export async function generateMetadata(p: P): Promise<Metadata> {
  const { store, col, n } = await load(p), url = `${store.url}/c/${col.handle}${n > 1 ? `/${n}` : ''}`, title = (col.seo_title || `${col.title}`) + (n > 1 ? `, page ${n}` : ''), description = plain(col.seo_description || col.description || `Shop ${col.title.toLowerCase()} online at ${store.name}.`)
  return { title: col.seo_title ? { absolute: title } : title, description, alternates: { canonical: url }, openGraph: { url, title, description, images: col.image ? [`${col.image}/share.jpg`] : undefined } }
}
export default async function CollectionPage(p: P) {
  const { store, base, col, n } = await load(p), [{ cards, total }, facets] = await Promise.all([getListing(store.id, col, n), getFacets(store.id, col)]), path = `/c/${col.handle}`
  if (n > 1 && !cards.length) return gone({ store, base }, `${path}/${n}`)
  return <div className="wrap"><Crumbs base={base} items={[[col.title]]} /><header className="title"><h1>{col.title}</h1>{col.description && n === 1 && <p>{col.description}</p>}</header>
    {total ? <Listing cards={cards} total={total} facets={facets} base={base} path={path} sort="featured" page={n} linkFor={(x) => `${base}${path}${x > 1 ? `/${x}` : ''}`} /> : col.handle === 'all' ? <div className="empty"><h2>We are filling the shelves</h2><p>The first products come in soon.</p></div> : <div className="empty"><h2>New things are on the way</h2><p>Nothing is in this collection yet.</p><A className="btn quiet" href={`${base}/c/all`}>See all products</A></div>}
    <Json data={listLd(store.url, col, cards)} /><Json data={crumbs(store.url, [['Home', '/'], [col.title, path]])} /></div>
}
