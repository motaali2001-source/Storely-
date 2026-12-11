const express = require('express');
const config = require('../../config');
const { all } = require('../../db');
const { toPaise } = require('../../lib/helpers');
const { httpError } = require('../../lib/middleware');
const { PROVIDERS, get, isConfigured } = require('../../services/payments');
const { listIntegrations, getIntegration, saveIntegration } = require('../../services/integrations');

const router = express.Router();
const webhookUrl = (code, store) => `${config.appUrl}/webhooks/pay/${code}/${store.id}`;

router.get('/', (req, res) => {
  const ints = Object.fromEntries(listIntegrations(req.store.id, 'payment').map((i) => [i.provider, i]));
  const providers = PROVIDERS.map((p) => ({
    code: p.code, name: p.name, blurb: p.blurb, offline: !!p.offline,
    enabled: !!(ints[p.code] && ints[p.code].enabled), configured: isConfigured(p, ints[p.code]), mode: ints[p.code] ? ints[p.code].mode : null,
  }));
  const txns = all(`SELECT p.*, o.number, o.customer_name FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE p.store_id = ? ORDER BY p.id DESC LIMIT 30`, req.store.id);
  res.view('admin/payments/index', { title: 'Payments', providers, txns });
});

router.get('/:code', (req, res) => {
  const p = get(req.params.code);
  if (!p) throw httpError(404, 'Unknown payment method');
  const integ = getIntegration(req.store.id, 'payment', p.code) || { enabled: 0, mode: 'test', creds: {}, settings: {} };
  res.view('admin/payments/configure', { title: p.name, p, integ, webhook: webhookUrl(p.code, req.store) });
});

router.post('/:code', (req, res) => {
  const p = get(req.params.code);
  if (!p) throw httpError(404, 'Unknown payment method');
  const b = req.body || {};
  const creds = {};
  for (const f of p.fields) {
    const v = String(b[f.key] || '').trim();
    if (f.secret && !v) continue; // keep the saved secret
    creds[f.key] = v;
  }
  const settings = { display_name: String(b.display_name || '').trim() };
  for (const f of p.settingsFields || []) settings[f.key] = f.type === 'money' ? (toPaise(b[f.key]) || 0) : String(b[f.key] || '').trim();
  const saved = saveIntegration(req.store.id, 'payment', p.code, { enabled: !!b.enabled, mode: b.mode, creds, settings });
  if (saved.enabled && !isConfigured(p, saved)) {
    saveIntegration(req.store.id, 'payment', p.code, { enabled: false, mode: b.mode });
    req.flash('error', `Fill in all required details before turning on ${p.name}.`);
  } else req.flash('success', `${p.name} ${saved.enabled ? 'is on' : 'saved (turned off)'}.`);
  res.redirect(`/admin/payments/${p.code}`);
});

module.exports = router;
