require('dotenv').config();
const path = require('path');

const bool = (v, d = false) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const env = (k, d = '') => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);

const port = Number(env('PORT', 3000));
// On Vercel the app runs as one serverless function on one address (see README, "Vercel").
const onVercel = !!process.env.VERCEL;
const vercelUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
const appUrl = new URL(env('APP_URL', (onVercel && vercelUrl) || `http://localhost:${port}`));
const platformDomain = env('PLATFORM_DOMAIN', appUrl.hostname).toLowerCase();
const isProd = env('NODE_ENV') === 'production';
const root = path.resolve(__dirname, '..');

const platformHosts = new Set([platformDomain, `www.${platformDomain}`, `app.${platformDomain}`]);
if (platformDomain === 'localhost') platformHosts.add('127.0.0.1');
env('EXTRA_PLATFORM_HOSTS').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean).forEach((h) => platformHosts.add(h));

const config = {
  isProd,
  port,
  root,
  onVercel,
  // 'subdomain' = stores at <store>.<PLATFORM_DOMAIN>; 'path' = stores at <APP_URL>/s/<store>
  storeUrlMode: env('STORE_URL_MODE', onVercel ? 'path' : 'subdomain'),
  // true = every hostname serves the platform (no subdomain/custom-domain routing)
  singleHost: bool(env('SINGLE_HOST'), onVercel),
  // Shows a "demo" notice; on Vercel the SQLite database lives in /tmp and resets
  demoMode: bool(env('DEMO_MODE'), onVercel),
  // Brand: change these at go-live. Nothing else in the code hard-codes the name.
  platformName: env('PLATFORM_NAME', 'Storely'),
  supportEmail: env('SUPPORT_EMAIL', `support@${platformDomain}`),
  platformDomain,
  platformHosts,
  appUrl: appUrl.origin,
  protocol: appUrl.protocol, // 'http:' or 'https:'
  publicPort: appUrl.port, // empty in production (80/443)
  appSecret: env('APP_SECRET', 'dev-insecure-secret-change-me'),
  trustProxy: bool(env('TRUST_PROXY'), true),
  timezone: env('TIMEZONE', 'Asia/Kolkata'),

  // Custom domains
  cnameTarget: env('CNAME_TARGET', `stores.${platformDomain}`).toLowerCase(),
  serverIp: env('SERVER_IP'),
  verifyPrefix: env('DOMAIN_VERIFY_PREFIX', '_store-verify'),
  domainVerifyBypass: bool(env('DOMAIN_VERIFY_BYPASS')),

  // First boot
  superadminEmail: env('SUPERADMIN_EMAIL', 'admin@example.com'),
  superadminPassword: env('SUPERADMIN_PASSWORD', 'admin12345'),
  seedDemo: bool(env('SEED_DEMO'), true),

  // Integrations
  whatsappGraphVersion: env('WHATSAPP_GRAPH_VERSION', 'v26.0'),
  cashfreeApiVersion: env('CASHFREE_API_VERSION', '2025-01-01'),
  platformRazorpay: { keyId: env('PLATFORM_RAZORPAY_KEY_ID'), keySecret: env('PLATFORM_RAZORPAY_KEY_SECRET') },
  smtp: {
    host: env('SMTP_HOST'),
    port: Number(env('SMTP_PORT', 465)),
    user: env('SMTP_USER'),
    pass: env('SMTP_PASS'),
    from: env('MAIL_FROM', `no-reply@${platformDomain}`),
  },

  jobsEnabled: bool(env('JOBS_ENABLED'), !onVercel),
  dataDir: path.resolve(root, env('DATA_DIR', onVercel ? '/tmp/data' : './data')),
  uploadDir: path.resolve(root, env('UPLOAD_DIR', onVercel ? '/tmp/uploads' : './uploads')),
  maxUploadMb: Number(env('MAX_UPLOAD_MB', 5)),
};

if (isProd && config.appSecret === 'dev-insecure-secret-change-me') {
  throw new Error('Set APP_SECRET in .env before running in production.');
}

module.exports = config;
