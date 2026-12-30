'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { money } from '#core/format.ts'
import { openState } from '#core/geo.ts'
import type { Card, Hours } from '#core/types.ts'
import { Icon } from '#ui/icon.tsx'
import { hit, post } from './bag.tsx'
import { A } from './link.tsx'

export function Beacon({ productId }: { productId?: number }) {
  const path = usePathname()
  useEffect(() => { const t = setTimeout(() => hit(productId ? 'product' : 'view', { productId }), 400); return () => clearTimeout(t) }, [path, productId])
  return null
}
export function OpenNow({ is_open, hours, tz }: { is_open: boolean; hours: Hours; tz: string }) {
  const [s, set] = useState<{ open: boolean; label: string } | null>(null)
  useEffect(() => { const f = () => set(openState({ is_open, hours }, tz)); f(); const t = setInterval(f, 60_000); return () => clearInterval(t) }, [is_open, hours, tz])
  return <span className={`dot small ${s?.open ? 'on' : ''}`}>{s?.label ?? 'Opening hours'}</span>
}
export function Countdown({ ends }: { ends: string }) {
  const [left, set] = useState<number | null>(null)
  useEffect(() => { const at = new Date(/[Z+]/.test(ends.slice(10)) ? ends : `${ends}:00+05:30`).getTime(), f = () => set(Math.max(0, at - Date.now())); f(); const t = setInterval(f, 1000); return () => clearInterval(t) }, [ends])
  if (left === 0) return <p className="mute">This offer has ended.</p>
  const s = Math.floor((left ?? 0) / 1000), p: [number, string][] = [[Math.floor(s / 86400), 'days'], [Math.floor(s / 3600) % 24, 'hours'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'sec']]
  return <div className="clock" role="timer" aria-label="Time left" style={{ visibility: left == null ? 'hidden' : undefined }}>{p.map(([n, l]) => <div key={l}><b>{String(n).padStart(2, '0')}</b>{l}</div>)}</div>
}
/** "Ends in 2 h 14 min", for offers that are nearly over. */
export function Left({ ends }: { ends: number }) {
  const [t, set] = useState<string | null>(null)
  useEffect(() => { const f = () => { const m = Math.max(0, Math.floor((ends - Date.now()) / 60000)); set(m >= 2880 ? `Ends in ${Math.floor(m / 1440)} days` : m >= 60 ? `Ends in ${Math.floor(m / 60)} h ${m % 60} min` : m > 0 ? `Ends in ${m} min` : 'Ending now') }; f(); const i = setInterval(f, 30_000); return () => clearInterval(i) }, [ends])
  return <span className="bad small">{t ?? '\u00a0'}</span>
}
export function Copy({ text, small }: { text: string; small?: boolean }) {
  const [done, set] = useState(false)
  return <button type="button" className={small ? 'ticket sm' : 'ticket'} onClick={() => { void navigator.clipboard?.writeText(text); set(true); setTimeout(() => set(false), 1800) }}>{text}<Icon n={done ? 'check' : 'copy'} size={18} /><span className="sr" aria-live="polite">{done ? 'Copied' : 'Copy code'}</span></button>
}
type Tabs = { base: string; bag: React.ReactNode }
export const TabLinks = (p: Tabs) => <TabNav {...p} at={usePathname().slice(p.base.length) || '/'} />
export function TabNav({ base, bag, at }: Tabs & { at: string }) {
  const on = (p: string) => (p === '/' ? at === '/' : at.startsWith(p)) || undefined
  const tab = (p: string, n: 'home' | 'grid' | 'search' | 'user', label: string, match = p) => <A href={base + (p === '/' ? '/' : p)} aria-current={on(match) && 'page'}><Icon n={n} size={24} /><span>{label}</span></A>
  return <nav className="tabs" aria-label="Main">{tab('/', 'home', 'Home')}{tab('/c/all', 'grid', 'Shop', '/c/')}{tab('/search', 'search', 'Search')}{bag}{tab('/account', 'user', 'Orders')}</nav>
}
/** Shows the picture first and loads YouTube only when someone wants to watch, so the page stays fast and nobody is tracked. */
export function Video({ id, title }: { id: string; title: string }) {
  const [on, set] = useState(false)
  return <div className="video">{on ? <iframe src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`} title={title || 'Video'} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen /> : <button type="button" onClick={() => set(true)} aria-label={`Play video${title ? `: ${title}` : ''}`}><img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" loading="lazy" /><span><svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5v14l11-7z" /></svg></span></button>}</div>
}
export const PrintPage = () => <button type="button" className="btn quiet slim" onClick={() => print()}>Print or save</button>
export function SortBox({ value, options }: { value: string; options: [string, string][] }) {
  const router = useRouter()
  return <label><span className="sr">Sort by</span><select value={value} onChange={(e) => { const u = new URL(location.href); if (e.target.value === 'featured') u.searchParams.delete('sort'); else u.searchParams.set('sort', e.target.value); u.searchParams.delete('page'); router.push(u.pathname + u.search, { scroll: false }) }}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
}
/** Fades in results as you type. Older answers that arrive late are ignored. */
export function SearchBox({ base, slug, initial = '', children }: { base: string; slug: string; initial?: string; children?: React.ReactNode }) {
  const [q, setQ] = useState(initial), [r, setR] = useState<{ q: string; cards: Card[]; collections: { handle: string; title: string }[]; total: number; fuzzy: boolean } | null>(null), n = useRef(0), router = useRouter()
  useEffect(() => {
    const s = q.trim(), mine = ++n.current
    if (s.length < 2 || s === initial) { setR(null); return }
    const t = setTimeout(async () => { const d = await fetch(`/api/store/${slug}/suggest?q=${encodeURIComponent(s)}`).then((x) => x.json(), () => null); if (mine === n.current && d) setR({ ...d, q: s }) }, 110)
    return () => clearTimeout(t)
  }, [q, slug, initial])
  const go = (s: string) => { if (s.trim()) { hit('search', { term: s.trim(), found: r?.total ?? 0 }); router.push(`${base}/search?q=${encodeURIComponent(s.trim())}`) } }
  return <>
    <form className="seek" role="search" action={`${base}/search`} onSubmit={(e) => { e.preventDefault(); go(q) }}><Icon n="search" /><input type="search" name="q" aria-label="Search" placeholder="What are you looking for?" autoFocus={!initial} autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} />{q && <button type="button" className="round" aria-label="Clear" onClick={() => setQ('')}><Icon n="x" /></button>}</form>
    {r ? <div className="sug" style={{ paddingTop: '1rem' }} aria-live="polite">
      {r.collections.map((c) => <A key={c.handle} href={`${base}/c/${c.handle}`} style={{ gridTemplateColumns: '1fr auto' }}><span className="t">{c.title}</span><span className="mute small">Collection</span></A>)}
      {r.fuzzy && r.cards.length > 0 && <p className="mute" style={{ padding: '.6rem 0' }}>Nothing matches “{r.q}” exactly. Did you mean one of these?</p>}
      {r.cards.map((c) => <A key={c.id} href={`${base}/p/${c.handle}`}>{c.image ? <img src={`${c.image.src}/240.webp`} alt="" width={48} height={58} /> : <span />}<span className="t">{c.title}</span><span className="nums">{money(c.price)}</span></A>)}
      {!r.cards.length && !r.collections.length && <p className="mute" style={{ padding: '1.5rem 0' }}>Nothing matches “{r.q}”. Try a shorter word, or the kind of thing you want.</p>}
      {r.total > r.cards.length && <button type="button" className="link" style={{ padding: '1rem 0', justifySelf: 'start' }} onClick={() => go(q)}>See all {r.total} results</button>}
    </div> : children}
  </>
}
export function FindOrder({ base }: { base: string }) {
  const [e, set] = useState(''), [busy, setBusy] = useState(false), router = useRouter()
  return <form className="stack" onSubmit={async (ev) => { ev.preventDefault(); setBusy(true); const d = await post('find', Object.fromEntries(new FormData(ev.currentTarget))); setBusy(false); if (d.token) router.push(`${base}/o/${d.token}`); else set(d.error ?? 'Not found') }}>
    <label className="f"><span>Order number</span><input name="number" inputMode="numeric" required placeholder="1042" /></label><label className="f"><span>Mobile number you ordered with</span><input name="phone" type="tel" autoComplete="tel" required placeholder="98300 11223" /></label>
    {e && <p className="msg" role="alert">{e}</p>}<button className="btn" disabled={busy}>{busy ? 'Looking…' : 'Find my order'}</button>
  </form>
}
