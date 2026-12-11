// Platform owner panel: all stores, merchants, plans, and "log in as store" for support.
const express = require('express');
const { one, all, value, insert, update, run } = require('../db');
const { paginate, toPaise, int, addDaysSql } = require('../lib/helpers');
const { requireSuperadmin, httpError } = require('../lib/middleware');
const { storeUrl, effectivePlan, getStore } = require('../services/stores');

const router = express.Router();
const counted = "status NOT IN ('cancelled', 'pending_payment')";

router.use(requireSuperadmin, (req, res, next) => {
  res.locals.layout = 'layouts/admin';
  res.locals.area = 'super';
  res.locals.section = req.path.split('/')[1] || 'home';
  res.locals.query = { ...req.query };
  next();
});

router.get('/', (req, res) => {
  const kpis = {
    merchants: value("SELECT COUNT(*) FROM users WHERE role = 'merchant'"),
    stores: value('SELECT COUNT(*) FROM stores'),
    active: value(`SELECT COUNT(DISTINCT store_id) FROM orders WHERE created_at > datetime('now', '-30 days') AND ${counted}`),
    orders30: value(`SELECT COUNT(*) FROM orders WHERE created_at > datetime('now', '-30 days') AND ${counted}`),
    gmv30: value(`SELECT COALESCE(SUM(total), 0) FROM orders WHERE created_at > datetime('now', '-30 days') AND ${counted}`),
    gmvAll: value(`SELECT COALESCE(SUM(total), 0) FROM orders WHERE ${counted}`),
    signups30: value("SELECT COUNT(*) FROM stores WHERE created_at > datetime('now', '-30 days')"),
    mrr: value("SELECT COALESCE(SUM(amount), 0) FROM platform_payments WHERE status = 'paid' AND created_at > datetime('now', '-30 days')"),
  };
  const latest = all(`SELECT s.*, u.name AS owner_name, u.email AS owner_email, p.name AS plan_name,
      (SELECT COUNT(*) FROM orders o WHERE o.store_id = s.id AND o.${counted}) AS order_count
    FROM stores s JOIN users u ON u.id = s.owner_id LEFT JOIN plans p ON p.id = s.plan_id ORDER BY s.id DESC LIMIT 8`);
  res.view('superadmin/dashboard', { title: 'Platform overview', kpis, latest });
});

router.get('/stores', (req, res) => {
  const q = String(req.query.q || '').trim();
  const where = q ? 'WHERE (s.name LIKE ? OR s.slug LIKE ? OR u.email LIKE ?)' : '';
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const pg = paginate(value(`SELECT COUNT(*) FROM stores s JOIN users u ON u.id = s.owner_id ${where}`, ...params), req.query.page, 25);
  const list = all(`SELECT s.*, u.name AS owner_name, u.email AS owner_email,
      (SELECT COUNT(*) FROM products WHERE store_id = s.id) AS product_count,
      (SELECT COUNT(*) FROM orders o WHERE o.store_id = s.id AND o.${counted}) AS order_count,
      (SELECT COALESCE(SUM(total), 0) FROM orders o WHERE o.store_id = s.id AND o.${counted}) AS gmv
    FROM stores s JOIN users u ON u.id = s.owner_id ${where} ORDER BY s.id DESC LIMIT ? OFFSET ?`, ...params, pg.per, pg.offset)
    .map((s) => {
      const full = getStore(s.id);
      return { ...s, url: storeUrl(full), plan: effectivePlan(full) };
    });
  const plans = all('SELECT id, name FROM plans ORDER BY sort_order, price');
  res.view('superadmin/stores', { title: 'Stores', list, pg, q, plans });
});

function mustStore(req) {
  const s = getStore(Number(req.params.id));
  if (!s) throw httpError(404, 'Store not found');
  return s;
}

router.post('/stores/:id/status', (req, res) => {
  const s = mustStore(req);
  const status = req.body.status === 'suspended' ? 'suspended' : 'active';
  update('stores', s.id, { status });
  req.flash('success', `${s.name} is now ${status}.`);
  res.redirect('/superadmin/stores');
});

router.post('/stores/:id/plan', (req, res) => {
  const s = mustStore(req);
  const plan = one('SELECT * FROM plans WHERE id = ?', Number(req.body.plan_id));
  if (!plan) throw httpError(422, 'Choose a plan.');
  const days = int(req.body.days, 30);
  update('stores', s.id, { plan_id: plan.id, plan_expires_at: plan.price > 0 ? addDaysSql(days) : null });
  req.flash('success', `${s.name} moved to ${plan.name}${plan.price > 0 ? ` for ${days} days` : ''}.`);
  res.redirect('/superadmin/stores');
});

router.post('/stores/:id/login', (req, res) => {
  const s = mustStore(req);
  req.session.storeId = s.id;
  res.redirect('/admin');
});

router.get('/merchants', (req, res) => {
  const pg = paginate(value("SELECT COUNT(*) FROM users WHERE role = 'merchant'"), req.query.page, 30);
  const list = all(`SELECT u.*, (SELECT COUNT(*) FROM stores WHERE owner_id = u.id) AS store_count
    FROM users u WHERE u.role = 'merchant' ORDER BY u.id DESC LIMIT ? OFFSET ?`, pg.per, pg.offset);
  res.view('superadmin/merchants', { title: 'Merchants', list, pg });
});

router.post('/merchants/:id/status', (req, res) => {
  const u = one("SELECT * FROM users WHERE id = ? AND role = 'merchant'", Number(req.params.id));
  if (!u) throw httpError(404, 'Merchant not found');
  update('users', u.id, { status: req.body.status === 'disabled' ? 'disabled' : 'active' });
  req.flash('success', `${u.name} ${req.body.status === 'disabled' ? 'disabled' : 'enabled'}.`);
  res.redirect('/superadmin/merchants');
});

router.get('/plans', (req, res) => {
  const plans = all(`SELECT p.*, (SELECT COUNT(*) FROM stores WHERE plan_id = p.id) AS store_count FROM plans p ORDER BY sort_order, price`)
    .map((p) => ({ ...p, features: JSON.parse(p.features || '[]') }));
  res.view('superadmin/plans', { title: 'Plans', plans });
});

function planData(b) {
  const name = String(b.name || '').trim();
  if (!name) throw httpError(422, 'Plan name is required.');
  return {
    name, price: toPaise(b.price) || 0, product_limit: int(b.product_limit, 0) || null, sort_order: int(b.sort_order, 0), active: b.active ? 1 : 0,
    features: JSON.stringify(String(b.features || '').split('\n').map((x) => x.trim()).filter(Boolean)),
  };
}

router.post('/plans', (req, res) => {
  const data = planData(req.body);
  const code = String(req.body.code || data.name).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (one('SELECT 1 FROM plans WHERE code = ?', code)) throw httpError(422, 'A plan with that code exists.');
  insert('plans', { code, ...data });
  req.flash('success', 'Plan created.');
  res.redirect('/superadmin/plans');
});

router.post('/plans/:id', (req, res) => {
  update('plans', Number(req.params.id), planData(req.body));
  req.flash('success', 'Plan saved.');
  res.redirect('/superadmin/plans');
});

router.post('/plans/:id/delete', (req, res) => {
  if (value('SELECT COUNT(*) FROM stores WHERE plan_id = ?', Number(req.params.id))) throw httpError(422, 'Move stores off this plan before deleting it (or just deactivate it).');
  run('DELETE FROM plans WHERE id = ?', Number(req.params.id));
  req.flash('success', 'Plan deleted.');
  res.redirect('/superadmin/plans');
});

module.exports = router;
