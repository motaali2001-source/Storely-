// Stripe Checkout (hosted page). Useful for international cards.
const { hmacHex, safeEqual } = require('../../lib/crypto');

async function stripe(secret, path, { method = 'GET', form } = {}) {
  const r = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${secret}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data.error && data.error.message) || `Stripe error (HTTP ${r.status})`);
  return data;
}

module.exports = {
  code: 'stripe',
  name: 'Stripe',
  blurb: 'International credit/debit cards, Apple Pay and Google Pay. Best for selling outside India.',
  checkoutLabel: 'Credit / Debit card (international)',
  docs: 'https://dashboard.stripe.com/apikeys',
  fields: [
    { key: 'secret_key', label: 'Secret key', secret: true, placeholder: 'sk_test_...' },
    { key: 'webhook_secret', label: 'Webhook signing secret', secret: true, placeholder: 'whsec_...', help: 'Stripe Dashboard → Developers → Webhooks → add the URL below with the event checkout.session.completed.' },
  ],
  required: ['secret_key'],

  async start({ store, order, integration, urls }) {
    const form = {
      mode: 'payment',
      success_url: `${urls.callback}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: urls.cancel,
      client_reference_id: String(order.id),
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': order.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(order.total),
      'line_items[0][price_data][product_data][name]': `Order #${order.number} — ${store.name}`,
      'metadata[order_id]': String(order.id),
      'metadata[store_id]': String(store.id),
    };
    if (order.email) form.customer_email = order.email;
    const session = await stripe(integration.creds.secret_key, '/checkout/sessions', { method: 'POST', form });
    return { gatewayOrderId: session.id, redirect: session.url };
  },

  async callback({ req, integration }) {
    const id = req.query.session_id;
    if (!id) return { paid: false, error: 'Missing payment session.' };
    const s = await stripe(integration.creds.secret_key, `/checkout/sessions/${encodeURIComponent(id)}`);
    if (s.payment_status === 'paid') return { paid: true, gatewayOrderId: s.id, paymentId: s.payment_intent, amount: s.amount_total };
    return { paid: false, gatewayOrderId: s.id, error: 'Payment was not completed.' };
  },

  webhook({ rawBody, headers, integration, body }) {
    const secret = integration.creds.webhook_secret;
    if (!secret) throw new Error('Webhook secret is not configured');
    const parts = String(headers['stripe-signature'] || '').split(',').map((x) => x.split('='));
    const t = (parts.find(([k]) => k === 't') || [])[1];
    const expected = hmacHex(secret, `${t}.${rawBody}`);
    if (!t || !parts.some(([k, v]) => k === 'v1' && safeEqual(v, expected))) throw new Error('Invalid signature');
    if (Math.abs(Date.now() / 1000 - Number(t)) > 600) throw new Error('Webhook timestamp too old');
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(body.type)) {
      const s = body.data.object;
      if (s.payment_status === 'paid') return { gatewayOrderId: s.id, paid: true, paymentId: s.payment_intent, amount: s.amount_total };
    }
    return null;
  },
};
