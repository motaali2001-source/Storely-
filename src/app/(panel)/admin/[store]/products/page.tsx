import Link from 'next/link'
import { read } from '#core/db.ts'
import { productIds } from '#core/find.ts'
import { ago, count, money, plural } from '#core/format.ts'
import { GAPS, isGap } from '#core/seo.ts'
import { bulkProducts } from '#admin/actions/products.ts'
import { cursor, fromCursor, qs } from '#admin/cursor.ts'
import { PriceTool } from '#admin/price-tool.tsx'
import { ActionForm, Submit } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None, Segs, Thumb } from '#ui/kit.tsx'
import { need } from '#web/session.ts'

export const metadata = { title: 'Products' }
type SP = { tab?: string; q?: string; before?: string; sort?: string }
type Row = { id: number; title: string; image: string | null; status: 'active' | 'draft' | 'archived'; price: number; price_max: number; mrp: number | null; stock: number; in_stock: boolean; sold: number; type: string | null; brand: string | null; n: number; updated_at: Date; cur: string }
const STATUS = { active: ['Live', 'good'], draft: ['Draft', ''], archived: ['Archived', ''] } as const
export default async function Products({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<SP> }) {
  const s = await need((await params).store, 'products'), sp = await searchParams, id = s.store.id, base = `/admin/${s.store.slug}/products`, tab = sp.tab ?? 'all', find = sp.q?.trim(), c = fromCursor(sp.before), low = s.store.settings.lowStock
  const [rows, [n]] = await read(id, (q) => [q<Row[]>`select p.id, p.title, p.images -> 0 ->> 'src' as image, p.status, p.price, p.price_max, p.mrp, p.stock, p.in_stock, p.sold, p.type, p.brand, p.updated_at, p.updated_at::text as cur, (select count(*)::int from variants v where v.store_id = p.store_id and v.product_id = p.id) as n
      from products p where p.store_id = ${id} ${tab === 'all' ? q`and p.status in ('active', 'draft')` : tab === 'low' ? q`and p.status = 'active' and p.low` : isGap(tab) ? q`and p.status = 'active' and ${GAPS[tab].where(q)}` : q`and p.status = ${tab === 'draft' ? 'draft' : tab === 'archived' ? 'archived' : 'active'}`}
      ${find ? q`and p.id in ${productIds(q, id, find)}` : q``}
      ${c ? q`and (p.updated_at, p.id) < (${c.at}::timestamptz, ${c.id})` : q``} order by p.updated_at desc, p.id desc limit 51`,
    q<{ live: number; draft: number; low: number }[]>`select (select count(*)::int from products where store_id = ${id} and status = 'active') as live, (select count(*)::int from products where store_id = ${id} and status = 'draft') as draft, (select count(*)::int from products where store_id = ${id} and status = 'active' and low) as low`])
  const list = rows.slice(0, 50), more = rows.length > 50, empty = !n!.live && !n!.draft && tab === 'all' && !sp.q
  return <div className="main"><Head title="Products" sub={`${plural(n!.live, 'product')} live in your store`}><Link className="b" href={`${base}/import`}><Icon n="upload" size={18} />Import</Link><Link className="b pri" href={`${base}/new`}><Icon n="plus" size={18} />Add product</Link></Head>
    <section className="panel"><Segs at={tab} items={[['all', 'All', base], ['live', 'Live', `${base}?tab=live`], ['draft', 'Drafts', `${base}?tab=draft`, n!.draft], ['low', 'Low stock', `${base}?tab=low`, n!.low], ['archived', 'Archived', `${base}?tab=archived`], ...(isGap(tab) ? [[tab, GAPS[tab].label, `${base}?tab=${tab}`] as [string, string, string]] : [])]} />
      {!empty && <form className="finder" action={base}>{tab !== 'all' && <input type="hidden" name="tab" value={tab} />}<label className="q"><Icon n="search" size={18} /><input className="in" name="q" defaultValue={sp.q} placeholder="Name, SKU or barcode" aria-label="Find products" /></label><button className="b">Find</button></form>}
      {list.length ? <ActionForm action={bulkProducts.bind(null, s.store.slug)}><div className="tw"><table className="tbl"><thead><tr><th><span className="sr">Pick</span></th><th colSpan={2}>Product</th><th className="xs">Status</th><th className="num">Price</th><th className="num">Stock</th><th className="num xs">Sold in 30 days</th><th className="xs">Changed</th></tr></thead><tbody>{list.map((p) => <tr key={p.id}>
        <td><label><input type="checkbox" name="id" value={p.id} aria-label={p.title} /></label></td><td style={{ width: '3.4rem', paddingRight: 0 }}><Thumb src={p.image} /></td><td><Link className="go" href={`${base}/${p.id}`}>{p.title}</Link><div className="mute small">{p.status !== 'active' && <span className="only-xs"><Badge>{STATUS[p.status][0]}</Badge> </span>}{[p.type, p.n > 1 && plural(p.n, 'option')].filter(Boolean).join(', ')}</div></td><td className="xs"><Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge></td>
        <td className="num nowrap">{money(p.price)}{p.price_max > p.price && <span className="mute"> up</span>}</td><td className="num"><span className={!p.in_stock ? 'bad strong' : p.stock <= low ? 'warn strong' : ''}>{p.in_stock || p.stock ? count(p.stock) : 'Sold out'}</span></td><td className="num xs">{count(p.sold)}</td><td className="xs nowrap mute">{ago(p.updated_at)}</td></tr>)}</tbody></table></div>
        <div className="pager"><span className="rowx"><span className="mute small xs">With ticked products:</span><Submit className="b sm" name="to" value="active">Make live</Submit><Submit className="b sm" name="to" value="draft">Hide</Submit><Submit className="b sm" name="to" value="archived">Archive</Submit><PriceTool slug={s.store.slug} /></span><span className="rowx">{sp.before && <Link className="b sm" href={qs(base, sp, { before: undefined })}>First page</Link>}{more && <Link className="b sm" href={qs(base, sp, { before: cursor(list.at(-1)!) })}>Next page</Link>}</span></div></ActionForm>
        : <None icon="tag" title={empty ? 'Add your first product' : 'No products here'} action={empty ? <span className="rowx"><Link className="b pri" href={`${base}/new`}>Add product</Link><Link className="b" href={`${base}/import`}>Import from Shopify or a CSV</Link></span> : undefined}>{empty ? 'You need a name, a price and a photo. Everything else can wait.' : 'Try another tab or a different search.'}</None>}
    </section></div>
}
