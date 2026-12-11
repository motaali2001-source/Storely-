// Delivery: shipments board, shipping rates, courier connections, tracking updates.
const express = require('express');
const config = require('../../config');
const { one, all, run, value, insert, update } = require('../../db');
const { toPaise, int, paginate, nowSql, SHIPMENT_STATUS } = require('../../lib/helpers');
const { httpError } = require('../../lib/middleware');
const { randomToken } = require('../../lib/crypto');
const shipping = require('../../services/shipping');
const orders = require('../../services/orders');
const { getIntegration, saveIntegration } = require('../../services/integrations');

const router = express.Router();

const TABS = {
  active: { label: 'Active', where: "s.status NOT IN ('delivered', 'rto', 'cancelled')" },
  issues: { label: 'Issues / RTO', where: "s.status IN ('exception', 'rto')" },
  delivered: { label: 'Delivered', where: "s.status = 'delivered'" },
  all: { label: 'All', where: '1 = 1' },
};

router.get('/', (req, res) => {
  const tab = TABS[req.query.tab] ? req.query.tab : 'active';
  const q = String(req.query.q || '').trim();
  const where = ['s.store_id = ?', TABS[tab].where];
  const params = [req.store.id];
  if (q) { where.push('(s.awb LIKE ? OR o.customer_name LIKE ? OR o.number = ?)'); params.push(`%${q}%`, `%${q}%`, int(q.replace('#', ''), -1)); }
  const w = where.join(' AND ');
  const pg = paginate(value(`SELECT COUNT(*) FROM shipments s JOIN orders o ON o.id = s.order_id WHERE ${w}`, ...params), req.query.page, 25);
  const list = all(`SELECT s.*, o.number, o.customer_name, o.shipping_address, o.payment_method, o.payment_status, o.total, o.currency,
      (SELECT message FROM shipment_events WHERE shipment_id = s.id ORDER BY occurred_at DESC, id DESC LIMIT 1) AS last_event,
      (SELECT location FROM shipment_events WHERE shipment_id = s.id ORDER BY occurred_at DESC, id DESC LIMIT 1) AS last_location
    FROM shipments s JOIN orders o ON o.id = s.order_id WHERE ${w} ORDER BY s.updated_at DESC, s.id DESC LIMIT ? OFFSET ?`, ...params, pg.per, pg.offset)
    .map((s) => ({ ...s, address: JSON.parse(s.shipping_address || '{}') }));
  const counts = Object.fromEntries(Object.entries(TABS).map(([k, t]) => [k, value(`SELECT COUNT(*) FROM shipments s WHERE s.store_id = ? AND ${t.where}`, req.store.id)]));
  const toShip = value("SELECT COUNT(*) FROM orders WHERE store_id = ? AND status IN ('placed', 'confirmed', 'packed') AND NOT EXISTS (SELECT 1 FROM shipments WHERE order_id = orders.id AND status != 'cancelled')", req.store.id);
  res.view('admin/delivery/index', { title: 'Delivery', list, pg, tab, tabs: TABS, counts, q, toShip, shiprocket: !!(getIntegration(req.store.id, 'shipping', 'shiprocket') || {}).enabled });
});

// ---- Shipping rates (shown at checkout) ----
router.get('/rates', (req, res) => {
  const rates = all('SELECT * FROM shipping_rates WHERE store_id = ? ORDER BY sort_order, price', req.store.id);
  res.view('admin/delivery/rates', { title: 'Shipping rates', rates });
});

function rateData(b) {
  const name = String(b.name || '').trim();
  if (!name) throw httpError(422, 'Give the rate a name, e.g. "Standard delivery".');
  return {
    name, price: toPaise(b.price) || 0, min_subtotal: toPaise(b.min_subtotal) || 0, max_subtotal: toPaise(b.max_subtotal),
    delivery_days: String(b.delivery_days || '').trim() || null, active: b.active ? 1 : 0, sort_order: int(b.sort_order, 0),
  };
}

router.post('/rates', (req, res) => {
  insert('shipping_rates', { store_id: req.store.id, ...rateData(req.body) });
  req.flash('success', 'Shipping rate added.');
  res.redirect('/admin/delivery/rates');
});

router.post('/rates/:id', (req, res) => {
  update('shipping_rates', Number(req.params.id), rateData(req.body), ' AND store_id = ?', req.store.id);
  req.flash('success', 'Shipping rate saved.');
  res.redirect('/admin/delivery/rates');
});

router.post('/rates/:id/delete', (req, res) => {
  run('DELETE FROM shipping_rates WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  req.flash('success', 'Shipping rate removed.');
  res.redirect('/admin/delivery/rates');
});

// ---- Courier partners ----
router.get('/couriers', (req, res) => {
  const sr = getIntegration(req.store.id, 'shipping', 'shiprocket') || { enabled: 0, creds: {}, settings: {} };
  res.view('admin/delivery/couriers', { title: 'Courier partners', sr, webhook: `${config.appUrl}/webhooks/courier/${req.store.id}` });
});

router.post('/couriers/shiprocket', (req, res) => {
  const b = req.body || {};
  const existing = getIntegration(req.store.id, 'shipping', 'shiprocket');
  const creds = { email: String(b.email || '').trim() };
  if (String(b.password || '').trim()) creds.password = String(b.password).trim();
  const settings = {
    pickup_location: String(b.pickup_location || 'Primary').trim(),
    length: Number(b.length) || 10, breadth: Number(b.breadth) || 10, height: Number(b.height) || 5, default_weight: Number(b.default_weight) || 0.5,
    webhook_token: (existing && existing.settings.webhook_token) || randomToken(16),
  };
  saveIntegration(req.store.id, 'shipping', 'shiprocket', { enabled: !!b.enabled, mode: 'live', creds, settings });
  req.flash('success', 'Shiprocket settings saved.');
  res.redirect('/admin/delivery/couriers');
});

router.post('/couriers/shiprocket/test', async (req, res) => {
  const integ = getIntegration(req.store.id, 'shipping', 'shiprocket');
  try {
    if (!integ) throw new Error('Save your Shiprocket API user first.');
    await shipping.testShiprocket(integ);
    req.flash('success', 'Connected to Shiprocket successfully.');
  } catch (e) {
    req.flash('error', `Shiprocket: ${e.message}`);
  }
  res.redirect('/admin/delivery/couriers');
});

// ---- Shipment actions ----
function mustShipment(req) {
  const s = one('SELECT * FROM shipments WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!s) throw httpError(404, 'Shipment not found');
  return s;
}
const back = (req, s) => req.get('Referrer') || `/admin/orders/${s.order_id}#delivery`;

router.post('/shipments/:id/status', (req, res) => {
  const s = mustShipment(req);
  const status = String(req.body.status || '');
  if (!SHIPMENT_STATUS[status]) throw httpError(422, 'Choose a delivery status.');
  shipping.applyShipmentStatus(req.store, s, status, { location: String(req.body.location || '').trim(), message: String(req.body.message || '').trim() || undefined });
  req.flash('success', `Tracking updated: ${SHIPMENT_STATUS[status].label}.`);
  res.redirect(back(req, s));
});

router.post('/shipments/:id/:action', async (req, res) => {
  const s = mustShipment(req);
  try {
    if (req.params.action === 'awb') {
      await shipping.assignAwb(req.store, s, req.body.courier_id);
      req.flash('success', 'AWB assigned and pickup requested.');
    } else if (req.params.action === 'label') {
      return res.redirect(await shipping.fetchLabel(req.store, s));
    } else if (req.params.action === 'sync') {
      await shipping.syncTracking(req.store, s);
      req.flash('success', 'Tracking refreshed from the courier.');
    } else if (req.params.action === 'cancel') {
      update('shipments', s.id, { status: 'cancelled', updated_at: nowSql() });
      shipping.addShipmentEvent(s.id, 'cancelled', { message: `Shipment cancelled by ${req.user.name}.` });
      orders.addEvent(s.order_id, 'shipment', `Shipment ${s.awb || `#${s.id}`} cancelled.${s.provider === 'shiprocket' ? ' Also cancel it in your Shiprocket panel if it was booked.' : ''}`);
      req.flash('success', 'Shipment cancelled.');
    } else throw httpError(404, 'Unknown action');
  } catch (e) {
    if (e.status === 404) throw e;
    req.flash('error', e.message);
  }
  res.redirect(back(req, s));
});

module.exports = router;
