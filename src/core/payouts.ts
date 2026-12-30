// Who owes whom: riders hold cash and earn a fee per trip; partner shops earn their sales minus the commission.
import { UserError, type Q } from './db.ts'
import type { Order, OrderItem } from './types.ts'

type Pay = Pick<Order, 'payment_status' | 'shipping' | 'cod_fee'> & { credit?: number }
type Piece = Pick<OrderItem, 'id' | 'fulfilment_id' | 'total' | 'qty' | 'returned'>
/** Store credit pays for the first parcels first, so each rider sees exactly what is left for theirs. */
export function creditFor(o: Pay, items: Piece[], parcelIds: number[], parcelId: number) {
  if (!o.credit) return 0
  const before = Math.min(...parcelIds) === parcelId ? 0 : o.shipping + o.cod_fee + items.filter((i) => i.fulfilment_id != null && i.fulfilment_id < parcelId).reduce((a, i) => a + Math.round((i.total * (i.qty - i.returned)) / i.qty), 0)
  return Math.max(0, o.credit - before)
}
/** Cash a rider takes for one parcel. Delivery and pay-on-delivery charges go on the order's first parcel. */
export function toCollect(o: Pay, items: Piece[], parcelIds: number[], parcelId: number, returned: Record<string, number> = {}) {
  if (o.payment_status !== 'unpaid') return 0
  const kept = items.filter((i) => i.fulfilment_id === parcelId).map((i) => ({ ...i, n: i.qty - Math.min(i.qty, Math.max(i.returned, returned[i.id] ?? 0)) }))
  // Nothing kept, nothing paid: a shopper who hands everything back owes no delivery charge either.
  if (!kept.some((i) => i.n > 0)) return 0
  const first = Math.min(...parcelIds) === parcelId, own = kept.reduce((a, i) => a + Math.round((i.total * i.n) / i.qty), 0) + (first ? o.shipping + o.cod_fee : 0)
  return Math.max(0, own - creditFor(o, items, parcelIds, parcelId))
}
export type Due = { id: number; parcels: number; earned: number; cash: number }
export const riderDues = (q: Q, storeId: number, riderId?: number) => q<Due[]>`select rider_id as id, count(*)::int as parcels, coalesce(sum(rider_fee), 0)::int as earned, coalesce(sum(cash), 0)::int as cash from (
    select rider_id, rider_fee, cash from fulfilments where store_id = ${storeId} and rider_id is not null ${riderId ? q`and rider_id = ${riderId}` : q``} and rider_payout_id is null and status in ('delivered', 'returned')
    union all select rider_id, rider_fee, 0 from returns where store_id = ${storeId} and rider_id is not null ${riderId ? q`and rider_id = ${riderId}` : q``} and rider_payout_id is null and picked_at is not null) x group by rider_id`
/** `cash`: what a partner took at its own counter, or from people who collected their order there. */
export const partnerDues = (q: Q, storeId: number, outletId?: number) => q<Due[]>`select f.outlet_id as id, count(*)::int as parcels, coalesce(sum(f.cash) filter (where f.rider_id is null), 0)::int as cash,
    coalesce(sum((select sum(round(i.total::numeric * (i.qty - i.returned) / i.qty * (10000 - f.commission_bps) / 10000)) from order_items i where i.store_id = f.store_id and i.fulfilment_id = f.id)), 0)::int as earned
  from fulfilments f where f.store_id = ${storeId} ${outletId ? q`and f.outlet_id = ${outletId}` : q``} and f.partner and f.partner_payout_id is null and f.status = 'delivered' group by f.outlet_id`

export type Payout = { id: number; kind: 'rider' | 'partner'; subject_id: number; parcels: number; earned: number; cash: number; amount: number; note: string; actor: string; created_at: Date }
/** Closes the account up to this moment. Deliveries finished a second later land in the next one. */
export async function settle(q: Q, storeId: number, kind: Payout['kind'], subjectId: number, note: string, actor: string): Promise<Payout> {
  const col = kind === 'rider' ? q`rider_payout_id` : q`partner_payout_id`
  const rows = await q`select id from fulfilments where store_id = ${storeId} and ${col} is null and ${kind === 'rider' ? q`rider_id = ${subjectId} and status in ('delivered', 'returned')` : q`outlet_id = ${subjectId} and partner and status = 'delivered'`} order by id for update`
  // Collecting a return is a trip too.
  const trips = kind === 'rider' ? await q`select id from returns where store_id = ${storeId} and rider_id = ${subjectId} and rider_payout_id is null and picked_at is not null order by id for update` : []
  const [d] = kind === 'rider' ? await riderDues(q, storeId, subjectId) : await partnerDues(q, storeId, subjectId)
  if (!(rows.length + trips.length) || !d) throw new UserError('There is nothing to settle.')
  const [p] = await q<Payout[]>`insert into payouts (store_id, kind, subject_id, parcels, earned, cash, amount, note, actor) values (${storeId}, ${kind}, ${subjectId}, ${rows.length + trips.length}, ${d.earned}, ${d.cash}, ${d.earned - d.cash}, ${note}, ${actor}) returning *`
  await q`update fulfilments set ${col} = ${p!.id} where store_id = ${storeId} and id = any(${rows.map((r) => r.id as number)}::bigint[])`
  if (trips.length) await q`update returns set rider_payout_id = ${p!.id} where store_id = ${storeId} and id = any(${trips.map((r) => r.id as number)}::bigint[])`
  return p!
}
export const payouts = (q: Q, storeId: number, kind: Payout['kind'], subjectId?: number, limit = 20) => q<Payout[]>`select * from payouts where store_id = ${storeId} and kind = ${kind} ${subjectId ? q`and subject_id = ${subjectId}` : q``} order by id desc limit ${limit}`
