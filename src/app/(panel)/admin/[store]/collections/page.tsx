import Link from 'next/link'
import { read } from '#core/db.ts'
import { plural } from '#core/format.ts'
import type { Collection } from '#core/types.ts'
import { orderCollections } from '#admin/actions/products.ts'
import { Sorter } from '#admin/sorter.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None, Thumb } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Collections' }
export default async function Collections({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'products'), id = s.store.id, base = `/admin/${s.store.slug}/collections`
  const [rows, [all]] = await read(id, (q) => [q<(Collection & { n: number; cover: string | null })[]>`select c.*, (select count(*)::int from collection_products cp where cp.store_id = c.store_id and cp.collection_id = c.id) - (select count(*)::int from products p join collection_products cp on cp.store_id = p.store_id and cp.product_id = p.id and cp.collection_id = c.id where p.store_id = c.store_id and p.status in ('draft', 'archived')) as n,
      coalesce(c.image, case when c.handle = 'all' then (select p.images -> 0 ->> 'src' from products p where p.store_id = c.store_id and p.status = 'active' order by p.published_at desc, p.id desc limit 1) end, (select p.images -> 0 ->> 'src' from collection_products cp join products p on p.store_id = cp.store_id and p.id = cp.product_id and p.status = 'active' where cp.store_id = c.store_id and cp.collection_id = c.id order by cp.position, cp.product_id desc limit 1)) as cover from collections c where c.store_id = ${id} order by c.position, c.id`, q<{ n: number }[]>`select count(*)::int as n from products where store_id = ${id} and status = 'active'`])
  return <div className="main slim"><Head title="Collections" sub="Groups shoppers browse, such as Sarees, New arrivals or Under ₹999"><Link className="b pri" href={`${base}/new`}><Icon n="plus" size={18} />Add collection</Link></Head>
    <section className="panel">{rows.length ? <Sorter action={orderCollections.bind(null, s.store.slug)} items={rows.map((c) => ({ id: c.id, node: <><Thumb src={c.cover} /><span style={{ minWidth: 0 }}><Link className="strong" href={`${base}/${c.id}`}>{c.title}</Link><br /><span className="mute small">{plural(c.handle === 'all' ? all!.n : c.n, 'product')}{c.kind === 'smart' && c.handle !== 'all' && ', fills itself'}{c.handle === 'all' && ', always up to date'}</span></span>{!c.active && <Badge>Hidden</Badge>}</> }))} /> : <None icon="grid" title="No collections yet">Add one to group your products.</None>}</section></div>
}
