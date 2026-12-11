// Orders, customers and discounts.
const express = require('express');
const { one, all, run, value, insert, update } = require('../../db');
const { int, toPaise, toRupees, paginate, nowSql, normalizePhone, fmtDateTime, ORDER_STATUS, addressLines } = require('../../lib/helpers');
const { httpError } = require('../../lib/middleware');
const orders = require('../../services/orders');
const shipping = require('../../services/shipping');
const whatsapp = require('../../services/whatsapp');
const payments = require('../../services/payments');
const { getIntegration } = require('../../services/integrations');
const { storeUrl } = require('../../services/stores');
const { toCsv } = require('../../services/misc');

const router = express.Router();

const TABS = {
  all: { label: 'All', where: "status != 'pending_payment'" },
  unfulfilled: { label: 'To ship', where: "status IN ('placed', 'confirmed', 'packed')" },
  unpaid: { label: 'Unpaid', where: "payment_status != 'paid' AND status NOT IN ('cancelled', 'returned', 'pending_payment')" },
  shipped: { label: 'In transit', where: "status IN ('shipped', 'out_for_delivery')" },
  delivered: { label: 'Delivered', where: "status = 'delivered'" },
  cancelled: { label: 'Cancelled / RTO', where: "status IN ('cancelled', 'returned')" },
  pending_payment: { label: 'Abandoned payments', where: "status = 'pending_payment'" },
};

function orderFilter(req) {
  const tab = TABS[req.query.tab] ? req.query.tab : (req.query.status === 'pending_payment' ? 'pending_payment' : 'all');
  const q = String(req.query.q || '').trim();
  const where = ['store_id = ?', TABS[tab].where];
  const params = [req.store.id];
  if (ORDER_STATUS[req.query.status]) { where.push('status = ?'); params.push(req.query.status); }
  if (q) {
    const num = parseInt(q.replace('#', ''), 10);
    const digits = q.replace(/\D/g, '');
    where.push('(number = ? OR customer_name LIKE ? OR email LIKE ? OR phone LIKE ?)');
    params.push(Number.isFinite(num) ? num : -1, `%${q}%`, `%${q}%`, digits.length >= 4 ? `%${digits}%` : '__none__');
  }
  return { tab, q, where: where.join(' AND '), params };
}

router.get('/orders', (req, res) => {
  const f = orderFilter(req);
  const pg = paginate(value(`SELECT COUNT(*) FROM orders WHERE ${f.where}`, ...f.params), req.query.page, 25);
  const list = all(`SELECT o.*, (SELECT SUM(quantity) FROM order_items WHERE order_id = o.id) AS item_count
    FROM orders o WHERE ${f.where} ORDER BY o.id DESC LIMIT ? OFFSET ?`, ...f.params, pg.per, pg.offset);
  const counts = Object.fromEntries(Object.entries(TABS).map(([k, t]) => [k, value(`SELECT COUNT(*) FROM orders WHERE store_id = ? AND ${t.where}`, req.store.id)]));
  res.view('admin/orders/index', { title: 'Orders', list, pg, tab: f.tab, q: f.q, tabs: TABS, counts });
});

router.get('/orders/export.csv', (req, res) => {
  const f = orderFilter(req);
  const rows = [['Order', 'Date', 'Customer', 'Phone', 'Email', 'Address', 'City', 'State', 'Pincode', 'Items', 'Subtotal', 'Discount', 'Shipping', 'COD fee', 'Tax', 'Total', 'Payment method', 'Payment status', 'Order status']];
  for (const o of all(`SELECT * FROM orders WHERE ${f.where} ORDER BY id DESC LIMIT 10000`, ...f.params)) {
    const a = JSON.parse(o.shipping_address || '{}');
    const items = all('SELECT title, variant_title, quantity FROM order_items WHERE order_id = ?', o.id).map((i) => `${i.title}${i.variant_title ? ` (${i.variant_title})` : ''} x${i.quantity}`).join('; ');
    rows.push([`#${o.number}`, fmtDateTime(o.created_at), o.customer_name, o.phone, o.email, [a.line1, a.line2].filter(Boolean).join(', '), a.city, a.state, a.pincode, items,
      toRupees(o.subtotal), toRupees(o.discount_total), toRupees(o.shipping_total), toRupees(o.cod_fee), toRupees(o.tax_total), toRupees(o.total), o.payment_method, o.payment_status, ORDER_STATUS[o.status].label]);
  }
  res.attachment(`${req.store.slug}-orders.csv`).type('text/csv').send(toCsv(rows));
});

function mustOrder(req) {
  const o = orders.getOrderFull(req.store.id, Number(req.params.id));
  if (!o) throw httpError(404, 'Order not found');
  return o;
}

router.get('/orders/:id', (req, res) => {
  const order = mustOrder(req);
  const wa = getIntegration(req.store.id, 'whatsapp', 'meta');
  const sr = getIntegration(req.store.id, 'shipping', 'shiprocket');
  const customer = order.customer_id ? one(`SELECT c.*, (SELECT COUNT(*) FROM orders WHERE customer_id = c.id AND status != 'pending_payment') AS order_count FROM customers c WHERE c.id = ?`, order.customer_id) : null;
  const provider = payments.get(order.payment_method);
  res.view('admin/orders/show', {
    title: `Order #${order.number}`, order, customer, providerName: provider ? provider.name : order.payment_method,
    waEnabled: !!(wa && wa.enabled), waEvents: whatsapp.EVENTS, waConfigured: (wa && wa.settings.events) || {},
    shiprocket: !!(sr && sr.enabled), trackingLink: `${storeUrl(req.store)}/orders/${order.token}`,
    payLink: `${storeUrl(req.store)}/pay/${order.token}`,
  });
});

router.post('/orders/:id/status', (req, res) => {
  const order = mustOrder(req);
  const status = String(req.body.status || '');
  if (!ORDER_STATUS[status] || status === 'pending_payment') throw httpError(422, 'Choose a valid status.');
  const note = String(req.body.note || '').trim();
  orders.setStatus(req.store, order, status, { note: `Marked as ${ORDER_STATUS[status].label} by ${req.user.name}.${note ? ` Note: ${note}` : ''}` });
  req.flash('success', `Order #${order.number} marked as ${ORDER_STATUS[status].label}.`);
  res.redirect(`/admin/orders/${order.id}`);
});

router.post('/orders/:id/cancel', (req, res) => {
  const order = mustOrder(req);
  const reason = String(req.body.reason || '').trim() || 'No reason given';
  orders.setStatus(req.store, order, 'cancelled', { note: `Cancelled by ${req.user.name}: ${reason}. Stock returned to inventory.` });
  if (order.payment_status === 'paid' && !['cod', 'manual_upi'].includes(order.payment_method)) {
    orders.addEvent(order.id, 'refund_needed', 'Order was paid online — issue the refund from your payment gateway dashboard, then mark it refunded here.');
    req.flash('warning', 'Order cancelled. It was paid online — refund it from your gateway dashboard, then click "Mark as refunded".');
  } else req.flash('success', `Order #${order.number} cancelled.`);
  res.redirect(`/admin/orders/${order.id}`);
});

router.post('/orders/:id/paid', (req, res) => {
  const order = mustOrder(req);
  const ref = String(req.body.reference || '').trim();
  if (order.status === 'pending_payment') orders.placeOrder(req.store, order, 'Order placed manually by staff.');
  orders.markPaid(order.id, { gateway: order.payment_method, paymentId: ref || null, note: `Marked as paid by ${req.user.name}${ref ? ` (ref ${ref})` : ''}.` });
  req.flash('success', 'Payment recorded.');
  res.redirect(`/admin/orders/${order.id}`);
});

router.post('/orders/:id/refunded', (req, res) => {
  const order = mustOrder(req);
  update('orders', order.id, { payment_status: 'refunded', updated_at: nowSql() });
  run("UPDATE payments SET status = 'refunded', updated_at = ? WHERE order_id = ? AND status = 'paid'", nowSql(), order.id);
  orders.addEvent(order.id, 'refunded', `Marked as refunded by ${req.user.name}.`);
  req.flash('success', 'Order marked as refunded.');
  res.redirect(`/admin/orders/${order.id}`);
});

router.post('/orders/:id/note', (req, res) => {
  const order = mustOrder(req);
  update('orders', order.id, { staff_note: String(req.body.staff_note || '').slice(0, 2000), updated_at: nowSql() });
  req.flash('success', 'Note saved.');
  res.redirect(`/admin/orders/${order.id}`);
});

router.post('/orders/:id/shipments', async (req, res) => {
  const order = mustOrder(req);
  if (['pending_payment', 'cancelled'].includes(order.status)) throw httpError(422, 'This order cannot be shipped in its current state.');
  const b = req.body;
  try {
    if (b.provider === 'shiprocket') {
      const sh = await shipping.pushToShiprocket(req.store, order, { length: b.length, breadth: b.breadth, height: b.height, weight: b.weight });
      if (b.auto_awb) await shipping.assignAwb(req.store, sh, b.courier_id);
      req.flash('success', b.auto_awb ? 'Shipment booked on Shiprocket and AWB assigned.' : 'Order pushed to Shiprocket. Assign an AWB when you are ready to ship.');
    } else {
      shipping.createManualShipment(req.store, order, { courier: b.courier, awb: b.awb, trackingUrl: b.tracking_url });
      req.flash('success', 'Shipment added. The customer can now track it live.');
    }
  } catch (e) {
    req.flash('error', e.message);
  }
  res.redirect(`/admin/orders/${order.id}#delivery`);
});

router.post('/orders/:id/whatsapp', async (req, res) => {
  const order = mustOrder(req);
  const cfg = getIntegration(req.store.id, 'whatsapp', 'meta');
  if (!cfg || !cfg.enabled) throw httpError(422, 'Connect WhatsApp first (WhatsApp in the menu).');
  const to = normalizePhone(order.phone);
  let r;
  if (req.body.mode === 'text') {
    const body = String(req.body.body || '').trim();
    if (!body) throw httpError(422, 'Type a message.');
    r = await whatsapp.sendText(req.store, cfg, { to, body, orderId: order.id });
  } else {
    const ev = String(req.body.event || '');
    const evCfg = (cfg.settings.events || {})[ev];
    if (!whatsapp.EVENTS[ev] || !evCfg || !evCfg.template) throw httpError(422, 'Set a template name for this update in WhatsApp settings first.');
    r = await whatsapp.sendTemplate(req.store, cfg, { to, name: evCfg.template, lang: evCfg.lang || cfg.settings.lang || 'en', params: whatsapp.buildParams(req.store, ev, order), orderId: order.id, event: ev, label: whatsapp.EVENTS[ev].label });
  }
  req.flash(r.ok ? 'success' : 'error', r.ok ? 'WhatsApp message sent.' : `WhatsApp error: ${r.error}`);
  res.redirect(`/admin/orders/${order.id}#whatsapp`);
});

router.get('/orders/:id/invoice', (req, res) => {
  const order = mustOrder(req);
  res.render('admin/orders/invoice', { order, store: req.store, addressLines });
});

// ---------------- Customers ----------------
router.get('/customers', (req, res) => {
  const q = String(req.query.q || '').trim();
  const where = ['c.store_id = ?'];
  const params = [req.store.id];
  if (q) {
    where.push('(c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q.replace(/\D/g, '') || q}%`);
  }
  const w = where.join(' AND ');
  const pg = paginate(value(`SELECT COUNT(*) FROM customers c WHERE ${w}`, ...params), req.query.page, 25);
  const list = all(`SELECT c.*,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('pending_payment', 'cancelled')) AS order_count,
      (SELECT COALESCE(SUM(total), 0) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('pending_payment', 'cancelled')) AS spent,
      (SELECT MAX(created_at) FROM orders o WHERE o.customer_id = c.id) AS last_order
    FROM customers c WHERE ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`, ...params, pg.per, pg.offset);
  res.view('admin/customers/index', { title: 'Customers', list, pg, q });
});

router.get('/customers/export.csv', (req, res) => {
  const rows = [['Name', 'Phone', 'Email', 'City', 'State', 'Orders', 'Total spent', 'WhatsApp opt-in', 'Since']];
  for (const c of all(`SELECT c.*, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('pending_payment','cancelled')) AS n,
      (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.customer_id = c.id AND o.status NOT IN ('pending_payment','cancelled')) AS spent FROM customers c WHERE c.store_id = ?`, req.store.id)) {
    const a = JSON.parse(c.address || '{}');
    rows.push([c.name, c.phone, c.email, a.city, a.state, c.n, toRupees(c.spent), c.whatsapp_opt_in ? 'yes' : 'no', fmtDateTime(c.created_at)]);
  }
  res.attachment(`${req.store.slug}-customers.csv`).type('text/csv').send(toCsv(rows));
});

router.get('/customers/:id', (req, res) => {
  const c = one('SELECT * FROM customers WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!c) throw httpError(404, 'Customer not found');
  c.address = JSON.parse(c.address || '{}');
  const list = all('SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC', c.id);
  const paid = list.filter((o) => !['pending_payment', 'cancelled'].includes(o.status));
  res.view('admin/customers/show', { title: c.name || 'Customer', c, list, spent: paid.reduce((t, o) => t + o.total, 0), orderCount: paid.length });
});

router.post('/customers/:id', (req, res) => {
  const c = one('SELECT id FROM customers WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!c) throw httpError(404, 'Customer not found');
  update('customers', c.id, { notes: String(req.body.notes || ''), tags: String(req.body.tags || ''), whatsapp_opt_in: req.body.whatsapp_opt_in ? 1 : 0 });
  req.flash('success', 'Customer saved.');
  res.redirect(`/admin/customers/${c.id}`);
});

// ---------------- Discounts ----------------
router.get('/discounts', (req, res) => {
  const list = all('SELECT * FROM discounts WHERE store_id = ? ORDER BY id DESC', req.store.id);
  res.view('admin/discounts/index', { title: 'Discounts', list, now: nowSql() });
});

function discountData(b) {
  const code = String(b.code || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw httpError(422, 'Code must be 3–30 letters, numbers, - or _.');
  const type = ['percent', 'fixed', 'free_shipping'].includes(b.type) ? b.type : 'percent';
  const val = type === 'percent' ? Math.min(100, Math.max(1, int(b.value, 10))) : type === 'fixed' ? (toPaise(b.value) || 0) : 0;
  if (type === 'fixed' && val <= 0) throw httpError(422, 'Enter the discount amount.');
  return {
    code, type, value: val, min_subtotal: toPaise(b.min_subtotal) || 0, usage_limit: int(b.usage_limit, 0) || null,
    starts_at: b.starts_at ? `${b.starts_at} 00:00:00` : null, ends_at: b.ends_at ? `${b.ends_at} 23:59:59` : null, active: b.active ? 1 : 0,
  };
}

router.get('/discounts/new', (req, res) => res.view('admin/discounts/form', { title: 'Create discount', d: { active: 1, type: 'percent' } }));

router.post('/discounts', (req, res) => {
  const data = discountData(req.body);
  if (one('SELECT 1 FROM discounts WHERE store_id = ? AND code = ?', req.store.id, data.code)) throw httpError(422, 'That code already exists.');
  insert('discounts', { store_id: req.store.id, ...data });
  req.flash('success', `Discount ${data.code} created.`);
  res.redirect('/admin/discounts');
});

router.get('/discounts/:id', (req, res) => {
  const d = one('SELECT * FROM discounts WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!d) throw httpError(404, 'Discount not found');
  res.view('admin/discounts/form', { title: d.code, d });
});

router.post('/discounts/:id', (req, res) => {
  const d = one('SELECT * FROM discounts WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!d) throw httpError(404, 'Discount not found');
  const data = discountData(req.body);
  if (one('SELECT 1 FROM discounts WHERE store_id = ? AND code = ? AND id != ?', req.store.id, data.code, d.id)) throw httpError(422, 'That code already exists.');
  update('discounts', d.id, data);
  req.flash('success', 'Discount saved.');
  res.redirect('/admin/discounts');
});

router.post('/discounts/:id/delete', (req, res) => {
  run('DELETE FROM discounts WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  req.flash('success', 'Discount deleted.');
  res.redirect('/admin/discounts');
});

module.exports = router;
