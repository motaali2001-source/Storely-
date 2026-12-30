import { tenant } from '#core/db.ts'
import type { Found } from '#core/buying.ts'
import { phone10 } from '#core/format.ts'
import { payMethods } from '#core/orders.ts'
import { makeOrder, quoteOrder } from '#admin/actions/selling-desk.ts'
import { OrderMaker } from '#admin/order-maker.tsx'
import { Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'New order' }
/** ?customer=12 starts with their details; ?like=1042 repeats an old order. */
export default async function NewOrder({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ customer?: string; like?: string }> }) {
  const s = await need((await params).store, 'orders'), sp = await searchParams, id = s.store.id, slug = s.store.slug
  const { who, lines, online } = await tenant(id, async (q) => {
    const [o] = sp.like ? await q`select id, customer_id, name, phone, email, address from orders where store_id = ${id} and number = ${Number(sp.like) || 0}` : [], [c] = sp.customer ? await q`select name, phone, email, addresses -> 0 as address from customers where store_id = ${id} and id = ${Number(sp.customer) || 0}` : [], w = o ?? c
    const items = o ? await q<(Found & { n: number })[]>`select v.id, v.product_id, p.title, v.title as variant, v.sku, v.barcode, v.price, v.mrp, v.cost, v.track, p.images -> 0 ->> 'src' as image, coalesce((select sum(i.qty) from inventory i where i.store_id = v.store_id and i.variant_id = v.id), 0)::int as qty, x.qty as n from order_items x join variants v on v.store_id = x.store_id and v.id = x.variant_id join products p on p.store_id = v.store_id and p.id = v.product_id and p.status = 'active' where x.store_id = ${id} and x.order_id = ${o.id}` : []
    return { who: w && { name: w.name ?? '', phone: phone10(w.phone), email: w.email ?? '', line1: w.address?.line1 ?? '', line2: w.address?.line2 ?? '', city: w.address?.city ?? '', pincode: w.address?.pincode ?? '' }, lines: [...items], online: (await payMethods(q, id)).some((m) => m.online) }
  })
  return <div className="main"><Head back={['Orders', `/admin/${slug}/orders`]} title="New order" sub="For someone who calls, writes or stands next to you" /><OrderMaker slug={slug} online={online} quote={quoteOrder.bind(null, slug)} make={makeOrder.bind(null, slug)} start={{ who: who ?? {}, lines }} /></div>
}
