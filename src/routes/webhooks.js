// Incoming webhooks. Body arrives raw (Buffer) so signatures can be verified.
const express = require('express');
const { one } = require('../db');
const { getStore } = require('../services/stores');
const { getIntegration } = require('../services/integrations');
const payments = require('../services/payments');
const orders = require('../services/orders');
const whatsapp = require('../services/whatsapp');
const shipping = require('../services/shipping');
const { safeEqual } = require('../lib/crypto');

const router = express.Router();

function parseBody(req) {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const type = req.get('content-type') || '';
  let body = {};
  try {
    body = type.includes('application/x-www-form-urlencoded') ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw || '{}');
  } catch { body = {}; }
  return { raw, body };
}

// Payment gateways: /webhooks/pay/:provider/:storeId
router.post('/pay/:provider/:storeId', (req, res) => {
  const store = getStore(Number(req.params.storeId));
  const provider = payments.get(req.params.provider);
  const integration = store && getIntegration(store.id, 'payment', req.params.provider);
  if (!store || !provider || !provider.webhook || !integration) return res.status(404).json({ error: 'unknown endpoint' });
  const { raw, body } = parseBody(req);
  let result;
  try {
    result = provider.webhook({ rawBody: raw, headers: req.headers, integration, body });
  } catch (e) {
    console.warn(`[webhook:${provider.code}] rejected: ${e.message}`);
    return res.status(400).json({ error: e.message });
  }
  if (result && result.gatewayOrderId) {
    const payment = one('SELECT * FROM payments WHERE store_id = ? AND gateway = ? AND gateway_order_id = ?', store.id, provider.code, result.gatewayOrderId);
    if (payment) {
      const order = orders.getOrderRow(payment.order_id);
      const amountOk = !result.amount || Math.abs(result.amount - order.total) <= 1;
      if (result.paid && amountOk) orders.markPaid(order.id, { gateway: provider.code, gatewayOrderId: result.gatewayOrderId, paymentId: result.paymentId, amount: result.amount, raw: body });
      else if (!result.paid && order.payment_status !== 'paid') orders.markPaymentFailed(order.id, result.gatewayOrderId, result.error);
    }
  }
  res.json({ ok: true });
});

// WhatsApp Cloud API: verification handshake + events
router.get('/whatsapp/:storeId', (req, res) => {
  const cfg = getIntegration(Number(req.params.storeId), 'whatsapp', 'meta');
  const ok = cfg && req.query['hub.mode'] === 'subscribe' && safeEqual(req.query['hub.verify_token'], cfg.creds.verify_token);
  if (!ok) return res.sendStatus(403);
  res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
});

router.post('/whatsapp/:storeId', (req, res) => {
  const store = getStore(Number(req.params.storeId));
  const cfg = store && getIntegration(store.id, 'whatsapp', 'meta');
  if (!cfg) return res.sendStatus(404);
  const { raw, body } = parseBody(req);
  if (!whatsapp.verifyWebhookSignature(cfg, raw, req.get('x-hub-signature-256'))) return res.sendStatus(401);
  whatsapp.handleWebhook(store, body);
  res.sendStatus(200);
});

// Courier tracking push (Shiprocket "Webhooks" setting). Token sent as x-api-key header.
router.post('/courier/:storeId', (req, res) => {
  const store = getStore(Number(req.params.storeId));
  const integ = store && getIntegration(store.id, 'shipping', 'shiprocket');
  if (!integ) return res.sendStatus(404);
  const token = req.get('x-api-key') || req.query.token;
  if (!safeEqual(token, integ.settings.webhook_token)) return res.sendStatus(401);
  const { body } = parseBody(req);
  try {
    shipping.handleCourierWebhook(store, body);
  } catch (e) {
    console.error('[webhook:courier]', e.message);
  }
  res.json({ ok: true }); // always 200 so the courier does not disable the hook
});

module.exports = router;
