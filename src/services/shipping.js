// Delivery management: manual couriers + Shiprocket (aggregator for Delhivery, Blue Dart,
// Xpressbees, Ekart, DTDC and more). Tracking updates move the order status forward
// and trigger customer WhatsApp updates.
const { one, all, insert, update } = require('../db');
const { nowSql, toSql, phone10, SHIPMENT_STATUS } = require('../lib/helpers');
const { getIntegration } = require('./integrations');
const orders = require('./orders');

const SHIP_TO_ORDER = { picked_up: 'shipped', in_transit: 'shipped', out_for_delivery: 'out_for_delivery', delivered: 'delivered', rto: 'returned' };

// Courier status text -> our status (order of checks matters)
function mapCourierStatus(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return null;
  if (/\brto\b|return(ed)? to origin|returned to seller/.test(s)) return 'rto';
  if (/out for delivery|\bofd\b/.test(s)) return 'out_for_delivery';
  if (/undelivered|not delivered|delivery failed|exception|lost|damaged|\bndr\b|misrouted/.test(s)) return 'exception';
  if (/delivered/.test(s)) return 'delivered';
  if (/cancel/.test(s)) return 'cancelled';
  if (/picked up|pickup done|pickup complete|\bpicked\b/.test(s)) return 'picked_up';
  if (/pickup|manifest|awb assigned|label generated|ready to ship|booked/.test(s)) return 'pickup_scheduled';
  if (/transit|shipped|dispatch|reached|arrived|\bhub\b|departed|connected|forwarded|bagged/.test(s)) return 'in_transit';
  return null;
}

const getShipment = (id) => one('SELECT * FROM shipments WHERE id = ?', id);
const istToSql = (s) => {
  const d = new Date(`${String(s).trim().replace(' ', 'T')}+05:30`);
  return Number.isNaN(d.getTime()) ? nowSql() : toSql(d);
};

function addShipmentEvent(shipmentId, status, { location, message, occurredAt } = {}) {
  insert('shipment_events', {
    shipment_id: shipmentId, status, location: location || null,
    message: message || (SHIPMENT_STATUS[status] || {}).label || status, occurred_at: occurredAt || nowSql(),
  });
}

function applyShipmentStatus(store, shipment, status, { location, message, occurredAt, recordEvent = true } = {}) {
  if (!SHIPMENT_STATUS[status]) return shipment;
  if (recordEvent) addShipmentEvent(shipment.id, status, { location, message, occurredAt });
  if (shipment.status !== status) update('shipments', shipment.id, { status, updated_at: nowSql() });
  const target = SHIP_TO_ORDER[status];
  if (target) {
    const order = orders.getOrderRow(shipment.order_id);
    if (order) orders.advanceStatus(store, order, target, `Delivery update: ${SHIPMENT_STATUS[status].label}${location ? ` (${location})` : ''}.`);
  }
  return getShipment(shipment.id);
}

function createManualShipment(store, order, { courier, awb, trackingUrl }) {
  if (!courier || !awb) throw new Error('Courier name and tracking number (AWB) are required.');
  const id = insert('shipments', {
    store_id: store.id, order_id: order.id, provider: 'manual', courier: courier.trim(), awb: awb.trim(),
    tracking_url: (trackingUrl || '').trim() || null, status: 'created',
  });
  orders.addEvent(order.id, 'shipment', `Shipment created with ${courier} (AWB ${awb}).`);
  return applyShipmentStatus(store, getShipment(id), 'picked_up', { message: `Handed over to ${courier}.` });
}

// ---------------- Shiprocket ----------------
const SR = 'https://apiv2.shiprocket.in/v1/external';
const tokens = new Map();

async function srToken(integ, force = false) {
  const cached = tokens.get(integ.store_id);
  if (!force && cached && cached.exp > Date.now()) return cached.token;
  const { email, password } = integ.creds;
  if (!email || !password) throw new Error('Shiprocket API user email/password are not set.');
  const r = await fetch(`${SR}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.token) throw new Error(data.message || `Shiprocket login failed (HTTP ${r.status})`);
  tokens.set(integ.store_id, { token: data.token, exp: Date.now() + 8 * 86400000 }); // tokens last 10 days
  return data.token;
}

const srError = (d) => d && (d.message || (d.errors && Object.values(d.errors).flat().join(', ')));

async function sr(integ, path, { method = 'GET', body } = {}) {
  const call = async (token) => fetch(`${SR}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  let r = await call(await srToken(integ));
  if (r.status === 401) r = await call(await srToken(integ, true));
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(srError(data) || `Shiprocket error (HTTP ${r.status})`);
  return data;
}

function shiprocketFor(store) {
  const integ = getIntegration(store.id, 'shipping', 'shiprocket');
  if (!integ || !integ.enabled) throw new Error('Shiprocket is not connected. Set it up in Delivery → Courier partners.');
  return integ;
}

async function testShiprocket(integ) {
  await srToken(integ, true);
  return true;
}

async function pushToShiprocket(store, order, dims = {}) {
  const integ = shiprocketFor(store);
  const a = order.shipping_address || {};
  const [first, ...rest] = String(order.customer_name || 'Customer').trim().split(/\s+/);
  const grams = order.items.reduce((s, i) => s + (i.weight_grams || 0) * i.quantity, 0);
  const weightKg = Number(dims.weight) || (grams ? grams / 1000 : Number(integ.settings.default_weight || 0.5));
  const previous = one("SELECT COUNT(*) AS n FROM shipments WHERE order_id = ? AND provider = 'shiprocket'", order.id).n;
  const created = new Date(`${order.created_at.replace(' ', 'T')}Z`).toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 16);
  const payload = {
    order_id: `${store.slug}-${order.number}${previous ? `-${previous + 1}` : ''}`,
    order_date: created,
    pickup_location: integ.settings.pickup_location || 'Primary',
    billing_customer_name: first,
    billing_last_name: rest.join(' ') || '.',
    billing_address: a.line1 || '',
    billing_address_2: a.line2 || '',
    billing_city: a.city || '',
    billing_pincode: a.pincode || '',
    billing_state: a.state || '',
    billing_country: 'India',
    billing_email: order.email || store.email || '',
    billing_phone: phone10(order.phone),
    shipping_is_billing: true,
    order_items: order.items.map((i) => ({
      name: `${i.title}${i.variant_title ? ` - ${i.variant_title}` : ''}`, sku: i.sku || `V${i.variant_id || i.id}`,
      units: i.quantity, selling_price: Number((i.price / 100).toFixed(2)), discount: 0, tax: 0,
    })),
    payment_method: order.payment_method === 'cod' && order.payment_status !== 'paid' ? 'COD' : 'Prepaid',
    shipping_charges: order.shipping_total / 100,
    transaction_charges: order.cod_fee / 100,
    total_discount: order.discount_total / 100,
    sub_total: order.subtotal / 100,
    length: Number(dims.length || integ.settings.length || 10),
    breadth: Number(dims.breadth || integ.settings.breadth || 10),
    height: Number(dims.height || integ.settings.height || 5),
    weight: Math.max(0.05, Number(weightKg.toFixed(3))),
  };
  const data = await sr(integ, '/orders/create/adhoc', { method: 'POST', body: payload });
  if (!data.shipment_id) throw new Error(srError(data) || 'Shiprocket did not return a shipment ID.');
  const id = insert('shipments', {
    store_id: store.id, order_id: order.id, provider: 'shiprocket', status: 'created',
    provider_order_id: String(data.order_id), provider_shipment_id: String(data.shipment_id),
    courier: data.courier_name || null, awb: data.awb_code || null,
  });
  addShipmentEvent(id, 'created', { message: `Order pushed to Shiprocket (shipment ${data.shipment_id}).` });
  orders.addEvent(order.id, 'shipment', `Shipment created on Shiprocket (#${data.shipment_id}).`);
  orders.advanceStatus(store, orders.getOrderRow(order.id), 'packed', 'Pushed to Shiprocket — ready to ship.');
  return getShipment(id);
}

async function assignAwb(store, shipment, courierId) {
  const integ = shiprocketFor(store);
  const sid = Number(shipment.provider_shipment_id);
  const data = await sr(integ, '/courier/assign/awb', { method: 'POST', body: { shipment_id: sid, ...(courierId ? { courier_id: Number(courierId) } : {}) } });
  const d = (data.response && data.response.data) || {};
  if (!d.awb_code) throw new Error(d.awb_assign_error || srError(data) || 'Could not assign an AWB. Check your Shiprocket wallet balance and pickup address.');
  update('shipments', shipment.id, { awb: d.awb_code, courier: d.courier_name || shipment.courier, updated_at: nowSql() });
  let pickup = '';
  try {
    const p = await sr(integ, '/courier/generate/pickup', { method: 'POST', body: { shipment_id: [sid] } });
    if (p.response && p.response.pickup_scheduled_date) pickup = ` Pickup scheduled for ${p.response.pickup_scheduled_date}.`;
  } catch (e) {
    pickup = ` Pickup not scheduled yet (${e.message}).`;
  }
  orders.addEvent(shipment.order_id, 'shipment', `AWB ${d.awb_code} assigned with ${d.courier_name}.${pickup}`);
  return applyShipmentStatus(store, getShipment(shipment.id), 'pickup_scheduled', { message: `AWB ${d.awb_code} assigned (${d.courier_name}).${pickup}` });
}

async function fetchLabel(store, shipment) {
  const integ = shiprocketFor(store);
  const data = await sr(integ, '/courier/generate/label', { method: 'POST', body: { shipment_id: [Number(shipment.provider_shipment_id)] } });
  if (!data.label_url) throw new Error(srError(data) || 'Label is not ready yet — assign an AWB first.');
  update('shipments', shipment.id, { label_url: data.label_url, updated_at: nowSql() });
  return data.label_url;
}

function recordScans(shipment, scans) {
  const known = new Set(all("SELECT occurred_at || '|' || COALESCE(message, '') AS k FROM shipment_events WHERE shipment_id = ?", shipment.id).map((r) => r.k));
  let added = 0;
  for (const a of [...scans].reverse()) { // oldest first
    const message = a.activity || a['sr-status-label'] || a.status;
    const occurred = istToSql(a.date);
    if (!message || known.has(`${occurred}|${message}`)) continue;
    addShipmentEvent(shipment.id, mapCourierStatus(a['sr-status-label'] || a.activity) || 'in_transit', { location: a.location, message, occurredAt: occurred });
    added++;
  }
  return added;
}

async function syncTracking(store, shipment) {
  if (shipment.provider !== 'shiprocket' || !shipment.awb) return shipment;
  const integ = shiprocketFor(store);
  const data = await sr(integ, `/courier/track/awb/${encodeURIComponent(shipment.awb)}`);
  const td = data.tracking_data || (data[shipment.awb] && data[shipment.awb].tracking_data) || {};
  const acts = td.shipment_track_activities || [];
  recordScans(shipment, acts);
  const current = (td.shipment_track && td.shipment_track[0] && td.shipment_track[0].current_status) || (acts[0] && (acts[0]['sr-status-label'] || acts[0].activity));
  update('shipments', shipment.id, { last_synced_at: nowSql(), tracking_url: td.track_url || shipment.tracking_url, eta: td.etd || shipment.eta });
  const status = mapCourierStatus(current);
  const fresh = getShipment(shipment.id);
  if (status && status !== fresh.status) return applyShipmentStatus(store, fresh, status, { recordEvent: false });
  return fresh;
}

// Shiprocket tracking webhook payload (also works for similar aggregators)
function handleCourierWebhook(store, body) {
  const awb = String(body.awb || body.awb_code || '').trim();
  if (!awb) return false;
  const shipment = one('SELECT * FROM shipments WHERE store_id = ? AND awb = ?', store.id, awb);
  if (!shipment) return false;
  const scans = Array.isArray(body.scans) ? body.scans : [];
  const added = recordScans(shipment, scans);
  update('shipments', shipment.id, { last_synced_at: nowSql(), eta: body.etd || shipment.eta });
  const status = mapCourierStatus(body.current_status || body.shipment_status);
  if (status && status !== shipment.status) applyShipmentStatus(store, getShipment(shipment.id), status, { recordEvent: !added, message: body.current_status });
  return true;
}

module.exports = {
  mapCourierStatus, applyShipmentStatus, addShipmentEvent, createManualShipment, getShipment,
  testShiprocket, pushToShiprocket, assignAwb, fetchLabel, syncTracking, handleCourierWebhook,
};
