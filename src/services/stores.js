const config = require('../config');
const { one, all, insert } = require('../db');
const { j, slugify, addDaysSql, parseDate } = require('../lib/helpers');
const { saveIntegration } = require('./integrations');

const RESERVED = new Set(['www', 'app', 'admin', 'api', 'stores', 'store', 'mail', 'static', 'assets', 'cdn', 'help', 'support', 'blog',
  'status', 'superadmin', 'ftp', 'smtp', 'webmail', 'ns1', 'ns2', 'dashboard', 'login', 'signup', 'billing', 'docs']);

const DEFAULT_THEME = {
  primary: '#0f766e',
  accent: '#f59e0b',
  hero_title: '',
  hero_subtitle: '',
  hero_cta: 'Shop now',
  hero_image: '',
  announcement: '',
  footer_about: '',
  whatsapp_button: 1,
  instagram: '',
  facebook: '',
  youtube: '',
};
const DEFAULT_SETTINGS = {
  tax_rate: 0,
  prices_include_tax: 1,
  low_stock_threshold: 5,
  timezone: config.timezone,
  whatsapp_number: '',
};

function hydrate(s) {
  if (!s) return null;
  s.address = j(s.address, {});
  s.theme = { ...DEFAULT_THEME, ...j(s.theme, {}) };
  s.settings = { ...DEFAULT_SETTINGS, ...j(s.settings, {}) };
  return s;
}

const getStore = (id) => hydrate(one('SELECT * FROM stores WHERE id = ?', id));
const getStoreBySlug = (slug) => hydrate(one('SELECT * FROM stores WHERE slug = ?', String(slug || '').toLowerCase()));
function getStoreByHost(host) {
  const d = one("SELECT store_id FROM domains WHERE hostname = ? AND status = 'active'", host);
  return d ? getStore(d.store_id) : null;
}

const portSuffix = () => (config.publicPort ? `:${config.publicPort}` : '');
const subdomainHost = (store) => `${store.slug}.${config.platformDomain}`;
const subdomainUrl = (store) => (config.storeUrlMode === 'path'
  ? `${config.appUrl}/s/${store.slug}`
  : `${config.protocol}//${subdomainHost(store)}${portSuffix()}`);
function primaryDomain(store) {
  return one("SELECT hostname FROM domains WHERE store_id = ? AND status = 'active' AND is_primary = 1", store.id);
}
// Public URL of a storefront (primary custom domain if connected, else free subdomain)
function storeUrl(store) {
  if (config.singleHost) return subdomainUrl(store);
  const d = primaryDomain(store);
  if (d) return config.isProd ? `https://${d.hostname}` : `${config.protocol}//${d.hostname}${portSuffix()}`;
  return subdomainUrl(store);
}

function uniqueStoreSlug(name) {
  let base = slugify(name, 40);
  if (RESERVED.has(base) || base.length < 3) base = `${base}-store`;
  let slug = base;
  let i = 2;
  while (one('SELECT 1 FROM stores WHERE slug = ?', slug)) slug = `${base}-${i++}`;
  return slug;
}

function defaultPages(store) {
  const contact = [store.email && `Email: ${store.email}`, store.phone && `Phone / WhatsApp: ${store.phone}`].filter(Boolean).join('\n') || 'Email: (add your support email)';
  return [
    { title: 'About us', slug: 'about-us', body: `## Welcome to ${store.name}\n\nWe are an Indian brand on a mission to bring you quality products at honest prices.\n\nEvery order is packed with care and shipped quickly to your doorstep.` },
    { title: 'Contact us', slug: 'contact-us', body: `We usually reply within one working day.\n\n${contact}\n\nBusiness hours: Monday to Saturday, 10 am – 7 pm IST.` },
    { title: 'Shipping policy', slug: 'shipping-policy', body: `## Processing time\n\nOrders are processed within 1–2 business days.\n\n## Delivery time\n\n- Metro cities: 2–5 business days\n- Rest of India: 4–8 business days\n\n## Tracking\n\nYou will receive tracking details on WhatsApp/SMS as soon as your order ships. You can also track it any time from the "Track order" page.` },
    { title: 'Refund & return policy', slug: 'refund-policy', body: `## Returns\n\nYou can request a return within 7 days of delivery for unused items in original packaging.\n\n## Refunds\n\nApproved refunds are processed to the original payment method within 5–7 business days. For Cash on Delivery orders, refunds are made by bank transfer/UPI.\n\n## Cancellations\n\nOrders can be cancelled before they are shipped.\n\n${contact}` },
    { title: 'Privacy policy', slug: 'privacy-policy', body: `We collect only the information needed to process your orders: your name, contact details and delivery address.\n\nWe never sell your data. Payment details are handled securely by our payment partners and are not stored by us.\n\nIf you opted in, we send order updates on WhatsApp. Reply STOP at any time to opt out.` },
    { title: 'Terms of service', slug: 'terms-of-service', body: `By using this website and placing an order you agree to these terms.\n\nPrices are in Indian Rupees (INR) and include applicable taxes unless stated otherwise.\n\nWe reserve the right to cancel orders in case of pricing errors or stock unavailability; any amount paid will be refunded in full.` },
  ];
}

function createStore({ ownerId, name, email, phone }) {
  const trialPlan = one("SELECT id FROM plans WHERE code = 'basic'") || one('SELECT id FROM plans ORDER BY price LIMIT 1');
  const id = insert('stores', {
    owner_id: ownerId,
    name,
    slug: uniqueStoreSlug(name),
    email,
    phone,
    plan_id: trialPlan ? trialPlan.id : null,
    plan_expires_at: addDaysSql(14), // 14-day trial of the Basic plan
    theme: { hero_title: name, hero_subtitle: 'Quality products, delivered to your doorstep.', footer_about: `${name} — shop online with fast delivery across India.` },
    settings: { whatsapp_number: phone || '' },
  });
  const store = getStore(id);
  for (const p of defaultPages(store)) insert('pages', { store_id: id, ...p });
  insert('shipping_rates', { store_id: id, name: 'Standard delivery', price: 4900, min_subtotal: 0, max_subtotal: 49899, delivery_days: '3–7 days', sort_order: 1 });
  insert('shipping_rates', { store_id: id, name: 'Free delivery', price: 0, min_subtotal: 49900, delivery_days: '3–7 days', sort_order: 2 });
  saveIntegration(id, 'payment', 'cod', { enabled: true, mode: 'live', settings: { fee: 0, max_order: 0 } });
  return store;
}

// Plan in force right now (paid plans fall back to Free once they expire)
function effectivePlan(store) {
  const plan = store.plan_id ? one('SELECT * FROM plans WHERE id = ?', store.plan_id) : null;
  const expired = !!(store.plan_expires_at && parseDate(store.plan_expires_at) < new Date());
  if (plan && (plan.price === 0 || !expired)) return { ...plan, expired: false };
  const free = one("SELECT * FROM plans WHERE code = 'free'") || { name: 'Free', code: 'free', price: 0, product_limit: 10 };
  return { ...free, expired: !!plan, lapsedPlan: plan };
}

const storesForUser = (userId) => all('SELECT id, name, slug FROM stores WHERE owner_id = ? ORDER BY id', userId);

module.exports = {
  RESERVED, DEFAULT_THEME, DEFAULT_SETTINGS, getStore, getStoreBySlug, getStoreByHost, storeUrl, subdomainUrl, subdomainHost,
  createStore, effectivePlan, storesForUser, uniqueStoreSlug,
};
