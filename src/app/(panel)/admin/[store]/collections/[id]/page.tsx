import { notFound } from 'next/navigation'
import { suggestions } from '#core/catalog.ts'
import { read } from '#core/db.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import type { Collection } from '#core/types.ts'
import { dropCollection, putCollection } from '#admin/actions/products.ts'
import { CollectionForm, type Pick } from '#admin/collection-form.tsx'
import { Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Collection' }
export default async function Edit({ params }: { params: Promise<{ store: string; id: string }> }) {
  const { store: slug, id: raw } = await params, s = await need(slug, 'products'), sid = s.store.id, fresh = raw === 'new', cid = Number(raw) || 0
  const [[[c], products, [known]], domain] = await Promise.all([read(sid, (q) => [q<Collection[]>`select * from collections where store_id = ${sid} and id = ${cid}`, q<Pick[]>`select p.id, p.title, p.images -> 0 ->> 'src' as image, p.price, p.status from collection_products cp join products p on p.store_id = cp.store_id and p.id = cp.product_id where cp.store_id = ${sid} and cp.collection_id = ${cid} order by cp.position, cp.product_id desc limit 5000`,
    suggestions(q, sid)] as const), primaryDomain(sid)])
  if (!fresh && !c) notFound()
  const url = storeUrl(s.store, domain)
  return <div className="main"><Head back={['Collections', `/admin/${slug}/collections`]} title={fresh ? 'Add collection' : c!.title}>{c?.active && <a className="b" href={`${url}/c/${c.handle}`} target="_blank" rel="noopener"><Icon n="eye" size={18} />See in store</a>}</Head>
    <CollectionForm key={cid} slug={slug} url={url} storeName={s.store.name} value={c ? { ...c, updated_at: undefined } as any : null} products={[...products]} known={known!} action={putCollection.bind(null, slug, fresh ? null : cid)} />
    {!fresh && c!.handle !== 'all' && <div style={{ paddingTop: '1rem' }}><Do action={dropCollection.bind(null, slug, cid) as any} className="b danger" icon="trash" confirm={`Delete “${c!.title}”? The products in it stay.`}>Delete collection</Do></div>}</div>
}
