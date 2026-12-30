// Everything a search engine reads: structured data, sitemaps, product feeds and instant update pings.
import { db, read, type Q } from './db.ts'
import { env } from './env.ts'
import type { Card, Collection, Img, Outlet, Product, Section, Store, Variant } from './types.ts'

/** A paused store keeps its place in Google; a hidden, suspended or closed one is taken out. */
export const inSearch = (s: Pick<Store, 'status' | 'seo'>) => (s.status === 'active' || s.status === 'paused') && !s.seo.hidden

export const abs = (base: string, src: string | null | undefined) => (!src ? undefined : /^https?:/.test(src) ? src : `${/^https?:/.test(base) ? new URL(base).origin : env.appUrl}${src}`)
export const share = (base: string, i: Img | null | undefined) => (i ? abs(base, `${i.src}/share.jpg`) : undefined)
export const plain = (s: string, max = 158) => { const t = s.replace(/[*_#>]+/g, '').replace(/\s+/g, ' ').trim(); return t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…` }
/** JSON inside a <script> tag: "<" must never appear, or a product name could close the tag. */
export const ld = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

const rupee = (p: number) => (p / 100).toFixed(2)
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export function storeLd(store: Store, base: string, outlets: Outlet[]) {
  const f = store.theme.footer, a = store.address
  return { '@context': 'https://schema.org', '@graph': [
    { '@type': 'OnlineStore', '@id': `${base}/#store`, name: store.name, url: `${base}/`, logo: store.logo ? abs(base, `${store.logo}/480.webp`) : undefined, email: store.email ?? undefined, telephone: store.phone ? `+${store.phone}` : undefined, sameAs: [f.instagram, f.facebook, f.youtube].filter(Boolean), description: store.seo.description || undefined,
      legalName: store.legal_name ?? undefined, vatID: store.gstin ?? undefined, address: a.line1 ? { '@type': 'PostalAddress', streetAddress: a.line1, addressLocality: a.city, addressRegion: a.state, postalCode: a.pincode, addressCountry: 'IN' } : undefined,
      hasMerchantReturnPolicy: returnPolicy(store) },
    { '@type': 'WebSite', '@id': `${base}/#site`, name: store.name, url: `${base}/`, publisher: { '@id': `${base}/#store` }, potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${base}/search?q={q}` }, 'query-input': 'required name=q' } },
    ...outlets.filter((o) => o.address.line1).map((o) => ({ '@type': 'Store', name: o.name, parentOrganization: { '@id': `${base}/#store` }, telephone: o.phone ? `+${o.phone}` : undefined, geo: o.lat != null ? { '@type': 'GeoCoordinates', latitude: o.lat, longitude: o.lng } : undefined,
      address: { '@type': 'PostalAddress', streetAddress: o.address.line1, addressLocality: o.address.city, addressRegion: o.address.state, postalCode: o.pincode, addressCountry: 'IN' },
      openingHoursSpecification: Object.entries(o.hours).map(([d, [a, b]]) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY[Number(d)], opens: hhmm(a), closes: hhmm(b) })) })),
  ] }
}
const returnPolicy = (s: Store) => ({ '@type': 'MerchantReturnPolicy', applicableCountry: 'IN', returnPolicyCategory: s.settings.returnDays ? 'https://schema.org/MerchantReturnFiniteReturnWindow' : 'https://schema.org/MerchantReturnNotPermitted', ...(s.settings.returnDays ? { merchantReturnDays: s.settings.returnDays, returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/ReturnShippingFees' } : {}) })
export const crumbs = (base: string, items: [string, string][]) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${base}${path}` })) })

type Said = { rating: { n: number; avg: number }; list: { name: string; stars: number; body: string; created_at: Date | string }[] }
export function productLd(store: Store, base: string, p: Product, vs: Variant[], said?: Said) {
  const url = `${base}/p/${p.handle}`, images = p.images.map((i) => share(base, i)).filter(Boolean)
  const offer = (v: Variant) => ({ '@type': 'Offer', url: vs.length > 1 ? `${url}?v=${v.id}` : url, priceCurrency: 'INR', price: rupee(v.price), itemCondition: 'https://schema.org/NewCondition', availability: `https://schema.org/${!v.track || v.backorder || v.qty > 0 ? 'InStock' : 'OutOfStock'}`, seller: { '@type': 'Organization', name: store.name }, hasMerchantReturnPolicy: returnPolicy(store) })
  const common = { name: p.title, description: plain(p.description || p.title, 500), image: images, brand: { '@type': 'Brand', name: p.brand || store.name }, category: p.type ?? undefined,
    // Only reviews a shopper can read on the same page, which is what Google asks for before it shows stars.
    ...(said?.rating.n ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: said.rating.avg, reviewCount: said.rating.n }, review: said.list.slice(0, 5).map((r) => ({ '@type': 'Review', author: { '@type': 'Person', name: r.name }, datePublished: new Date(r.created_at).toISOString().slice(0, 10), reviewRating: { '@type': 'Rating', ratingValue: r.stars, bestRating: 5 }, reviewBody: r.body || undefined })) } : {}) }
  if (vs.length <= 1) return { '@context': 'https://schema.org', '@type': 'Product', '@id': `${url}#product`, ...common, sku: vs[0]?.sku ?? undefined, gtin: vs[0]?.barcode ?? undefined, offers: vs[0] ? offer(vs[0]) : undefined }
  const by = p.options.map((o) => (/size/i.test(o.name) ? 'https://schema.org/size' : /colou?r/i.test(o.name) ? 'https://schema.org/color' : null)).filter(Boolean)
  const prop = (v: Variant) => Object.fromEntries(p.options.flatMap((o, i) => { const val = [v.o1, v.o2, v.o3][i]; return val && /size/i.test(o.name) ? [['size', val]] : val && /colou?r/i.test(o.name) ? [['color', val]] : [] }))
  return { '@context': 'https://schema.org', '@type': 'ProductGroup', '@id': `${url}#product`, ...common, url, productGroupID: String(p.id), variesBy: by.length ? by : undefined,
    hasVariant: vs.slice(0, 60).map((v) => ({ '@type': 'Product', name: `${p.title} - ${v.title}`, image: share(base, p.images[v.image ?? 0] ?? p.images[0]), sku: v.sku ?? `${p.id}-${v.id}`, gtin: v.barcode ?? undefined, ...prop(v), offers: offer(v) })) }
}
export const listLd = (base: string, c: Pick<Collection, 'title' | 'handle'>, cards: Card[]) => ({ '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.title, url: `${base}/c/${c.handle}`, mainEntity: { '@type': 'ItemList', numberOfItems: cards.length, itemListElement: cards.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}/p/${p.handle}`, name: p.title })) } })
export const faqLd = (s: Section) => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: ((s.items as { q: string; a: string }[]) ?? []).filter((x) => x.q && x.a).map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) })

// ───── Sitemaps ─────
export const PER_MAP = 5000
/** Characters XML forbids are dropped: one stray control character pasted from a spreadsheet would make Google refuse the whole file. */
export const xml = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
const iso = (d: Date) => new Date(d).toISOString().slice(0, 19) + 'Z'
export async function sitemapIndex(store: Store, base: string) {
  const [[p], [c], [g]] = await read(store.id, (q) => [q`select count(*)::int as n, max(updated_at) as at from products where store_id = ${store.id} and status = 'active'`, q`select max(updated_at) as at from collections where store_id = ${store.id} and active`, q`select max(updated_at) as at from pages where store_id = ${store.id} and published`])
  const maps = [['pages', g?.at ?? store.created_at], ['collections', c?.at ?? store.created_at], ...Array.from({ length: Math.ceil((p?.n ?? 0) / PER_MAP) }, (_, i) => [`products-${i + 1}`, p!.at])] as [string, Date][]
  return `${HEAD}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${maps.map(([n, at]) => `<sitemap><loc>${xml(`${base}/sitemaps/${n}.xml`)}</loc><lastmod>${iso(at)}</lastmod></sitemap>`).join('')}</sitemapindex>`
}
export async function sitemap(store: Store, base: string, name: string): Promise<string | null> {
  const url = (path: string, at: Date, imgs: (string | undefined)[] = []) => `<url><loc>${xml(base + path)}</loc><lastmod>${iso(at)}</lastmod>${imgs.filter(Boolean).slice(0, 10).map((i) => `<image:image><image:loc>${xml(i!)}</image:loc></image:image>`).join('')}</url>`
  const wrap = (rows: string[]) => `${HEAD}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${rows.join('')}</urlset>`
  if (name === 'pages') {
    // The home page changes when its design does, and when a product or collection on it does. Google ignores dates that are always "now".
    const [r, [h]] = await read(store.id, (q) => [q`select case kind when 'post' then '/blog/' else '/pages/' end || handle as path, updated_at from pages where store_id = ${store.id} and published and published_at <= now() order by kind, handle`, q`select greatest(${store.seo.homeAt ?? null}::timestamptz, (select max(updated_at) from products where store_id = ${store.id} and status = 'active'), (select max(updated_at) from collections where store_id = ${store.id} and active)) as at`])
    return wrap([url('/', h!.at ?? store.created_at), ...(r.some((x: any) => x.path.startsWith('/blog/')) ? [url('/blog', r.filter((x: any) => x.path.startsWith('/blog/')).map((x: any) => x.updated_at).sort((a: Date, b: Date) => b.getTime() - a.getTime())[0])] : []), ...r.map((x: any) => url(x.path, x.updated_at))])
  }
  if (name === 'collections') { const [r] = await read(store.id, (q) => [q`select handle, updated_at from collections where store_id = ${store.id} and active order by position, id`]); return wrap(r.map((x: any) => url(`/c/${x.handle}`, x.updated_at))) }
  const n = Number(/^products-(\d+)$/.exec(name)?.[1])
  if (!n || n > 1000) return null
  // Ordered by id, so page 40 of a huge catalogue starts from the primary key instead of sorting everything.
  const [r] = await read(store.id, (q) => [q`select handle, updated_at, images from products where store_id = ${store.id} and status = 'active' order by id limit ${PER_MAP} offset ${(n - 1) * PER_MAP}`])
  return r.length ? wrap(r.map((x: any) => url(`/p/${x.handle}`, x.updated_at, (x.images as Img[]).map((i) => share(base, i))))) : null
}
export const robots = (store: Store, base: string, open: boolean) => (open
  ? `User-agent: *\nDisallow: /cart\nDisallow: /checkout\nDisallow: /pay/\nDisallow: /o/\nDisallow: /account\nDisallow: /search\nDisallow: /seller\nDisallow: /rider\nDisallow: /api/\nDisallow: /*?*sort=\nDisallow: /*?*f.\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`
  : 'User-agent: *\nDisallow: /\n')

// ───── Google Merchant Center and Meta catalogue feed ─────
/** Sent in pieces while it is being read, 500 products at a time, so a huge catalogue never sits in memory. */
export function feed(store: Store, base: string): ReadableStream<Uint8Array> {
  const t = (k: string, v: unknown) => (v == null || v === '' ? '' : `<g:${k}>${xml(String(v))}</g:${k}>`), enc = new TextEncoder()
  const item = (r: any) => {
    const opt = (re: RegExp) => (r.options as { name: string }[]).map((o, i) => (re.test(o.name) ? [r.o1, r.o2, r.o3][i] : null)).find(Boolean), imgs = r.images as Img[], many = r.vt !== 'Default'
    return `<item>${t('id', r.sku || `${r.pid}-${r.id}`)}${t('item_group_id', many ? r.pid : null)}${t('title', many ? `${r.title} - ${r.vt}` : r.title)}${t('description', plain(r.description || r.title, 4900))}${t('link', `${base}/p/${r.handle}${many ? `?v=${r.id}` : ''}`)}${t('image_link', share(base, imgs[r.image ?? 0] ?? imgs[0]))}${imgs.slice(1, 6).map((i) => t('additional_image_link', share(base, i))).join('')}${t('availability', !r.track || r.backorder || r.qty > 0 ? 'in_stock' : 'out_of_stock')}${t('price', `${rupee(r.mrp ?? r.price)} INR`)}${r.mrp ? t('sale_price', `${rupee(r.price)} INR`) : ''}${t('brand', r.brand || store.name)}${t('gtin', r.barcode)}${t('identifier_exists', r.barcode ? null : 'no')}${t('condition', 'new')}${t('product_type', r.type)}${t('size', opt(/size/i))}${t('color', opt(/colou?r/i))}${t('shipping_weight', r.weight_g ? `${r.weight_g} g` : null)}</item>`
  }
  let after = 0
  return new ReadableStream({
    start: (c) => c.enqueue(enc.encode(`${HEAD}<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${xml(store.name)}</title><link>${xml(base)}</link><description>${xml(store.name)}</description>`)),
    async pull(c) {
      const [rows] = await read(store.id, (q) => [q`select p.id as pid, p.handle, p.title, p.description, p.brand, p.type, p.images, p.options, v.id, v.title as vt, v.o1, v.o2, v.o3, v.sku, v.barcode, v.price, v.mrp, v.image, v.weight_g, v.track, v.backorder,
          coalesce((select sum(i.qty) from inventory i where i.store_id = v.store_id and i.variant_id = v.id), 0)::int as qty
        from (select * from products where store_id = ${store.id} and status = 'active' and id > ${after} order by id limit 500) p join variants v on v.store_id = p.store_id and v.product_id = p.id order by p.id, v.position`])
      if (!rows.length) { c.enqueue(enc.encode('</channel></rss>')); c.close(); return }
      after = (rows.at(-1) as any).pid; c.enqueue(enc.encode(rows.map(item).join('')))
    },
  })
}

/** The blog for feed readers. */
export async function blogFeed(store: Store, base: string): Promise<string | null> {
  const [rows] = await read(store.id, (q) => [q`select handle, title, excerpt, body, published_at from pages where store_id = ${store.id} and kind = 'post' and published and published_at <= now() order by published_at desc, id desc limit 30`])
  return rows.length ? `${HEAD}<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${xml(store.name)}</title><link>${xml(base)}/blog</link><description>${xml(store.seo.description || store.name)}</description><atom:link href="${xml(base)}/feeds/blog.xml" rel="self" type="application/rss+xml"/>${rows.map((p: any) => `<item><title>${xml(p.title)}</title><link>${xml(`${base}/blog/${p.handle}`)}</link><guid>${xml(`${base}/blog/${p.handle}`)}</guid><pubDate>${new Date(p.published_at).toUTCString()}</pubDate><description>${xml(plain(p.excerpt || p.body, 400))}</description></item>`).join('')}</channel></rss>` : null
}
export const postLd = (store: Pick<Store, 'name' | 'logo'>, base: string, p: { handle: string; title: string; excerpt: string; body: string; image: string | null; author: string; published_at: Date; updated_at: Date }) => ({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title.slice(0, 110), description: plain(p.excerpt || p.body), image: p.image ? [abs(base, `${p.image}/share.jpg`)] : undefined, datePublished: p.published_at, dateModified: p.updated_at, author: { '@type': p.author ? 'Person' : 'Organization', name: p.author || store.name }, publisher: { '@id': `${base}/#store` }, mainEntityOfPage: `${base}/blog/${p.handle}` })

// ───── IndexNow: tells Bing, Yandex, Naver and others about a change within seconds ─────
export async function indexNow(store: Store, base: string, paths: string[]) {
  const host = new URL(base).host, key = store.seo.indexNowKey
  if (!key || !base.startsWith('https://') || !paths.length) return { sent: 0 }
  const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, signal: AbortSignal.timeout(10_000), body: JSON.stringify({ host, key, keyLocation: `${base}/${key}.txt`, urlList: paths.slice(0, 1000).map((p) => base + p) }) })
  if (r.status !== 200 && r.status !== 202) throw new Error(`IndexNow answered ${r.status}.`)
  await db`select bump(${store.id}, 'ping', 'IndexNow', ${Math.min(paths.length, 1000)})`
  return { sent: paths.length }
}

// ───── What to fix, for the admin's "Google and search" page ─────
/** Longer titles are cut off in Google's results. */
export const TITLE_MAX = 60
/** One rule each. The count on that page and the list behind its "Fix" button both use them, so they always agree. Each has its own index: see 0007_gaps.sql. */
export const GAPS = {
  photo: { label: 'Without a photo', where: (q: Q) => q`jsonb_array_length(p.images) = 0` },
  words: { label: 'Hardly described', where: (q: Q) => q`length(p.description) < 60` },
  alt: { label: 'Photos not described', where: (q: Q) => q`p.images @? '$[*] ? (!exists (@.alt) || @.alt == null || @.alt == "")'` },
  title: { label: 'Title too long', where: (q: Q) => q`length(coalesce(p.seo_title, p.title)) > 60` },
} as const
export type Gap = keyof typeof GAPS
export const isGap = (s: string): s is Gap => Object.hasOwn(GAPS, s)
export async function seoAudit(q: Q, storeId: number) {
  const live = q`select count(*)::int from products p where p.store_id = ${storeId} and p.status = 'active'`, n = (g: Gap) => q`(${live} and ${GAPS[g].where(q)})`
  const [r] = await q`select (${live}) as live, ${n('photo')} as photo, ${n('words')} as words, ${n('alt')} as alt, ${n('title')} as title`
  return r as unknown as { live: number } & Record<Gap, number>
}
