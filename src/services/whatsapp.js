// WhatsApp Business Platform (Meta Cloud API).
// Merchants connect their own WhatsApp Business number; order updates are sent as
// pre-approved *utility* templates, and free text can be sent inside the 24-hour service window.
const config = require('../config');
const { one, run, insert, update } = require('../db');
const { money, nowSql, normalizePhone } = require('../lib/helpers');
const { hmacHex, safeEqual } = require('../lib/crypto');
const { getIntegration } = require('./integrations');
const { storeUrl } = require('./stores');

// Suggested templates to create in WhatsApp Manager (category: Utility). {{n}} order matters.
const EVENTS = {
  order_placed: {
    label: 'Order confirmation', to: 'customer', template: 'order_confirmation',
    params: ['Customer first name', 'Order number', 'Order total', 'Store name', 'Order status link'],
    sample: 'Hi {{1}}, thank you for your order! Your order {{2}} of {{3}} at {{4}} is confirmed. Track it here: {{5}}',
  },
  order_shipped: {
    label: 'Order shipped', to: 'customer', template: 'order_shipped',
    params: ['Customer first name', 'Order number', 'Courier name', 'Tracking number (AWB)', 'Order status link'],
    sample: 'Hi {{1}}, your order {{2}} has been shipped with {{3}}. Tracking number: {{4}}. Track it live: {{5}}',
  },
  out_for_delivery: {
    label: 'Out for delivery', to: 'customer', template: 'order_out_for_delivery',
    params: ['Customer first name', 'Order number', 'Order status link'],
    sample: 'Hi {{1}}, your order {{2}} is out for delivery today. Please keep your phone reachable. Track: {{3}}',
  },
  order_delivered: {
    label: 'Order delivered', to: 'customer', template: 'order_delivered',
    params: ['Customer first name', 'Order number', 'Store name'],
    sample: 'Hi {{1}}, your order {{2}} has been delivered. Thank you for shopping with {{3}}!',
  },
  order_cancelled: {
    label: 'Order cancelled', to: 'customer', template: 'order_cancelled',
    params: ['Customer first name', 'Order number', 'Store name'],
    sample: 'Hi {{1}}, your order {{2}} from {{3}} has been cancelled. If you paid online, the refund will go back to your original payment method.',
  },
  payment_reminder: {
    label: 'Unpaid order reminder', to: 'customer', template: 'payment_pending',
    params: ['Customer first name', 'Order number', 'Order total', 'Payment link'],
    sample: 'Hi {{1}}, your order {{2}} of {{3}} is waiting for payment. Complete it here: {{4}}',
  },
  merchant_new_order: {
    label: 'New order alert (to you)', to: 'merchant', template: 'new_order_alert',
    params: ['Order number', 'Customer name', 'Order total', 'Payment method'],
    sample: 'New order {{1}} from {{2}} for {{3}} ({{4}}).',
  },
};

const PAY_LABEL = { cod: 'Cash on Delivery', manual_upi: 'UPI', razorpay: 'Razorpay', cashfree: 'Cashfree', payu: 'PayU', stripe: 'Stripe' };

function buildParams(store, event, order) {
  const base = storeUrl(store);
  const link = `${base}/orders/${order.token}`;
  const num = `#${order.number}`;
  const first = String(order.customer_name || 'there').trim().split(/\s+/)[0];
  const total = money(order.total, order.currency);
  switch (event) {
    case 'order_placed': return [first, num, total, store.name, link];
    case 'order_shipped': {
      const s = one('SELECT courier, awb FROM shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1', order.id) || {};
      return [first, num, s.courier || 'our courier partner', s.awb || 'shared soon', link];
    }
    case 'out_for_delivery': return [first, num, link];
    case 'order_delivered':
    case 'order_cancelled': return [first, num, store.name];
    case 'payment_reminder': return [first, num, total, `${base}/pay/${order.token}`];
    case 'merchant_new_order': return [num, order.customer_name || '-', total, PAY_LABEL[order.payment_method] || order.payment_method];
    default: return [];
  }
}

const getConfig = (storeId) => getIntegration(storeId, 'whatsapp', 'meta');

async function deliver(store, cfg, payload, meta = {}) {
  const msgId = insert('whatsapp_messages', {
    store_id: store.id, order_id: meta.orderId || null, direction: 'out', phone: payload.to, event: meta.event || null,
    template: meta.template || null, body: meta.body || null, status: 'queued',
  });
  try {
    const { phone_number_id: phoneId, access_token: token } = cfg.creds;
    if (!phoneId || !token) throw new Error('WhatsApp is not fully set up (phone number ID or access token missing).');
    const r = await fetch(`https://graph.facebook.com/${config.whatsappGraphVersion}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = data.error || {};
      throw new Error([e.error_user_msg || e.message || `HTTP ${r.status}`, e.error_data && e.error_data.details].filter(Boolean).join(' — '));
    }
    const waId = data.messages && data.messages[0] && data.messages[0].id;
    update('whatsapp_messages', msgId, { status: 'sent', wa_id: waId || null, updated_at: nowSql() });
    if (meta.orderId) insert('order_events', { order_id: meta.orderId, type: 'whatsapp', message: `WhatsApp "${meta.label || meta.template || 'message'}" sent to +${payload.to}.` });
    return { ok: true, waId, messageId: msgId };
  } catch (e) {
    update('whatsapp_messages', msgId, { status: 'failed', error: String(e.message).slice(0, 500), updated_at: nowSql() });
    if (meta.orderId) insert('order_events', { order_id: meta.orderId, type: 'whatsapp_failed', message: `WhatsApp "${meta.label || meta.template || 'message'}" failed: ${String(e.message).slice(0, 200)}` });
    return { ok: false, error: e.message, messageId: msgId };
  }
}

function sendTemplate(store, cfg, { to, name, lang, params = [], orderId, event, label }) {
  const template = { name, language: { code: lang || 'en' } };
  if (params.length) {
    template.components = [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t || '-').replace(/\s+/g, ' ').slice(0, 900) })) }];
  }
  return deliver(store, cfg, { messaging_product: 'whatsapp', to, type: 'template', template }, { orderId, event, template: name, label, body: params.join(' | ') });
}

function sendText(store, cfg, { to, body, orderId }) {
  return deliver(store, cfg, { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: true, body } }, { orderId, body, label: 'Text message' });
}

// Called by the order engine. Silently skips when WhatsApp or the event is not set up.
async function notify(store, event, order) {
  const cfg = getConfig(store.id);
  if (!cfg || !cfg.enabled) return null;
  const evCfg = (cfg.settings.events || {})[event];
  const def = EVENTS[event];
  if (!def || !evCfg || !evCfg.enabled || !evCfg.template) return null;
  let to;
  if (def.to === 'merchant') to = normalizePhone(cfg.settings.alert_phone || store.phone);
  else {
    if (!order.whatsapp_opt_in) return null;
    to = normalizePhone(order.phone);
  }
  if (!to) return null;
  return sendTemplate(store, cfg, {
    to, name: evCfg.template, lang: evCfg.lang || cfg.settings.lang || 'en', params: buildParams(store, event, order),
    orderId: def.to === 'merchant' ? null : order.id, event, label: def.label,
  });
}

// ---- Webhook (delivery receipts + inbound messages) ----
function verifyWebhookSignature(cfg, rawBody, header) {
  if (!cfg.creds.app_secret) return true; // optional; strongly recommended in production
  const expected = `sha256=${hmacHex(cfg.creds.app_secret, rawBody)}`;
  return safeEqual(expected, header);
}

const RANK = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
function handleWebhook(store, body) {
  let handled = 0;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      for (const s of v.statuses || []) {
        const row = one('SELECT id, status FROM whatsapp_messages WHERE wa_id = ?', s.id);
        if (row && (RANK[s.status] || 0) > (RANK[row.status] || 0)) {
          update('whatsapp_messages', row.id, {
            status: s.status,
            error: s.errors ? s.errors.map((e) => e.title || e.message).join('; ').slice(0, 500) : null,
            updated_at: nowSql(),
          });
          handled++;
        }
      }
      for (const m of v.messages || []) {
        const text = m.text ? m.text.body : m.button ? m.button.text : m.interactive ? (m.interactive.button_reply || m.interactive.list_reply || {}).title : `[${m.type}]`;
        insert('whatsapp_messages', { store_id: store.id, direction: 'in', phone: m.from, body: text || `[${m.type}]`, status: 'received', wa_id: m.id });
        if (/^\s*(stop|unsubscribe)\s*$/i.test(text || '')) {
          run('UPDATE customers SET whatsapp_opt_in = 0 WHERE store_id = ? AND phone = ?', store.id, m.from);
        }
        handled++;
      }
    }
  }
  return handled;
}

module.exports = { EVENTS, getConfig, sendTemplate, sendText, notify, handleWebhook, verifyWebhookSignature, buildParams };
