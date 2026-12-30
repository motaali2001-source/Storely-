# Storely

A store platform you can sell to brands and shops: each one gets its own fast online store, admin panel, shop app and rider app, and you run all of them from one control room.

"Storely" is a stand-in name. Set `PLATFORM_NAME` and it changes everywhere.

| Who | Where | What they do |
| --- | --- | --- |
| Shoppers | `<store>.yourdomain.com`, or the brand's own domain | Browse, search, pay by UPI, card or on delivery, follow the rider, review, return, spend store credit and gift cards |
| The brand | `/admin` | Everything about the shop, with an assistant that can do the work when told to |
| Each shop | `<store>/seller` | Pack orders, bill at the counter, take returns, add products, count stock and cash |
| Riders | `<store>/rider` | Deliveries and pick-ups in the best order, photo at the door, cash, earnings |
| You | `/ops` | Every store, growth, plans, coupons, partners, support, announcements |

## What is inside

**The store.** Search that forgives typos, filters, sizes and colours, same-day delivery with try-at-the-door, courier, pick-up. Reviews with photos and stars for Google, saved products, "tell me when it is back", bought together, buy again. Returns and exchanges asked for from the phone. Store credit, rewards, refer a friend, gift cards by email or WhatsApp. A blog, and a news list with one-tap sign-up and sign-off.

**The brand's admin.**

- *Selling:* orders, orders by phone with a payment link, the counter, returns desk, left-behind bags, invoices and labels, cash on delivery warnings
- *Products:* import and export, collections that fill themselves, writing help, barcodes and labels, suppliers and purchase orders, what runs out next, moving and counting stock
- *Customers and marketing:* groups that update themselves, WhatsApp and email campaigns with the sales they brought, automatic messages (welcome, second order, come back, birthday), codes, buy-some-get-some, more-for-less and timed offers
- *Numbers:* sales, visitors, searches without results, profit per product, who comes back, GST report, a short summary every morning
- *Look and Google:* a home page editor with a live preview, pages, blog, own domain, and a list of what is still missing for search engines
- *Team and tools:* staff with rights, shops and riders, a log of every change, help desk, API keys, webhooks

**The shop app.** Scans barcodes with the phone's camera or a scanner. Cash, UPI code or card, bill by WhatsApp or paper. Each shop has only the rights the brand gives it.

**The rider app.** Goes on duty and off, shows the best order of stops, collects returns too, and keeps the money straight.

**The control room.** Income, growth and stores that need a hand; opening a store for a client; free extras for one store; coupons for plans; partners who bring stores and what they earn; questions from stores with saved answers; announcements.

**The assistant and AI apps.** In the admin, ask "What should I reorder?" or say "Make all jutti 10% cheaper". It reads what that person may read, shows what it is about to change, and waits for a yes. Outside, AI apps can search a store and fill a bag over MCP and UCP; paying always happens on the store's own checkout. Brands can connect their own AI app with a key, under For developers.

## Try it on your computer

You need Node 22.18 or newer and Postgres 16 or newer.

```sh
cp .env.example .env          # then fill in DATABASE_URL, APP_SECRET and CRON_SECRET
npm install
npm run db:demo               # creates the tables, three demo brands with 90 days of orders, and 24 small ones for the control room
npm run dev                   # http://localhost:3000
```

No Postgres yet? `docker run -d -p 5432:5432 -e POSTGRES_USER=storely -e POSTGRES_PASSWORD=storely postgres:16`

| Open | Sign in with |
| --- | --- |
| http://rangmahal.localhost:3000, http://samay.localhost:3000, http://mitti.localhost:3000 | nothing, these are the shops |
| http://localhost:3000/admin | `demo@storely.test`, `demo-store-2026` |
| http://localhost:3000/ops | `admin@storely.test`, `admin-control-2026` |
| http://rangmahal.localhost:3000/seller | phone 98000 22221, PIN 112233 |
| http://rangmahal.localhost:3000/rider | phone 98000 55551, PIN 112233 |

The camera and notifications work on `localhost` and on `https` addresses only. That is a rule of the browsers.

The demo accounts have public passwords. Never run `db:demo` or `db:reset` on a live database; use `db:setup`.

## Put it online

[docs/GO-LIVE.md](docs/GO-LIVE.md) has all three ways, step by step, and the list to finish before the first real brand.

- **One server with Docker** (`docker compose up -d --build`): app, Postgres and automatic HTTPS for every brand's domain. A server in Mumbai or Bengaluru keeps the database next to your shoppers.
- **Vercel with Neon**: nothing to look after, with the pages and the database in Singapore. The free plan is fine for trying it out. For selling it needs the Pro plan, because the free one does not allow commercial use.
- **Netlify**: the quickest way to have something to show. Drop the zip there and it builds by itself, with a database, a photo store and demo brands. Less suited to many brands with their own domains, which have to be added there by hand.

## How it is built

| Part | Choice | Why |
| --- | --- | --- |
| Pages | Next.js 16, React 19, TypeScript | Store pages are built once, kept as ready HTML, and rebuilt only when that shop changes something |
| Database | Postgres 16 | Orders, stock, search, typo matching, job queue and analytics in one place |
| Keeping brands apart | Row-level security | Postgres itself refuses to show one store's rows to another, even if a query forgets to ask |
| Photos | sharp, WebP | Turned into small, right-sized copies at upload, and kept on disk, in the host's own store (Vercel, Netlify) or in any S3-style storage |
| Payments | Razorpay, Cashfree, PayU, Stripe, UPI ID, pay on delivery | Each brand connects its own account, so sales money never passes through you |
| Messages and couriers | WhatsApp Cloud API, Shiprocket, SMTP | Sent by a queue inside Postgres that survives a crash and retries |
| Notifications | Web push, straight to the phone | No extra service and nothing to sign up for |
| Assistant | Claude, over its API | It works with the same rules and rights as the person asking. Leave the key out and nobody sees it |
| Barcodes | The browser's own reader, or ZXing on phones without one | Runs on the phone, so scanning needs no internet round trip |

```
db/migrations    the database, in order. Add a new file to change it; never edit an old one
src/core         the rules: prices, stock, orders, GST, delivery, payments, search. No web code
src/web          sessions, page cache, what a shopper's browser may ask for
src/store        the storefront's pieces       src/admin   the brand's panel and the control room
src/crew         shop and rider apps           src/app     addresses, each one a thin page
scripts          setup, demo data, load tests  tests       unit and full-day browser tests
```

Five rules keep it safe. Please keep them when you change things:

1. Anything for one store runs inside `tenant(storeId, …)` or `read(storeId, …)`. Use the `q` you are given there, never `db`, and never wait for another company's server inside it. The code refuses if you try.
2. Every private page checks who is asking on its own first line. A layout does not protect a page. `tests/doors.test.ts` fails if one forgets.
3. Money is whole paise. `price()` in `src/core/pricing.ts` is the only place that works out a bill.
4. Every table's keys and indexes start with `store_id`. The tenant rules check a row before any function may look at it, so a search on `lower(name)` cannot use an index: keep the value in the right form, or go through the `my_…` views.
5. No layout writes its own `<head>` tag. React 19 can lose its place after one while a page is still arriving, and then draws the whole page again. Use `preload()` and `metadata` instead.

## Search engines

Each store gets its own sitemap (split every 5,000 products), product data for Google's rich results, one main address per page, permanent redirects when something is renamed, a Google and Meta product feed, `robots.txt`, `llms.txt`, and an instant note to Bing and others when a product changes (IndexNow). "Google and search" in the admin counts what is still missing and lists exactly those products. The platform's own website has a sitemap too.

The browser test opens every address in every sitemap and checks it the way a search engine would. Whether and where Google ranks a store is up to Google.

## Speed

Measured on 29 December 2026 on a small rented machine (2 processor cores shared by the app, Postgres and the load test), on a store with 1,00,000 products and 3,00,000 orders, inside a platform with 401 stores:

| | |
| --- | --- |
| Ready pages (home, collection, product) | 290 to 330 a second |
| Orders placed, two items each | 39 a second, none lost |
| Different queries the app sends | 561, all through an index; half take under 0.12 ms, 95% under 50 ms |
| A tap in the admin on slow 4G | the next page's outline within 45 ms, the page itself in 0.65 s |
| First visit on a phone | about 420 KB in all, photos included |

A few reports (who comes back, profit over 90 days) add up a year of orders and take half a second to a second on a store of this size.

Try it yourself: `npm run build`, then `npm run bench:load`, `npm run bench:indexes`, `npm run bench:http`. They use their own database and leave yours alone.

## Checks

```sh
npm run typecheck
npm test                # 291 checks: overselling, refunds, GST, returns, store credit, the cash drawer, payouts, plan limits, stores kept apart …
npm run test:e2e        # 51 steps in real browser windows: a full day for shopper, shop, rider, owner and platform
```

The tests need a second, empty database (`TEST_DATABASE_URL`, default `storely_test`), which they wipe. Razorpay, WhatsApp, Shiprocket and Claude are stand-ins there, so try each one with your own test keys before going live.

## Good to know

- One server handles a lot (see Speed). If you ever run several, give Next.js a shared page cache first, otherwise a price change shows on one of them before the others.
- `APP_SECRET` encrypts the brands' payment keys. If it is lost or changed, every brand has to enter its keys again. Keep a copy somewhere safe.
- The fonts are free to use under the SIL Open Font License; the texts are in `public/fonts/licences`. The product drawings are made by the code in `scripts/`.
