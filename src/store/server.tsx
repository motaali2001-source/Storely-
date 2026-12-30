import { notFound, permanentRedirect } from 'next/navigation'
import { site as siteParam } from 'next/root-params'
import { Suspense, type ReactNode } from 'react'
import { cx, phonePretty } from '#core/format.ts'
import { ld } from '#core/seo.ts'
import { Icon } from '#ui/icon.tsx'
import { bare, Photo } from '#ui/photo.tsx'
import { getMove, getStore, parseSite, type PublicStore } from '#web/data.ts'
import { BagButton, BagDrawer } from './bag.tsx'
import { TabLinks, TabNav } from './bits.tsx'
import { A } from './link.tsx'
import { NewsForm } from './news.tsx'
import { SavedLink } from './saved.tsx'
export { Grid, Stars, Tile } from './tile.tsx'

export type Ctx = { store: PublicStore; base: string }
export async function ctx(): Promise<Ctx> {
  const { slug, base } = parseSite((await siteParam()) ?? '')
  const store = await getStore(slug)
  if (!store) notFound()
  return { store, base }
}
/** Missing page: send people (and Google) to its new address if it was renamed, otherwise a real 404. */
export async function gone({ store, base }: Ctx, path: string): Promise<never> {
  const to = await getMove(store.id, path)
  if (to) permanentRedirect(base + to)
  notFound()
}
export const at = (base: string, href: string | undefined) => (!href ? base || '/' : /^(https?:|tel:|mailto:)/.test(href) ? href : base + (href.startsWith('/') ? href : `/${href}`))
export const Json = ({ data }: { data: unknown }) => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld(data) }} />

export const Logo = ({ store }: { store: PublicStore }) => <span className="brand">{store.logo ? <img src={`${store.logo}/240.webp`} alt={store.name} width={120} height={40} /> : store.name}</span>
export function Header({ store, base }: Ctx) {
  const t = store.theme, menu = t.menu.filter((m) => m.label)
  return <>
    {store.status === 'paused' ? <p className="note" role="status">We are taking a short break. Look around; ordering opens again soon.</p> : t.announcement?.text && <p className="note">{t.announcement.link ? <a href={at(base, t.announcement.link)}>{t.announcement.text}</a> : t.announcement.text}</p>}
    <header className={cx('top', t.header)}><div className="wrap">
      <div className="menu"><button type="button" className="round" popoverTarget="menu" aria-label="Menu"><Icon n="menu" /></button></div>
      <nav aria-label="Store">{menu.slice(0, 6).map((m) => <A key={m.href + m.label} href={at(base, m.href)}>{m.label}</A>)}</nav>
      <A href={base || '/'} aria-label={`${store.name}, home`}><Logo store={store} /></A>
      <div className="side"><A href={`${base}/search`} className="round wide-only" aria-label="Search"><Icon n="search" size={23} /></A><SavedLink base={base} /><A href={`${base}/account`} className="round wide-only" aria-label="Your account"><Icon n="user" size={23} /></A><BagButton /></div>
    </div></header>
    <div id="menu" popover="auto" className="sheet"><div className="sheet-head"><Logo store={store} /><button type="button" className="round" popoverTarget="menu" popoverTargetAction="hide" aria-label="Close menu"><Icon n="x" /></button></div>
      <nav style={{ padding: '0 1.25rem 2rem' }} aria-label="Menu"><ul className="big">{menu.map((m) => <li key={m.href + m.label}><a href={at(base, m.href)}>{m.label}</a></li>)}</ul>
        <ul className="stack" style={{ paddingTop: '1.5rem' }}>{t.footer.links.map((l) => <li key={l.href}><a href={at(base, l.href)}>{l.label}</a></li>)}{store.phone && <li><a href={`tel:+${store.phone}`}>{phonePretty(store.phone)}</a></li>}</ul></nav></div>
    <Suspense fallback={<TabNav base={base} bag={<BagButton tab />} at="" />}><TabLinks base={base} bag={<BagButton tab />} /></Suspense>
    <BagDrawer base={base} />
  </>
}
export function Footer({ store, base }: Ctx) {
  const f = store.theme.footer, social = ([['Instagram', f.instagram], ['Facebook', f.facebook], ['YouTube', f.youtube]] as const).filter(([, u]) => u)
  return <footer className="foot"><div className="wrap">
    <div className="cols">
      <div><Logo store={store} />{f.about && <p className="mute" style={{ maxWidth: '40ch' }}>{f.about}</p>}{store.mail && <NewsForm name={store.name} />}</div>
      <nav aria-label="Help"><ul>{f.links.map((l) => <li key={l.href}><A href={at(base, l.href)}>{l.label}</A></li>)}{store.blog && !f.links.some((l) => l.href === '/blog') && <li><A href={`${base}/blog`}>Blog</A></li>}{store.settings.gifts.on && store.online && <li><A href={`${base}/gift-cards`}>Gift cards</A></li>}</ul></nav>
      <ul>{store.phone && store.settings.whatsappButton && <li><a href={`https://wa.me/${store.phone}`} rel="noopener">Chat on WhatsApp</a></li>}{store.phone && <li><a href={`tel:+${store.phone}`}>{phonePretty(store.phone)}</a></li>}{store.email && <li><a href={`mailto:${store.email}`}>{store.email}</a></li>}{social.map(([n, u]) => <li key={n}><a href={u} rel="noopener me">{n}</a></li>)}</ul>
    </div>
    <div className="end"><span>{store.legal_name || store.name}{store.gstin && `, GSTIN ${store.gstin}`}</span><span>Prices include all taxes</span></div>
  </div></footer>
}
/** Who is behind the store, as Indian e-commerce rules ask every online shop to show. Read from Settings, so it is always current. */
export function Contact({ store }: { store: PublicStore }) {
  const a = store.address, where = [a.line1, a.city, [a.state, a.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', '), name = store.legal_name || store.name
  const rows: [string, ReactNode][] = [['Business', name], ['Address', where], ['Phone', store.phone && <a href={`tel:+${store.phone}`}>{phonePretty(store.phone)}</a>], ['WhatsApp', store.phone && store.settings.whatsappButton && <a href={`https://wa.me/${store.phone}`} rel="noopener">Send a message</a>], ['Email', store.email && <a href={`mailto:${store.email}`}>{store.email}</a>], ['GSTIN', store.gstin],
    ['Complaints', store.settings.officer && <>{store.settings.officer}. We confirm every complaint within 48 hours and settle it within a month.</>]]
  return <dl className="specs">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
export function Crumbs({ base, items }: { base: string; items: [string, string?][] }) {
  return <nav aria-label="You are here"><ol className="crumbs"><li><A href={base || '/'}>Home</A></li>{items.map(([l, h]) => <li key={l}>{h ? <A href={base + h}>{l}</A> : <span aria-current="page">{l}</span>}</li>)}</ol></nav>
}
export const Cover = ({ src, sizes, eager, alt = '' }: { src: unknown; sizes: string; eager?: boolean; alt?: string }) => (typeof src === 'string' && src ? <Photo img={bare(src, 1600, 1400)} sizes={sizes} eager={eager} alt={alt} /> : null)
