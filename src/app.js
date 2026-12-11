const path = require('path');
const express = require('express');
const config = require('./config');
require('./db');
const mw = require('./lib/middleware');
const helpers = require('./lib/helpers');
const { icon } = require('./lib/icons');
const { getStoreBySlug, getStoreByHost } = require('./services/stores');
const { tlsAllowed } = require('./services/domains');

const app = express();
app.engine('ejs', require('ejs').__express);
app.set('view engine', 'ejs');
app.set('views', path.join(config.root, 'views'));
app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');
Object.assign(app.locals, helpers, {
  icon,
  platformName: config.platformName,
  platformDomain: config.platformDomain,
  appUrl: config.appUrl,
  supportEmail: config.supportEmail,
  storeUrlMode: config.storeUrlMode,
  singleHost: config.singleHost,
  demoMode: config.demoMode,
  // Short address of a store for display, e.g. demo.yourbrand.com or yourbrand.vercel.app/s/demo
  storeAddress: (slug) => (config.storeUrlMode === 'path'
    ? `${config.appUrl.replace(/^https?:\/\//, '')}/s/${slug}`
    : `${slug}.${config.platformDomain}`),
});

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});

// Infra endpoints (reachable on any host, e.g. from Caddy inside Docker)
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/internal/tls-ask', (req, res) => res.sendStatus(tlsAllowed(req.query.domain) ? 200 : 404));

app.use('/public', express.static(path.join(config.root, 'public'), { maxAge: config.isProd ? '7d' : 0 }));
app.use('/uploads', express.static(config.uploadDir, { maxAge: '30d' }));

// ---- Multi-tenant routing: platform host vs. store subdomain vs. custom domain ----
app.use((req, res, next) => {
  const host = String(req.hostname || '').toLowerCase();
  req.isPlatform = config.singleHost || config.platformHosts.has(host);
  if (req.isPlatform) return next();
  const store = host.endsWith(`.${config.platformDomain}`)
    ? getStoreBySlug(host.slice(0, -(config.platformDomain.length + 1)))
    : getStoreByHost(host);
  if (!store) return res.status(404).render('errors/no-store', { host });
  req.store = store;
  req.storeBase = '';
  next();
});

// Gateway / WhatsApp / courier webhooks need the raw body for signature checks
app.use('/webhooks', express.raw({ type: () => true, limit: '2mb' }), require('./routes/webhooks'));

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use(mw.session, mw.csrf, mw.flash, mw.views);

const storefront = require('./routes/storefront');
// Store hosts never fall through to platform pages
const storeOnly = (next) => (err) => next(err || mw.httpError(404, 'Page not found'));
app.use((req, res, next) => (req.isPlatform ? next() : storefront(req, res, storeOnly(next))));

// ---- Platform host ----
app.use(mw.loadUser);
// Preview any store without DNS: /s/<slug>/...
app.use('/s/:slug', (req, res, next) => {
  const store = getStoreBySlug(req.params.slug);
  if (!store) return next();
  req.store = store;
  req.storeBase = `/s/${store.slug}`;
  storefront(req, res, storeOnly(next));
});
app.use('/', require('./routes/platform'));
app.use('/admin', require('./routes/admin'));
app.use('/superadmin', require('./routes/superadmin'));

app.use((req, res, next) => next(mw.httpError(404, 'Page not found')));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  let status = err.status || err.statusCode || 500;
  if (err.code === 'LIMIT_FILE_SIZE') status = 413;
  if (status >= 500) console.error(err);
  const message = status >= 500 && config.isProd ? 'Something went wrong on our side. Please try again.'
    : err.code === 'LIMIT_FILE_SIZE' ? `Image is too large (max ${config.maxUploadMb} MB).` : err.message;
  if (req.xhr || (req.get('accept') || '').startsWith('application/json')) return res.status(status).json({ error: message });
  // Validation errors on admin forms: show the message on the page the form came from
  const ref = req.get('Referrer');
  if ([402, 413, 422].includes(status) && req.method === 'POST' && req.flash && ref && !req.path.includes('/checkout')) {
    req.flash('error', message);
    return res.redirect(ref);
  }
  res.status(status).render('errors/error', { status, message, back: req.get('Referrer') || '/' });
});

module.exports = app;
