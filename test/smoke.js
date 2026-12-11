// End-to-end smoke test. Starts the app on a throwaway database and walks every main flow.
//   npm test
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(__dirname, '..', 'data');
const DB = 'smoke-test.db';
for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(path.join(DATA, f), { force: true });

let failures = 0;
let passes = 0;
const ok = (cond, msg) => {
  if (cond) { passes++; console.log(`  ✓ ${msg}`); } else { failures++; console.log(`  ✗ ${msg}`); }
};

class Client {
  constructor() { this.cookies = {}; this.csrf = null; }
  headers(extra = {}) {
    const c = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    return c ? { ...extra, cookie: c } : extra;
  }
  keep(res) {
    for (const s of res.headers.getSetCookie()) {
      const kv = s.split(';')[0];
      const i = kv.indexOf('=');
      const v = kv.slice(i + 1);
      if (!v || /expires=Thu, 01 Jan 1970/i.test(s)) delete this.cookies[kv.slice(0, i)]; else this.cookies[kv.slice(0, i)] = v;
    }
  }
  async get(p) {
    const r = await fetch(BASE + p, { headers: this.headers(), redirect: 'manual' });
    this.keep(r);
    const text = await r.text();
    const m = text.match(/name="_csrf" value="([a-f0-9]+)"/) || text.match(/name="csrf" content="([a-f0-9]+)"/) || text.match(/_csrf=([a-f0-9]{32})/);
    if (m) this.csrf = m[1];
    return { status: r.status, text, location: r.headers.get('location') };
  }
  async post(p, data = {}, { multipart = false, json = false } = {}) {
    let body;
    const headers = this.headers();
    if (multipart) {
      body = new FormData();
      for (const [k, v] of Object.entries(data)) [].concat(v).forEach((x) => body.append(k, x));
      p += `${p.includes('?') ? '&' : '?'}_csrf=${this.csrf}`;
    } else {
      body = new URLSearchParams({ _csrf: this.csrf || '' });
      for (const [k, v] of Object.entries(data)) [].concat(v).forEach((x) => body.append(k, x));
      if (json) headers.accept = 'application/json';
    }
    const r = await fetch(BASE + p, { method: 'POST', body, headers, redirect: 'manual' });
    this.keep(r);
    const text = await r.text();
    return { status: r.status, text, location: r.headers.get('location'), json: () => JSON.parse(text) };
  }
}

function rawGet(host, p) {
  return new Promise((resolve) => {
    http.get({ host: 'localhost', port: PORT, path: p, headers: { host } }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ status: res.statusCode, text: d }));
    });
  });
}
async function rawPost(p, body, headers = {}) {
  const r = await fetch(BASE + p, { method: 'POST', body, headers, redirect: 'manual' });
  return { status: r.status, text: await r.text() };
}
async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 200)); }
  return false;
}
const hmacHex = (k, s) => crypto.createHmac('sha256', k).update(s).digest('hex');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function main() {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), APP_URL: BASE, PLATFORM_DOMAIN: 'localhost', DB_FILE: DB, JOBS_ENABLED: 'false', SEED_DEMO: 'true', SERVER_IP: '203.0.113.10' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const db = require('better-sqlite3')(path.join(DATA, DB));
  try {
    await run(db);
  } catch (e) {
    failures++;
    console.error(e);
  } finally {
    server.kill();
    const errors = log.split('\n').filter((l) => /Error|TypeError|ReferenceError/.test(l) && !/WhatsApp|whatsapp|fetch failed|Shiprocket|Razorpay error|ENOTFOUND|EAI_AGAIN|pay:/.test(l));
    if (errors.length) { console.log('\nServer log errors:\n' + errors.slice(0, 20).join('\n')); failures++; }
    console.log(`\n${passes} passed, ${failures} failed`);
    for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(path.join(DATA, f), { force: true });
    process.exit(failures ? 1 : 0);
  }
}

async function run(db) {
  const m = new Client();
  console.log('Merchant login');
  await m.get('/login');
  let r = await m.post('/login', { email: 'demo@example.com', password: 'wrong' });
  ok(r.status === 401, 'wrong password rejected');
  r = await m.post('/login', { email: 'demo@example.com', password: 'demo12345' });
  ok(r.status === 302 && r.location === '/admin', 'demo merchant logs in');
  r = await new Client().post('/login', { email: 'x', password: 'y' });
  ok(r.status === 403, 'POST without CSRF token is blocked');

  console.log('Admin pages render');
  const pages = ['/admin', '/admin/orders', '/admin/orders?tab=unfulfilled', '/admin/orders?status=placed', '/admin/products', '/admin/products/new', '/admin/products/import',
    '/admin/collections', '/admin/collections/new', '/admin/inventory', '/admin/inventory?filter=low', '/admin/customers', '/admin/discounts', '/admin/discounts/new',
    '/admin/payments', '/admin/payments/razorpay', '/admin/payments/cashfree', '/admin/payments/payu', '/admin/payments/stripe', '/admin/payments/cod', '/admin/payments/manual_upi',
    '/admin/delivery', '/admin/delivery?tab=all', '/admin/delivery/rates', '/admin/delivery/couriers', '/admin/whatsapp', '/admin/whatsapp/messages', '/admin/domains',
    '/admin/theme', '/admin/pages', '/admin/pages/new', '/admin/settings', '/admin/billing', '/admin/stores/new', '/admin/orders/export.csv', '/admin/products/export.csv', '/admin/customers/export.csv'];
  for (const p of pages) {
    r = await m.get(p);
    ok(r.status === 200, `${p} → ${r.status}`);
  }
  const firstOrder = db.prepare('SELECT id FROM orders ORDER BY id LIMIT 1').get();
  r = await m.get(`/admin/orders/${firstOrder.id}`);
  ok(r.status === 200 && r.text.includes('Timeline'), 'order detail renders');
  r = await m.get(`/admin/orders/${firstOrder.id}/invoice`);
  ok(r.status === 200 && r.text.includes('Tax invoice'), 'invoice renders');
  const cust = db.prepare('SELECT id FROM customers LIMIT 1').get();
  ok((await m.get(`/admin/customers/${cust.id}`)).status === 200, 'customer detail renders');
  const firstProduct = db.prepare('SELECT id FROM products LIMIT 1').get();
  ok((await m.get(`/admin/products/${firstProduct.id}`)).status === 200, 'product edit renders');

  console.log('Catalogue');
  await m.get('/admin/collections/new');
  r = await m.post('/admin/collections', { title: 'Festive Picks', description: 'For Diwali', featured: '1' }, { multipart: true });
  ok(r.status === 302, 'collection created');
  const col = db.prepare("SELECT * FROM collections WHERE title = 'Festive Picks'").get();
  await m.get('/admin/products/new');
  r = await m.post('/admin/products', {
    title: 'Silk Saree', description: 'Pure silk.\n\n- Handwoven', price: '2499', compare_at_price: '3499', sku: 'SAREE', inventory_qty: '5', weight_grams: '700',
    track_inventory: '1', status: 'active', option1_name: 'Colour', option1_values: 'Red, Green', 'collections[]': String(col.id), tags: 'silk, festive',
    images: new Blob([PNG], { type: 'image/png' }),
  }, { multipart: true });
  ok(r.status === 302 && /\/admin\/products\/\d+/.test(r.location), 'product with variants created');
  const saree = db.prepare("SELECT * FROM products WHERE title = 'Silk Saree'").get();
  const vs = db.prepare('SELECT * FROM variants WHERE product_id = ? ORDER BY position').all(saree.id);
  ok(vs.length === 2 && vs[0].title === 'Red' && vs[0].price === 249900 && vs[0].inventory_qty === 5, '2 variants generated with price and stock');
  ok(db.prepare('SELECT COUNT(*) n FROM product_images WHERE product_id = ?').get(saree.id).n === 1, 'image uploaded');
  ok(db.prepare('SELECT COUNT(*) n FROM product_collections WHERE product_id = ? AND collection_id = ?').get(saree.id, col.id).n === 1, 'added to collection');
  await m.get(`/admin/products/${saree.id}`);
  r = await m.post(`/admin/products/${saree.id}`, {
    title: 'Silk Saree', price: '2499', status: 'active', option1_name: 'Colour', option1_values: 'Red, Green, Blue', track_inventory: '1',
    [`variants[v${vs[0].id}][price]`]: '2299', [`variants[v${vs[0].id}][inventory_qty]`]: '7', [`variants[v${vs[0].id}][sku]`]: 'SAREE-RED',
  }, { multipart: true });
  const vs2 = db.prepare('SELECT * FROM variants WHERE product_id = ? ORDER BY position').all(saree.id);
  ok(r.status === 302 && vs2.length === 3, 'adding an option value adds a variant');
  ok(vs2[0].price === 229900 && vs2[0].inventory_qty === 7 && vs2[0].sku === 'SAREE-RED', 'per-variant price/stock/SKU saved');
  await m.get('/admin/inventory');
  r = await m.post('/admin/inventory', { [`qty[v${vs2[1].id}]`]: '12', [`qty[v${vs2[2].id}]`]: '4' });
  ok(db.prepare('SELECT inventory_qty q FROM variants WHERE id = ?').get(vs2[1].id).q === 12, 'bulk inventory update');
  const csv = 'Handle,Title,Price,Stock,Option1 Name,Option1 Value,Collections\nbrass-diya,Brass Diya,299,20,,,Festive Picks\njute-bag,Jute Bag,199,8,Size,Small,\njute-bag,,229,6,Size,Large,\n';
  await m.get('/admin/products/import');
  r = await m.post('/admin/products/import', { file: new Blob([csv], { type: 'text/csv' }) }, { multipart: true });
  ok(r.status === 200 && r.text.includes('2 created'), 'CSV import creates products');
  ok(db.prepare("SELECT COUNT(*) n FROM variants v JOIN products p ON p.id = v.product_id WHERE p.slug = 'jute-bag'").get().n === 2, 'CSV import creates variants');
  r = await m.get('/admin/products/export.csv');
  ok(r.text.includes('silk-saree') && r.text.includes('Handle'), 'CSV export includes products');

  console.log('Discounts, shipping, settings, theme, pages');
  await m.get('/admin/discounts/new');
  r = await m.post('/admin/discounts', { code: 'diwali20', type: 'percent', value: '20', min_subtotal: '1000', active: '1' });
  ok(r.status === 302 && db.prepare("SELECT 1 FROM discounts WHERE code = 'DIWALI20'").get(), 'discount created (uppercased)');
  await m.get('/admin/delivery/rates');
  r = await m.post('/admin/delivery/rates', { name: 'Express', price: '149', min_subtotal: '0', delivery_days: '1–2 days', active: '1' });
  ok(r.status === 302, 'shipping rate added');
  await m.get('/admin/settings');
  r = await m.post('/admin/settings', { name: 'Mitti & Co.', slug: 'demo', email: 'hello@example.com', phone: '9800000000', whatsapp_number: '9800000000', tax_rate: '18', prices_include_tax: '1', low_stock_threshold: '5', line1: 'Kamala Mills', city: 'Mumbai', state: 'Maharashtra', pincode: '400013', gstin: '27abcde1234f1z5' });
  ok(r.status === 302 && db.prepare('SELECT gstin FROM stores WHERE slug = ?').get('demo').gstin === '27ABCDE1234F1Z5', 'settings saved');
  await m.get('/admin/theme');
  r = await m.post('/admin/theme', { primary: '#7a2e8e', accent: '#d97706', hero_title: 'Made by hand', hero_subtitle: 'Shop now', hero_cta: 'Shop', announcement: 'Free shipping over ₹499', whatsapp_button: '1', logo: new Blob([PNG], { type: 'image/png' }) }, { multipart: true });
  const th = db.prepare('SELECT theme, logo_url FROM stores WHERE slug = ?').get('demo');
  ok(r.status === 302 && JSON.parse(th.theme).primary === '#7a2e8e' && th.logo_url, 'theme + logo saved');
  await m.get('/admin/pages/new');
  r = await m.post('/admin/pages', { title: 'Size guide', body: '## Sizes\n\n- S: 36\n- M: 38', published: '1' });
  ok(r.status === 302, 'page created');

  console.log('Payments setup');
  await m.get('/admin/payments/razorpay');
  r = await m.post('/admin/payments/razorpay', { enabled: '1', mode: 'test', key_id: 'rzp_test_abc' });
  ok(db.prepare("SELECT enabled FROM integrations WHERE provider = 'razorpay'").get().enabled === 0, 'gateway stays off without required keys');
  r = await m.post('/admin/payments/razorpay', { enabled: '1', mode: 'test', key_id: 'rzp_test_abc', key_secret: 'secret123', webhook_secret: 'whsec123' });
  ok(db.prepare("SELECT enabled FROM integrations WHERE provider = 'razorpay'").get().enabled === 1, 'Razorpay enabled with keys');
  const enc = db.prepare("SELECT credentials FROM integrations WHERE provider = 'razorpay'").get().credentials;
  ok(enc.startsWith('v1:') && !enc.includes('secret123'), 'gateway secrets encrypted at rest');
  r = await m.get('/admin/payments/razorpay');
  ok(!r.text.includes('secret123') && r.text.includes('Saved. Leave blank'), 'secrets never sent back to the browser');
  r = await m.post('/admin/payments/razorpay', { enabled: '1', mode: 'test', key_id: 'rzp_test_abc', key_secret: '' });
  r = await m.get('/admin/payments');
  ok(db.prepare("SELECT enabled FROM integrations WHERE provider = 'razorpay'").get().enabled === 1, 'blank secret keeps the saved one');
  for (const [code, data] of [['cashfree', { app_id: 'CF123', secret_key: 'cfsecret' }], ['payu', { merchant_key: 'pkey', merchant_salt: 'psalt' }], ['stripe', { secret_key: 'sk_test_x', webhook_secret: 'whsec_stripe' }]]) {
    await m.get(`/admin/payments/${code}`);
    await m.post(`/admin/payments/${code}`, { enabled: '1', mode: 'test', ...data });
    ok(db.prepare('SELECT enabled FROM integrations WHERE provider = ?').get(code).enabled === 1, `${code} enabled`);
  }

  console.log('WhatsApp setup');
  await m.get('/admin/whatsapp');
  r = await m.post('/admin/whatsapp/connection', { enabled: '1', phone_number_id: '1234567890', waba_id: '999', access_token: 'EAAtest', app_secret: 'appsecret', lang: 'en', alert_phone: '9800000000' });
  ok(r.status === 302, 'WhatsApp connection saved');
  await m.get('/admin/whatsapp');
  const ev = {};
  for (const k of ['order_placed', 'order_shipped', 'out_for_delivery', 'order_delivered', 'order_cancelled', 'payment_reminder', 'merchant_new_order']) { ev[`events[${k}][enabled]`] = '1'; ev[`events[${k}][template]`] = k; }
  r = await m.post('/admin/whatsapp/events', ev);
  const wa = JSON.parse(db.prepare("SELECT settings FROM integrations WHERE kind = 'whatsapp'").get().settings);
  ok(wa.events.order_placed.enabled && wa.events.order_shipped.template === 'order_shipped', 'WhatsApp events saved');

  console.log('Storefront checkout (Cash on Delivery)');
  const c = new Client();
  r = await c.get('/s/demo');
  ok(r.status === 200 && r.text.includes('Made by hand'), 'store home shows saved theme');
  r = await c.get('/s/demo/products/silk-saree');
  ok(r.status === 200 && r.text.includes('variant-data'), 'product page renders');
  const red = vs2[0];
  const stockBefore = db.prepare('SELECT inventory_qty q FROM variants WHERE id = ?').get(red.id).q;
  r = await c.post('/s/demo/cart/add', { variant_id: String(red.id), qty: '2' });
  ok(r.status === 302 && r.location === '/s/demo/cart', 'added to cart');
  r = await c.get('/s/demo/cart');
  ok(r.text.includes('Silk Saree') && r.text.includes('₹4,598'), 'cart shows line and subtotal');
  r = await c.get('/s/demo/checkout');
  ok(r.status === 200 && r.text.includes('Cash on Delivery'), 'checkout lists COD');
  r = await c.post('/s/demo/checkout/summary', { discount_code: 'DIWALI20', payment_method: 'cod' }, { json: true });
  let s = r.json();
  ok(s.discount === 91960 && s.codFee === 2900, `live summary applies 20% discount and COD fee (discount ${s.discount}, cod ${s.codFee})`);
  r = await c.post('/s/demo/checkout', { name: 'Test Buyer', phone: '98765', email: 'bad' });
  ok(r.status === 422 && r.text.includes('valid 10-digit'), 'checkout validates input');
  const rates = db.prepare('SELECT id FROM shipping_rates WHERE store_id = 1 AND active = 1 ORDER BY price').all();
  r = await c.post('/s/demo/checkout', {
    name: 'Test Buyer', phone: '9876543210', email: 'buyer@example.com', line1: '42 MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001',
    payment_method: 'cod', discount_code: 'DIWALI20', whatsapp_opt_in: '1', shipping_rate: String(rates[0].id),
  });
  ok(r.status === 302 && /\/s\/demo\/orders\/[a-f0-9]+\?placed=1/.test(r.location), 'COD order placed');
  const codOrder = db.prepare("SELECT * FROM orders WHERE email = 'buyer@example.com' ORDER BY id DESC").get();
  ok(codOrder.status === 'placed' && codOrder.payment_status === 'pending' && codOrder.discount_code === 'DIWALI20', 'order is New, unpaid, discount recorded');
  ok(db.prepare('SELECT inventory_qty q FROM variants WHERE id = ?').get(red.id).q === stockBefore - 2, 'stock reduced');
  r = await c.get(r.location);
  ok(r.status === 200 && r.text.includes('Thank you'), 'thank-you / tracking page');
  await waitFor(() => db.prepare("SELECT COUNT(*) n FROM whatsapp_messages WHERE order_id = ? AND status = 'queued'").get(codOrder.id).n === 0);
  const waMsgs = db.prepare('SELECT * FROM whatsapp_messages WHERE order_id = ?').all(codOrder.id);
  ok(waMsgs.length >= 1 && waMsgs[0].template === 'order_placed', 'WhatsApp order confirmation attempted');
  ok(waMsgs.every((x) => ['failed', 'sent'].includes(x.status)), `WhatsApp result logged (${waMsgs.map((x) => x.status).join(',')}${waMsgs[0] && waMsgs[0].error ? ': ' + waMsgs[0].error.slice(0, 60) : ''})`);
  ok(db.prepare("SELECT COUNT(*) n FROM whatsapp_messages WHERE event = 'merchant_new_order'").get().n >= 1, 'merchant new-order alert attempted');

  console.log('Order fulfilment and delivery tracking');
  await m.get(`/admin/orders/${codOrder.id}`);
  r = await m.post(`/admin/orders/${codOrder.id}/status`, { status: 'confirmed' });
  ok(db.prepare('SELECT status FROM orders WHERE id = ?').get(codOrder.id).status === 'confirmed', 'order confirmed');
  r = await m.post(`/admin/orders/${codOrder.id}/shipments`, { provider: 'manual', courier: 'Delhivery', awb: '1234567890123', tracking_url: 'https://example.com/t' });
  const ship = db.prepare('SELECT * FROM shipments WHERE order_id = ?').get(codOrder.id);
  ok(ship && ship.status === 'picked_up', 'manual shipment created');
  ok(db.prepare('SELECT status FROM orders WHERE id = ?').get(codOrder.id).status === 'shipped', 'order moved to Shipped');
  r = await m.post(`/admin/delivery/shipments/${ship.id}/status`, { status: 'out_for_delivery', location: 'Pune' });
  ok(db.prepare('SELECT status FROM orders WHERE id = ?').get(codOrder.id).status === 'out_for_delivery', 'tracking update moves order to Out for delivery');
  r = await c.get(`/s/demo/orders/${codOrder.token}`);
  ok(r.text.includes('1234567890123') && r.text.includes('Out for delivery'), 'customer tracking page shows AWB and progress');
  r = await m.post(`/admin/delivery/shipments/${ship.id}/status`, { status: 'delivered', location: 'Pune' });
  const delivered = db.prepare('SELECT * FROM orders WHERE id = ?').get(codOrder.id);
  ok(delivered.status === 'delivered' && delivered.payment_status === 'paid', 'delivered COD order auto-marked paid');

  console.log('Courier webhook (Shiprocket format)');
  db.prepare("INSERT INTO integrations (store_id, kind, provider, enabled, mode, credentials, settings) VALUES (1, 'shipping', 'shiprocket', 1, 'live', NULL, ?)").run(JSON.stringify({ webhook_token: 'tok123' }));
  const o2 = db.prepare("SELECT * FROM orders WHERE status = 'shipped' AND store_id = 1 ORDER BY id DESC").get();
  const s2 = db.prepare('SELECT * FROM shipments WHERE order_id = ?').get(o2.id);
  r = await rawPost('/webhooks/courier/1', JSON.stringify({ awb: s2.awb, current_status: 'OUT FOR DELIVERY', scans: [{ date: '2026-12-10 09:00:00', activity: 'Out for delivery', location: 'Delhi' }] }), { 'content-type': 'application/json', 'x-api-key': 'wrong' });
  ok(r.status === 401, 'courier webhook rejects bad token');
  r = await rawPost('/webhooks/courier/1', JSON.stringify({ awb: s2.awb, current_status: 'OUT FOR DELIVERY', scans: [{ date: '2026-12-10 09:00:00', activity: 'Out for delivery', location: 'Delhi' }] }), { 'content-type': 'application/json', 'x-api-key': 'tok123' });
  ok(r.status === 200 && db.prepare('SELECT status FROM orders WHERE id = ?').get(o2.id).status === 'out_for_delivery', 'courier webhook updates order');

  console.log('Online payments: Razorpay callback + webhook');
  await c.get('/s/demo/products/silk-saree');
  await c.post('/s/demo/cart/add', { variant_id: String(vs2[1].id), qty: '1' });
  await c.get('/s/demo/checkout');
  r = await c.post('/s/demo/checkout', { name: 'Online Buyer', phone: '9876500000', email: 'online@example.com', line1: '7 Park Street', city: 'Kolkata', state: 'West Bengal', pincode: '700016', payment_method: 'razorpay', whatsapp_opt_in: '1' });
  ok(r.status === 302 && /\/pay\//.test(r.location), 'online order goes to payment page');
  const rzOrder = db.prepare("SELECT * FROM orders WHERE email = 'online@example.com'").get();
  ok(rzOrder.status === 'pending_payment' && rzOrder.inventory_committed === 0, 'unpaid online order does not reserve stock yet');
  r = await c.get(r.location);
  ok(r.status === 200 && (r.text.includes('couldn') || r.text.includes('Razorpay(')), 'pay page handles the gateway (offline sandbox shows an error)');
  db.prepare("INSERT INTO payments (store_id, order_id, gateway, amount, status, gateway_order_id) VALUES (1, ?, 'razorpay', ?, 'created', 'order_TEST1')").run(rzOrder.id, rzOrder.total);
  r = await c.post(`/s/demo/pay/${rzOrder.token}/callback/razorpay`, { razorpay_order_id: 'order_TEST1', razorpay_payment_id: 'pay_X', razorpay_signature: 'forged' });
  ok(db.prepare('SELECT payment_status p FROM orders WHERE id = ?').get(rzOrder.id).p !== 'paid', 'forged Razorpay signature rejected');
  r = await c.post(`/s/demo/pay/${rzOrder.token}/callback/razorpay`, { razorpay_order_id: 'order_TEST1', razorpay_payment_id: 'pay_X', razorpay_signature: hmacHex('secret123', 'order_TEST1|pay_X') });
  const paid = db.prepare('SELECT * FROM orders WHERE id = ?').get(rzOrder.id);
  ok(paid.payment_status === 'paid' && paid.status === 'placed' && paid.inventory_committed === 1, 'valid Razorpay payment marks order paid and placed');
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_Y', order_id: 'order_TEST2', amount: 100 } } } });
  r = await rawPost('/webhooks/pay/razorpay/1', body, { 'content-type': 'application/json', 'x-razorpay-signature': 'bad' });
  ok(r.status === 400, 'Razorpay webhook with bad signature rejected');
  r = await rawPost('/webhooks/pay/razorpay/1', body, { 'content-type': 'application/json', 'x-razorpay-signature': hmacHex('whsec123', body) });
  ok(r.status === 200, 'Razorpay webhook with valid signature accepted');

  console.log('Online payments: Cashfree, Stripe and PayU verification');
  const pend = (gw, gwId) => {
    const info = db.prepare("INSERT INTO orders (store_id, number, token, customer_name, email, phone, total, payment_method, status) VALUES (1, ?, ?, 'X', 'x@example.com', '919000000000', 50000, ?, 'pending_payment')")
      .run(9000 + Math.floor(Math.random() * 999), crypto.randomBytes(8).toString('hex'), gw);
    db.prepare("INSERT INTO payments (store_id, order_id, gateway, amount, status, gateway_order_id) VALUES (1, ?, ?, 50000, 'created', ?)").run(info.lastInsertRowid, gw, gwId);
    return info.lastInsertRowid;
  };
  let id = pend('cashfree', 'o_cf1');
  const cfBody = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: 'o_cf1', order_amount: 500 }, payment: { cf_payment_id: 77, payment_status: 'SUCCESS' } } });
  const ts = String(Date.now());
  r = await rawPost('/webhooks/pay/cashfree/1', cfBody, { 'content-type': 'application/json', 'x-webhook-timestamp': ts, 'x-webhook-signature': crypto.createHmac('sha256', 'cfsecret').update(ts + cfBody).digest('base64') });
  ok(r.status === 200 && db.prepare('SELECT payment_status p FROM orders WHERE id = ?').get(id).p === 'paid', 'Cashfree webhook marks order paid');
  id = pend('stripe', 'cs_test_1');
  const stBody = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_1', payment_status: 'paid', payment_intent: 'pi_1', amount_total: 50000 } } });
  const t = Math.floor(Date.now() / 1000);
  r = await rawPost('/webhooks/pay/stripe/1', stBody, { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${hmacHex('whsec_stripe', `${t}.${stBody}`)}` });
  ok(r.status === 200 && db.prepare('SELECT payment_status p FROM orders WHERE id = ?').get(id).p === 'paid', 'Stripe webhook marks order paid');
  id = pend('payu', 'Ttest1');
  const tok = db.prepare('SELECT token FROM orders WHERE id = ?').get(id).token;
  const pu = { status: 'success', txnid: 'Ttest1', amount: '500.00', productinfo: 'Order 1', firstname: 'X', email: 'x@example.com', mihpayid: 'm1', udf1: String(id) };
  pu.hash = crypto.createHash('sha512').update(['psalt', pu.status, '', '', '', '', '', '', '', '', '', pu.udf1, pu.email, pu.firstname, pu.productinfo, pu.amount, pu.txnid, 'pkey'].join('|')).digest('hex');
  r = await rawPost(`/s/demo/pay/${tok}/callback/payu`, new URLSearchParams(pu), { 'content-type': 'application/x-www-form-urlencoded' });
  ok(r.status === 302 && db.prepare('SELECT payment_status p FROM orders WHERE id = ?').get(id).p === 'paid', 'PayU response hash verified, order paid');

  console.log('Manual UPI and cancellation');
  await c.post('/s/demo/cart/add', { variant_id: String(vs2[2].id), qty: '1' });
  await c.get('/s/demo/checkout');
  r = await c.post('/s/demo/checkout', { name: 'Upi Buyer', phone: '9876511111', email: 'upi@example.com', line1: '5 Lake Road', city: 'Kochi', state: 'Kerala', pincode: '682020', payment_method: 'manual_upi' });
  r = await c.get(r.location);
  ok(r.text.includes('upi://pay') && r.text.includes('data:image/png;base64'), 'UPI QR code shown');
  const upiOrder = db.prepare("SELECT * FROM orders WHERE email = 'upi@example.com'").get();
  const before = db.prepare('SELECT inventory_qty q FROM variants WHERE id = ?').get(vs2[2].id).q;
  await m.get(`/admin/orders/${upiOrder.id}`);
  r = await m.post(`/admin/orders/${upiOrder.id}/cancel`, { reason: 'Customer asked' });
  ok(db.prepare('SELECT status FROM orders WHERE id = ?').get(upiOrder.id).status === 'cancelled', 'order cancelled');
  ok(db.prepare('SELECT inventory_qty q FROM variants WHERE id = ?').get(vs2[2].id).q === before + 1, 'cancelled stock returned');
  r = await c.get('/s/demo/track');
  r = await c.post('/s/demo/track', { number: String(codOrder.number), contact: '9876543210' });
  ok(r.status === 302 && r.location.includes(codOrder.token), 'order lookup by number + phone');

  console.log('WhatsApp webhook');
  const waCfg = db.prepare("SELECT credentials FROM integrations WHERE kind = 'whatsapp'").get();
  ok(waCfg.credentials.startsWith('v1:'), 'WhatsApp token encrypted');
  r = await m.get('/admin/whatsapp');
  const vt = (r.text.match(/id="vt" value="([a-f0-9]+)"/) || [])[1];
  r = await fetch(`${BASE}/webhooks/whatsapp/1?hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=42`);
  ok(r.status === 200 && (await r.text()) === '42', 'Meta webhook verification handshake');
  db.prepare("UPDATE whatsapp_messages SET wa_id = 'wamid.1', status = 'sent' WHERE id = (SELECT MIN(id) FROM whatsapp_messages)").run();
  const waBody = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'read' }], messages: [{ from: '919876543210', id: 'wamid.in', type: 'text', text: { body: 'STOP' } }] } }] }] });
  r = await rawPost('/webhooks/whatsapp/1', waBody, { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=bad' });
  ok(r.status === 401, 'WhatsApp webhook rejects bad signature');
  r = await rawPost('/webhooks/whatsapp/1', waBody, { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${hmacHex('appsecret', waBody)}` });
  ok(r.status === 200 && db.prepare("SELECT status FROM whatsapp_messages WHERE wa_id = 'wamid.1'").get().status === 'read', 'read receipt recorded');
  ok(db.prepare("SELECT whatsapp_opt_in o FROM customers WHERE phone = '919876543210'").get().o === 0, 'STOP reply opts the customer out');

  console.log('Domains');
  await m.get('/admin/domains');
  r = await m.post('/admin/domains', { hostname: 'https://www.MittiAndCo-test.in/' });
  const dom = db.prepare('SELECT * FROM domains WHERE store_id = 1').get();
  ok(dom && dom.hostname === 'www.mittiandco-test.in' && dom.status === 'pending', 'domain normalised and pending DNS');
  r = await m.get('/admin/domains');
  ok(r.text.includes('_store-verify.www') && r.text.includes(dom.verification_token), 'DNS instructions shown');
  ok((await fetch(`${BASE}/internal/tls-ask?domain=www.mittiandco-test.in`)).status === 404, 'no SSL for unverified domain');
  db.prepare("UPDATE domains SET status = 'active', is_primary = 1 WHERE id = ?").run(dom.id);
  ok((await fetch(`${BASE}/internal/tls-ask?domain=www.mittiandco-test.in`)).status === 200, 'SSL allowed once verified');
  r = await rawGet('www.mittiandco-test.in', '/');
  ok(r.status === 200 && r.text.includes('Mitti &amp; Co.'), 'custom domain serves the store');
  r = await rawGet('unknown-shop.in', '/');
  ok(r.status === 404, 'unknown domain shows not-connected page');

  console.log('Super admin');
  const a = new Client();
  await a.get('/login');
  r = await a.post('/login', { email: 'admin@example.com', password: 'admin12345' });
  ok(r.location === '/superadmin', 'super admin logs in');
  for (const p of ['/superadmin', '/superadmin/stores', '/superadmin/merchants', '/superadmin/plans']) ok((await a.get(p)).status === 200, `${p} renders`);
  ok((await m.get('/superadmin')).status === 404, 'merchants cannot open super admin');
  await a.get('/superadmin/stores');
  r = await a.post('/superadmin/stores/1/status', { status: 'suspended' });
  ok((await c.get('/s/demo')).status === 503, 'suspended store goes offline');
  await a.post('/superadmin/stores/1/status', { status: 'active' });
  ok((await c.get('/s/demo')).status === 200, 'reactivated store is back');
  r = await a.post('/superadmin/stores/1/login');
  r = await a.get('/admin');
  ok(r.status === 200 && r.text.includes('as platform admin'), 'super admin can open a store admin (support mode)');

  console.log('Sign up a new merchant');
  const n = new Client();
  await n.get('/signup');
  r = await n.post('/signup', { store_name: 'Kesari Sarees', name: 'Asha Rao', phone: '9123456780', email: 'asha@example.com', password: 'longpassword' });
  ok(r.status === 302 && r.location === '/admin', 'signup creates account and store');
  const ns = db.prepare("SELECT * FROM stores WHERE name = 'Kesari Sarees'").get();
  ok(ns && ns.slug === 'kesari-sarees', 'store gets a slug for its free subdomain');
  ok(db.prepare('SELECT COUNT(*) n FROM pages WHERE store_id = ?').get(ns.id).n === 6, 'policy pages created for gateway KYC');
  r = await n.get('/admin');
  ok(r.text.includes('Set up your store'), 'new merchant sees setup guide');
  ok((await n.get(`/admin/orders/${codOrder.id}`)).status === 404, "merchants cannot see another store's orders");
  r = await rawGet('kesari-sarees.localhost:3999', '/');
  ok(r.status === 200, 'new store live on its subdomain');
}

main();
