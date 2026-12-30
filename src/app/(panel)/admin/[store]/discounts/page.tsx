import { read } from '#core/db.ts'
import { count, dateTime, money } from '#core/format.ts'
import { offerText } from '#core/pricing.ts'
import type { Discount } from '#core/types.ts'
import { dropDiscount, putDiscount, switchDiscount } from '#admin/actions/selling.ts'
import type { Pick } from '#admin/collection-form.tsx'
import { DiscountForm } from '#admin/discount-form.tsx'
import { Do } from '#ui/client.tsx'
import { Badge, Head, None } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Offers' }
const local = (d: Date | null) => (d ? new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 16) : '')
export default async function Discounts({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'discounts'), id = s.store.id, slug = s.store.slug, now = new Date()
  const [rows, collections, products] = await read(id, (q) => [q<(Discount & { sales: number; given: number })[]>`select d.*, coalesce(o.sales, 0)::bigint as sales, coalesce(o.given, 0)::bigint as given from discounts d left join lateral (select sum(total) as sales, sum(discount) as given from orders where store_id = d.store_id and coupon = d.code and status not in ('pending', 'cancelled')) o on true where d.store_id = ${id} order by d.active desc, d.id desc limit 300`,
    q<{ id: number; title: string }[]>`select id, title from collections where store_id = ${id} and handle <> 'all' order by position, id limit 100`, q<Pick[]>`select id, title, images -> 0 ->> 'src' as image, price, status from products where store_id = ${id} and id in (select unnest(products) from discounts where store_id = ${id})`] as const)
  const state = (d: Discount) => (!d.active ? ['Off', ''] : d.ends_at && d.ends_at < now ? ['Ended', ''] : d.usage_limit != null && d.used >= d.usage_limit ? ['Used up', ''] : d.starts_at && d.starts_at > now ? ['Starts later', 'info'] : ['On', 'good']) as [string, string]
  const where = (d: Discount) => (d.collections.length ? collections.filter((c) => d.collections.includes(c.id)).map((c) => c.title).join(', ') : d.products.length ? (d.products.length === 1 ? products.find((p) => p.id === d.products[0])?.title : `${d.products.length} products`) : 'Whole shop')
  const rules = (d: Discount) => [d.per_customer && `${d.per_customer} per customer`, d.automatic ? 'by itself' : d.listed ? 'shown on product pages' : '', d.starts_at && d.starts_at > now && `from ${dateTime(d.starts_at)}`, d.ends_at && `until ${dateTime(d.ends_at)}`].filter(Boolean).join(', ')
  const shared = { slug, collections: [...collections], products: [...products] }
  return <div className="main"><Head title="Offers" sub="Codes, automatic offers, buy-one-get-one and flash sales"><DiscountForm {...shared} value={null} action={putDiscount.bind(null, slug, null)} /></Head>
    <section className="panel">{rows.length ? <div className="tw"><table className="tbl flow"><thead><tr><th>Offer</th><th>Gives</th><th className="num">Used</th><th className="num xs">Sales</th><th className="num xs">Given away</th><th>Status</th><th><span className="sr">Actions</span></th></tr></thead><tbody>{rows.map((d) => { const [l, t] = state(d); return <tr key={d.id}><td><b className="strong">{d.title || d.code}</b>{d.title && <div className="mute small">{d.code}</div>}</td><td className="wide">{offerText(d)}<div className="mute small">{[where(d), rules(d)].filter(Boolean).join(', ')}</div></td><td className="num" data-l="Used">{count(d.used)}{d.usage_limit != null && <span className="mute"> of {count(d.usage_limit)}</span>}</td><td className="num xs">{money(Number(d.sales))}</td><td className="num xs">{money(Number(d.given))}</td><td className="tag"><Badge tone={t}>{l}</Badge></td>
      <td><span className="rowx nowr" style={{ justifyContent: 'flex-end', '--gap': '.35rem' } as any}><DiscountForm {...shared} value={{ ...d, starts: local(d.starts_at), ends: local(d.ends_at) }} action={putDiscount.bind(null, slug, d.id)} /><Do action={switchDiscount.bind(null, slug)} fields={{ id: d.id }}>{d.active ? 'Turn off' : 'Turn on'}</Do>{d.used === 0 && <Do action={dropDiscount.bind(null, slug)} fields={{ id: d.id }} className="b sm bare" confirm={`Delete ${d.code}?`}>Delete</Do>}</span></td></tr> })}</tbody></table></div>
      : <None icon="gift" title="No offers yet">A welcome code for first orders is a good start: 10% off, first order only.</None>}</section></div>
}
