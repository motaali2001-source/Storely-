const express = require('express');
const config = require('../../config');
const { all, value } = require('../../db');
const { normalizePhone, paginate } = require('../../lib/helpers');
const { httpError } = require('../../lib/middleware');
const { randomToken } = require('../../lib/crypto');
const whatsapp = require('../../services/whatsapp');
const { getIntegration, saveIntegration, patchSettings } = require('../../services/integrations');

const router = express.Router();
const blank = () => ({ enabled: 0, creds: {}, settings: { events: {} } });

router.get('/', (req, res) => {
  const cfg = getIntegration(req.store.id, 'whatsapp', 'meta') || blank();
  const stats = Object.fromEntries(all(`SELECT status, COUNT(*) AS n FROM whatsapp_messages WHERE store_id = ? AND direction = 'out'
    AND created_at > datetime('now', '-30 days') GROUP BY status`, req.store.id).map((r) => [r.status, r.n]));
  const recent = all('SELECT * FROM whatsapp_messages WHERE store_id = ? ORDER BY id DESC LIMIT 8', req.store.id);
  res.view('admin/whatsapp/index', {
    title: 'WhatsApp', cfg, events: whatsapp.EVENTS, stats, recent,
    webhook: `${config.appUrl}/webhooks/whatsapp/${req.store.id}`, graphVersion: config.whatsappGraphVersion,
  });
});

router.post('/connection', (req, res) => {
  const b = req.body || {};
  const existing = getIntegration(req.store.id, 'whatsapp', 'meta');
  const creds = {
    phone_number_id: String(b.phone_number_id || '').trim(),
    waba_id: String(b.waba_id || '').trim(),
    verify_token: (existing && existing.creds.verify_token) || randomToken(12),
  };
  if (String(b.access_token || '').trim()) creds.access_token = String(b.access_token).trim();
  if (String(b.app_secret || '').trim()) creds.app_secret = String(b.app_secret).trim();
  const settings = {
    lang: String(b.lang || 'en').trim(),
    alert_phone: normalizePhone(b.alert_phone),
    events: (existing && existing.settings.events) || {},
  };
  const saved = saveIntegration(req.store.id, 'whatsapp', 'meta', { enabled: !!b.enabled, mode: 'live', creds, settings });
  if (saved.enabled && (!saved.creds.phone_number_id || !saved.creds.access_token)) {
    saveIntegration(req.store.id, 'whatsapp', 'meta', { enabled: false, mode: 'live' });
    req.flash('error', 'Add your Phone number ID and access token before turning WhatsApp on.');
  } else req.flash('success', 'WhatsApp connection saved.');
  res.redirect('/admin/whatsapp');
});

router.post('/events', (req, res) => {
  const cfg = getIntegration(req.store.id, 'whatsapp', 'meta');
  if (!cfg) throw httpError(422, 'Save your WhatsApp connection first.');
  const posted = (req.body && req.body.events) || {};
  const events = {};
  for (const key of Object.keys(whatsapp.EVENTS)) {
    const e = posted[key] || {};
    events[key] = { enabled: !!e.enabled, template: String(e.template || '').trim(), lang: String(e.lang || '').trim() };
  }
  patchSettings(cfg, { events });
  req.flash('success', 'Automatic WhatsApp updates saved.');
  res.redirect('/admin/whatsapp#events');
});

router.post('/test', async (req, res) => {
  const cfg = getIntegration(req.store.id, 'whatsapp', 'meta');
  if (!cfg) throw httpError(422, 'Save your WhatsApp connection first.');
  const to = normalizePhone(req.body.to);
  if (to.length < 11) throw httpError(422, 'Enter the WhatsApp number to send the test to.');
  const r = await whatsapp.sendTemplate(req.store, cfg, {
    to, name: String(req.body.template || 'hello_world').trim(), lang: String(req.body.lang || 'en_US').trim(), label: 'Test message',
  });
  req.flash(r.ok ? 'success' : 'error', r.ok ? `Test message sent to +${to}. Check the phone.` : `WhatsApp error: ${r.error}`);
  res.redirect('/admin/whatsapp#test');
});

router.get('/messages', (req, res) => {
  const pg = paginate(value('SELECT COUNT(*) FROM whatsapp_messages WHERE store_id = ?', req.store.id), req.query.page, 40);
  const list = all(`SELECT m.*, o.number FROM whatsapp_messages m LEFT JOIN orders o ON o.id = m.order_id
    WHERE m.store_id = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`, req.store.id, pg.per, pg.offset);
  res.view('admin/whatsapp/messages', { title: 'WhatsApp messages', list, pg });
});

module.exports = router;
