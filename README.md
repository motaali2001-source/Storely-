# Storely: multi-store e-commerce SaaS

A Shopify-style platform built for Indian sellers. Merchants sign up, get a store on their own subdomain, and run everything from one admin:
products, orders, payments, couriers, WhatsApp updates and their own domain.

> **The brand name is a placeholder.** Set `PLATFORM_NAME` and `PLATFORM_DOMAIN` in `.env` to your real brand before going live. Nothing else in the code hard-codes the name.

## What's included

| Area | Features |
|---|---|
| **Platform** | Landing page with pricing, merchant sign-up/login/password reset, 14-day trial, plans with product limits, merchants pay you by Razorpay |
| **Super admin** (`/superadmin`) | All stores and merchants, GMV and signups, change plans, suspend stores, "Open admin" to support a merchant |
| **Products** | Variants (up to 3 options, 100 combinations), photos, collections, MRP / % off, SKU, weight, HSN, SEO fields, draft/archived, CSV import and export |
| **Inventory** | Stock tracking, low-stock alerts, bulk stock editing, backorders |
| **Orders** | Status flow New → Confirmed → Packed → Shipped → Out for delivery → Delivered, cancel and restock, mark paid/refunded, staff notes, timeline, GST invoice, CSV export, abandoned online payments |
| **Customers** | Auto-created from orders, order history, total spent, notes, WhatsApp opt-in |
| **Discounts** | Percentage, fixed amount, free shipping, minimum order, usage limits, date ranges |
| **Payments** | Razorpay, Cashfree, PayU, Stripe, Cash on Delivery (with COD fee and order limit), direct UPI with QR code. Each merchant uses their own gateway account. Keys are encrypted (AES-256-GCM), signatures and webhooks are verified, and payments are idempotent |
| **Delivery** | Shipping rates by order value, manual courier + AWB, Shiprocket (book courier, assign AWB, pickup, label, live tracking via webhook and 30-minute sync), customer tracking page, COD auto-marked paid on delivery |
| **WhatsApp** | Meta WhatsApp Cloud API with each merchant's own number. Automatic template messages for order confirmed, shipped, out for delivery, delivered, cancelled and unpaid reminder, plus a new-order alert to the merchant. Test sender, message log with delivered/read receipts, free-text replies, STOP opt-out, webhook signature checks |
| **Domains** | Free `store.yourbrand.com` subdomain, custom domains with TXT + CNAME/A verification, primary domain redirect, automatic SSL through Caddy |
| **Storefront** | Theme (logo, colours, banner, announcement bar), collections, search, product page with variant picker, cart, one-page checkout with live totals, order tracking, policy pages, WhatsApp chat button, sitemap, mobile-first |

## Run it on your computer

Needs Node.js 20 or newer.

```bash
npm install
cp .env.example .env
npm run seed      # creates the database with a demo store
npm start
```

| Open | Login |
|---|---|
| Platform: http://localhost:3000 | |
| Merchant admin: http://localhost:3000/admin | `demo@example.com` / `demo12345` |
| Super admin: http://localhost:3000/superadmin | `admin@example.com` / `admin12345` |
| Demo store: http://demo.localhost:3000 or http://localhost:3000/s/demo | |

Run the end-to-end test (132 checks across every flow): `npm test`

## Go live

You need a server that is always on, because merchants' domains, courier tracking and reminders run in the background. A small VPS works well (2 GB RAM, for example Hostinger VPS, DigitalOcean or AWS Lightsail). Vercel-style serverless hosting is not a fit.

1. **DNS for your domain** (example `yourbrand.com`, server IP `203.0.113.10`):

   | Type | Name | Value |
   |---|---|---|
   | A | `@` | `203.0.113.10` |
   | A | `*` | `203.0.113.10` (every store subdomain) |
   | A | `stores` | `203.0.113.10` (merchants' CNAME target) |

2. **On the server** (Ubuntu with Docker installed):

   ```bash
   git clone <your repo> && cd commerce-saas
   cp .env.example .env
   ```
   Edit `.env`: `PLATFORM_NAME`, `PLATFORM_DOMAIN=yourbrand.com`, `APP_URL=https://yourbrand.com`, `NODE_ENV=production`,
   `CNAME_TARGET=stores.yourbrand.com`, `SERVER_IP=203.0.113.10`, a random `APP_SECRET`, `SUPERADMIN_*`, `SEED_DEMO=false`, `ACME_EMAIL`, and your SMTP details.

3. **Start it:** `docker compose up -d --build`. Caddy gets SSL certificates automatically the first time each hostname is visited.

4. **Back up** `data/app.db` (SQLite database) and `uploads/` (product photos) every day, for example with a cron job that copies them to cloud storage.

> The Docker and Caddy setup follows Caddy's documented on-demand TLS pattern but has not been run end to end yet. Test it on a staging domain first.

Without Docker: run `npm ci --omit=dev && NODE_ENV=production node server.js` under a process manager (pm2 or systemd) and put Caddy in front using `deploy/Caddyfile`, changing `app:3000` to `localhost:3000`.

## Vercel (demo hosting)

`vercel.json` and `api/index.js` run the whole app as one Vercel Function. On Vercel the app switches to demo mode by itself:

- Stores open at `https://<project>.vercel.app/s/<store>`. Store subdomains and merchants' own domains need the server setup above.
- The database is SQLite in the function's temporary storage. It is rebuilt with the demo store whenever Vercel starts a fresh instance, so anything added is lost after a while. A notice says so in the admin and on the landing page.
- Background jobs (courier tracking sync, unpaid-order reminders, domain checks) do not run.

Set these environment variables in the Vercel project: `APP_SECRET` (required), `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD`.

For a permanent setup on Vercel, the data layer has to move to hosted Postgres (for example Neon from the Vercel Marketplace), product photos to Vercel Blob, merchant domains to the Vercel Domains API, and background jobs to Vercel Cron. The VPS setup above needs none of these changes.

## Connecting the services

Each merchant connects their own accounts from their admin. The admin pages show the exact webhook URLs to copy.

- **Razorpay / Cashfree / PayU / Stripe:** Admin → Payments. Paste the API keys, add the webhook URL, test with test keys, then switch to live. Gateways need the store's policy pages during KYC; starter pages are created for every store.
- **Shiprocket:** Admin → Delivery → Courier partners. Create an API user in Shiprocket (Settings → API), set the pickup location name, and add the tracking webhook URL and token.
- **WhatsApp:** Admin → WhatsApp. In Meta Business Manager, add a WhatsApp number and create a System User with a permanent token. Paste the Phone number ID and token, set the callback URL and verify token in the Meta app, and create the suggested *Utility* templates. Send `hello_world` as a test.
- **Custom domain:** Admin → Domains (paid plans). The merchant adds the TXT and CNAME records shown, then clicks Verify (it also re-checks every 10 minutes).
- **Your plan billing:** set `PLATFORM_RAZORPAY_KEY_ID` / `PLATFORM_RAZORPAY_KEY_SECRET` so merchants can upgrade from Admin → Plan & billing. Edit plans and prices in Super admin → Plans.

## Project layout

```
server.js                 start-up (seed check, background jobs, listen)
src/app.js                routing: platform host, store subdomains, custom domains, /s/<slug> preview
src/config.js             all settings from .env
src/db/                   SQLite connection, migrations/*.sql (add new files to migrate), seed
src/services/             orders, payments/*, shipping (Shiprocket), whatsapp, domains, stores, jobs
src/routes/               platform, admin/*, superadmin, storefront, webhooks
views/                    EJS templates (layouts, admin, storefront, platform)
public/                   CSS, JS, fonts (Anek Latin, OFL licence), demo images
deploy/Caddyfile          HTTPS + custom domains
test/smoke.js             end-to-end test
```

Money is stored as integer paise. Times are stored in UTC and shown in `TIMEZONE`.

## Good next steps

- Staff accounts with roles, and customer accounts with WhatsApp OTP login
- Refunds through the gateway APIs (today refunds are done in the gateway dashboard, then marked in the admin)
- PhonePe and other gateways (add a module in `src/services/payments/`)
- Per-product GST rates and HSN-wise GST reports
- Product photos on S3 / Cloudflare R2 instead of local disk
- PostgreSQL once you run more than one server (the SQL lives in a few service and route files)
- Theme sections editor and more themes
