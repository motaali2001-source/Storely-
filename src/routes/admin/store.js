// Online store look (theme + pages), store settings, account and plan billing.
const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../../config');
const { one, all, run, value, insert, update } = require('../../db');
const { slugify, int, nowSql, addDaysSql, parseDate, normalizePhone, INDIAN_STATES } = require('../../lib/helpers');
const { httpError } = require('../../lib/middleware');
const { upload, publicUrl } = require('../../lib/uploads');
const { RESERVED, effectivePlan, subdomainUrl } = require('../../services/stores');
const razorpay = require('../../services/payments/razorpay');

const router = express.Router();
const HEX = /^#[0-9a-f]{6}$/i;

// ---- Theme ----
router.get('/theme', (req, res) => res.view('admin/theme', { title: 'Theme' }));

router.post('/theme', upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'hero', maxCount: 1 }]), (req, res) => {
  const b = req.body || {};
  const s = req.store;
  const files = req.files || {};
  const theme = {
    ...s.theme,
    primary: HEX.test(b.primary) ? b.primary : s.theme.primary,
    accent: HEX.test(b.accent) ? b.accent : s.theme.accent,
    hero_title: String(b.hero_title || '').slice(0, 120),
    hero_subtitle: String(b.hero_subtitle || '').slice(0, 240),
    hero_cta: String(b.hero_cta || 'Shop now').slice(0, 40),
    announcement: String(b.announcement || '').slice(0, 160),
    footer_about: String(b.footer_about || '').slice(0, 400),
    whatsapp_button: b.whatsapp_button ? 1 : 0,
    instagram: String(b.instagram || '').trim(),
    facebook: String(b.facebook || '').trim(),
    youtube: String(b.youtube || '').trim(),
    customized: 1,
  };
  if (files.hero && files.hero[0]) theme.hero_image = publicUrl(req, files.hero[0]);
  if (b.remove_hero) theme.hero_image = '';
  const patch = { theme };
  if (files.logo && files.logo[0]) patch.logo_url = publicUrl(req, files.logo[0]);
  if (b.remove_logo) patch.logo_url = null;
  update('stores', s.id, patch);
  req.flash('success', 'Theme saved. Open your store to see the changes.');
  res.redirect('/admin/theme');
});

// ---- Pages (About, policies...) ----
router.get('/pages', (req, res) => {
  res.view('admin/pages/index', { title: 'Pages', pages: all('SELECT * FROM pages WHERE store_id = ? ORDER BY id', req.store.id) });
});
router.get('/pages/new', (req, res) => res.view('admin/pages/form', { title: 'Add page', page: { published: 1 } }));

function pageData(req, excludeId = 0) {
  const title = String(req.body.title || '').trim();
  if (!title) throw httpError(422, 'Page title is required.');
  let slug = slugify(req.body.slug || title);
  let i = 2;
  const root = slug;
  while (one('SELECT 1 FROM pages WHERE store_id = ? AND slug = ? AND id != ?', req.store.id, slug, excludeId)) slug = `${root}-${i++}`;
  return { title, slug, body: String(req.body.body || ''), published: req.body.published ? 1 : 0 };
}

router.post('/pages', (req, res) => {
  const id = insert('pages', { store_id: req.store.id, ...pageData(req) });
  req.flash('success', 'Page created.');
  res.redirect(`/admin/pages/${id}`);
});

router.get('/pages/:id', (req, res) => {
  const page = one('SELECT * FROM pages WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!page) throw httpError(404, 'Page not found');
  res.view('admin/pages/form', { title: page.title, page });
});

router.post('/pages/:id', (req, res) => {
  const page = one('SELECT id FROM pages WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!page) throw httpError(404, 'Page not found');
  update('pages', page.id, pageData(req, page.id));
  req.flash('success', 'Page saved.');
  res.redirect(`/admin/pages/${page.id}`);
});

router.post('/pages/:id/delete', (req, res) => {
  run('DELETE FROM pages WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  req.flash('success', 'Page deleted.');
  res.redirect('/admin/pages');
});

// ---- Settings ----
router.get('/settings', (req, res) => res.view('admin/settings', { title: 'Settings', states: INDIAN_STATES }));

router.post('/settings', (req, res) => {
  const b = req.body || {};
  const s = req.store;
  const name = String(b.name || '').trim();
  if (!name) throw httpError(422, 'Store name is required.');
  const patch = {
    name,
    email: String(b.email || '').trim() || null,
    phone: normalizePhone(b.phone) || null,
    gstin: String(b.gstin || '').trim().toUpperCase() || null,
    address: { line1: b.line1 || '', line2: b.line2 || '', city: b.city || '', state: b.state || '', pincode: b.pincode || '' },
    settings: {
      ...s.settings,
      tax_rate: Math.max(0, Math.min(28, Number(b.tax_rate) || 0)),
      prices_include_tax: b.prices_include_tax ? 1 : 0,
      low_stock_threshold: Math.max(0, int(b.low_stock_threshold, 5)),
      whatsapp_number: normalizePhone(b.whatsapp_number),
    },
  };
  const slug = slugify(b.slug || s.slug, 40);
  if (slug !== s.slug) {
    if (RESERVED.has(slug) || slug.length < 3) throw httpError(422, 'That store address is reserved. Try another.');
    if (one('SELECT 1 FROM stores WHERE slug = ? AND id != ?', slug, s.id)) throw httpError(422, 'That store address is taken. Try another.');
    patch.slug = slug;
  }
  update('stores', s.id, patch);
  req.flash('success', patch.slug ? `Settings saved. Your free address is now ${subdomainUrl({ slug }).replace(/^https?:\/\//, '')}` : 'Settings saved.');
  res.redirect('/admin/settings');
});

router.post('/settings/password', (req, res) => {
  const u = one('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), u.password_hash)) throw httpError(422, 'Your current password is incorrect.');
  if (String(req.body.password || '').length < 8) throw httpError(422, 'New password must be at least 8 characters.');
  update('users', u.id, { password_hash: bcrypt.hashSync(String(req.body.password), 10) });
  req.flash('success', 'Password changed.');
  res.redirect('/admin/settings');
});

// ---- Plan & billing (merchant pays the platform via the platform's Razorpay account) ----
const billingOn = () => !!(config.platformRazorpay.keyId && config.platformRazorpay.keySecret);

router.get('/billing', (req, res) => {
  const plans = all('SELECT * FROM plans WHERE active = 1 ORDER BY sort_order, price').map((p) => ({ ...p, features: JSON.parse(p.features || '[]') }));
  const history = all('SELECT pp.*, p.name AS plan_name FROM platform_payments pp JOIN plans p ON p.id = pp.plan_id WHERE pp.store_id = ? ORDER BY pp.id DESC LIMIT 12', req.store.id);
  res.view('admin/billing', {
    title: 'Plan & billing', plans, history, billingOn: billingOn(),
    productCount: value('SELECT COUNT(*) FROM products WHERE store_id = ?', req.store.id), plan: effectivePlan(req.store),
  });
});

router.post('/billing/:planId/checkout', async (req, res) => {
  const plan = one('SELECT * FROM plans WHERE id = ? AND active = 1', Number(req.params.planId));
  if (!plan || plan.price <= 0) throw httpError(422, 'Choose a paid plan.');
  if (!billingOn()) throw httpError(503, `Online billing is not set up yet. Contact ${config.supportEmail} to upgrade.`);
  const rzp = await razorpay.createRazorpayOrder(
    { key_id: config.platformRazorpay.keyId, key_secret: config.platformRazorpay.keySecret },
    { amount: plan.price, currency: 'INR', receipt: `plan_${req.store.id}_${Date.now()}`, notes: { store_id: String(req.store.id), plan: plan.code } },
  );
  insert('platform_payments', { store_id: req.store.id, plan_id: plan.id, amount: plan.price, gateway_order_id: rzp.id });
  res.view('admin/billing-pay', {
    title: `Upgrade to ${plan.name}`, plan,
    options: {
      key: config.platformRazorpay.keyId, order_id: rzp.id, amount: plan.price, currency: 'INR', name: config.platformName,
      description: `${plan.name} plan — 1 month`, prefill: { name: req.user.name, email: req.user.email, contact: req.user.phone ? `+${req.user.phone}` : '' },
    },
  });
});

router.post('/billing/verify', (req, res) => {
  const b = req.body || {};
  const pp = one("SELECT * FROM platform_payments WHERE gateway_order_id = ? AND store_id = ? AND status = 'created'", String(b.razorpay_order_id || ''), req.store.id);
  if (!pp || !razorpay.verifyPaymentSignature(config.platformRazorpay.keySecret, b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature)) {
    throw httpError(400, 'We could not verify this payment. If money was deducted, contact support with your payment ID.');
  }
  const s = req.store;
  const current = s.plan_id === pp.plan_id && s.plan_expires_at && parseDate(s.plan_expires_at) > new Date() ? parseDate(s.plan_expires_at) : new Date();
  update('platform_payments', pp.id, { status: 'paid', gateway_payment_id: b.razorpay_payment_id });
  update('stores', s.id, { plan_id: pp.plan_id, plan_expires_at: addDaysSql(30, current) });
  req.flash('success', 'Payment successful — your plan is upgraded. Thank you!');
  res.redirect('/admin/billing');
});

module.exports = router;
