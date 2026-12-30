import type { Q } from '#core/db.ts'
import { hasWords } from '#core/find.ts'
import type { OrderStatus } from '#core/types.ts'
import { fromCursor } from './cursor.ts'

export const TABS = [['all', 'All'], ['new', 'New'], ['pack', 'To pack'], ['way', 'On the way'], ['unpaid', 'Unpaid'], ['attention', 'Needs attention'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']] as const
export const MODE: Record<string, string> = { local: 'Same day', courier: 'Courier', pickup: 'Collect', counter: 'At the counter', digital: 'Gift card' }
export type OrderRow = { risk: number; staff: string | null; id: number; number: number; name: string; city: string | null; phone: string; status: OrderStatus; payment_status: 'unpaid' | 'paid' | 'part_refunded' | 'refunded'; payment_method: string; mode: string; total: number; refunded: number; created_at: Date; items: number; tags: string[]; cur: string }
export type OrderQuery = { tab?: string; q?: string; before?: string; from?: string; to?: string }
export function orderWhere(q: Q, id: number, o: OrderQuery) {
  const tab = o.tab ?? 'all', find = o.q?.trim()
  return q`o.store_id = ${id} ${tab === 'new' ? q`and o.status = 'new'` : tab === 'pack' ? q`and o.status in ('confirmed', 'packed')` : tab === 'way' ? q`and o.status = 'shipped'` : tab === 'unpaid' ? q`and o.payment_status = 'unpaid' and o.status not in ('cancelled')` : tab === 'delivered' ? q`and o.status = 'delivered'` : tab === 'cancelled' ? q`and o.status in ('cancelled', 'returned')`
    : tab === 'attention' ? q`and o.id in (select e.order_id from order_events e where e.store_id = ${id} and e.kind = 'attention' and e.created_at > now() - interval '14 days')` : q`and o.status <> 'pending'`}
    ${find ? hasWords(q, 'find', find) : q``} ${o.from && /^\d{4}-\d\d-\d\d$/.test(o.from) ? q`and o.created_at >= ${o.from + 'T00:00:00+05:30'}::timestamptz` : q``} ${o.to && /^\d{4}-\d\d-\d\d$/.test(o.to) ? q`and o.created_at < ${o.to + 'T00:00:00+05:30'}::timestamptz + interval '1 day'` : q``}`
}
/** Pages by "older than this one" instead of page numbers, so page 500 is as fast as page 1. */
export function orderList(q: Q, id: number, o: OrderQuery, limit = 50) {
  const c = fromCursor(o.before)
  return q<OrderRow[]>`select o.id, o.number, o.name, o.address ->> 'city' as city, o.phone, o.status, o.payment_status, o.payment_method, o.mode, o.risk, o.staff, o.total, o.refunded, o.created_at, o.created_at::text as cur, o.tags, (select coalesce(sum(qty), 0)::int from order_items i where i.store_id = o.store_id and i.order_id = o.id) as items
    from my_orders o where ${orderWhere(q, id, o)} ${c ? q`and (o.created_at, o.id) < (${c.at}::timestamptz, ${c.id})` : q``} order by o.created_at desc, o.id desc limit ${limit}`
}
export const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', credit: 'Store credit', cod: 'Pay on delivery', upi: 'UPI', razorpay: 'Razorpay', cashfree: 'Cashfree', payu: 'PayU', stripe: 'Stripe' }
