const cookieSession = require('cookie-session');
const config = require('../config');
const { one } = require('../db');
const { randomToken, safeEqual } = require('./crypto');
const { getStore, storesForUser } = require('../services/stores');

const session = cookieSession({
  name: 'sid',
  keys: [config.appSecret],
  httpOnly: true,
  sameSite: 'lax',
  secure: config.protocol === 'https:',
  maxAge: 30 * 24 * 3600 * 1000,
});

const httpError = (status, message) => Object.assign(new Error(message), { status });

// Paths that receive cross-site POSTs from payment gateways (verified by signature instead)
const CSRF_EXEMPT = [/\/pay\/[a-f0-9]+\/callback\//];

function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = randomToken(16);
  res.locals.csrf = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (CSRF_EXEMPT.some((re) => re.test(req.path))) return next();
  const sent = (req.body && req.body._csrf) || req.query._csrf || req.get('x-csrf-token');
  if (safeEqual(sent, req.session.csrf)) return next();
  return next(httpError(403, 'Your session expired or the form was out of date. Please go back, refresh the page and try again.'));
}

function flash(req, res, next) {
  req.flash = (type, msg) => {
    req.session.flash = [...(req.session.flash || []), { type, msg }];
  };
  res.locals.flashes = req.session.flash || [];
  if (req.session.flash) req.session.flash = null;
  next();
}

// res.view(view, locals) renders the view inside res.locals.layout
function views(req, res, next) {
  res.view = (view, locals = {}) => {
    const layout = locals.layout !== undefined ? locals.layout : res.locals.layout;
    res.render(view, locals, (err, body) => {
      if (err) return next(err);
      if (!layout) return res.send(body);
      res.render(layout, { ...locals, body }, (err2, html) => (err2 ? next(err2) : res.send(html)));
    });
  };
  next();
}

function rateLimit({ windowMs = 15 * 60 * 1000, max = 20 } = {}) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req, res, next) => {
    if (req.method !== 'POST') return next();
    const key = `${req.ip}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) {
      h = { n: 0, reset: now + windowMs };
      hits.set(key, h);
    }
    if (++h.n > max) return next(httpError(429, 'Too many attempts. Please wait a few minutes and try again.'));
    next();
  };
}

function loadUser(req, res, next) {
  const uid = req.session && req.session.userId;
  if (uid) {
    const u = one('SELECT id, name, email, phone, role, status FROM users WHERE id = ?', uid);
    if (u && u.status === 'active') req.user = u;
    else req.session.userId = null;
  }
  res.locals.user = req.user || null;
  next();
}

// Merchant admin: user must be logged in; resolves the store being managed
function requireMerchant(req, res, next) {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  const isSuper = req.user.role === 'superadmin';
  const myStores = storesForUser(req.user.id);
  let store = null;
  if (req.session.storeId) {
    const s = getStore(req.session.storeId);
    if (s && (isSuper || s.owner_id === req.user.id)) store = s;
  }
  if (!store && myStores.length) store = getStore(myStores[0].id);
  if (!store) {
    if (isSuper) return res.redirect('/superadmin');
    if (req.path !== '/stores/new') return res.redirect('/admin/stores/new');
  }
  req.store = store;
  req.session.storeId = store ? store.id : null;
  res.locals.store = store;
  res.locals.myStores = myStores;
  res.locals.impersonating = !!(isSuper && store && store.owner_id !== req.user.id);
  next();
}

function requireSuperadmin(req, res, next) {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  if (req.user.role !== 'superadmin') return next(httpError(404, 'Page not found'));
  next();
}

module.exports = { session, csrf, flash, views, rateLimit, loadUser, requireMerchant, requireSuperadmin, httpError };
