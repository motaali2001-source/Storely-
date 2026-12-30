import Link from 'next/link'
import { notFound } from 'next/navigation'
import { suggestions, variantsOf } from '#core/catalog.ts'
import { aiReady } from '#core/claude.ts'
import { read } from '#core/db.ts'
import { count } from '#core/format.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import type { Product } from '#core/types.ts'
import { dropProduct, putProduct } from '#admin/actions/products.ts'
import { ProductForm, type Shop } from '#admin/product-form.tsx'
import { Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'

type P = { params: Promise<{ store: string; id: string }>; searchParams: Promise<{ copy?: string; new?: string }> }
export const metadata = { title: 'Product' }
export default async function Edit({ params, searchParams }: P) {
  const { store: slug, id: raw } = await params, sp = await searchParams, s = await need(slug, 'products'), sid = s.store.id, fresh = raw === 'new', pid = Number(fresh ? sp.copy : raw) || 0
  const [[row], vs, inv, shops, collections, inCols, [known], domain] = await Promise.all([read(sid, (q) => [
    q<Product[]>`select id, handle, title, description, brand, type, status, options, tags, images, attrs, hsn, tax_bps, seo_title, seo_description, outlet_id, sold from products where store_id = ${sid} and id = ${pid}`, variantsOf(q, sid, pid),
    q<{ variant_id: number; outlet_id: number; qty: number }[]>`select i.variant_id, i.outlet_id, i.qty from inventory i join variants v on v.store_id = i.store_id and v.id = i.variant_id where i.store_id = ${sid} and v.product_id = ${pid}`,
    q<Shop[]>`select id, name, kind from outlets where store_id = ${sid} and active order by position, id`, q<{ id: number; title: string }[]>`select id, title from collections where store_id = ${sid} and kind = 'manual' order by position, title limit 200`, q<{ collection_id: number }[]>`select collection_id from collection_products where store_id = ${sid} and product_id = ${pid}`,
    suggestions(q, sid)] as const), primaryDomain(sid)]).then(([a, d]) => [...a, d] as const)
  if (!fresh && !row) notFound()
  const url = storeUrl(s.store, domain), stock: Record<number, Record<string, number>> = {}
  for (const i of inv) (stock[i.variant_id] ??= {})[i.outlet_id] = i.qty
  // A copy starts as a draft with its own address and no stock.
  const product = row ? (fresh ? { ...row, id: 0, handle: '', title: `${row.title} (copy)`, status: 'draft' as const } : row) : null, variants = fresh ? vs.map((v) => ({ ...v, id: 0, sku: null, barcode: null })) : vs
  return <div className="main"><Head back={['Products', `/admin/${slug}/products`]} title={fresh ? 'Add product' : row!.title} sub={!fresh && row!.sold ? `${count(row!.sold)} sold in the last 30 days` : undefined}>{!fresh && <><Link className="b" href={`/admin/${slug}/products/new?copy=${pid}`}><Icon n="copy" size={18} />Copy</Link>{row!.status === 'active' && <a className="b" href={`${url}/p/${row!.handle}`} target="_blank" rel="noopener"><Icon n="eye" size={18} />See in store</a>}</>}</Head>
    {sp.new && <p className="note good" style={{ marginBottom: '1rem' }}>Added. {row!.status === 'active' ? <a href={`${url}/p/${row!.handle}`} target="_blank" rel="noopener">See it in your store</a> : 'It is a draft, so only your team can see it.'} <Link href={`/admin/${slug}/products/new`}>Add another</Link></p>}
    <ProductForm key={fresh ? `new-${pid}` : pid} slug={slug} url={url} storeName={s.store.name} product={product as any} variants={variants as any} stock={fresh ? {} : stock} shops={[...shops]} collections={[...collections]} picked={inCols.map((c) => c.collection_id)} known={known!} ai={aiReady()} action={putProduct.bind(null, slug, fresh ? null : pid)} />
    {!fresh && <div style={{ paddingTop: '1rem' }}><Do action={dropProduct.bind(null, slug, pid) as any} className="b danger" icon="trash" confirm={`Delete “${row!.title}” for good? Past orders keep their details. To hide it instead, set it to Draft.`}>Delete product</Do></div>}</div>
}
