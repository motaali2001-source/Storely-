import 'server-only'
import { headers } from 'next/headers'
import { getConn } from '#core/connect.ts'
import { read, tenant } from '#core/db.ts'
import { env } from '#core/env.ts'
import { markPaid, markPaymentFailed } from '#core/orders.ts'
import { provider, type Result, type Started } from '#core/payments/index.ts'
import { storeById } from '#core/stores.ts'
import { dueOf, type Order } from '#core/types.ts'

export async function origin() {
  const h = await headers(), host = h.get('x-forwarded-host') ?? h.get('host') ?? new URL(env.appUrl).host
  return `${h.get('x-forwarded-proto')?.split(',')[0] ?? new URL(env.appUrl).protocol.replace(':', '')}://${host}`
}
/** Opens a payment at the brand's own gateway and remembers its reference, so the answer can be matched later. */
export async function begin(storeId: number, order: Order, base: string): Promise<Started> {
  const store = (await storeById(storeId))!, p = provider(order.payment_method)
  const conn = await tenant(storeId, (q) => getConn(q, storeId, 'payment', order.payment_method))
  if (!p || !conn?.enabled) throw new Error('This way of paying is not available right now.')
  const o = await origin(), api = `${o}/api/store/${store.slug}`
  const r = await p.start({ store, order, conn, urls: { back: `${api}/return/${p.code}/${base ? 'p' : 'h'}`, cancel: `${o}${base}/pay/${order.token}`, webhook: `${env.appUrl}/api/store/${store.slug}/hook/${p.code}` } })
  await tenant(storeId, (q) => q`insert into payments (store_id, order_id, gateway, amount, gateway_order_id) values (${storeId}, ${order.id}, ${p.code}, ${dueOf(order)}, ${r.gatewayOrderId}) on conflict do nothing`)
  return r
}
/** Applies a gateway's verified answer to the order it belongs to. */
export async function settle(storeId: number, gateway: string, r: Result) {
  if (!r.gatewayOrderId) return null
  const [[row]] = await read(storeId, (q) => [q`select o.id, o.token from payments p join orders o on o.store_id = p.store_id and o.id = p.order_id where p.store_id = ${storeId} and p.gateway = ${gateway} and p.gateway_order_id = ${r.gatewayOrderId}`])
  if (!row) return null
  if (r.paid) await markPaid(storeId, row.id, { gateway, gatewayOrderId: r.gatewayOrderId, paymentId: r.paymentId, amount: r.amount })
  else await markPaymentFailed(storeId, row.id, gateway, r.gatewayOrderId, r.error ?? 'Not completed')
  return row as { id: number; token: string }
}
