import { directions } from '#core/maps.ts'
import { phonePretty } from '#core/format.ts'
import { faqLd } from '#core/seo.ts'
import type { Section } from '#core/types.ts'
import { Icon, isIcon } from '#ui/icon.tsx'
import { getPosts, getPraise, getRow } from '#web/data.ts'
import { NewsForm } from './news.tsx'
import { PostList } from './posts.tsx'
import { Copy, Countdown, OpenNow, Video } from './bits.tsx'
import { A } from './link.tsx'
import { Prose } from './prose.tsx'
import { at, Cover, Grid, Json, Stars, type Ctx } from './server.tsx'

const s = (v: unknown) => (typeof v === 'string' ? v : ''), list = <T,>(v: unknown) => (Array.isArray(v) ? v : []) as T[], n = (v: unknown, d: number) => Math.min(24, Math.max(1, Number(v) || d))

export async function Sections({ store, base, sections, preview }: Ctx & { sections: Section[]; preview?: boolean }) {
  const out = await Promise.all(sections.filter((x) => !x.hidden).map(async (x, i) => {
    const first = i === 0, body = await render(x, first, { store, base })
    return body && (preview ? <div key={x.id} data-section={x.id}>{body}</div> : <Keep key={x.id}>{body}</Keep>)
  }))
  return <>{out}</>
}
const Keep = ({ children }: { children: React.ReactNode }) => children

async function render(x: Section, first: boolean, { store, base }: Ctx) {
  const H = first ? 'h1' : 'h2'
  switch (x.type) {
    case 'hero': return <section className={x.layout === 'cover' ? 'hero cover' : 'hero'}>
      {s(x.image) && <div className="pic"><Cover src={x.image} sizes={x.layout === 'cover' ? '100vw' : '(min-width: 56rem) 52vw, 100vw'} eager={first} /></div>}
      <div className="say"><H>{s(x.title)}</H>{s(x.text) && <p>{s(x.text)}</p>}{s(x.button) && <A className="btn" href={at(base, s(x.href))}>{s(x.button)}</A>}</div>
    </section>
    case 'promise': return <section className="promise" aria-label="Why shop here"><ul className="wrap">{list<{ icon: string; title: string; text: string }>(x.items).map((p) => <li key={p.title}><Icon n={isIcon(p.icon) ? p.icon : 'check'} size={28} /><b>{p.title}</b><span>{p.text}</span></li>)}</ul></section>
    case 'collections': {
      const cs = store.collections.filter((c) => c.handle !== 'all' && c.image).slice(0, n(x.limit, 6))
      return cs.length > 0 && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2></div><div className="shelves" data-n={cs.length}>{cs.map((c) => <A key={c.id} href={`${base}/c/${c.handle}`}><figure><Cover src={c.image} sizes="(min-width: 56rem) 38rem, 48vw" /></figure>{c.title}</A>)}</div></div></section>
    }
    case 'products': {
      const cards = await getRow(store.id, s(x.source) || 'new', s(x.collection), n(x.limit, 8))
      const more = x.source === 'collection' && s(x.collection) ? `/c/${s(x.collection)}` : x.source === 'best' ? '/c/all?sort=best' : x.source === 'offers' ? '/c/all?sort=off' : '/c/all'
      return cards.length > 0 && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2><A className="link" href={base + more}>See all</A></div><Grid cards={cards} base={base} className="strip" eager={first ? 4 : 0} /></div></section>
    }
    case 'offer': return <section className="offer"><div className="wrap"><div className="stack" style={{ '--gap': '.7rem' } as any}><h2>{s(x.title)}</h2><p className="mute">{s(x.text)}</p></div>{s(x.code) ? <Copy text={s(x.code)} /> : s(x.button) ? <A className="btn" href={at(base, s(x.href))}>{s(x.button)}</A> : null}{s(x.ends) && <Countdown ends={s(x.ends)} />}</div></section>
    case 'banner': return <section className={`sec story`}><div className={`wrap ${x.side === 'right' ? 'flip' : ''}`}>{s(x.image) ? <div><Cover src={x.image} sizes="(min-width: 56rem) 38rem, 100vw" /></div> : <div className="hero" />}<div className="stack" style={{ justifyItems: 'start' }}><h2>{s(x.title)}</h2><p className="mute" style={{ fontSize: '1.1rem', maxWidth: '46ch' }}>{s(x.text)}</p>{s(x.button) && <A className="btn quiet" href={at(base, s(x.href))}>{s(x.button)}</A>}</div></div></section>
    case 'outlets': return store.outlets.some((o) => o.address.line1) && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2></div><ul className="shops">{store.outlets.map((o) => <li key={o.id}><h3>{o.name}</h3><OpenNow is_open={o.is_open} hours={o.hours} tz={store.timezone} /><p className="mute">{[o.address.line1, o.address.city, o.pincode].filter(Boolean).join(', ')}</p><p className="rowx">{directions(o) && <a className="link" href={directions(o)!} rel="noopener">Directions</a>}{o.phone && <a className="link" href={`tel:+${o.phone}`}>{phonePretty(o.phone)}</a>}</p></li>)}</ul></div></section>
    case 'faq': { const items = list<{ q: string; a: string }>(x.items).filter((f) => f.q && f.a); return items.length > 0 && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2></div><div className="faq">{items.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div></div><Json data={faqLd(x)} /></section> }
    case 'reviews': { const list = await getPraise(store.id, n(x.limit, 6)); return list.length > 1 && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2></div><ul className="praise">{list.map((r) => <li key={r.id}><Stars avg={r.stars} /><p>{r.body}</p><p className="small mute">{r.name}, about <A className="link" href={`${base}/p/${r.handle}`}>{r.title}</A></p></li>)}</ul></div></section> }
    case 'posts': { const { posts } = await getPosts(store.id); return posts.length > 0 && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2><A className="link" href={`${base}/blog`}>Read more</A></div><PostList posts={posts.slice(0, n(x.limit, 3))} base={base} tz={store.timezone} /></div></section> }
    case 'news': return store.mail && <section className="offer"><div className="wrap" style={{ gridTemplateColumns: undefined }}><div className="stack" style={{ '--gap': '.7rem' } as any}><h2>{s(x.title)}</h2><p className="mute">{s(x.text)}</p></div><NewsForm name={store.name} plain /></div></section>
    case 'video': { const id = /(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/.exec(s(x.url))?.[1]; return id && <section className="sec"><div className="wrap"><div className="head"><h2>{s(x.title)}</h2></div><Video id={id} title={s(x.title)} /></div></section> }
    case 'gallery': { const imgs = list<{ image: string; href: string; text: string }>(x.items).filter((i) => i.image); return imgs.length > 0 && <section className="sec"><div className="wrap">{s(x.title) && <div className="head"><h2>{s(x.title)}</h2></div>}<div className="gallery">{imgs.map((i) => { const pic = <Cover src={i.image} sizes="(min-width: 56rem) 24vw, 48vw" alt={i.text} />; return i.href ? <A key={i.image} href={at(base, i.href)}>{pic}</A> : <div key={i.image}>{pic}</div> })}</div></div></section> }
    case 'text': return <section className="sec"><div className="wrap prose"><h2 style={{ fontSize: '2rem' }}>{s(x.title)}</h2><Prose text={s(x.text)} base={base} /></div></section>
    default: return null
  }
}
