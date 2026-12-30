import { cacheLife, cacheTag } from 'next/cache'
import Link from 'next/link'
import { env } from '#core/env.ts'
import { count, money, moneyRound } from '#core/format.ts'
import { ld } from '#core/seo.ts'
import { signUp } from '#web/www-data.ts'
import { aiReady } from '#core/claude.ts'
import { planLines, plans } from '#core/stores.ts'
import { Icon } from '#ui/icon.tsx'
import { Foot } from '#web/legal.tsx'
import { Shopfront } from '#web/shopfront.tsx'
import { Sign } from '#web/www.tsx'

export const metadata = { alternates: { canonical: '/' }, openGraph: { images: ['/landing/share.jpg'] } }
/** The price list. An image built without a database (Docker) starts with none and reads it on the first visit. */
async function price() {
  'use cache'; cacheTag('plans')
  try { const list = await plans(); cacheLife('hours'); return list } catch (e) { if (!env.isBuild) throw e; cacheLife({ stale: 60, revalidate: 1, expire: 86400 }); return [] }
}

const ORDER: [img: string, alt: string, title: string, text: string][] = [
  ['shopper', 'Order page on a phone with the delivery time and a four-digit code', 'Riya orders a lehenga', 'She pays by UPI, or picks “pay on delivery”, and gets a live page with her delivery code.'],
  ['shop', 'Shop app listing a new order with an Accept button', 'The nearest shop packs it', 'Its phone rings. One tap to accept, one tap when it is packed. Stock is already counted down.'],
  ['rider', 'Rider app showing the amount to collect and the items handed back', 'Raju takes it to her door', 'He waits while she tries it on, takes back what does not fit, and collects the right amount.'],
  ['owner', 'Admin home with today’s sales and a chart', 'You see all of it', 'Sales, cash with riders, what is running low. On your phone, wherever you are.'],
]
const RATE: [string, string][] = [
  ['Products', 'Sizes, colours, photos and prices. Bring your whole catalogue from Shopify or Excel in one file, or add things from the shelf with your phone.'], ['Stock', 'Counted per shop. Two people can never buy the last piece. See what runs out next and order it from your suppliers.'], ['Orders', 'Accept, pack, send, refund, cancel. Write down an order from a call and send a link to pay. Print GST invoices.'],
  ['Payments', 'Razorpay, Cashfree, PayU, Stripe, your own UPI ID, or pay on delivery. Money goes straight to your account.'], ['The counter', 'Scan with a phone, take cash, UPI or card, and count the drawer at night. The website’s stock goes down with every bill.'], ['Delivery', 'Your own riders on the shortest route, couriers for the rest of India, or collect from the shop.'],
  ['Returns and exchanges', 'Asked for on the order page, collected by a rider, and paid back as money, store credit or the other size.'], ['Reviews', 'Words, stars and photos from people who really bought it, on the product page and on Google.'], ['Offers', 'Codes, buy two get one, weekend sales, first-order offers and free delivery.'],
  ['Coming back', 'Store credit, gift cards, rewards, friends who bring friends, and a message when something is back in stock.'], ['WhatsApp and email', 'Order updates, campaigns to the right customers, and messages that send themselves, from your own number.'], ['Shops and partners', 'Run many shops from one store. Let other sellers in and keep a commission.'],
  ['Look', 'Change colours, fonts and every block of your home page, and watch it change as you do. Write a blog next to it.'], ['Google and AI apps', 'Sitemaps, product details and instant pings to search engines. AI apps that can connect to shops find and search yours too.'], ['Numbers', 'Sales, real profit, best sellers, where visitors come from, and who comes back.'],
  ['Staff', 'Six roles, two-step sign-in, and a log of who changed what.'], ['An assistant', 'Ask it about your numbers, or let it write texts and prepare changes. Nothing happens until you say yes.'], ['For developers', 'An open API, webhooks and a full guide, for anything we have not thought of.'],
]
const FAQ: [string, string][] = [
  ['Where does my customers’ money go?', 'Straight to your own Razorpay, Cashfree, PayU or Stripe account, or to your UPI ID. We never hold it, and we take no share of your sales.'],
  ['Can I move from Shopify?', 'Yes. Export your products from Shopify, drop the file here, and names, sizes, prices, stock and photos come across. Product addresses stay the same, so old links keep working.'],
  ['Can I use my own domain?', 'Yes, on Grow and Scale. Add two DNS records and we connect it, with a security certificate that renews by itself. Until then you have a free address.'],
  ['Do I need my own riders?', 'No. You can send everything by courier. Riders are there if you want to deliver the same day around your shops.'],
  ['What happens after the free days?', 'Pick a plan to carry on. If you do not, your store stays up for shoppers for now, but you cannot make changes until you choose one.'],
  ['Is my data mine?', 'Yes. Export products, orders and customers whenever you like, and take them anywhere.'],
]
export default async function Home() {
  const [list, P] = await Promise.all([price(), signUp()]), n = env.platformName
  return <>
    <header className="wtop"><Sign /><nav aria-label="Main"><a href="#how">How it works</a><a href="#price">Prices</a><Link href="/login">Sign in</Link><Link className="b pri" href="/signup">Open a store</Link></nav></header>
    <main>
      <section className="whero"><h1>Open your shop to all of India</h1><p>{n} gives your brand its own online store. Take UPI, cards and cash, deliver the same day with your own riders or anywhere by courier, and run it all from your phone.</p></section>
      <Shopfront />
      <section className="wsec" id="how"><h2>One order, four phones</h2><p className="lead">Everyone sees the same order, each with only the part that is theirs.</p><ol className="phones">{ORDER.map(([img, alt, t, d]) => <li key={img}><img src={`/landing/${img}.webp`} alt={alt} width={390} height={844} loading="lazy" /><h3>{t}</h3><p>{d}</p></li>)}</ol></section>
      <section className="wrate"><div className="wsec"><h2>What you run from one screen</h2><dl>{RATE.filter(([k]) => k !== 'An assistant' || aiReady()).map(([k, d]) => <div key={k}><dt>{k}</dt><dd>{d}</dd></div>)}</dl></div></section>
      <section className="wsec" id="price"><h2>Prices</h2><p className="lead">Free for {P.trialDays} days, no card needed. Then pick what fits. We take no cut of your sales.{env.company.gstin && ' Prices include GST.'}</p><div className="panel plans">{list.map((p) => <div key={p.id}><h3>{p.name}</h3><p className="mute">{p.blurb}</p><p className="fig"><b>{money(p.price)}</b><small>a month, or {moneyRound(p.yearly)} a year</small></p><ul>{[p.product_limit ? `Up to ${count(p.product_limit)} products` : null, ...planLines(p, aiReady())].filter(Boolean).map((f) => <li key={f}><Icon n="check" size={17} />{f}</li>)}</ul><Link className={p.id === 'grow' ? 'b pri big wide' : 'b big wide'} href="/signup">Start free</Link></div>)}</div></section>
      <section className="wsec wfaq"><h2>Good questions</h2><div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>
    </main>
    <Foot />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld([{ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: n, url: env.appUrl, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', offers: list.map((p) => ({ '@type': 'Offer', name: p.name, price: p.price / 100, priceCurrency: 'INR' })) }, { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }]) }} />
  </>
}
