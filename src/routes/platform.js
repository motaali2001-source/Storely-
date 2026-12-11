// Marketing site + merchant sign up / login / password reset (platform host only).
const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { one, all, insert, update, run } = require('../db');
const { randomToken } = require('../lib/crypto');
const { nowSql, addDaysSql, normalizePhone } = require('../lib/helpers');
const { rateLimit } = require('../lib/middleware');
const { createStore, storeUrl } = require('../services/stores');
const { sendMail } = require('../services/misc');

const router = express.Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 15 });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

router.use((req, res, next) => {
  res.locals.layout = 'layouts/platform';
  next();
});

const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : null);

router.get('/', (req, res) => {
  const plans = all('SELECT * FROM plans WHERE active = 1 ORDER BY sort_order, price').map((p) => ({ ...p, features: JSON.parse(p.features || '[]') }));
  res.view('platform/home', { title: `${config.platformName} — Start your online store`, plans });
});

router.get('/signup', (req, res) => res.view('platform/signup', { title: 'Create your store', values: {}, errors: {} }));

router.post('/signup', limiter, (req, res) => {
  const v = {
    name: String(req.body.name || '').trim(),
    email: String(req.body.email || '').trim().toLowerCase(),
    phone: String(req.body.phone || '').trim(),
    store_name: String(req.body.store_name || '').trim(),
    password: String(req.body.password || ''),
  };
  const errors = {};
  if (v.name.length < 2) errors.name = 'Enter your name';
  if (!EMAIL_RE.test(v.email)) errors.email = 'Enter a valid email';
  else if (one('SELECT 1 FROM users WHERE email = ?', v.email)) errors.email = 'An account with this email already exists — log in instead';
  if (normalizePhone(v.phone).length < 11) errors.phone = 'Enter a valid mobile number';
  if (v.store_name.length < 2) errors.store_name = 'Enter your store name';
  if (v.password.length < 8) errors.password = 'Use at least 8 characters';
  if (Object.keys(errors).length) return res.status(422).view('platform/signup', { title: 'Create your store', values: v, errors });
  const userId = insert('users', { name: v.name, email: v.email, phone: normalizePhone(v.phone), password_hash: bcrypt.hashSync(v.password, 10) });
  const store = createStore({ ownerId: userId, name: v.store_name, email: v.email, phone: normalizePhone(v.phone) });
  req.session.userId = userId;
  req.session.storeId = store.id;
  req.flash('success', `Welcome! Your store is live at ${storeUrl(store).replace(/^https?:\/\//, '')}. Follow the setup guide to start selling.`);
  res.redirect('/admin');
});

router.get('/login', (req, res) => {
  if (req.user) return res.redirect(req.user.role === 'superadmin' ? '/superadmin' : '/admin');
  res.view('platform/login', { title: 'Log in', email: '', next: safeNext(req.query.next) || '', error: null });
});

router.post('/login', limiter, (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const u = one('SELECT * FROM users WHERE email = ?', email);
  const nextUrl = safeNext(req.body.next);
  if (!u || u.status !== 'active' || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    return res.status(401).view('platform/login', { title: 'Log in', email, next: nextUrl || '', error: 'Incorrect email or password.' });
  }
  req.session.userId = u.id;
  req.session.storeId = null;
  update('users', u.id, { last_login_at: nowSql() });
  res.redirect(nextUrl || (u.role === 'superadmin' ? '/superadmin' : '/admin'));
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.redirect('/login');
});

router.get('/forgot', (req, res) => res.view('platform/forgot', { title: 'Reset password', sent: false }));

router.post('/forgot', limiter, async (req, res) => {
  const u = one('SELECT * FROM users WHERE email = ?', String(req.body.email || '').trim().toLowerCase());
  if (u) {
    const token = randomToken(24);
    insert('password_resets', { token, user_id: u.id, expires_at: addDaysSql(1 / 24) });
    const link = `${config.appUrl}/reset/${token}`;
    try {
      await sendMail({ to: u.email, subject: `Reset your ${config.platformName} password`, text: `Hi ${u.name},\n\nReset your password using this link (valid for 1 hour):\n${link}\n\nIf you did not ask for this, ignore this email.` });
    } catch (e) {
      console.error('[mail]', e.message);
    }
  }
  res.view('platform/forgot', { title: 'Reset password', sent: true });
});

router.get('/reset/:token', (req, res) => {
  const r = one("SELECT * FROM password_resets WHERE token = ? AND expires_at > datetime('now')", req.params.token);
  res.view('platform/reset', { title: 'Choose a new password', valid: !!r, token: req.params.token, error: null });
});

router.post('/reset/:token', limiter, (req, res) => {
  const r = one("SELECT * FROM password_resets WHERE token = ? AND expires_at > datetime('now')", req.params.token);
  if (!r) return res.view('platform/reset', { title: 'Choose a new password', valid: false, token: '', error: null });
  const pw = String(req.body.password || '');
  if (pw.length < 8) return res.view('platform/reset', { title: 'Choose a new password', valid: true, token: req.params.token, error: 'Use at least 8 characters.' });
  update('users', r.user_id, { password_hash: bcrypt.hashSync(pw, 10) });
  run('DELETE FROM password_resets WHERE user_id = ?', r.user_id);
  req.flash('success', 'Password updated. Please log in.');
  res.redirect('/login');
});

module.exports = router;
