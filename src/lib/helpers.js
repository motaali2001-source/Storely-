const config = require('../config');

// ---------- Money (stored as integer paise) ----------
const fmtCache = new Map();
function money(paise, currency = 'INR') {
  const n = Number(paise || 0) / 100;
  const frac = Number.isInteger(n) ? 0 : 2;
  const key = `${currency}:${frac}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency', currency, minimumFractionDigits: frac, maximumFractionDigits: 2,
    });
    fmtCache.set(key, f);
  }
  return f.format(n);
}
// Whole rupees, for headline numbers (KPIs, charts)
const moneyR = (paise, currency = 'INR') => money(Math.round(Number(paise || 0) / 100) * 100, currency);
function toPaise(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
const toRupees = (p) => (p === null || p === undefined ? '' : (p / 100).toFixed(2).replace(/\.00$/, ''));
const int = (v, d = 0) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

// ---------- Strings ----------
function slugify(s, max = 60) {
  const out = String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');
  return out || 'item';
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Safe "rich text": merchant text is escaped first, then a tiny markdown subset is applied
// (## heading, **bold**, - bullet lists, paragraphs). Merchant HTML is never rendered raw.
function richText(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return String(text || '').replace(/\r/g, '').split(/\n{2,}/).map((block) => {
    const t = block.trim();
    if (!t) return '';
    if (/^#{1,3}\s/.test(t)) return `<h3>${inline(t.replace(/^#{1,3}\s+/, ''))}</h3>`;
    const lines = t.split('\n');
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
    return `<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('\n');
}
function j(s, fallback) {
  if (s === null || s === undefined || s === '') return fallback;
  if (typeof s === 'object') return s;
  try { return JSON.parse(s); } catch { return fallback; }
}
// JSON safe to embed inside <script>
const jsonScript = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// ---------- Dates (DB stores UTC 'YYYY-MM-DD HH:MM:SS') ----------
function parseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  const str = String(s);
  return new Date(/[TZ]/.test(str) ? str : `${str.replace(' ', 'T')}${str.length <= 10 ? 'T00:00:00' : ''}Z`);
}
function fmtDate(s, opts = {}, tz = config.timezone) {
  const d = parseDate(s);
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', ...opts });
}
const fmtDateTime = (s, tz) => fmtDate(s, { hour: 'numeric', minute: '2-digit', hour12: true }, tz);
function timeAgo(s) {
  const d = parseDate(s);
  if (!d) return '';
  const sec = Math.round((Date.now() - d.getTime()) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} hr ago`;
  if (sec < 7 * 86400) { const d = Math.floor(sec / 86400); return `${d} day${d === 1 ? '' : 's'} ago`; }
  return fmtDate(d);
}
const toSql = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const nowSql = () => toSql(new Date());
const addDaysSql = (days, from = new Date()) => toSql(new Date(from.getTime() + days * 86400000));
// Local calendar date (YYYY-MM-DD) in the given timezone
const localDay = (s, tz = config.timezone) => {
  const d = parseDate(s);
  return d ? d.toLocaleDateString('en-CA', { timeZone: tz }) : '';
};

// ---------- Phones (WhatsApp needs country code, no +) ----------
function normalizePhone(p, cc = '91') {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = cc + d;
  return d;
}
const phone10 = (p) => {
  const d = normalizePhone(p);
  return d.length === 12 && d.startsWith('91') ? d.slice(2) : d;
};
const prettyPhone = (p) => {
  const d = normalizePhone(p);
  return d.length === 12 && d.startsWith('91') ? `+91 ${d.slice(2, 7)} ${d.slice(7)}` : (d ? `+${d}` : '');
};

// ---------- Lists ----------
function paginate(total, page, per = 20) {
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(Math.max(1, int(page, 1)), pages);
  return { total, page: p, pages, per, offset: (p - 1) * per };
}
function qs(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
}

// ---------- Statuses ----------
const ORDER_STATUS = {
  pending_payment: { label: 'Payment pending', tone: 'warning' },
  placed: { label: 'New', tone: 'info' },
  confirmed: { label: 'Confirmed', tone: 'info' },
  packed: { label: 'Packed', tone: 'attention' },
  shipped: { label: 'Shipped', tone: 'attention' },
  out_for_delivery: { label: 'Out for delivery', tone: 'attention' },
  delivered: { label: 'Delivered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'critical' },
  returned: { label: 'Returned (RTO)', tone: 'critical' },
};
const ORDER_FLOW = ['pending_payment', 'placed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const PAYMENT_STATUS = {
  pending: { label: 'Unpaid', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  failed: { label: 'Failed', tone: 'critical' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  created: { label: 'Started', tone: 'neutral' },
};
const SHIPMENT_STATUS = {
  created: { label: 'Ready to ship', tone: 'neutral' },
  pickup_scheduled: { label: 'Pickup scheduled', tone: 'info' },
  picked_up: { label: 'Picked up', tone: 'info' },
  in_transit: { label: 'In transit', tone: 'attention' },
  out_for_delivery: { label: 'Out for delivery', tone: 'attention' },
  delivered: { label: 'Delivered', tone: 'success' },
  exception: { label: 'Delivery issue', tone: 'critical' },
  rto: { label: 'Returned to origin', tone: 'critical' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};
const WA_STATUS = {
  queued: { label: 'Queued', tone: 'neutral' },
  sent: { label: 'Sent', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'attention' },
  read: { label: 'Read', tone: 'success' },
  failed: { label: 'Failed', tone: 'critical' },
  received: { label: 'Received', tone: 'info' },
};
function badge(map, key) {
  const s = map[key] || { label: String(key || '—').replace(/_/g, ' '), tone: 'neutral' };
  return `<span class="badge badge-${s.tone}">${esc(s.label)}</span>`;
}

const INDIAN_STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand',
  'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];

function addressLines(a = {}) {
  return [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(', ') + (a.pincode ? ` – ${a.pincode}` : ''), a.country || 'India']
    .filter((x) => x && String(x).trim());
}

module.exports = {
  money, moneyR, toPaise, toRupees, int, slugify, esc, richText, j, jsonScript,
  parseDate, fmtDate, fmtDateTime, timeAgo, nowSql, addDaysSql, toSql, localDay,
  normalizePhone, phone10, prettyPhone, paginate, qs,
  ORDER_STATUS, ORDER_FLOW, PAYMENT_STATUS, SHIPMENT_STATUS, WA_STATUS, badge, INDIAN_STATES, addressLines,
};
