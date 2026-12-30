// Every setting the platform reads, in one place. See .env.example for what each one does.
const e = process.env
const bool = (v: string | undefined, d = false) => (v == null || v === '' ? d : /^(1|true|yes|on)$/i.test(v))

// Where the app runs. next.config.ts writes it into the build, because a host's own variables are not all there later.
// Netlify and Vercel hand the app its database, its photo store and its address, so none of them has to be typed in.
const host = (process.env.HOSTED_ON || (e.NETLIFY ? 'netlify' : e.VERCEL ? 'vercel' : '')) as '' | 'netlify' | 'vercel', netlify = host === 'netlify', vercel = host === 'vercel'
const site = netlify ? (e.URL || process.env.SITE_URL || '').replace(/^http:/, 'https:') // Netlify may name the address with http, but always serves it over https
  : vercel ? (e.VERCEL_PROJECT_PRODUCTION_URL ? `https://${e.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.SITE_URL || '') : ''
const appUrl = (e.APP_URL || site || 'http://localhost:3000').replace(/\/$/, ''), lent = !!host && /\.(netlify|vercel)\.app$/.test(new URL(appUrl).hostname)

const missing = (): never => { throw new Error('APP_SECRET is not set. Generate one with: openssl rand -hex 32') }

export const env = {
  host,
  platformName: e.PLATFORM_NAME || 'Storely',
  /** Root domain. Stores live on <slug>.<platformDomain>. */
  platformDomain: (e.PLATFORM_DOMAIN || (site ? new URL(appUrl).hostname.replace(/^www\./, '') : 'localhost')).toLowerCase(),
  appUrl,
  supportEmail: e.SUPPORT_EMAIL || 'support@example.com',
  /** "path" serves stores at /s/<slug>, for addresses without wildcard subdomains such as *.vercel.app and *.netlify.app. */
  storeUrls: (e.STORE_URLS || (lent ? 'path' : 'host')) === 'path' ? 'path' : 'host',
  // Read when they are needed: a build on Netlify makes them on the way (scripts/host.ts).
  get secret(): string { return e.APP_SECRET || (this.prod && !this.isBuild && !e.ALLOW_DEV_SECRET ? missing() : 'dev-only-secret-change-me') },
  get cronSecret(): string { return e.CRON_SECRET || '' },
  databaseUrl: e.DATABASE_URL || e.NETLIFY_DB_URL || 'postgres://storely:storely@127.0.0.1:5432/storely',
  dbPool: Number(e.DB_POOL || (host ? 4 : 10)),
  /** Functions are frozen between visits, and what they held open dies meanwhile. */
  naps: !!host,
  prod: e.NODE_ENV === 'production',
  /** Where brands point their own domain: www by name, the bare domain by number. Netlify and Vercel publish both. */
  cnameTarget: e.CNAME_TARGET || (netlify ? (lent ? new URL(appUrl).hostname : `${process.env.SITE_NAME}.netlify.app`) : vercel ? 'cname.vercel-dns.com' : `stores.${e.PLATFORM_DOMAIN || 'localhost'}`),
  serverIp: e.SERVER_IP || (netlify ? '75.2.60.5' : vercel ? '76.76.21.21' : ''),
  skipDnsCheck: bool(e.DOMAIN_VERIFY_BYPASS),
  /** The business behind the platform. With a name and an address, the Terms, Privacy, Refunds and Contact pages go live. A GSTIN turns plan receipts into tax invoices. */
  company: { name: e.COMPANY_NAME || '', address: e.COMPANY_ADDRESS || '', state: e.COMPANY_STATE || '', gstin: (e.COMPANY_GSTIN || '').trim().toUpperCase(), phone: e.COMPANY_PHONE || '', officer: e.COMPANY_OFFICER || '', sac: e.COMPANY_SAC || '9983' },
  vercel: { token: e.VERCEL_API_TOKEN || '', project: e.VERCEL_PROJECT_ID || '', team: e.VERCEL_TEAM_ID || '' },
  smtp: { host: e.SMTP_HOST || '', port: Number(e.SMTP_PORT || 465), user: e.SMTP_USER || '', pass: e.SMTP_PASS || '', from: e.MAIL_FROM || 'no-reply@example.com' },
  razorpay: { keyId: e.PLATFORM_RAZORPAY_KEY_ID || '', keySecret: e.PLATFORM_RAZORPAY_KEY_SECRET || '' },
  /** The assistant and the writing help. Without a key they do not show up anywhere. */
  // Netlify offers a key of its own, which spends the owner's Netlify credits. It is used only when the owner says so.
  ai: { key: /netlify/i.test(e.ANTHROPIC_BASE_URL || '') && !bool(e.NETLIFY_AI) ? '' : e.ANTHROPIC_API_KEY || '', url: (e.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, ''), model: e.AI_MODEL || 'claude-sonnet-5-6', writer: e.AI_WRITER_MODEL || 'claude-haiku-5-5' },
  graphVersion: e.WHATSAPP_GRAPH_VERSION || 'v26.0',
  cashfreeVersion: e.CASHFREE_API_VERSION || '2025-01-01',
  media: {
    dir: e.UPLOAD_DIR || './uploads',
    /** The host's own store for photos. Netlify's needs no key; Vercel sets one when a Blob store is connected to the project. */
    blobs: (e.UPLOAD_DIR ? '' : netlify ? 'netlify' : vercel && e.BLOB_READ_WRITE_TOKEN ? 'vercel' : '') as '' | 'netlify' | 'vercel',
    s3: { endpoint: (e.S3_ENDPOINT || '').replace(/\/$/, ''), bucket: e.S3_BUCKET || '', region: e.S3_REGION || 'auto', key: e.S3_ACCESS_KEY_ID || '', secret: e.S3_SECRET_ACCESS_KEY || '', publicUrl: (e.S3_PUBLIC_URL || '').replace(/\/$/, '') },
  },
  /** Runs background work inside the web server. Off on Vercel and Netlify, where a scheduler calls /api/cron. */
  inProcessJobs: bool(e.JOBS_IN_PROCESS, !host),
  isBuild: e.NEXT_PHASE === 'phase-production-build',
}
