// Order lifecycle: cart pricing -> order creation -> payment -> fulfilment -> delivery.
const { one, all, run, insert, update, tx } = require('../db');
const { randomToken } = require('../lib/crypto');
const { nowSql, normalizePhone, money, ORDER_STATUS, ORDER_FLOW } = require('../lib/helpers');
const { getIntegration } = require('./integrations');
const { getStore } = require('./stores');

// WhatsApp is loaded lazily (it imports this module's helpers indirectly)
const notify = (store, event, order) => {
  require('./whatsapp').notify(store, event, order).catch((e) => console.error('[whatsapp notify]', e.message));
};

const addEvent = (orderId, type, message) => insert('order_events', { order_id: orderId, type, message });

// items: [{ v: variantId, q: qty }] -> priced lines (inactive/deleted products are dropped)
function cartLines(storeId, items) {
  const ids = [...new Set((items || []).map((i) => Number(i.v)).filter(Boolean))];
  if (!ids.length) return [];
  const rows = all(`SELECT v.*, p.title AS product_title, p.slug AS product_slug, p.status AS product_status,
      (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position, id LIMIT 1) AS image_url
    FROM variants v JOIN products p ON p.id = v.product_id
    WHERE v.store_id = ? AND v.id IN (${ids.map(() => '?').join(',')})`, storeId, ...ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return items.map((i) => {
    const v = byId.get(Number(i.v));
    if (!v || v.product_status !== 'active') return null;
    const qty = Math.max(1, Math.min(99, parseInt(i.q, 10) || 1));
    return {
      variantId: v.id, productId: v.product_id, title: v.product_title, variantTitle: v.title === 'Default' ? '' : v.title,
      slug: v.product_slug, sku: v.sku, image: v.image_url, price: v.price, compareAt: v.compare_at_price, qty,
      total: v.price * qty, weight: v.weight_grams, stock: v.inventory_qty,
      available: !v.track_inventory || !!v.allow_backorder || v.inventory_qty >= qty,
    };
  }).filter(Boolean);
}

function findDiscount(storeId, code, subtotal) {
  const d = one('SELECT * FROM discounts WHERE store_id = ? AND code = ? AND active = 1', storeId, String(code).trim());
  if (!d) return { error: 'This discount code is not valid.' };
  const now = nowSql();
  if (d.starts_at && d.starts_at > now) return { error: 'This discount code is not active yet.' };
  if (d.ends_at && d.ends_at < now) return { error: 'This discount code has expired.' };
  if (d.usage_limit && d.used_count >= d.usage_limit) return { error: 'This discount code has been fully used.' };
  if (subtotal < d.min_subtotal) return { error: `Add items worth ${money(d.min_subtotal)} or more to use this code.` };
  return { discount: d };
}

// Server-side source of truth for every amount shown at checkout
function priceCart(store, lines, { discountCode, shippingRateId, paymentMethod } = {}) {
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const r = { subtotal, discount: 0, discountCode: null, discountError: null, freeShipping: false, shipping: 0, shippingRate: null, rates: [], codFee: 0, tax: 0, total: 0 };
  if (discountCode && String(discountCode).trim()) {
    const { discount, error } = findDiscount(store.id, discountCode, subtotal);
    if (error) r.discountError = error;
    else {
      r.discountCode = discount.code;
      if (discount.type === 'percent') r.discount = Math.floor((subtotal * Math.min(100, discount.value)) / 100);
      else if (discount.type === 'fixed') r.discount = Math.min(discount.value, subtotal);
      else r.freeShipping = true;
    }
  }
  const net = subtotal - r.discount;
  r.rates = all(`SELECT * FROM shipping_rates WHERE store_id = ? AND active = 1 AND min_subtotal <= ?
    AND (max_subtotal IS NULL OR max_subtotal >= ?) ORDER BY price, sort_order`, store.id, net, net);
  if (r.rates.length) {
    r.shippingRate = r.rates.find((x) => x.id === Number(shippingRateId)) || r.rates[0];
    r.shipping = r.freeShipping ? 0 : r.shippingRate.price;
  }
  if (paymentMethod === 'cod') {
    const cod = getIntegration(store.id, 'payment', 'cod');
    r.codFee = cod ? Number(cod.settings.fee || 0) : 0;
  }
  const rate = Number(store.settings.tax_rate || 0);
  const inclusive = Number(store.settings.prices_include_tax) === 1;
  if (rate > 0) r.tax = inclusive ? Math.round(net - net / (1 + rate / 100)) : Math.round((net * rate) / 100);
  r.total = net + r.shipping + r.codFee + (inclusive ? 0 : r.tax);
  return r;
}

function upsertCustomer(storeId, { name, email, phone, address, whatsappOptIn }) {
  const ph = normalizePhone(phone);
  const c = (ph && one('SELECT * FROM customers WHERE store_id = ? AND phone = ?', storeId, ph))
    || (email && one('SELECT * FROM customers WHERE store_id = ? AND email = ? COLLATE NOCASE', storeId, email));
  const data = { name, email, phone: ph, address, whatsapp_opt_in: whatsappOptIn ? 1 : 0 };
  if (c) {
    update('customers', c.id, { ...data, name: name || c.name, email: email || c.email });
    return c.id;
  }
  return insert('customers', { store_id: storeId, ...data });
}

function commitInventory(order) {
  if (order.inventory_committed) return;
  for (const it of all('SELECT variant_id, quantity FROM order_items WHERE order_id = ?', order.id)) {
    if (it.variant_id) run('UPDATE variants SET inventory_qty = inventory_qty - ? WHERE id = ? AND track_inventory = 1', it.quantity, it.variant_id);
  }
  run('UPDATE orders SET inventory_committed = 1 WHERE id = ?', order.id);
}
function restockInventory(order) {
  if (!order.inventory_committed) return;
  for (const it of all('SELECT variant_id, quantity FROM order_items WHERE order_id = ?', order.id)) {
    if (it.variant_id) run('UPDATE variants SET inventory_qty = inventory_qty + ? WHERE id = ? AND track_inventory = 1', it.quantity, it.variant_id);
  }
  run('UPDATE orders SET inventory_committed = 0 WHERE id = ?', order.id);
}

const getOrderRow = (id) => one('SELECT * FROM orders WHERE id = ?', id);

function createOrder(store, { lines, pricing, customer, address, paymentMethod, paymentLabel, note, whatsappOptIn, offline }) {
  const order = tx(() => {
    const customerId = upsertCustomer(store.id, { ...customer, address, whatsappOptIn });
    const { n } = one('UPDATE stores SET next_order_number = next_order_number + 1 WHERE id = ? RETURNING next_order_number - 1 AS n', store.id);
    const id = insert('orders', {
      store_id: store.id, number: n, token: randomToken(16), customer_id: customerId,
      customer_name: customer.name, email: customer.email, phone: normalizePhone(customer.phone), shipping_address: address,
      currency: store.currency, subtotal: pricing.subtotal, discount_total: pricing.discount, shipping_total: pricing.shipping,
      cod_fee: pricing.codFee, tax_total: pricing.tax, total: pricing.total, discount_code: pricing.discountCode,
      shipping_method: pricing.shippingRate ? pricing.shippingRate.name : 'Standard', payment_method: paymentMethod,
      whatsapp_opt_in: whatsappOptIn ? 1 : 0, note: note || null,
    });
    for (const l of lines) {
      insert('order_items', {
        order_id: id, product_id: l.productId, variant_id: l.variantId, title: l.title, variant_title: l.variantTitle || null,
        sku: l.sku, image_url: l.image, price: l.price, quantity: l.qty, total: l.total, weight_grams: l.weight || 0,
      });
    }
    if (pricing.discountCode) run('UPDATE discounts SET used_count = used_count + 1 WHERE store_id = ? AND code = ?', store.id, pricing.discountCode);
    addEvent(id, 'created', `Order created on the online store. Payment method: ${paymentLabel || paymentMethod}.`);
    return getOrderRow(id);
  });
  if (offline) placeOrder(store, order, `Order placed with ${paymentLabel}. Payment to be collected.`);
  return getOrderRow(order.id);
}

// pending_payment -> placed: reserves stock and sends confirmations
function placeOrder(store, order, message) {
  const fresh = getOrderRow(order.id);
  if (fresh.status !== 'pending_payment') return fresh;
  tx(() => {
    commitInventory(fresh);
    update('orders', fresh.id, { status: 'placed', updated_at: nowSql() });
    addEvent(fresh.id, 'placed', message || 'Order placed.');
  });
  const placed = getOrderRow(fresh.id);
  notify(store, 'order_placed', placed);
  notify(store, 'merchant_new_order', placed);
  return placed;
}

// Idempotent: safe to call from both the browser callback and the gateway webhook
function markPaid(orderId, { gateway, paymentId, gatewayOrderId, amount, raw, note } = {}) {
  const order = getOrderRow(orderId);
  if (!order || order.payment_status === 'paid') return order;
  tx(() => {
    const p = gatewayOrderId ? one('SELECT id FROM payments WHERE order_id = ? AND gateway_order_id = ?', orderId, gatewayOrderId) : null;
    const rawStr = raw ? JSON.stringify(raw).slice(0, 8000) : null;
    if (p) update('payments', p.id, { status: 'paid', gateway_payment_id: paymentId || null, raw: rawStr, error: null, updated_at: nowSql() });
    else insert('payments', { store_id: order.store_id, order_id: orderId, gateway: gateway || order.payment_method, amount: amount || order.total, currency: order.currency, status: 'paid', gateway_order_id: gatewayOrderId || null, gateway_payment_id: paymentId || null, raw: rawStr });
    update('orders', orderId, { payment_status: 'paid', paid_at: nowSql(), updated_at: nowSql() });
    addEvent(orderId, 'paid', note || `Payment of ${money(amount || order.total, order.currency)} received via ${gateway || order.payment_method}${paymentId ? ` (ref ${paymentId})` : ''}.`);
  });
  if (order.status === 'pending_payment') placeOrder(getStore(order.store_id), order, 'Order confirmed after successful online payment.');
  return getOrderRow(orderId);
}

function markPaymentFailed(orderId, gatewayOrderId, error) {
  if (gatewayOrderId) run("UPDATE payments SET status = 'failed', error = ?, updated_at = ? WHERE order_id = ? AND gateway_order_id = ? AND status != 'paid'", String(error || 'Payment failed').slice(0, 500), nowSql(), orderId, gatewayOrderId);
  addEvent(orderId, 'payment_failed', `Payment attempt failed: ${error || 'unknown reason'}.`);
}

const NOTIFY_ON = { shipped: 'order_shipped', out_for_delivery: 'out_for_delivery', delivered: 'order_delivered', cancelled: 'order_cancelled' };

function setStatus(store, order, status, { note, silent } = {}) {
  order = getOrderRow(order.id);
  if (!ORDER_STATUS[status]) throw new Error('Unknown order status');
  if (order.status === status) return order;
  if (order.status === 'cancelled') throw new Error('Cancelled orders cannot be changed.');
  const patch = { status, updated_at: nowSql() };
  if (status === 'delivered') patch.delivered_at = nowSql();
  if (status === 'cancelled') patch.cancelled_at = nowSql();
  tx(() => {
    if (status === 'cancelled' || status === 'returned') restockInventory(order);
    else if (order.status === 'pending_payment') commitInventory(order);
    update('orders', order.id, patch);
    addEvent(order.id, 'status', note || `Marked as ${ORDER_STATUS[status].label}.`);
  });
  if (status === 'delivered' && order.payment_method === 'cod' && order.payment_status !== 'paid') {
    markPaid(order.id, { gateway: 'cod', note: 'Cash on delivery collected (marked paid on delivery).' });
  }
  const fresh = getOrderRow(order.id);
  if (!silent && NOTIFY_ON[status]) notify(store, NOTIFY_ON[status], fresh);
  return fresh;
}

// Move forward only (shipment updates never move an order backwards)
function advanceStatus(store, order, status, note) {
  const cur = ORDER_FLOW.indexOf(order.status);
  const next = ORDER_FLOW.indexOf(status);
  if (status === 'returned' && ['shipped', 'out_for_delivery', 'packed', 'confirmed', 'placed'].includes(order.status)) return setStatus(store, order, status, { note });
  if (next > cur && cur >= 1) return setStatus(store, order, status, { note });
  return order;
}

function getOrderFull(storeId, id) {
  const order = one('SELECT * FROM orders WHERE id = ? AND store_id = ?', id, storeId);
  if (!order) return null;
  order.shipping_address = JSON.parse(order.shipping_address || '{}');
  order.items = all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', id);
  order.events = all('SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC', id);
  order.payments = all('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC', id);
  order.shipments = all('SELECT * FROM shipments WHERE order_id = ? ORDER BY id DESC', id).map((s) => ({
    ...s, events: all('SELECT * FROM shipment_events WHERE shipment_id = ? ORDER BY occurred_at DESC, id DESC', s.id),
  }));
  order.messages = all('SELECT * FROM whatsapp_messages WHERE order_id = ? ORDER BY id DESC LIMIT 20', id);
  return order;
}

module.exports = {
  addEvent, cartLines, priceCart, createOrder, placeOrder, markPaid, markPaymentFailed, setStatus, advanceStatus,
  getOrderFull, getOrderRow, commitInventory, restockInventory,
};
