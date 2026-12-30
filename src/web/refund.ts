import 'server-only'
import { getConn } from '#core/connect.ts'
import { tenant, UserError } from '#core/db.ts'
import type { refund } from '#core/orders.ts'
import { provider } from '#core/payments/index.ts'

/** Sends money back through the gateway it came from. Cash and direct UPI have no gateway, so those are only written down. */
export function sendMoney(storeId: number, manual: boolean): { send: Parameters<typeof refund>[4]; through: () => boolean } {
  let through = false
  return { through: () => through, send: async (order, charge, amt, key) => {
    const p = charge ? provider(charge.gateway) : undefined
    if (!charge || !p?.refund || manual) return null
    const conn = await tenant(storeId, (q) => getConn(q, storeId, 'payment', charge.gateway))
    if (!conn) throw new UserError(`${p.name} is no longer connected. Refund from its website, then tick "Already refunded".`)
    through = true
    return p.refund!({ conn, paymentId: charge.gateway_payment_id, gatewayOrderId: charge.gateway_order_id, amount: amt, order, key }).catch((e) => { throw e.unsure ? e : new UserError(`${p.name} refused the refund: ${e.message}`) })
  } }
}
