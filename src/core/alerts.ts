// "Tell me when it is back": people leave a number or email on a sold-out product, and hear from the shop once.
import { tenant, UserError, type Q } from './db.ts'
import { phone as normPhone } from './format.ts'
import { enqueue } from './jobs.ts'

export async function askAlert(q: Q, storeId: number, variantId: number, raw: string) {
  const mail = raw.trim().toLowerCase(), contact = normPhone(raw) ?? (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail) ? mail : null)
  if (!contact) throw new UserError('Enter a 10-digit mobile number or an email address.', 'contact')
  const [v] = await q`select 1 from variants where store_id = ${storeId} and id = ${variantId}`
  if (!v) throw new UserError('This product is gone.')
  await q`insert into stock_alerts (store_id, variant_id, contact) values (${storeId}, ${variantId}, ${contact}) on conflict (store_id, variant_id, contact) do update set sent_at = null, created_at = now()`
}
/** Three people per piece hear about it first, in the order they asked. The rest hear later if it is still there. */
export async function takeAlerts(storeId: number, variantId: number) {
  return tenant(storeId, async (q) => {
    const [v] = await q<{ handle: string; title: string; variant: string; image: string | null; qty: number; open: boolean }[]>`select p.handle, p.title, v.title as variant, p.images -> 0 ->> 'src' as image, p.status = 'active' as open,
        case when not v.track or v.backorder then 1000 else coalesce((select sum(greatest(qty, 0)) from inventory i where i.store_id = v.store_id and i.variant_id = v.id), 0) end::int as qty
      from variants v join products p on p.store_id = v.store_id and p.id = v.product_id where v.store_id = ${storeId} and v.id = ${variantId}`
    if (!v?.open || v.qty < 1) return null
    const people = await q<{ contact: string }[]>`with pick as materialized (select contact from stock_alerts where store_id = ${storeId} and variant_id = ${variantId} and sent_at is null order by created_at limit ${Math.min(500, Math.max(3, v.qty * 3))} for update skip locked)
      update stock_alerts a set sent_at = now() from pick where a.store_id = ${storeId} and a.variant_id = ${variantId} and a.contact = pick.contact returning a.contact`
    const [left] = await q`select 1 from stock_alerts where store_id = ${storeId} and variant_id = ${variantId} and sent_at is null limit 1`
    if (left) await enqueue(q, storeId, 'stock.back', { variantId }, { at: new Date(Date.now() + 864e5), dedupe: `back:${storeId}:${variantId}:later` })
    return { ...v, contacts: people.map((p) => p.contact) }
  })
}
export type Waiting = { variant_id: number; product_id: number; title: string; variant: string; image: string | null; n: number; since: Date }
/** What people are waiting for, most wanted first: a shopping list for the next purchase order. */
export const wanted = (q: Q, storeId: number, limit = 50) => q<Waiting[]>`select a.variant_id, v.product_id, p.title, v.title as variant, p.images -> 0 ->> 'src' as image, a.n, a.since from (select variant_id, count(*)::int as n, min(created_at) as since from stock_alerts where store_id = ${storeId} and sent_at is null group by variant_id order by n desc limit ${limit}) a
  join variants v on v.store_id = ${storeId} and v.id = a.variant_id join products p on p.store_id = v.store_id and p.id = v.product_id order by a.n desc, a.since`
