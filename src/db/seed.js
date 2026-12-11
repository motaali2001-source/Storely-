// First-boot data (plans + super admin) and an optional demo store.
//   npm run seed   -> wipes the database and recreates everything with demo data
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const config = require('../config');

if (require.main === module && process.argv.includes('--reset')) {
  const file = process.env.DB_FILE || 'app.db';
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(path.join(config.dataDir, f), { force: true });
}

const { one, all, insert, update, run, tx } = require('./index');
const { toSql, slugify } = require('../lib/helpers');
const { randomToken } = require('../lib/crypto');

function seedPlans() {
  insert('plans', { code: 'free', name: 'Free', price: 0, product_limit: 10, sort_order: 1, features: JSON.stringify(['Up to 10 products', 'Free store address on our domain', 'Cash on Delivery + direct UPI', 'Order & delivery tracking']) });
  insert('plans', { code: 'basic', name: 'Basic', price: 49900, product_limit: 200, sort_order: 2, features: JSON.stringify(['Up to 200 products', 'Connect your own domain', 'Razorpay, Cashfree, PayU, Stripe', 'WhatsApp order updates', 'Shiprocket courier integration']) });
  insert('plans', { code: 'pro', name: 'Pro', price: 149900, product_limit: null, sort_order: 3, features: JSON.stringify(['Unlimited products', 'Everything in Basic', 'Multiple stores', 'Priority support']) });
}

// ---------- Demo product art (simple SVG illustrations) ----------
const ART = {
  tee: (c) => `<path d="M138 92 182 76q18 22 36 0l44 16 40 48-32 26-14-14v160H144V152l-14 14-32-26z" fill="${c}"/><path d="M182 76q18 22 36 0" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="5"/>`,
  hoodie: (c) => `<path d="M132 104 170 82q30 40 60 0l38 22 36 52-30 22-14-16v150H140V162l-14 16-30-22z" fill="${c}"/><path d="M168 82q32-46 64 0-12 30-32 34-20-4-32-34z" fill="${c}" stroke="#000" stroke-opacity=".15" stroke-width="3"/><rect x="164" y="232" width="72" height="40" rx="10" fill="#000" opacity=".12"/>`,
  mug: (c) => `<path d="M252 170h18a34 34 0 0 1 0 68h-18" fill="none" stroke="${c}" stroke-width="18"/><rect x="126" y="128" width="130" height="170" rx="18" fill="${c}"/><ellipse cx="191" cy="130" rx="65" ry="10" fill="#000" opacity=".15"/>`,
  bottle: (c) => `<rect x="168" y="62" width="64" height="34" rx="8" fill="#334155"/><rect x="176" y="94" width="48" height="24" fill="${c}"/><rect x="146" y="114" width="108" height="210" rx="34" fill="${c}"/><rect x="146" y="190" width="108" height="34" fill="#fff" opacity=".25"/>`,
  tote: (c) => `<path d="M158 150v-26a42 42 0 0 1 84 0v26" fill="none" stroke="#7c5a3a" stroke-width="10"/><path d="M116 150h168l-14 170H130z" fill="${c}"/><circle cx="200" cy="230" r="26" fill="#fff" opacity=".3"/>`,
  notebook: (c) => `<rect x="122" y="84" width="156" height="226" rx="12" fill="${c}"/><rect x="250" y="84" width="14" height="226" fill="#000" opacity=".2"/><rect x="150" y="130" width="76" height="30" rx="4" fill="#fff" opacity=".7"/>`,
  cap: (c) => `<path d="M118 236q0-110 86-110t86 110z" fill="${c}"/><path d="M118 236q90 22 210-6 10 16-18 26-100 30-192 4z" fill="${c}" stroke="#000" stroke-opacity=".18" stroke-width="3"/><circle cx="204" cy="126" r="9" fill="#000" opacity=".25"/>`,
  candle: (c) => `<path d="M200 96q-20 26 0 48 20-22 0-48z" fill="#f59e0b"/><rect x="198" y="142" width="4" height="22" fill="#334155"/><rect x="132" y="160" width="136" height="160" rx="18" fill="${c}"/><rect x="132" y="210" width="136" height="44" fill="#fff" opacity=".35"/>`,
};
function writeArt(name, kind, bg, fg) {
  const dir = path.join(config.root, 'public', 'img', 'demo');
  const file = path.join(dir, `${name}.svg`);
  if (!fs.existsSync(file)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="${bg}"/><ellipse cx="200" cy="336" rx="116" ry="14" fill="#000" opacity=".07"/>${ART[kind](fg)}</svg>`);
    } catch { /* read-only filesystem (e.g. Vercel): the images ship with the code */ }
  }
  return `/public/img/demo/${name}.svg`;
}

// Deterministic pseudo-random numbers so the demo looks the same on every machine
let seed = 42;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

function seedDemo() {
  const { createStore } = require('../services/stores');
  const { saveIntegration } = require('../services/integrations');
  const userId = insert('users', { name: 'Demo Merchant', email: 'demo@example.com', phone: '919800000000', password_hash: bcrypt.hashSync('demo12345', 10) });
  const store = createStore({ ownerId: userId, name: 'Mitti & Co.', email: 'hello@example.com', phone: '919800000000' });
  update('stores', store.id, {
    slug: 'demo',
    gstin: '27ABCDE1234F1Z5',
    address: { line1: '4th Floor, Kamala Mills', line2: 'Lower Parel', city: 'Mumbai', state: 'Maharashtra', pincode: '400013' },
    theme: { ...store.theme, primary: '#1f5f57', accent: '#d97706', hero_title: 'Everyday goods, made with care', hero_subtitle: 'Apparel, home and desk essentials from small Indian makers — delivered across India.', hero_cta: 'Shop the collection', announcement: 'Free delivery on orders above ₹499. Cash on Delivery available.', footer_about: 'Mitti & Co. brings you thoughtfully made everyday goods from independent Indian makers.', instagram: 'https://instagram.com/', customized: 1 },
    settings: { ...store.settings, tax_rate: 18, prices_include_tax: 1, whatsapp_number: '919800000000' },
  });
  saveIntegration(store.id, 'payment', 'cod', { enabled: true, mode: 'live', settings: { fee: 2900, max_order: 500000 } });
  saveIntegration(store.id, 'payment', 'manual_upi', { enabled: true, mode: 'live', settings: { upi_id: 'mittico@okaxis', payee_name: 'Mitti & Co.', instructions: 'Pay the exact amount, then send the payment screenshot on WhatsApp. We confirm within 2 hours.' } });
  saveIntegration(store.id, 'payment', 'razorpay', { enabled: false, mode: 'test' });
  insert('discounts', { store_id: store.id, code: 'WELCOME10', type: 'percent', value: 10, min_subtotal: 49900 });
  insert('discounts', { store_id: store.id, code: 'FREESHIP', type: 'free_shipping', value: 0, min_subtotal: 0, usage_limit: 100, used_count: 12 });

  const cols = {};
  for (const [title, featured] of [['Apparel', 1], ['Home & Kitchen', 1], ['Desk & Accessories', 1]]) {
    cols[title] = insert('collections', { store_id: store.id, title, slug: slugify(title), featured, description: `Our ${title.toLowerCase()} picks.` });
  }

  const catalogue = [
    { title: 'Classic Cotton Tee', art: ['tee', '#e8efec', '#1f5f57'], price: 599, compare: 799, weight: 200, col: ['Apparel'], featured: 1, options: [['Size', ['S', 'M', 'L', 'XL']], ['Colour', ['Teal', 'Charcoal']]], stock: 14, desc: '100% combed cotton, 180 GSM. Pre-shrunk and garment-washed for a soft, lived-in feel.\n\n- Regular fit\n- Breathable for Indian summers\n- Machine wash cold' },
    { title: 'Everyday Hoodie', art: ['hoodie', '#ece9f3', '#4c3f78'], price: 1499, compare: 1999, weight: 550, col: ['Apparel'], featured: 1, options: [['Size', ['S', 'M', 'L', 'XL']]], stock: 9, desc: 'Brushed fleece hoodie with a roomy hood and kangaroo pocket.\n\n**Fabric:** 320 GSM cotton-poly fleece.' },
    { title: 'Ceramic Coffee Mug', art: ['mug', '#f6eee6', '#b45309'], price: 349, weight: 350, col: ['Home & Kitchen'], featured: 1, stock: 40, desc: 'Hand-glazed stoneware mug, 350 ml. Microwave and dishwasher safe.' },
    { title: 'Steel Water Bottle 1L', art: ['bottle', '#e7eef5', '#2563a8'], price: 699, compare: 899, weight: 400, col: ['Home & Kitchen'], featured: 1, options: [['Colour', ['Ocean', 'Black', 'Sage']]], stock: 18, desc: 'Double-wall insulated stainless steel. Keeps drinks cold for 24 hours and hot for 12.' },
    { title: 'Canvas Tote Bag', art: ['tote', '#f3efe4', '#a16207'], price: 449, weight: 250, col: ['Desk & Accessories'], stock: 3, desc: 'Heavy 12 oz canvas tote with an inner pocket. Fits a 14" laptop.' },
    { title: 'Leather-bound Notebook', art: ['notebook', '#efe9e4', '#7c2d12'], price: 399, weight: 300, col: ['Desk & Accessories'], stock: 25, desc: 'A5, 192 pages of 100 GSM dotted paper. Lay-flat binding with a vegan leather cover.' },
    { title: 'Embroidered Cap', art: ['cap', '#e6edf3', '#1e3a5f'], price: 499, weight: 120, col: ['Apparel', 'Desk & Accessories'], options: [['Colour', ['Navy', 'Beige']]], stock: 11, desc: 'Six-panel cotton twill cap with an adjustable strap.' },
    { title: 'Soy Scented Candle', art: ['candle', '#f5f0e8', '#8a7a5c'], price: 549, weight: 380, col: ['Home & Kitchen'], featured: 1, options: [['Fragrance', ['Sandalwood', 'Jasmine', 'Vanilla']]], stock: 7, desc: 'Hand-poured soy wax candle with a cotton wick. Around 40 hours of burn time.' },
  ];
  const variants = [];
  for (const [n, item] of catalogue.entries()) {
    const slug = slugify(item.title);
    const options = (item.options || []).map(([name, values]) => ({ name, values }));
    const pid = insert('products', { store_id: store.id, title: item.title, slug, description: item.desc, status: 'active', options, featured: item.featured || 0, brand: 'Mitti & Co.', product_type: item.col[0], tags: item.col.join(', ').toLowerCase() });
    insert('product_images', { product_id: pid, url: writeArt(slug, ...item.art), position: 0 });
    for (const c of item.col) insert('product_collections', { product_id: pid, collection_id: cols[c] });
    const combos = options.reduce((acc, o) => acc.flatMap((a) => o.values.map((v) => [...a, v])), [[]]);
    combos.forEach((combo, i) => {
      const title = combo.length ? combo.join(' / ') : 'Default';
      const qty = item.title === 'Soy Scented Candle' && i === 2 ? 0 : Math.max(1, item.stock - i * 2);
      const id = insert('variants', {
        product_id: pid, store_id: store.id, title, option1: combo[0] || null, option2: combo[1] || null, option3: combo[2] || null,
        sku: `MC-${String(n + 1).padStart(2, '0')}${combo.length ? `-${combo.map((c) => c.slice(0, 3).toUpperCase()).join('-')}` : ''}`,
        price: item.price * 100, compare_at_price: item.compare ? item.compare * 100 : null, cost: Math.round(item.price * 45),
        inventory_qty: qty, weight_grams: item.weight, position: i,
      });
      variants.push({ id, pid, title: item.title, vtitle: combo.length ? title : null, price: item.price * 100, weight: item.weight, sku: `MC-${n + 1}`, image: `/public/img/demo/${slug}.svg` });
    });
  }

  const people = [
    ['Aarav Sharma', '9820012345', 'Mumbai', 'Maharashtra', '400050', 'Flat 12, Sea View Apartments, Carter Road, Bandra West'],
    ['Priya Nair', '9845023456', 'Bengaluru', 'Karnataka', '560034', '221, 5th Cross, Koramangala 4th Block'],
    ['Rohan Gupta', '9811034567', 'New Delhi', 'Delhi', '110017', 'C-44, Malviya Nagar'],
    ['Ananya Iyer', '9840045678', 'Chennai', 'Tamil Nadu', '600020', '7, 2nd Main Road, Adyar'],
    ['Vikram Singh', '9829056789', 'Jaipur', 'Rajasthan', '302001', '18, MI Road'],
    ['Sneha Patel', '9825067890', 'Ahmedabad', 'Gujarat', '380015', 'B-301, Shivalik Heights, Satellite'],
    ['Arjun Mehta', '9822078901', 'Pune', 'Maharashtra', '411001', '9, Koregaon Park Lane 5'],
    ['Kavya Reddy', '9848089012', 'Hyderabad', 'Telangana', '500034', 'Plot 63, Road No. 10, Banjara Hills'],
    ['Diya Banerjee', '9830090123', 'Kolkata', 'West Bengal', '700019', '27/1, Ballygunge Place'],
    ['Ishaan Kapoor', '9815001234', 'Chandigarh', 'Chandigarh', '160017', 'House 1104, Sector 15'],
  ];
  const customers = people.map(([name, phone, city, state, pincode, line1]) => ({
    id: insert('customers', { store_id: store.id, name, phone: `91${phone}`, email: `${name.split(' ')[0].toLowerCase()}@example.com`, address: { line1, city, state, pincode }, whatsapp_opt_in: 1 }),
    name, phone: `91${phone}`, email: `${name.split(' ')[0].toLowerCase()}@example.com`, address: { name, phone, line1, city, state, pincode, country: 'India' },
  }));

  const plan = [[29, 'delivered', 'cod'], [27, 'delivered', 'razorpay'], [26, 'delivered', 'manual_upi'], [23, 'delivered', 'cod'], [21, 'delivered', 'razorpay'],
    [19, 'returned', 'cod'], [17, 'delivered', 'cod'], [15, 'delivered', 'razorpay'], [13, 'cancelled', 'cod'], [12, 'delivered', 'manual_upi'], [10, 'delivered', 'cod'],
    [9, 'delivered', 'razorpay'], [7, 'delivered', 'cod'], [6, 'shipped', 'razorpay'], [5, 'delivered', 'cod'], [4, 'out_for_delivery', 'cod'], [3, 'shipped', 'manual_upi'],
    [2, 'packed', 'cod'], [2, 'confirmed', 'razorpay'], [1, 'placed', 'cod'], [0, 'placed', 'manual_upi'], [0, 'pending_payment', 'razorpay']];
  const couriers = ['Delhivery', 'Blue Dart', 'Xpressbees', 'Ekart'];
  const hubs = { Delhivery: 'Bhiwandi Hub', 'Blue Dart': 'Mumbai Gateway', Xpressbees: 'Bhiwandi Mother Hub', Ekart: 'Mumbai Sort Centre' };
  const at = (daysAgo, hours = 0) => toSql(new Date(Date.now() - daysAgo * 86400000 + hours * 3600000));

  tx(() => {
    plan.forEach(([daysAgo, status, method], idx) => {
      const c = customers[idx % customers.length];
      const lines = [];
      const count = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < count; i++) {
        const v = pick(variants);
        if (!lines.find((l) => l.id === v.id)) lines.push({ ...v, qty: rnd() > 0.75 ? 2 : 1 });
      }
      const subtotal = lines.reduce((t, l) => t + l.price * l.qty, 0);
      const discount = idx % 5 === 1 && subtotal >= 49900 ? Math.floor(subtotal * 0.1) : 0;
      const shippingTotal = subtotal - discount >= 49900 ? 0 : 4900;
      const codFee = method === 'cod' ? 2900 : 0;
      const net = subtotal - discount;
      const created = at(daysAgo, -(2 + Math.floor(rnd() * 8)));
      const paid = method === 'razorpay' ? status !== 'pending_payment' : status === 'delivered';
      const orderId = insert('orders', {
        store_id: store.id, number: 1001 + idx, token: randomToken(16), customer_id: c.id, customer_name: c.name, email: c.email, phone: c.phone,
        shipping_address: c.address, subtotal, discount_total: discount, discount_code: discount ? 'WELCOME10' : null, shipping_total: shippingTotal,
        cod_fee: codFee, tax_total: Math.round(net - net / 1.18), total: net + shippingTotal + codFee, shipping_method: shippingTotal ? 'Standard delivery' : 'Free delivery',
        payment_method: method, payment_status: paid ? 'paid' : 'pending', status, inventory_committed: ['pending_payment', 'cancelled'].includes(status) ? 0 : 1,
        whatsapp_opt_in: 1, paid_at: paid ? created : null, delivered_at: status === 'delivered' ? at(daysAgo - 3) : null,
        cancelled_at: status === 'cancelled' ? at(daysAgo - 1) : null, created_at: created, updated_at: created,
      });
      for (const l of lines) insert('order_items', { order_id: orderId, product_id: l.pid, variant_id: l.id, title: l.title, variant_title: l.vtitle, sku: l.sku, image_url: l.image, price: l.price, quantity: l.qty, total: l.price * l.qty, weight_grams: l.weight });
      const ev = (type, message, when) => insert('order_events', { order_id: orderId, type, message, created_at: when });
      const label = { cod: 'Cash on Delivery', razorpay: 'Razorpay', manual_upi: 'Direct UPI' }[method];
      ev('created', `Order created on the online store. Payment method: ${label}.`, created);
      if (status === 'pending_payment') return;
      if (method === 'razorpay') {
        insert('payments', { store_id: store.id, order_id: orderId, gateway: 'razorpay', amount: net + shippingTotal, status: 'paid', gateway_order_id: `order_demo${randomToken(6)}`, gateway_payment_id: `pay_demo${randomToken(6)}`, created_at: created });
        ev('paid', `Payment of ₹${((net + shippingTotal) / 100).toFixed(0)} received via razorpay.`, created);
      }
      ev('placed', method === 'razorpay' ? 'Order confirmed after successful online payment.' : `Order placed with ${label}. Payment to be collected.`, created);
      if (status === 'cancelled') { ev('status', 'Cancelled by Demo Merchant: Customer requested cancellation. Stock returned to inventory.', at(daysAgo - 1)); return; }
      if (status === 'placed') return;
      ev('status', 'Marked as Confirmed by Demo Merchant.', at(daysAgo, 2));
      if (status === 'confirmed') return;
      ev('status', 'Marked as Packed by Demo Merchant.', at(daysAgo, 5));
      if (status === 'packed') return;
      const courier = couriers[idx % couriers.length];
      const awb = String(10000000000000 + Math.floor(rnd() * 89999999999999)).slice(0, 13);
      const shipStatus = { shipped: 'in_transit', out_for_delivery: 'out_for_delivery', delivered: 'delivered', returned: 'rto' }[status];
      const shipId = insert('shipments', { store_id: store.id, order_id: orderId, provider: 'manual', courier, awb, status: shipStatus, created_at: at(daysAgo, 6), updated_at: at(Math.max(0, daysAgo - 3)) });
      const se = (st, message, location, when) => insert('shipment_events', { shipment_id: shipId, status: st, message, location, occurred_at: when });
      ev('shipment', `Shipment created with ${courier} (AWB ${awb}).`, at(daysAgo, 6));
      se('picked_up', `Picked up by ${courier}`, 'Mumbai', at(daysAgo, 8));
      se('in_transit', 'Departed origin hub', hubs[courier], at(daysAgo - 1, 2));
      if (status === 'shipped') { se('in_transit', `Arrived at ${c.address.city} delivery centre`, c.address.city, at(Math.max(0, daysAgo - 2), 1)); return; }
      se('in_transit', `Arrived at ${c.address.city} delivery centre`, c.address.city, at(daysAgo - 2, 1));
      if (status === 'returned') {
        se('exception', 'Delivery attempted — customer unavailable', c.address.city, at(daysAgo - 3));
        se('rto', 'Return to origin initiated', c.address.city, at(daysAgo - 5));
        ev('status', 'Delivery update: Returned to origin.', at(daysAgo - 5));
        return;
      }
      se('out_for_delivery', 'Out for delivery', c.address.city, at(daysAgo - 3, -4));
      if (status === 'out_for_delivery') return;
      se('delivered', 'Delivered to customer', c.address.city, at(daysAgo - 3));
      ev('status', 'Delivery update: Delivered.', at(daysAgo - 3));
      if (method === 'cod') ev('paid', 'Cash on delivery collected (marked paid on delivery).', at(daysAgo - 3));
    });
    update('stores', store.id, { next_order_number: 1001 + plan.length });
  });
  console.log('[seed] demo store created: Mitti & Co. (slug "demo") — merchant login demo@example.com / demo12345');
}

function ensureBootData({ forceDemo = false } = {}) {
  if (!one('SELECT 1 FROM plans LIMIT 1')) seedPlans();
  if (!one("SELECT 1 FROM users WHERE role = 'superadmin'")) {
    insert('users', { name: 'Platform Admin', email: config.superadminEmail, password_hash: bcrypt.hashSync(config.superadminPassword, 10), role: 'superadmin' });
    console.log(`[seed] super admin created: ${config.superadminEmail} (password from SUPERADMIN_PASSWORD — change it after first login)`);
  }
  if ((config.seedDemo || forceDemo) && !one('SELECT 1 FROM stores LIMIT 1')) seedDemo();
}

if (require.main === module) {
  ensureBootData({ forceDemo: true });
  console.log('[seed] done');
}

module.exports = { ensureBootData };
