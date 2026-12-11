const express = require('express');
const config = require('../../config');
const { one, all, value } = require('../../db');
const { addDaysSql, localDay } = require('../../lib/helpers');
const { requireMerchant } = require('../../lib/middleware');
const { storeUrl, subdomainUrl, effectivePlan, createStore, getStore } = require('../../services/stores');
const { listIntegrations } = require('../../services/integrations');

const router = express.Router();

router.use(requireMerchant, (req, res, next) => {
  res.locals.layout = 'layouts/admin';
  res.locals.section = req.path.split('/')[1] || 'home';
  res.locals.query = { ...req.query };
  if (req.store) {
    res.locals.storeLink = storeUrl(req.store);
    res.locals.previewLink = `${config.appUrl}/s/${req.store.slug}`;
    res.locals.plan = effectivePlan(req.store);
    res.locals.navCounts = {
      orders: value("SELECT COUNT(*) FROM orders WHERE store_id = ? AND status IN ('placed', 'confirmed', 'packed')", req.store.id),
    };
  }
  next();
});

router.get('/', (req, res) => {
  const s = req.store;
  const tz = s.settings.timezone;
  const since = addDaysSql(-30);
  const counted = "status NOT IN ('cancelled', 'pending_payment')";
  const recent = all(`SELECT total, created_at FROM orders WHERE store_id = ? AND created_at >= ? AND ${counted}`, s.id, since);
  const days = [];
  for (let i = 29; i >= 0; i--) days.push(localDay(new Date(Date.now() - i * 86400000), tz));
  const byDay = Object.fromEntries(days.map((d) => [d, { sales: 0, orders: 0 }]));
  for (const o of recent) {
    const k = localDay(o.created_at, tz);
    if (byDay[k]) { byDay[k].sales += o.total; byDay[k].orders += 1; }
  }
  const series = days.map((d) => ({ day: d, ...byDay[d] }));
  const sales30 = recent.reduce((t, o) => t + o.total, 0);
  const prevSales = value(`SELECT COALESCE(SUM(total), 0) FROM orders WHERE store_id = ? AND created_at >= ? AND created_at < ? AND ${counted}`, s.id, addDaysSql(-60), since);
  const today = byDay[localDay(new Date(), tz)] || { sales: 0, orders: 0 };
  const kpis = {
    sales30, orders30: recent.length, aov: recent.length ? Math.round(sales30 / recent.length) : 0,
    change: prevSales ? Math.round(((sales30 - prevSales) / prevSales) * 100) : null,
    todaySales: today.sales, todayOrders: today.orders,
    toFulfil: value("SELECT COUNT(*) FROM orders WHERE store_id = ? AND status IN ('placed', 'confirmed', 'packed')", s.id),
    inTransit: value("SELECT COUNT(*) FROM orders WHERE store_id = ? AND status IN ('shipped', 'out_for_delivery')", s.id),
    codDue: value("SELECT COALESCE(SUM(total), 0) FROM orders WHERE store_id = ? AND payment_method = 'cod' AND payment_status != 'paid' AND status NOT IN ('cancelled', 'returned', 'pending_payment')", s.id),
    customers: value('SELECT COUNT(*) FROM customers WHERE store_id = ?', s.id),
  };
  const latest = all("SELECT * FROM orders WHERE store_id = ? AND status != 'pending_payment' ORDER BY id DESC LIMIT 6", s.id);
  const lowStock = all(`SELECT v.id, v.title, v.inventory_qty, v.sku, p.title AS product_title, p.id AS product_id
    FROM variants v JOIN products p ON p.id = v.product_id
    WHERE v.store_id = ? AND v.track_inventory = 1 AND p.status = 'active' AND v.inventory_qty <= ?
    ORDER BY v.inventory_qty LIMIT 6`, s.id, Number(s.settings.low_stock_threshold || 5));
  const topProducts = all(`SELECT oi.title, SUM(oi.quantity) AS units, SUM(oi.total) AS revenue
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.store_id = ? AND o.created_at >= ? AND o.${counted}
    GROUP BY oi.product_id, oi.title ORDER BY revenue DESC LIMIT 5`, s.id, since);

  const pay = listIntegrations(s.id, 'payment');
  const setup = [
    { key: 'product', label: 'Add your first product', done: value('SELECT COUNT(*) FROM products WHERE store_id = ?', s.id) > 0, href: '/admin/products/new', cta: 'Add product' },
    { key: 'theme', label: 'Add your logo and brand colours', done: !!(s.logo_url || s.theme.customized), href: '/admin/theme', cta: 'Customise' },
    { key: 'payments', label: 'Set up online payments (UPI, cards)', done: pay.some((i) => i.enabled && i.provider !== 'cod'), href: '/admin/payments', cta: 'Set up payments' },
    { key: 'delivery', label: 'Connect a courier partner', done: !!one("SELECT 1 FROM integrations WHERE store_id = ? AND kind = 'shipping' AND enabled = 1", s.id), href: '/admin/delivery/couriers', cta: 'Connect courier' },
    { key: 'whatsapp', label: 'Connect WhatsApp for order updates', done: !!one("SELECT 1 FROM integrations WHERE store_id = ? AND kind = 'whatsapp' AND enabled = 1", s.id), href: '/admin/whatsapp', cta: 'Connect WhatsApp' },
    { key: 'domain', label: 'Connect your own domain', done: !!one("SELECT 1 FROM domains WHERE store_id = ? AND status = 'active'", s.id), href: '/admin/domains', cta: 'Add domain' },
  ];
  const pipeline = [['placed', 'New'], ['confirmed', 'Confirmed'], ['packed', 'Packed'], ['shipped', 'Shipped'], ['out_for_delivery', 'Out for delivery'], ['delivered', 'Delivered (30 days)']]
    .map(([st, label]) => ({
      st, label, act: ['placed', 'confirmed', 'packed'].includes(st),
      n: st === 'delivered' ? value("SELECT COUNT(*) FROM orders WHERE store_id = ? AND status = 'delivered' AND delivered_at >= ?", s.id, since)
        : value('SELECT COUNT(*) FROM orders WHERE store_id = ? AND status = ?', s.id, st),
    }));
  res.view('admin/dashboard', { title: 'Home', kpis, series, latest, lowStock, topProducts, setup, pipeline, freeUrl: subdomainUrl(s) });
});

router.get('/stores/new', (req, res) => res.view('admin/new-store', { title: 'Create a store', error: null }));

router.post('/stores/new', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (name.length < 2) return res.status(422).view('admin/new-store', { title: 'Create a store', error: 'Enter a store name.' });
  const store = createStore({ ownerId: req.user.id, name, email: req.user.email, phone: req.user.phone });
  req.session.storeId = store.id;
  req.flash('success', `${store.name} created.`);
  res.redirect('/admin');
});

router.post('/stores/switch', (req, res) => {
  const s = getStore(Number(req.body.store_id));
  if (s && (s.owner_id === req.user.id || req.user.role === 'superadmin')) req.session.storeId = s.id;
  res.redirect('/admin');
});

router.post('/exit', (req, res) => {
  req.session.storeId = null;
  res.redirect(req.user.role === 'superadmin' ? '/superadmin/stores' : '/admin');
});

router.use('/', require('./catalog'));
router.use('/', require('./sales'));
router.use('/payments', require('./payments'));
router.use('/delivery', require('./delivery'));
router.use('/whatsapp', require('./whatsapp'));
router.use('/domains', require('./domains'));
router.use('/', require('./store'));

module.exports = router;
