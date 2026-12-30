// Online gateways. Each brand connects its own account, so money goes straight to them, never through the platform.
// To add one, write an object of this shape and list it in PROVIDERS.
import { hmacB64, hmacHex, same, sha512hex, token } from '../crypto.ts'
import { api, type Conn } from '../connect.ts'
import { env } from '../env.ts'
import { phone10 } from '../format.ts'
import { dueOf, type Order, type Store } from '../types.ts'

export type PayView =
  | { kind: 'razorpay'; options: Record<string, unknown> }
  | { kind: 'cashfree'; mode: 'production' | 'sandbox'; session: string }
  | { kind: 'form'; action: string; fields: Record<string, string> }
export type Started = { gatewayOrderId: string; view?: PayView; redirect?: string }
export type Result = { paid: boolean; gatewayOrderId: string | null; paymentId?: string | null; amount?: number | null; error?: string }
type StartCtx = { store: Store; order: Order; conn: Conn; urls: { back: string; cancel: string; webhook: string } }
export type Provider = {
  code: string; name: string; blurb: string; docs: string
  fields: { key: string; label: string; secret?: boolean; placeholder?: string; help?: string }[]; required: string[]
  start(c: StartCtx): Promise<Started>
  confirm(c: { params: Record<string, string>; conn: Conn }): Promise<Result>
  webhook(c: { raw: string; headers: Headers; conn: Conn }): Result | null
  /** `key` is the same if this refund is ever sent twice, so the gateway pays it once. */
  refund?(c: { conn: Conn; paymentId: string; gatewayOrderId: string | null; amount: number; order: Order; key: string }): Promise<string>
}
const toPaise = (v: unknown) => Math.round(Number(v) * 100)
const parse = (raw: string) => { try { return JSON.parse(raw) } catch { return Object.fromEntries(new URLSearchParams(raw)) } }

// ───── Razorpay ─────
const RZP = process.env.RAZORPAY_API_URL || 'https://api.razorpay.com/v1'
const rzpError = (d: any) => d?.error?.description
export const razorpayOrder = (k: { key_id: string; key_secret: string }, o: { amount: number; receipt: string; notes?: Record<string, string> }) =>
  api<{ id: string }>(`${RZP}/orders`, { headers: { Authorization: `Basic ${Buffer.from(`${k.key_id}:${k.key_secret}`).toString('base64')}` }, body: { amount: o.amount, currency: 'INR', receipt: o.receipt.slice(0, 40), notes: o.notes }, error: rzpError })
export const razorpaySigOk = (secret: string, orderId?: string, paymentId?: string, sig?: string) => !!orderId && !!paymentId && same(hmacHex(secret, `${orderId}|${paymentId}`), sig)
const razorpay: Provider = {
  code: 'razorpay', name: 'Razorpay', blurb: 'UPI, cards, netbanking and wallets', docs: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
  fields: [{ key: 'key_id', label: 'Key ID', placeholder: 'rzp_live_…' }, { key: 'key_secret', label: 'Key secret', secret: true }, { key: 'webhook_secret', label: 'Webhook secret', secret: true, help: 'In Razorpay, open Settings, then Webhooks. Add the address below with the events payment.captured, order.paid and payment.failed, and paste the secret you chose there.' }],
  required: ['key_id', 'key_secret'],
  async start({ store, order, conn }) {
    const r = await razorpayOrder(conn.keys as any, { amount: dueOf(order), receipt: `${store.slug}-${order.number}`, notes: { store: store.slug, order: String(order.number) } })
    return { gatewayOrderId: r.id, view: { kind: 'razorpay', options: { key: conn.keys.key_id, order_id: r.id, amount: dueOf(order), currency: 'INR', name: store.name, description: `Order #${order.number}`, prefill: { name: order.name, email: order.email ?? '', contact: `+${order.phone}` }, theme: { color: store.theme.colors.accent } } } }
  },
  async confirm({ params: p, conn }) {
    const id = p.razorpay_order_id ?? null
    if (!p.razorpay_payment_id) return { paid: false, gatewayOrderId: id, error: p['error[description]'] || 'The payment was not completed.' }
    return razorpaySigOk(conn.keys.key_secret!, id!, p.razorpay_payment_id, p.razorpay_signature) ? { paid: true, gatewayOrderId: id, paymentId: p.razorpay_payment_id } : { paid: false, gatewayOrderId: id, error: 'We could not verify this payment.' }
  },
  webhook({ raw, headers, conn }) {
    if (!conn.keys.webhook_secret || !same(hmacHex(conn.keys.webhook_secret, raw), headers.get('x-razorpay-signature'))) throw new Error('Bad signature')
    const b = parse(raw), pay = b.payload?.payment?.entity
    if (!pay?.order_id) return null
    if (b.event === 'payment.captured' || b.event === 'order.paid') return { paid: true, gatewayOrderId: pay.order_id, paymentId: pay.id, amount: pay.amount }
    return b.event === 'payment.failed' ? { paid: false, gatewayOrderId: pay.order_id, error: pay.error_description ?? 'Payment failed.' } : null
  },
  async refund({ conn, paymentId, amount, order, key }) {
    const r = await api<{ id: string }>(`${RZP}/payments/${encodeURIComponent(paymentId)}/refund`, { headers: { Authorization: `Basic ${Buffer.from(`${conn.keys.key_id}:${conn.keys.key_secret}`).toString('base64')}`, 'X-Refund-Idempotency': `${order.token}-${key}` }, body: { amount, speed: 'normal', notes: { order: String(order.number) } }, error: rzpError })
    return r.id
  },
}

// ───── Cashfree ─────
const cfBase = (c: Conn) => (c.live ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg')
const cfHead = (c: Conn) => ({ 'x-client-id': c.keys.app_id!, 'x-client-secret': c.keys.secret_key!, 'x-api-version': env.cashfreeVersion })
const cfError = (d: any) => d?.message
const cashfree: Provider = {
  code: 'cashfree', name: 'Cashfree', blurb: 'UPI, cards, wallets and Pay Later', docs: 'https://merchant.cashfree.com/merchants/pg/developers/api-keys',
  fields: [{ key: 'app_id', label: 'App ID' }, { key: 'secret_key', label: 'Secret key', secret: true, help: 'Also add the webhook address below in Cashfree under Developers, then Webhooks.' }], required: ['app_id', 'secret_key'],
  async start({ order, conn, urls }) {
    const id = `o${order.id}_${token(6).replace(/[-_]/g, 'x')}`
    const r = await api<{ payment_session_id?: string }>(`${cfBase(conn)}/orders`, { headers: cfHead(conn), error: cfError, body: {
      order_id: id, order_amount: dueOf(order) / 100, order_currency: 'INR', order_note: `Order #${order.number}`,
      customer_details: { customer_id: `c${order.customer_id ?? order.id}`, customer_name: order.name, customer_email: order.email ?? undefined, customer_phone: phone10(order.phone) },
      order_meta: { return_url: `${urls.back}?cf_order_id={order_id}`, notify_url: urls.webhook.startsWith('https://') ? urls.webhook : undefined } } })
    if (!r.payment_session_id) throw new Error('Cashfree did not start the payment.')
    return { gatewayOrderId: id, view: { kind: 'cashfree', mode: conn.live ? 'production' : 'sandbox', session: r.payment_session_id } }
  },
  async confirm({ params, conn }) {
    const id = params.cf_order_id
    if (!id) return { paid: false, gatewayOrderId: null, error: 'The payment reference is missing.' }
    const o = await api<any>(`${cfBase(conn)}/orders/${encodeURIComponent(id)}`, { headers: cfHead(conn), error: cfError })
    if (o.order_status !== 'PAID') return { paid: false, gatewayOrderId: id, error: 'The payment was not completed.' }
    return { paid: true, gatewayOrderId: id, paymentId: o.cf_order_id ? String(o.cf_order_id) : null, amount: toPaise(o.order_amount) }
  },
  webhook({ raw, headers, conn }) {
    const ts = headers.get('x-webhook-timestamp')
    if (!ts || !same(hmacB64(conn.keys.secret_key!, ts + raw), headers.get('x-webhook-signature'))) throw new Error('Bad signature')
    const b = parse(raw), o = b.data?.order, p = b.data?.payment
    if (!o?.order_id) return null
    if (p?.payment_status === 'SUCCESS') return { paid: true, gatewayOrderId: o.order_id, paymentId: String(p.cf_payment_id ?? ''), amount: toPaise(o.order_amount) }
    return b.type === 'PAYMENT_FAILED_WEBHOOK' ? { paid: false, gatewayOrderId: o.order_id, error: p?.payment_message ?? 'Payment failed.' } : null
  },
  async refund({ conn, gatewayOrderId, amount, order, key }) {
    const r = await api<any>(`${cfBase(conn)}/orders/${encodeURIComponent(gatewayOrderId ?? '')}/refunds`, { headers: cfHead(conn), error: cfError, body: { refund_amount: amount / 100, refund_id: key, refund_note: `Order ${order.number}` } })
    return String(r.cf_refund_id ?? r.refund_id)
  },
}

// ───── PayU ─────
const F5 = ['udf1', 'udf2', 'udf3', 'udf4', 'udf5'] as const
export const payuAsk = (k: Record<string, string>, f: Record<string, string>) => sha512hex([k.merchant_key, f.txnid, f.amount, f.productinfo, f.firstname, f.email, ...F5.map((u) => f[u] ?? ''), '', '', '', '', '', k.merchant_salt].join('|'))
export const payuReply = (k: Record<string, string>, b: Record<string, string>) => sha512hex([...(b.additionalCharges ? [b.additionalCharges] : []), k.merchant_salt, b.status, '', '', '', '', '', ...[...F5].reverse().map((u) => b[u] ?? ''), b.email, b.firstname, b.productinfo, b.amount, b.txnid, k.merchant_key].join('|'))
const payuResult = (b: Record<string, string>, conn: Conn): Result => {
  if (!b.txnid || !same(payuReply(conn.keys, b), b.hash)) throw new Error('Bad signature')
  return b.status === 'success' ? { paid: true, gatewayOrderId: b.txnid, paymentId: b.mihpayid, amount: toPaise(b.amount) } : { paid: false, gatewayOrderId: b.txnid, error: b.error_Message || 'The payment was not completed.' }
}
const payu: Provider = {
  code: 'payu', name: 'PayU', blurb: 'Cards, UPI, netbanking and EMI', docs: 'https://onboarding.payu.in/app/account',
  fields: [{ key: 'merchant_key', label: 'Merchant key' }, { key: 'merchant_salt', label: 'Merchant salt', secret: true }], required: ['merchant_key', 'merchant_salt'],
  async start({ order, conn, urls }) {
    const f: Record<string, string> = { key: conn.keys.merchant_key!, txnid: `T${order.id}x${token(5).replace(/[-_]/g, 'x')}`, amount: (dueOf(order) / 100).toFixed(2), productinfo: `Order ${order.number}`, firstname: order.name.split(' ')[0]!.replace(/[^A-Za-z]/g, '') || 'Customer', email: order.email ?? `${phone10(order.phone)}@orders.invalid`, phone: phone10(order.phone), surl: urls.back, furl: urls.back, udf1: String(order.id) }
    f.hash = payuAsk(conn.keys, f)
    return { gatewayOrderId: f.txnid!, view: { kind: 'form', action: conn.live ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment', fields: f } }
  },
  async confirm({ params, conn }) { try { return payuResult(params, conn) } catch { return { paid: false, gatewayOrderId: params.txnid ?? null, error: 'We could not verify this payment.' } } },
  webhook: ({ raw, conn }) => payuResult(parse(raw), conn),
}

// ───── Stripe ─────
const stripeApi = (c: Conn, path: string, form?: Record<string, string>, idem?: string) => api<any>(`https://api.stripe.com/v1${path}`, { headers: { Authorization: `Bearer ${c.keys.secret_key}`, ...(idem ? { 'Idempotency-Key': idem } : {}) }, form, error: (d) => d?.error?.message })
const stripe: Provider = {
  code: 'stripe', name: 'Stripe', blurb: 'International cards, Apple Pay and Google Pay', docs: 'https://dashboard.stripe.com/apikeys',
  fields: [{ key: 'secret_key', label: 'Secret key', secret: true, placeholder: 'sk_live_…' }, { key: 'webhook_secret', label: 'Webhook signing secret', secret: true, placeholder: 'whsec_…', help: 'In Stripe, open Developers, then Webhooks. Add the address below with the event checkout.session.completed.' }], required: ['secret_key'],
  async start({ store, order, conn, urls }) {
    const s = await stripeApi(conn, '/checkout/sessions', { mode: 'payment', success_url: `${urls.back}?session_id={CHECKOUT_SESSION_ID}`, cancel_url: urls.cancel, client_reference_id: order.token, 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'inr', 'line_items[0][price_data][unit_amount]': String(dueOf(order)), 'line_items[0][price_data][product_data][name]': `${store.name} order #${order.number}`, ...(order.email ? { customer_email: order.email } : {}) })
    return { gatewayOrderId: s.id, redirect: s.url }
  },
  async confirm({ params, conn }) {
    if (!params.session_id) return { paid: false, gatewayOrderId: null, error: 'The payment reference is missing.' }
    const s = await stripeApi(conn, `/checkout/sessions/${encodeURIComponent(params.session_id)}`)
    return s.payment_status === 'paid' ? { paid: true, gatewayOrderId: s.id, paymentId: s.payment_intent, amount: s.amount_total } : { paid: false, gatewayOrderId: s.id, error: 'The payment was not completed.' }
  },
  webhook({ raw, headers, conn }) {
    const parts = (headers.get('stripe-signature') ?? '').split(',').map((x) => x.split('=') as [string, string]), t = parts.find(([k]) => k === 't')?.[1]
    const want = hmacHex(conn.keys.webhook_secret ?? '', `${t}.${raw}`)
    if (!conn.keys.webhook_secret || !t || Math.abs(Date.now() / 1000 - Number(t)) > 300 || !parts.some(([k, v]) => k === 'v1' && same(v, want))) throw new Error('Bad signature')
    const b = parse(raw), s = b.data?.object
    return String(b.type).startsWith('checkout.session.') && s?.payment_status === 'paid' ? { paid: true, gatewayOrderId: s.id, paymentId: s.payment_intent, amount: s.amount_total } : null
  },
  async refund({ conn, paymentId, amount, order, key }) { return (await stripeApi(conn, '/refunds', { payment_intent: paymentId, amount: String(amount) }, `${order.token}-${key}`)).id },
}

export const PROVIDERS: Provider[] = [razorpay, cashfree, payu, stripe]
export const provider = (code: string) => PROVIDERS.find((p) => p.code === code)
export const ready = (p: Provider, c: Conn | null) => !!c && p.required.every((k) => c.keys[k])
/** Opens the customer's UPI app with the amount filled in; also what the QR code contains. */
export const upiLink = (o: { upiId: string; name: string; amount: number; note: string }) => `upi://pay?${new URLSearchParams({ pa: o.upiId, pn: o.name, am: (o.amount / 100).toFixed(2), cu: 'INR', tn: o.note })}`.replace(/\+/g, '%20')
