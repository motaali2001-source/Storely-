// WhatsApp Business Cloud API. Each brand connects its own number; order updates go out as approved utility templates.
import { api, type Conn } from './connect.ts'
import { hmacHex, same } from './crypto.ts'
import { tenant, type Q } from './db.ts'
import { env } from './env.ts'

/** Meta sorts templates: "Utility" for something the person did, "Marketing" for anything that sells. Marketing costs more and needs its own yes. */
export const MARKETING = new Set(['news', 'back_in_stock', 'cart_reminder', 'review_request', 'gift_card'])
export const EVENTS: Record<string, { label: string; to: 'customer' | 'merchant'; template: string; params: string[]; text: string }> = {
  placed: { label: 'Order confirmed', to: 'customer', template: 'order_confirmation', params: ['first name', 'order number', 'total', 'store name', 'tracking link'], text: 'Hi {{1}}, thank you for your order! Order {{2}} for {{3}} at {{4}} is confirmed. Track it here: {{5}}' },
  shipped: { label: 'On the way', to: 'customer', template: 'order_on_the_way', params: ['first name', 'order number', 'who is delivering', 'tracking link'], text: 'Hi {{1}}, order {{2}} is on its way with {{3}}. Follow it here: {{4}}' },
  delivered: { label: 'Delivered', to: 'customer', template: 'order_delivered', params: ['first name', 'order number', 'store name'], text: 'Hi {{1}}, order {{2}} has been delivered. Thank you for shopping with {{3}}!' },
  cancelled: { label: 'Cancelled', to: 'customer', template: 'order_cancelled', params: ['first name', 'order number', 'store name'], text: 'Hi {{1}}, order {{2}} from {{3}} has been cancelled. If you paid online, the refund goes back to the same account.' },
  pay_reminder: { label: 'Payment not finished', to: 'customer', template: 'payment_pending', params: ['first name', 'order number', 'total', 'payment link'], text: 'Hi {{1}}, order {{2}} for {{3}} is waiting for payment. Finish it here: {{4}}' },
  cart_reminder: { label: 'Bag left behind', to: 'customer', template: 'cart_reminder', params: ['first name', 'store name', 'bag link'], text: 'Hi {{1}}, you left something in your bag at {{2}}. It is saved here: {{3}}' },
  receipt: { label: 'Bill from the counter', to: 'customer', template: 'shop_receipt', params: ['first name', 'store name', 'bill number', 'total', 'bill link'], text: 'Hi {{1}}, thank you for shopping at {{2}}. Your bill {{3}} for {{4}} is here: {{5}}' },
  review_request: { label: 'Asking for a review', to: 'customer', template: 'review_request', params: ['first name', 'product', 'store name', 'review link'], text: 'Hi {{1}}, how do you like {{2}} from {{3}}? Tell other shoppers here, it takes a minute: {{4}}' },
  return_update: { label: 'Return and exchange updates', to: 'customer', template: 'return_update', params: ['first name', 'order number', 'what happened', 'order link'], text: 'Hi {{1}}, about your return for order {{2}}: {{3}} See it here: {{4}}' },
  back_in_stock: { label: 'Back in stock', to: 'customer', template: 'back_in_stock', params: ['product', 'store name', 'product link'], text: '{{1}} is back at {{2}}. See it here: {{3}}' },
  store_credit: { label: 'Store credit added', to: 'customer', template: 'store_credit_added', params: ['first name', 'amount', 'store name', 'balance', 'shop link'], text: 'Hi {{1}}, {{2}} of store credit from {{3}} is now yours. Your balance is {{4}}. Use it here: {{5}}' },
  gift_card: { label: 'Gift card', to: 'customer', template: 'gift_card', params: ['their name', 'who sent it', 'amount', 'store name', 'gift card link'], text: 'Hi {{1}}, {{2}} sent you a gift card worth {{3}} for {{4}}. Open it here: {{5}}' },
  news: { label: 'News and offers', to: 'customer', template: 'shop_news', params: ['first name', 'store name', 'your message', 'link'], text: 'Hi {{1}}, news from {{2}}: {{3}} Have a look: {{4}} Reply STOP if you do not want these messages.' },
  merchant_return: { label: 'Return asked', to: 'merchant', template: 'return_asked', params: ['order number', 'customer name', 'amount', 'reason'], text: 'Return asked for order {{1}} by {{2}}, worth {{3}}: {{4}}' },
  merchant_new: { label: 'New order alert', to: 'merchant', template: 'new_order_alert', params: ['order number', 'customer name', 'total', 'payment'], text: 'New order {{1}} from {{2}} for {{3}} ({{4}}).' },
}
const clean = (s: string) => (s || '-').replace(/\s+/g, ' ').slice(0, 900)

export async function sendTemplate(conn: Conn, o: { to: string; event: string; template: string; lang?: string; params: string[]; orderId?: number | null }) {
  return send(conn, { messaging_product: 'whatsapp', to: o.to, type: 'template', template: { name: o.template, language: { code: o.lang || 'en' }, ...(o.params.length ? { components: [{ type: 'body', parameters: o.params.map((t) => ({ type: 'text', text: clean(t) })) }] } : {}) } },
    { phone: o.to, event: o.event, template: o.template, orderId: o.orderId ?? null, body: EVENTS[o.event]?.text.replace(/\{\{(\d)\}\}/g, (_, n) => clean(o.params[n - 1] ?? '')) ?? o.params.join(' ') })
}
/** A sign-in code. Meta wants these in their own template type, "Authentication", with a copy-code button. The code itself is never written to our records. */
export const LOGIN_TEMPLATE = 'login_code'
export const sendCode = (conn: Conn, to: string, code: string) => send(conn, { messaging_product: 'whatsapp', to, type: 'template', template: { name: conn.settings.templates?.login || LOGIN_TEMPLATE, language: { code: conn.settings.lang || 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: code }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }] } },
  { phone: to, event: 'login', template: conn.settings.templates?.login || LOGIN_TEMPLATE, orderId: null, body: 'Sign-in code' })
/** Free text is allowed only within 24 hours of the customer's last message; Meta rejects it otherwise. */
export const sendText = (conn: Conn, to: string, body: string, orderId?: number | null) => send(conn, { messaging_product: 'whatsapp', to, type: 'text', text: { body, preview_url: true } }, { phone: to, body, orderId: orderId ?? null, event: null, template: null })

/** Opens its own short transactions, so no connection waits while Meta answers. */
async function send(conn: Conn, payload: unknown, m: { phone: string; body: string; event: string | null; template: string | null; orderId: number | null }) {
  const sid = conn.storeId, [row] = await tenant(sid, (q) => q`insert into messages (store_id, order_id, phone, event, template, body) values (${sid}, ${m.orderId}, ${m.phone}, ${m.event}, ${m.template}, ${m.body}) returning id`)
  try {
    if (!conn.keys.phone_id || !conn.keys.token) throw new Error('Add the phone number ID and access token first.')
    const base = process.env.WHATSAPP_API_URL || 'https://graph.facebook.com'
    const r = await api(`${base}/${env.graphVersion}/${encodeURIComponent(conn.keys.phone_id)}/messages`, { headers: { Authorization: `Bearer ${conn.keys.token}` }, body: payload, error: (d) => [d?.error?.error_user_msg ?? d?.error?.message, d?.error?.error_data?.details].filter(Boolean).join(' ') })
    await tenant(sid, (q) => q`update messages set status = 'sent', provider_id = ${r.messages?.[0]?.id ?? null} where store_id = ${sid} and id = ${row!.id}`)
    return { ok: true as const }
  } catch (e: any) {
    await tenant(sid, (q) => q`update messages set status = 'failed', error = ${String(e.message).slice(0, 400)} where store_id = ${sid} and id = ${row!.id}`)
    return { ok: false as const, error: String(e.message) }
  }
}

export const webhookOk = (conn: Conn, raw: string, sig: string | null) => !!conn.keys.app_secret && same(`sha256=${hmacHex(conn.keys.app_secret, raw)}`, sig)
const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 }
export async function receive(q: Q, storeId: number, body: any) {
  for (const v of (body.entry ?? []).flatMap((e: any) => (e.changes ?? []).map((c: any) => c.value ?? {}))) {
    for (const s of v.statuses ?? []) {
      const [m] = await q`select id, status from messages where store_id = ${storeId} and provider_id = ${s.id}`
      if (m && (RANK[s.status] ?? 0) > (RANK[m.status] ?? 0)) await q`update messages set status = ${s.status}, error = ${s.errors?.[0]?.title ?? null} where store_id = ${storeId} and id = ${m.id}`
    }
    for (const m of v.messages ?? []) {
      const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type}]`
      await q`insert into messages (store_id, direction, phone, body, status, provider_id) select ${storeId}, 'in', ${m.from}, ${String(text).slice(0, 2000)}, 'received', ${m.id} where not exists (select 1 from messages where store_id = ${storeId} and provider_id = ${m.id})`
      if (/^\s*(stop|unsubscribe|band karo)\s*$/i.test(text)) await q`update customers set whatsapp_ok = false, news_ok = false, news_at = now() where store_id = ${storeId} and phone = ${m.from}`
    }
  }
}
