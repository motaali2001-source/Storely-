// Customer-facing store. Mounted for store subdomains, custom domains and /s/<slug> previews.
// Every link in storefront views is prefixed with `base` so all three work.
const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const { one, all, run, value } = require('../db');
const { randomToken } = require('../lib/crypto');
const { j, nowSql, int, normalizePhone, phone10, INDIAN_STATES, ORDER_FLOW, toSql } = require('../lib/helpers');
const { httpError } = require('../lib/middleware');
const { storeUrl } = require('../services/stores');
const { getIntegration } = require('../services/integrations');
const payments = require('../services/payments');
const orders = require('../services/orders');

const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PRODUCT_CARD = `SELECT p.*, (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position, id LIMIT 1) AS image,
  (SELECT MIN(price) FROM variants WHERE product_id = p.id) AS price,
  (SELECT compare_at_price FROM variants WHERE product_id = p.id ORDER BY price LIMIT 1) AS compare_at,
  (SELECT COUNT(*) FROM variants WHERE product_id = p.id AND (track_inventory = 0 OR allow_backorder = 1 OR inventory_qty > 0)) AS in_stock
  FROM products p`;

// ---- Cart (DB row keyed by a token kept in the session cookie) ----
function cartToken(req, create) {
  const carts = req.session.carts || {};
  let t = carts[req.store.id];
  if (!t && create) {
    t = randomToken(16);
    req.session.carts = { ...carts, [req.store.id]: t };
  }
  return t;
}
function getCart(req) {
  const t = cartToken(req, false);
  const row = t && one('SELECT items FROM carts WHERE token = ? AND store_id = ?', t, req.store.id);
  return row ? j(row.items, []) : [];
}
function saveCart(req, items) {
  run('INSERT OR REPLACE INTO carts (token, store_id, items, updated_at) VALUES (?, ?, ?, ?)', cartToken(req, true), req.store.id, JSON.stringify(items), nowSql());
}
const go = (req, res, path) => res.redirect(`${req.storeBase}${path}`);

router.use((req, res, next) => {
  const s = req.store;
  res.locals.layout = 'layouts/store';
  res.locals.store = s;
  res.locals.base = req.storeBase || '';
  if (s.status !== 'active') return res.status(503).render('errors/no-store', { host: req.hostname, suspended: true });
  // Send visitors on secondary domains / the free subdomain to the primary domain
  if (config.isProd && !req.storeBase && req.method === 'GET' && !req.path.startsWith('/pay/')) {
    const primary = one("SELECT hostname FROM domains WHERE store_id = ? AND status = 'active' AND is_primary = 1", s.id);
    if (primary && req.hostname !== primary.hostname) return res.redirect(301, `https://${primary.hostname}${req.originalUrl}`);
  }
  res.locals.cartCount = getCart(req).reduce((n, i) => n + (Number(i.q) || 0), 0);
  res.locals.navCollections = all('SELECT title, slug FROM collections WHERE store_id = ? ORDER BY sort_order, title LIMIT 6', s.id);
  res.locals.footerPages = all('SELECT title, slug FROM pages WHERE store_id = ? AND published = 1 ORDER BY id', s.id);
  res.locals.waNumber = normalizePhone(s.settings.whatsapp_number || s.phone);
  res.locals.canonical = `${storeUrl(s)}${req.path === '/' ? '' : req.path}`;
  next();
});

// ---- Catalogue ----
router.get('/', (req, res) => {
  const s = req.store;
  const featured = all(`${PRODUCT_CARD} WHERE p.store_id = ? AND p.status = 'active' ORDER BY p.featured DESC, p.created_at DESC, p.id DESC LIMIT 8`, s.id);
  const collections = all(`SELECT c.*, (SELECT pi.url FROM product_collections pc JOIN product_images pi ON pi.product_id = pc.product_id
      WHERE pc.collection_id = c.id ORDER BY pi.position LIMIT 1) AS cover
    FROM collections c WHERE c.store_id = ? ORDER BY c.featured DESC, c.sort_order, c.title LIMIT 6`, s.id);
  res.view('storefront/home', { title: s.name, featured, collections });
});

const SORTS = { newest: 'p.created_at DESC, p.id DESC', price_asc: 'price ASC', price_desc: 'price DESC', name: 'p.title ASC' };

function listing(req, res, { collection } = {}) {
  const s = req.store;
  const q = String(req.query.q || '').trim();
  const sort = SORTS[req.query.sort] ? req.query.sort : 'newest';
  const where = ["p.store_id = ?", "p.status = 'active'"];
  const params = [s.id];
  if (collection) { where.push('p.id IN (SELECT product_id FROM product_collections WHERE collection_id = ?)'); params.push(collection.id); }
  if (q) { where.push('(p.title LIKE ? OR p.tags LIKE ? OR p.description LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const products = all(`${PRODUCT_CARD} WHERE ${where.join(' AND ')} ORDER BY ${SORTS[sort]} LIMIT 120`, ...params);
  res.view('storefront/products', { title: collection ? collection.title : q ? `Search: ${q}` : 'All products', products, collection, q, sort });
}

router.get('/products', (req, res) => listing(req, res));
router.get('/search', (req, res) => listing(req, res));
router.get('/collections/:slug', (req, res) => {
  const c = one('SELECT * FROM collections WHERE store_id = ? AND slug = ?', req.store.id, req.params.slug);
  if (!c) throw httpError(404, 'Collection not found');
  listing(req, res, { collection: c });
});

router.get('/products/:slug', (req, res) => {
  const p = one("SELECT * FROM products WHERE store_id = ? AND slug = ? AND status = 'active'", req.store.id, req.params.slug);
  if (!p) throw httpError(404, 'Product not found');
  p.options = j(p.options, []);
  const images = all('SELECT url FROM product_images WHERE product_id = ? ORDER BY position, id', p.id);
  const variants = all('SELECT id, title, option1, option2, option3, price, compare_at_price, inventory_qty, track_inventory, allow_backorder FROM variants WHERE product_id = ? ORDER BY position, id', p.id)
    .map((v) => ({ ...v, available: !v.track_inventory || !!v.allow_backorder || v.inventory_qty > 0, low: v.track_inventory && v.inventory_qty > 0 && v.inventory_qty <= 5 }));
  const related = all(`${PRODUCT_CARD} WHERE p.store_id = ? AND p.status = 'active' AND p.id != ? AND p.id IN
      (SELECT product_id FROM product_collections WHERE collection_id IN (SELECT collection_id FROM product_collections WHERE product_id = ?))
    ORDER BY RANDOM() LIMIT 4`, req.store.id, p.id, p.id);
  res.view('storefront/product', { title: p.seo_title || p.title, description: p.seo_description, p, images, variants, related, ogImage: images[0] && images[0].url });
});

router.get('/pages/:slug', (req, res) => {
  const page = one('SELECT * FROM pages WHERE store_id = ? AND slug = ? AND published = 1', req.store.id, req.params.slug);
  if (!page) throw httpError(404, 'Page not found');
  res.view('storefront/page', { title: page.title, page });
});

// ---- Cart ----
router.get('/cart', (req, res) => {
  const lines = orders.cartLines(req.store.id, getCart(req));
  res.view('storefront/cart', { title: 'Your cart', lines, subtotal: lines.reduce((t, l) => t + l.total, 0) });
});

router.post('/cart/add', (req, res) => {
  const variantId = Number(req.body.variant_id);
  const qty = Math.max(1, Math.min(99, int(req.body.qty, 1)));
  const v = one("SELECT v.* FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ? AND v.store_id = ? AND p.status = 'active'", variantId, req.store.id);
  if (!v) throw httpError(404, 'That product is no longer available.');
  const items = getCart(req);
  const line = items.find((i) => Number(i.v) === variantId);
  if (line) line.q = Math.min(99, Number(line.q) + qty);
  else items.push({ v: variantId, q: qty });
  saveCart(req, items);
  if (req.body.buy_now) return go(req, res, '/checkout');
  req.flash('success', 'Added to cart.');
  go(req, res, '/cart');
});

router.post('/cart/update', (req, res) => {
  const qty = (req.body && req.body.qty) || {};
  const items = getCart(req).map((i) => ({ ...i, q: qty[`v${i.v}`] !== undefined ? int(qty[`v${i.v}`], i.q) : i.q })).filter((i) => i.q > 0);
  const remove = Number(req.body.remove);
  saveCart(req, remove ? items.filter((i) => Number(i.v) !== remove) : items);
  go(req, res, '/cart');
});

// ---- Checkout ----
function checkoutState(req, values = {}) {
  const lines = orders.cartLines(req.store.id, getCart(req));
  const pricing = orders.priceCart(req.store, lines, { discountCode: values.discount_code, shippingRateId: values.shipping_rate, paymentMethod: values.payment_method });
  const methods = payments.enabledMethods(req.store, pricing.total);
  return { lines, pricing, methods };
}

router.get('/checkout', (req, res) => {
  const st = checkoutState(req);
  if (!st.lines.length) return go(req, res, '/cart');
  res.view('storefront/checkout', { title: 'Checkout', ...st, values: { whatsapp_opt_in: 1, payment_method: st.methods[0] && st.methods[0].code }, errors: {}, states: INDIAN_STATES });
});

// Live totals while the customer changes shipping / payment / discount
router.post('/checkout/summary', (req, res) => {
  const st = checkoutState(req, req.body || {});
  const p = st.pricing;
  res.json({
    subtotal: p.subtotal, discount: p.discount, discountCode: p.discountCode, discountError: p.discountError, shipping: p.shipping,
    shippingRate: p.shippingRate && p.shippingRate.id, codFee: p.codFee, tax: p.tax, total: p.total,
    inclusive: Number(req.store.settings.prices_include_tax) === 1, currency: req.store.currency, methods: st.methods.map((m) => m.code),
  });
});

router.post('/checkout', (req, res) => {
  const b = req.body || {};
  const v = {
    name: String(b.name || '').trim(), phone: String(b.phone || '').trim(), email: String(b.email || '').trim().toLowerCase(),
    line1: String(b.line1 || '').trim(), line2: String(b.line2 || '').trim(), city: String(b.city || '').trim(),
    state: String(b.state || '').trim(), pincode: String(b.pincode || '').trim(), note: String(b.note || '').trim().slice(0, 500),
    discount_code: String(b.discount_code || '').trim(), shipping_rate: b.shipping_rate, payment_method: String(b.payment_method || ''),
    whatsapp_opt_in: b.whatsapp_opt_in ? 1 : 0,
  };
  const st = checkoutState(req, v);
  if (!st.lines.length) return go(req, res, '/cart');
  const errors = {};
  if (v.name.length < 2) errors.name = 'Enter your full name';
  if (phone10(v.phone).length !== 10) errors.phone = 'Enter a valid 10-digit mobile number';
  if (!EMAIL_RE.test(v.email)) errors.email = 'Enter a valid email';
  if (v.line1.length < 4) errors.line1 = 'Enter your house / flat and street';
  if (!v.city) errors.city = 'Enter your city';
  if (!INDIAN_STATES.includes(v.state)) errors.state = 'Choose your state';
  if (!/^[1-9][0-9]{5}$/.test(v.pincode)) errors.pincode = 'Enter a valid 6-digit PIN code';
  const method = st.methods.find((m) => m.code === v.payment_method);
  if (!method) errors.payment_method = 'Choose how you want to pay';
  if (st.pricing.discountError) errors.discount_code = st.pricing.discountError;
  const short = st.lines.find((l) => !l.available);
  if (short) errors.cart = `Only ${Math.max(0, short.stock)} left of "${short.title}${short.variantTitle ? ` (${short.variantTitle})` : ''}". Please update your cart.`;
  if (Object.keys(errors).length) {
    return res.status(422).view('storefront/checkout', { title: 'Checkout', ...st, values: v, errors, states: INDIAN_STATES });
  }
  const order = orders.createOrder(req.store, {
    lines: st.lines, pricing: st.pricing, customer: { name: v.name, phone: v.phone, email: v.email },
    address: { name: v.name, phone: phone10(v.phone), line1: v.line1, line2: v.line2, city: v.city, state: v.state, pincode: v.pincode, country: 'India' },
    paymentMethod: method.code, paymentLabel: method.name, offline: method.offline, note: v.note, whatsappOptIn: !!v.whatsapp_opt_in,
  });
  saveCart(req, []);
  if (method.offline) return go(req, res, `/orders/${order.token}?placed=1`);
  go(req, res, `/pay/${order.token}`);
});

// ---- Online payment ----
function payUrls(req, order, code) {
  const base = req.storeBase ? `${config.appUrl}${req.storeBase}` : storeUrl(req.store);
  return {
    callback: `${base}/pay/${order.token}/callback/${code}`,
    cancel: `${base}/pay/${order.token}?cancelled=1`,
    webhook: `${config.appUrl}/webhooks/pay/${code}/${req.store.id}`,
  };
}
function mustOrder(req) {
  const o = one('SELECT * FROM orders WHERE token = ? AND store_id = ?', req.params.token, req.store.id);
  if (!o) throw httpError(404, 'Order not found');
  return o;
}

router.get('/pay/:token', async (req, res) => {
  const order = mustOrder(req);
  if (order.status !== 'pending_payment' || order.payment_status === 'paid') return go(req, res, `/orders/${order.token}`);
  const methods = payments.enabledMethods(req.store, order.total - order.cod_fee);
  const provider = payments.get(order.payment_method);
  const integration = getIntegration(req.store.id, 'payment', order.payment_method);
  const locals = { title: 'Complete your payment', order, methods, gateway: null, error: req.query.cancelled ? 'Payment was cancelled. You can try again or choose another method.' : null };
  if (!provider || provider.offline || !integration || !integration.enabled || !payments.isConfigured(provider, integration)) {
    locals.error = locals.error || 'This payment method is not available right now. Please choose another one.';
    return res.view('storefront/pay', locals);
  }
  if (req.query.cancelled) return res.view('storefront/pay', locals);
  try {
    const r = await provider.start({ store: req.store, order, integration, urls: payUrls(req, order, provider.code) });
    run('INSERT INTO payments (store_id, order_id, gateway, amount, currency, status, gateway_order_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      req.store.id, order.id, provider.code, order.total, order.currency, 'created', r.gatewayOrderId);
    if (r.redirect) return res.redirect(303, r.redirect);
    locals.gateway = r.view;
  } catch (e) {
    console.error(`[pay:${provider.code}]`, e.message);
    locals.error = `We couldn't start the payment (${e.message}). Please try again or choose another method.`;
  }
  res.view('storefront/pay', locals);
});

router.post('/pay/:token/method', (req, res) => {
  const order = mustOrder(req);
  if (order.status !== 'pending_payment') return go(req, res, `/orders/${order.token}`);
  const net = order.total - order.cod_fee;
  const m = payments.enabledMethods(req.store, net).find((x) => x.code === req.body.payment_method);
  if (!m) return go(req, res, `/pay/${order.token}`);
  const codFee = m.code === 'cod' ? m.fee : 0;
  run('UPDATE orders SET payment_method = ?, cod_fee = ?, total = ?, updated_at = ? WHERE id = ?', m.code, codFee, net + codFee, nowSql(), order.id);
  orders.addEvent(order.id, 'payment_method', `Customer switched payment method to ${m.name}.`);
  if (m.offline) {
    orders.placeOrder(req.store, orders.getOrderRow(order.id), `Order placed with ${m.name}. Payment to be collected.`);
    return go(req, res, `/orders/${order.token}?placed=1`);
  }
  go(req, res, `/pay/${order.token}`);
});

router.all('/pay/:token/callback/:provider', async (req, res) => {
  const order = mustOrder(req);
  const provider = payments.get(req.params.provider);
  const integration = provider && getIntegration(req.store.id, 'payment', provider.code);
  if (!provider || !integration || provider.offline) throw httpError(404, 'Unknown payment method');
  if (order.payment_status === 'paid') return go(req, res, `/orders/${order.token}?placed=1`);
  let r;
  try {
    r = await provider.callback({ req, store: req.store, order, integration });
  } catch (e) {
    r = { paid: false, error: e.message };
  }
  const payment = r.gatewayOrderId && one('SELECT * FROM payments WHERE order_id = ? AND gateway = ? AND gateway_order_id = ?', order.id, provider.code, r.gatewayOrderId);
  if (r.paid && !payment) r = { paid: false, error: 'Payment reference does not match this order.' };
  if (r.paid && r.amount && Math.abs(r.amount - order.total) > 1) r = { paid: false, gatewayOrderId: r.gatewayOrderId, error: 'Paid amount does not match the order total.' };
  if (r.paid) {
    orders.markPaid(order.id, { gateway: provider.code, gatewayOrderId: r.gatewayOrderId, paymentId: r.paymentId, amount: r.amount, raw: { via: 'callback', paymentId: r.paymentId } });
    return go(req, res, `/orders/${order.token}?placed=1`);
  }
  orders.markPaymentFailed(order.id, r.gatewayOrderId, r.error);
  req.flash('error', r.error || 'Payment failed. Please try again.');
  go(req, res, `/pay/${order.token}?cancelled=1`);
});

// ---- Order status & tracking ----
router.get('/orders/:token', async (req, res) => {
  const o = mustOrder(req);
  const order = orders.getOrderFull(req.store.id, o.id);
  let upi = null;
  if (order.payment_method === 'manual_upi' && order.payment_status !== 'paid' && !['cancelled', 'returned'].includes(order.status)) {
    const cfg = getIntegration(req.store.id, 'payment', 'manual_upi');
    if (cfg && cfg.settings.upi_id) {
      const link = `upi://pay?${new URLSearchParams({ pa: cfg.settings.upi_id, pn: cfg.settings.payee_name || req.store.name, am: (order.total / 100).toFixed(2), cu: 'INR', tn: `Order ${order.number}` })}`;
      upi = { id: cfg.settings.upi_id, link, qr: await QRCode.toDataURL(link, { margin: 1, width: 240 }), note: cfg.settings.instructions };
    }
  }
  const steps = [['placed', 'Order placed'], ['confirmed', 'Confirmed'], ['shipped', 'Shipped'], ['out_for_delivery', 'Out for delivery'], ['delivered', 'Delivered']];
  const at = ORDER_FLOW.indexOf(order.status);
  const step = steps.reduce((acc, [st], i) => (at >= ORDER_FLOW.indexOf(st) ? i : acc), -1);
  res.view('storefront/order', { title: `Order #${order.number}`, order, upi, steps, step, placed: !!req.query.placed, noindex: true });
});

router.get('/track', (req, res) => res.view('storefront/track', { title: 'Track your order', error: null, values: {} }));

router.post('/track', (req, res) => {
  const number = int(String(req.body.number || '').replace('#', ''), 0);
  const contact = String(req.body.contact || '').trim().toLowerCase();
  const o = one('SELECT token, phone, email FROM orders WHERE store_id = ? AND number = ?', req.store.id, number);
  const ok = o && contact && (o.email === contact || (normalizePhone(contact).length >= 11 && o.phone === normalizePhone(contact)));
  if (!ok) return res.status(404).view('storefront/track', { title: 'Track your order', error: 'We could not find an order with those details.', values: req.body });
  go(req, res, `/orders/${o.token}`);
});

// ---- SEO ----
router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nDisallow: /cart\nDisallow: /checkout\nDisallow: /orders/\nDisallow: /pay/\nSitemap: ${storeUrl(req.store)}/sitemap.xml\n`);
});
router.get('/sitemap.xml', (req, res) => {
  const base = storeUrl(req.store);
  const urls = [`${base}/`, `${base}/products`,
    ...all('SELECT slug FROM collections WHERE store_id = ?', req.store.id).map((c) => `${base}/collections/${c.slug}`),
    ...all("SELECT slug FROM products WHERE store_id = ? AND status = 'active'", req.store.id).map((p) => `${base}/products/${p.slug}`),
    ...all('SELECT slug FROM pages WHERE store_id = ? AND published = 1', req.store.id).map((p) => `${base}/pages/${p.slug}`)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u.replace(/&/g, '&amp;')}</loc></url>`).join('')}</urlset>`);
});

module.exports = router;
