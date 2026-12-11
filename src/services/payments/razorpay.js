// Razorpay Standard Checkout: server creates an order, browser opens checkout.js,
// the signature on the result is verified on the server. Webhooks confirm payments too.
const config = require('../../config');
const { hmacHex, safeEqual } = require('../../lib/crypto');

const API = 'https://api.razorpay.com/v1';
const authHeader = (c) => `Basic ${Buffer.from(`${c.key_id}:${c.key_secret}`).toString('base64')}`;

async function createRazorpayOrder(creds, { amount, currency, receipt, notes }) {
  const r = await fetch(`${API}/orders`, {
    method: 'POST',
    headers: { Authorization: authHeader(creds), 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount, currency, receipt: String(receipt).slice(0, 40), notes }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.description) || `Razorpay error (HTTP ${r.status})`);
  return data;
}

const verifyPaymentSignature = (secret, orderId, paymentId, signature) =>
  safeEqual(hmacHex(secret, `${orderId}|${paymentId}`), signature);

const absolute = (url) => (!url ? undefined : /^https?:\/\//.test(url) ? url : `${config.appUrl}${url}`);

module.exports = {
  code: 'razorpay',
  name: 'Razorpay',
  blurb: 'UPI, cards, netbanking and wallets. The most widely used gateway in India.',
  checkoutLabel: 'UPI, Cards, Netbanking & Wallets',
  docs: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
  fields: [
    { key: 'key_id', label: 'Key ID', placeholder: 'rzp_test_xxxxxxxxxxxx' },
    { key: 'key_secret', label: 'Key secret', secret: true },
    { key: 'webhook_secret', label: 'Webhook secret', secret: true, help: 'Razorpay Dashboard → Settings → Webhooks → add the webhook URL below with events payment.captured, order.paid and payment.failed, and paste the secret you chose here.' },
  ],
  required: ['key_id', 'key_secret'],
  createRazorpayOrder,
  verifyPaymentSignature,

  async start({ store, order, integration, urls }) {
    const c = integration.creds;
    const rzp = await createRazorpayOrder(c, {
      amount: order.total, currency: order.currency, receipt: `order_${order.number}`,
      notes: { store_id: String(store.id), order_id: String(order.id), order_number: String(order.number) },
    });
    return {
      gatewayOrderId: rzp.id,
      view: {
        kind: 'razorpay',
        callbackUrl: urls.callback,
        options: {
          key: c.key_id, order_id: rzp.id, amount: order.total, currency: order.currency, name: store.name,
          description: `Order #${order.number}`, image: absolute(store.logo_url),
          prefill: { name: order.customer_name || '', email: order.email || '', contact: order.phone ? `+${order.phone}` : '' },
          theme: { color: store.theme.primary },
        },
      },
    };
  },

  async callback({ req, integration }) {
    const b = req.body || {};
    if (!b.razorpay_payment_id || !b.razorpay_signature) return { paid: false, gatewayOrderId: b.razorpay_order_id, error: b.error_description || 'Payment was not completed.' };
    const ok = verifyPaymentSignature(integration.creds.key_secret, b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature);
    return ok
      ? { paid: true, gatewayOrderId: b.razorpay_order_id, paymentId: b.razorpay_payment_id }
      : { paid: false, gatewayOrderId: b.razorpay_order_id, error: 'Payment signature could not be verified.' };
  },

  webhook({ rawBody, headers, integration, body }) {
    const secret = integration.creds.webhook_secret;
    if (!secret) throw new Error('Webhook secret is not configured');
    if (!safeEqual(hmacHex(secret, rawBody), headers['x-razorpay-signature'])) throw new Error('Invalid signature');
    const pay = body.payload && body.payload.payment && body.payload.payment.entity;
    if (!pay || !pay.order_id) return null;
    if (body.event === 'payment.captured' || body.event === 'order.paid') return { gatewayOrderId: pay.order_id, paid: true, paymentId: pay.id, amount: pay.amount };
    if (body.event === 'payment.failed') return { gatewayOrderId: pay.order_id, paid: false, error: pay.error_description };
    return null;
  },
};
