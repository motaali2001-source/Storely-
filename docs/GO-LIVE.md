# Going live

## A. One server with Docker

Good for a start in India: a server with 2 processors and 4 GB of memory, in Mumbai or Bengaluru.

1. Install Docker on the server and copy this folder there.
2. Point two DNS records at the server's IP address: `yourdomain.com` and `*.yourdomain.com` (type A).
3. `cp .env.example .env` and fill in:

   | Setting | Value |
   | --- | --- |
   | `APP_URL`, `PLATFORM_DOMAIN` | `https://yourdomain.com`, `yourdomain.com` |
   | `APP_SECRET`, `CRON_SECRET`, `DB_PASSWORD` | three different results of `openssl rand -hex 32` |
   | `PLATFORM_NAME`, `SUPPORT_EMAIL` | your brand and a mailbox you read |
   | `COMPANY_…` | your registered name, address, state, GSTIN, phone, and who answers complaints |
   | `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | your control-room sign-in. Delete the password from the file after the first start |
   | `SERVER_IP` | the server's IP address, shown to brands who connect a domain |
   | `SMTP_…`, `MAIL_FROM` | your email service |

4. `docker compose up -d --build`, then open `https://yourdomain.com`.

Updating later: replace the files and run the same command again. Database changes are applied by themselves. Do the same after changing your name, address or company details, because the website is made during the build.

**Backups.** Run this every night and copy the files to another place. Photos are in the `uploads` volume.

```sh
docker compose exec -T db pg_dump -U storely -Fc storely > backup-$(date +%F).dump
```

Certificates come from Let's Encrypt, which allows about 50 new addresses a week under one domain. If you expect more new brands than that, put Cloudflare in front with a wildcard certificate.

## B. Vercel with Neon

Nothing to look after, and close to India: the pages and the database both run in Singapore.

1. Put this folder in a private GitHub repository. In Vercel choose Add New, Project, and import it. From then on every push goes live by itself.
2. In the project, open Storage and create two things, both connected to this project: a **Neon** database in Singapore, and a **Blob** store with public access for the photos.
3. Under Settings, Environment Variables, add `APP_SECRET` and `CRON_SECRET`, two different results of `openssl rand -hex 32`, and from part A `PLATFORM_NAME`, `SUPPORT_EMAIL`, `COMPANY_…`, `SMTP_…` and `MAIL_FROM`. On an address that ends in `vercel.app` the first build also makes three demo brands with 90 days of orders. `DEMO_DATA=0` leaves them out.
4. Deploy. `vercel.json` sets the region, the build and the timed work. In the log of the first build, look for "Open the control room for the first time", open the link behind it and choose your own email and password. It works once.

A changed setting counts from the next deploy.

**The free Hobby plan** is for trying it out: Vercel does not allow commercial use on it, and timed work runs only once a day, at nine in the morning in India. Between those runs visitors set it off. With paying brands, take the Pro plan and change the schedule in `vercel.json` to `* * * * *`.

**Addresses.** Without a domain, stores open at `/s/<store>`, and search engines are asked to leave those alone. With one, add `yourdomain.com` and `*.yourdomain.com` to the project under Domains, and every store gets `<store>.yourdomain.com`. Wildcards need Vercel's name servers.

**Brands' own domains** connect by themselves once `VERCEL_API_TOKEN` and `VERCEL_PROJECT_ID` are set. Without them, the control room lists a store under "needs a hand" when its records are right, and you add the domain in Vercel under Domains.

## C. Netlify

The quickest way to have something to show. Nothing has to be set up first: Netlify makes the database, stores the photos and takes care of HTTPS.

1. Sign in to Netlify and drop the zip file, as it is, on `app.netlify.com/drop`. To update a project that exists, open it and drop the new zip under Production deploys. With a repository instead: Add new project, Import an existing project, and pick the repository and the branch. From then on every push to that branch goes live. In a private repository, a push by someone Netlify does not know waits under Deploys for your approval.
2. Wait for the first build. It takes some minutes, because it also makes three demo brands with 90 days of orders. If it is ever cut off, deploy again: it starts over by itself.
3. In the log of that build, look for "Open the control room for the first time". Open the link behind it and choose your own email and password. It works once.
4. New projects on Netlify are private: only you can open them, signed in to Netlify. To let others in, go to Project configuration, General, Visitor access, Project visibility, and choose Public. Timed work needs that too, because Netlify stops its own scheduler at the same door.

**Settings**, all optional, under Project configuration, Environment variables. A changed setting counts from the next deploy.

| Setting | What it does |
| --- | --- |
| `DEMO_DATA` | `0` starts without the demo brands. With a domain of your own they come only with `1` |
| `APP_SECRET`, `CRON_SECRET` | two different results of `openssl rand -hex 32`, marked as secret. Without them the platform makes its own and keeps them in its database, next to the payment keys they protect. So set both before the first real brand. If you change `APP_SECRET` later, brands have to enter their payment keys again |
| `PLATFORM_NAME`, `SUPPORT_EMAIL`, `COMPANY_…`, `SMTP_…`, `MAIL_FROM` | as in part A |

**The Free plan** has 300 credits a month. A deploy costs 15, the database 10 for each hour of a full compute unit, and visits a little. When they are used up, the project pauses until the next month. So timed work runs once a day, at nine in the morning in India, and between those runs visitors set it off. With paying brands, take the Pro plan, change the schedule in `netlify.toml` to `* * * * *`, and choose a region close to India for the functions. They start in Ohio, so what is not ready beforehand (the bag, the admin) feels slower from India.

**Addresses.** Stores open at `/s/<store>`, and search engines are asked to leave those alone. What Google should list is the brand's own domain:

- The brand adds it under Web address and sets the two records shown there. When they are right, the control room lists the store under "needs a hand". Add the domain in Netlify then, under Domain management, with and without `www`. The store moves to it by itself once Netlify answers there.
- With a domain of your own, make it the project's main domain, and set `STORE_URLS=path` to keep stores at `/s/<store>`.
- `<store>.yourdomain.com` for every store needs the Pro plan and Netlify's name servers, and their support has to switch it on. They say a project with it cannot have brands' own domains as well. If you want both, choose A or B.

**The assistant.** Netlify offers its own key for Claude, which spends your credits. The platform leaves it alone unless you set `NETLIFY_AI=1`. Your own `ANTHROPIC_API_KEY` works as everywhere.

**Backups.** Netlify keeps the database. For a copy of your own, `netlify database status --show-credentials` tells you the address to give to `pg_dump`. Treat that address like a password.

## Before the first real brand

- [ ] Your name, logo (`public/icon.svg`, `public/favicon.ico`) and share picture (`public/landing/share.jpg`)
- [ ] Your Terms, Privacy, Refunds and Contact pages. They go live once `COMPANY_NAME` and `COMPANY_ADDRESS` are set. The text in `src/web/legal.tsx` is a starting point that matches how the software works: read it, decide things like the 7-day refund for yourself, and have a lawyer check it. India's new data protection rules (DPDP) apply in full from May 2027
- [ ] Your plans and prices, under Plans in the control room
- [ ] Brands paying you: your Razorpay keys, and a webhook to `<APP_URL>/api/billing` for `payment.captured`. Before giving live keys, Razorpay asks for links to your `/contact`, `/#price`, `/terms`, `/privacy` and `/refunds`
- [ ] Brands paying you another way (cash, UPI, bank transfer): in the control room open the store, Change plan, and fill in the money you received. That makes the invoice
- [ ] The assistant, if you want it: `ANTHROPIC_API_KEY`, and how many answers each plan includes, under Plans. Set a monthly spending limit in your Anthropic account too
- [ ] Who may open a store, how long the trial is and your saved answers, under Settings in the control room
- [ ] Partners: tell each one their link and what they earn, under Partners. You pay them yourself; the page keeps the account
- [ ] Two-step sign-in on your own account, under Team
- [ ] A backup you have restored once, to be sure it works
- [ ] One order from start to finish with each service you offer, in its test mode: payment, refund, WhatsApp message, courier booking

## What each brand sets up

The home page of the admin walks them through it: products, address, a way to be paid, a domain. WhatsApp needs a number on Meta's Cloud API and approved message templates; the names and texts to send for approval are listed on the WhatsApp page. Order updates and news are different things to Meta: the template `shop_news` belongs in the category Marketing, and it only ever goes to people who said yes to news.

Email campaigns go out through your own `SMTP_…` account. For more than a few hundred emails a day, use a service made for it, and set up SPF, DKIM and DMARC for the domain in `MAIL_FROM`, or they end up as spam. Every campaign email has a link and a button to leave the list.

Shops need the barcode scanner only if they want to use one: the phone's camera reads barcodes too. Paper bills print from the browser on the usual 80 mm rolls.

Their payment company will ask for the same kind of pages as yours did. Every store starts with them: `/pages/contact`, `/pages/shipping`, `/pages/returns`, `/pages/privacy` and `/pages/terms`. The brand should read and change the texts, and name who answers complaints under Settings.

GST rates and the invoice layouts follow the rules as of December 2026. Have an accountant look at the first invoices and the first monthly report, both the brands' and your own (Plans in the control room, Invoices, Download).

## When a brand leaves

In the control room, open the store, choose Change plan and set "Store is" to Closed. Shoppers then find nothing there, and everything is still kept.

To delete its data for good, make a backup first and run this on the server. It asks for the store's exact name, and cannot be undone. Invoices for its plan stay, because tax law asks you to keep them.

```sh
docker compose exec app node scripts/delete-store.ts <store> "<Store name>"
```

Without Docker: `node --env-file=.env scripts/delete-store.ts <store> "<Store name>"`
