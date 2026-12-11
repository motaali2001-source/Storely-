// Cashfree Payments (PG API, x-api-version from CASHFREE_API_VERSION).
// Server creates an order -> payment_session_id -> Cashfree JS SDK checkout -> return_url -> verify via Get Order.
const config = require('../../config');
const { hmacB64, safeEqual, randomToken } = require('../../lib/crypto');
const { phone10 } = require('../../lib/helpers');

const base = (mode) => (mode === 'live' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');

async function cf(integration, path, opts = {}) {
  const r = await fetch(`${base(integration.mode)}${path}`, {
    ...opts,
    headers: {
      'x-client-id': integration.creds.app_id,
      'x-client-secret': integration.creds.secret_key,
      'x-api-version': config.cashfreeApiVersion,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.message || `Cashfree error (HTTP ${r.status})`);
  return data;
}

module.exports = {
  code: 'cashfree',
  name: 'Cashfree Payments',
  blurb: 'UPI, cards, netbanking, wallets and Pay Later, with fast settlements.',
  checkoutLabel: 'UPI, Cards, Netbanking & Wallets',
  docs: 'https://merchant.cashfree.com/merchants/pg/developers/api-keys',
  fields: [
    { key: 'app_id', label: 'App ID (client ID)' },
    { key: 'secret_key', label: 'Secret key', secret: true, help: 'Also used to verify webhooks. Add the webhook URL below in Cashfree → Developers → Webhooks.' },
  ],
  required: ['app_id', 'secret_key'],

  async start({ order, integration, urls }) {
    const orderId = `o${order.id}_${randomToken(4)}`;
    const body = {
      order_id: orderId,
      order_amount: Number((order.total / 100).toFixed(2)),
      order_currency: order.currency,
      customer_details: {
        customer_id: `c${order.customer_id || order.id}`,
        customer_name: order.customer_name || undefined,
        customer_email: order.email || undefined,
        customer_phone: phone10(order.phone),
      },
      order_meta: { return_url: `${urls.callback}?cf_order_id={order_id}` },
      order_note: `Order #${order.number}`,
    };
    if (urls.webhook.startsWith('https://')) body.order_meta.notify_url = urls.webhook;
    const data = await cf(integration, '/orders', { method: 'POST', body: JSON.stringify(body) });
    if (!data.payment_session_id) throw new Error('Cashfree did not return a payment session.');
    return {
      gatewayOrderId: orderId,
      view: { kind: 'cashfree', mode: integration.mode === 'live' ? 'production' : 'sandbox', sessionId: data.payment_session_id },
    };
  },

  async callback({ req, integration }) {
    const id = req.query.cf_order_id;
    if (!id) return { paid: false, error: 'Missing payment reference.' };
    const data = await cf(integration, `/orders/${encodeURIComponent(id)}`);
    if (data.order_status !== 'PAID') {
      return { paid: false, gatewayOrderId: id, error: data.order_status === 'ACTIVE' ? 'Payment was not completed.' : `Payment status: ${data.order_status}` };
    }
    let paymentId = data.cf_order_id ? String(data.cf_order_id) : null;
    try {
      const pays = await cf(integration, `/orders/${encodeURIComponent(id)}/payments`);
      const ok = Array.isArray(pays) && pays.find((p) => p.payment_status === 'SUCCESS');
      if (ok) paymentId = String(ok.cf_payment_id);
    } catch { /* payment id is informational */ }
    return { paid: true, gatewayOrderId: id, paymentId, amount: Math.round(Number(data.order_amount) * 100) };
  },

  webhook({ rawBody, headers, integration, body }) {
    const ts = headers['x-webhook-timestamp'];
    const sig = headers['x-webhook-signature'];
    if (!ts || !safeEqual(hmacB64(integration.creds.secret_key, `${ts}${rawBody}`), sig)) throw new Error('Invalid signature');
    const d = body.data || {};
    const o = d.order || {};
    const p = d.payment || {};
    if (!o.order_id) return null;
    if (body.type === 'PAYMENT_SUCCESS_WEBHOOK' || p.payment_status === 'SUCCESS') {
      return { gatewayOrderId: o.order_id, paid: true, paymentId: String(p.cf_payment_id || ''), amount: Math.round(Number(o.order_amount) * 100) };
    }
    if (body.type === 'PAYMENT_FAILED_WEBHOOK') return { gatewayOrderId: o.order_id, paid: false, error: p.payment_message };
    return null;
  },
};
