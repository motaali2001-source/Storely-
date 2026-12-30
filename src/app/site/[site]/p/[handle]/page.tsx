import type { Metadata } from 'next'
import { Suspense } from 'react'
import { count, money, plural } from '#core/format.ts'
import { inScope } from '#core/pricing.ts'
import { crumbs, plain, productLd, share } from '#core/seo.ts'
import { Beacon } from '#store/bits.tsx'
import { BuyBox } from '#store/buy.tsx'
import { Prose } from '#store/prose.tsx'
import { MoreReviews, ReviewItem } from '#store/reviews.tsx'
import { Heart, Seen, Share } from '#store/saved.tsx'
import { Crumbs, ctx, gone, Grid, Json, Stars } from '#store/server.tsx'
import { Icon } from '#ui/icon.tsx'
import { Photo } from '#ui/photo.tsx'
import { getOffers, getPage, getProduct, getRelated, getReviews, getTogether } from '#web/data.ts'

export const ensureStatic = 'navigation'
export const generateStaticParams = () => [{ handle: '__' }]
type P = { params: Promise<{ handle: string }> }
const load = async ({ params }: P) => { const c = await ctx(), { handle } = await params, d = await getProduct(c.store.id, handle); return d ? { ...c, ...d } : gone(c, `/p/${handle}`) }

export async function generateMetadata(p: P): Promise<Metadata> {
  const { store, product: x } = await load(p), url = `${store.url}/p/${x.handle}`, title = x.seo_title || x.title, description = plain(x.seo_description || x.description || `${x.title} at ${store.name}.`)
  return { title: x.seo_title ? { absolute: title } : title, description, alternates: { canonical: url }, openGraph: { url, title, description, images: x.images.slice(0, 4).map((i) => share(store.url, i)!) }, other: { 'product:price:amount': String(x.price / 100), 'product:price:currency': 'INR', 'product:availability': x.in_stock ? 'in stock' : 'out of stock' } }
}
export default async function ProductPage(p: P) {
  const { store, base, product: x, variants, homes } = await load(p), home = homes[0], s = store.settings, sized = x.options.some((o) => /size/i.test(o.name))
  const [more, pair, seen, offers, guide] = await Promise.all([getRelated(store.id, { id: x.id, type: x.type, brand: x.brand, tags: x.tags }), getTogether(store.id, x.id), s.reviews.on ? getReviews(store.id, x.id) : null, getOffers(store.id), sized ? getPage(store.id, 'size-guide') : null])
  const mine = offers.filter((o) => inScope(o, { productId: x.id, collections: homes.map((h) => h.id) })), R = seen?.rating
  return <>
    <div className="wrap"><Crumbs base={base} items={[...(home ? [[home.title, `/c/${home.handle}`] as [string, string]] : []), [x.title]]} />
      <article className="pdp">
        <div className={`shots ${x.images.length > 1 ? 'many' : ''}`} tabIndex={0} role="group" aria-label="Photos">{x.images.length ? x.images.map((i, n) => <Photo key={i.src} id={`shot-${n}`} img={i} sizes={x.images.length > 1 ? '(min-width: 60rem) 24rem, 90vw' : '(min-width: 60rem) 44rem, 100vw'} eager={n === 0} alt={i.alt || x.title} />) : <div className="hero" style={{ aspectRatio: 1 }} />}</div>
        <div className="info stack" style={{ '--gap': '1.5rem' } as any}>
          <div className="stack" style={{ '--gap': '.5rem' } as any}><h1>{x.title}</h1>{!!R?.n && <a href="#reviews" className="rowx small" style={{ gap: '.5rem' }}><Stars avg={R.avg} /><span><b>{R.avg}</b> <span className="mute">from {plural(R.n, 'review')}</span></span></a>}</div>
          <BuyBox title={x.title} options={x.options} lowAt={s.lowStock} offers={mine} guide={!!guide} variants={variants.map((v) => ({ id: v.id, o: [v.o1, v.o2, v.o3], price: v.price, mrp: v.mrp, qty: v.qty, free: !v.track || v.backorder, image: v.image }))} />
          <p className="rowx"><Heart id={x.id} title={x.title} label /><Share title={x.title} /></p>
          <ul className="stack" style={{ '--gap': '.7rem' } as any}>
            {store.tryAtDoor && <li className="rowx" style={{ flexWrap: 'nowrap' }}><Icon n="hanger" /><span>Near our shops, try it at your door and hand back what does not fit</span></li>}
            {s.returnDays > 0 && <li className="rowx" style={{ flexWrap: 'nowrap' }}><Icon n="return" /><span>{s.exchange ? 'Return or exchange' : 'Returns'} within {s.returnDays} days</span></li>}
            {store.phone && s.whatsappButton && <li className="rowx" style={{ flexWrap: 'nowrap' }}><Icon n="chat" /><a className="link" rel="noopener" href={`https://wa.me/${store.phone}?text=${encodeURIComponent(`Hi, I have a question about "${x.title}" (${store.url}/p/${x.handle})`)}`}>Ask about this on WhatsApp</a></li>}
          </ul>
          {x.description && <div className="prose"><Prose text={x.description} base={base} /></div>}
          {x.attrs.length > 0 && <dl className="specs">{x.attrs.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        </div>
      </article></div>
    {guide && <div id="size-guide" popover="auto" className="sheet right"><div className="sheet-head"><h2>{guide.title}</h2><button type="button" className="round" popoverTarget="size-guide" popoverTargetAction="hide" aria-label="Close"><Icon n="x" /></button></div><div className="prose" style={{ padding: '0 1.25rem 2rem' }}><Prose text={guide.body} base={base} /></div></div>}
    {R && R.n > 0 && <section className="sec" id="reviews"><div className="wrap revs"><div className="stack"><h2>What buyers say</h2><div className="rowx"><b className="big">{R.avg}</b><div><Stars avg={R.avg} size="1.3rem" /><p className="small mute">{plural(R.n, 'review')}, all from people who bought it here</p></div></div>
      <dl className="starbars">{[5, 4, 3, 2, 1].map((n) => <div key={n}><dt>{n} {n === 1 ? 'star' : 'stars'}</dt><dd aria-label={`${count(R.stars[n - 1]!)}`}><i style={{ width: `${(R.stars[n - 1]! / R.n) * 100}%` }} /></dd><dd className="nums small mute">{count(R.stars[n - 1]!)}</dd></div>)}</dl></div>
      <div><ul>{seen!.list.map((r) => <ReviewItem key={r.id} r={r} shop={store.name} />)}</ul>{R.n > seen!.list.length && <MoreReviews product={x.id} after={seen!.list.at(-1)!.id} total={R.n} shop={store.name} />}</div></div></section>}
    {pair.length > 0 && <section className="sec"><div className="wrap"><div className="head"><h2>Often bought together</h2></div><Grid cards={pair} base={base} className="strip" eager={0} /></div></section>}
    {more.length > 0 && <section className="sec"><div className="wrap"><div className="head"><h2>You may also like</h2></div><Grid cards={more} base={base} className="strip" eager={0} /></div></section>}
    <Seen base={base} id={x.id} /><Suspense><Beacon productId={x.id} /></Suspense><Json data={productLd(store as any, store.url, x as any, variants as any, seen ?? undefined)} /><Json data={crumbs(store.url, [['Home', '/'], ...(home ? [[home.title, `/c/${home.handle}`] as [string, string]] : []), [x.title, `/p/${x.handle}`]])} />
    <noscript><p className="wrap">{money(x.price)}. Turn on JavaScript to order, or call us.</p></noscript>
  </>
}
