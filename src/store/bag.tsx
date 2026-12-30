'use client'
// The bag lives on the phone, so adding something is instant even on a poor connection.
// The server re-prices it in the background: prices, stock and offers shown here always come from there.
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { count as fmt, money, plural } from '#core/format.ts'
import { Icon } from '#ui/icon.tsx'
import { A } from './link.tsx'
import { bootSaved } from './saved.tsx'

export type BagLine = { v: number; q: number; handle: string; title: string; variant: string; image: string | null; price: number; mrp: number | null; max: number | null; ok: boolean; total: number }
export type Summary = { lines: BagLine[]; items: number; subtotal: number; savings: number; discount: number; coupon: string | null; couponTitle: string | null; couponError: string | null; nudge: string | null; total: number; problem: string | null; freeAbove: number | null }
type Bag = { items: { v: number; q: number }[]; coupon: string; token: string; summary: Summary | null; busy: boolean; open: boolean }
const EMPTY: Bag = { items: [], coupon: '', token: '', summary: null, busy: false, open: false }

let slug = '', bag: Bag = EMPTY, timer: ReturnType<typeof setTimeout> | undefined, seq = 0
const subs = new Set<() => void>()
const emit = (p: Partial<Bag>, save = true) => {
  bag = { ...bag, ...p }
  if (save && slug) try { localStorage.setItem(`bag:${slug}`, JSON.stringify({ items: bag.items, coupon: bag.coupon, token: bag.token })) } catch { /* private mode: the bag still works until the tab closes */ }
  subs.forEach((f) => f())
}
export const shopSlug = () => slug
export function boot(s: string) {
  if (slug === s) return
  slug = s; bootSaved(s)
  try { const x = JSON.parse(localStorage.getItem(`bag:${s}`) ?? 'null'); if (x) emit({ items: x.items ?? [], coupon: x.coupon ?? '', token: x.token ?? '' }, false) } catch { /* unreadable: start empty */ }
  const u = new URL(location.href), r = u.searchParams.get('restore'), cp = u.searchParams.get('cp')
  if (cp) { try { localStorage.setItem(`cp:${s}`, JSON.stringify([cp, Date.now()])) } catch { /* private mode */ } void post('campaign', { cp }); u.searchParams.delete('cp'); if (!r) history.replaceState(null, '', u.pathname + u.search) }
  if (r) void post('restore', { token: r, sig: u.searchParams.get('s') }).then((d) => { if (d?.items) { emit({ items: d.items, token: r, coupon: d.coupon ?? '' }); void sync() } history.replaceState(null, '', u.pathname) })
}
export async function post<T = any>(op: string, body: unknown): Promise<T & { error?: string; field?: string }> {
  try { const r = await fetch(`/api/store/${slug}/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return await r.json() } catch { return { error: 'You seem to be offline. Check your connection and try again.' } as any }
}
export async function sync() {
  const mine = ++seq
  emit({ busy: true }, false)
  const d = await post<{ token: string; summary: Summary }>('bag', { items: bag.items, coupon: bag.coupon, token: bag.token })
  if (mine !== seq) return
  if (d.error) return emit({ busy: false }, false)
  // Lines the shop has removed since the last visit drop out here.
  const live = new Set(d.summary.lines.map((l) => l.v))
  emit({ busy: false, token: d.token, summary: d.summary, items: bag.items.filter((i) => live.has(i.v)) })
}
const later = () => { clearTimeout(timer); timer = setTimeout(sync, 220) }
export const actions = {
  add(v: number, q = 1) { const at = bag.items.find((i) => i.v === v); emit({ items: at ? bag.items.map((i) => (i.v === v ? { v, q: Math.min(99, i.q + q) } : i)) : [...bag.items, { v, q }], open: true }); void sync(); void hit('cart') },
  addAll(items: { v: number; q: number }[]) { emit({ items: [...bag.items.map((i) => { const x = items.find((y) => y.v === i.v); return x ? { v: i.v, q: Math.min(99, i.q + x.q) } : i }), ...items.filter((x) => !bag.items.some((i) => i.v === x.v))], open: true }); void sync(); void hit('cart') },
  set(v: number, q: number) { emit({ items: q < 1 ? bag.items.filter((i) => i.v !== v) : bag.items.map((i) => (i.v === v ? { v, q } : i)), summary: bag.summary && { ...bag.summary, lines: q < 1 ? bag.summary.lines.filter((l) => l.v !== v) : bag.summary.lines.map((l) => (l.v === v ? { ...l, q, total: l.price * q } : l)) } }); later() },
  coupon(c: string) { emit({ coupon: c.trim().toUpperCase() }); return sync() },
  open(open: boolean) { emit({ open }, false); if (open) void sync() },
  clear() { emit({ items: [], coupon: '', token: '', summary: null }) },
}
export function useBag() { return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => bag, () => EMPTY) }

/** Counts a visit without cookies or personal data. */
export function hit(kind: 'view' | 'product' | 'cart' | 'checkout' | 'search', extra: Record<string, unknown> = {}) {
  try {
    const day = new Date().toDateString(), first = localStorage.getItem(`day:${slug}`) !== day
    if (first) localStorage.setItem(`day:${slug}`, day)
    let sid = sessionStorage.getItem('sid'); if (!sid) sessionStorage.setItem('sid', (sid = Math.random().toString(36).slice(2, 12)))
    const p = new URLSearchParams(location.search)
    if (p.get('utm_source')) sessionStorage.setItem('utm', p.get('utm_source')!)
    if (!sessionStorage.getItem('ref')) sessionStorage.setItem('ref', document.referrer || '-')
    navigator.sendBeacon(`/api/store/${slug}/hit`, JSON.stringify({ kind, path: location.pathname, sid, first, ref: sessionStorage.getItem('ref'), utm: sessionStorage.getItem('utm') ?? '', phone: matchMedia('(max-width: 800px)').matches, ...extra }))
  } catch { /* counting must never break shopping */ }
}
/** The campaign that brought them, for a week. */
export const campaign = () => { try { const [cp, at] = JSON.parse(localStorage.getItem(`cp:${slug}`) ?? '[]'); return cp && Date.now() - at < 7 * 864e5 ? String(cp) : '' } catch { return '' } }
export const source = () => { try { return { ref: sessionStorage.getItem('ref') ?? '', utm: sessionStorage.getItem('utm') ?? '' } } catch { return { ref: '', utm: '' } } }

export function Boot({ slug: s }: { slug: string }) { useEffect(() => boot(s), [s]); return null }
export function BagButton({ tab }: { tab?: boolean }) {
  const n = useBag().items.reduce((a, i) => a + i.q, 0)
  return <button type="button" className={tab ? undefined : 'round'} onClick={() => actions.open(true)} aria-label={`Bag, ${plural(n, 'item')}`}><Icon n="bag" size={tab ? 24 : 23} />{n > 0 && <span className="count" aria-hidden>{n}</span>}{tab && <span>Bag</span>}</button>
}
export function Qty({ q, max, set, label }: { q: number; max: number | null; set: (n: number) => void; label: string }) {
  return <span className="qty" role="group" aria-label={label}><button type="button" onClick={() => set(q - 1)} aria-label={q === 1 ? 'Remove' : 'One less'}><Icon n={q === 1 ? 'trash' : 'minus'} size={18} /></button><span aria-live="polite">{q}</span><button type="button" onClick={() => set(q + 1)} disabled={max != null && q >= max} aria-label="One more"><Icon n="plus" size={18} /></button></span>
}
export function Lines({ base, lines }: { base: string; lines: BagLine[] }) {
  return <ul>{lines.map((l) => <li className="line" key={l.v}>
    {l.image ? <img src={`${l.image}/240.webp`} alt="" width={80} height={100} /> : <span />}
    <A href={`${base}/p/${l.handle}`}>{l.title}</A><span className="p">{money(l.total)}</span>
    <span className="mute small">{l.variant}</span><span />
    <Qty q={l.q} max={l.max} set={(n) => actions.set(l.v, n)} label={`Quantity of ${l.title}`} />
    {!l.ok && <span className="warn">{l.max ? `Only ${l.max} left` : 'Sold out. Remove it to continue.'}</span>}
  </li>)}</ul>
}
export function Coupon({ error }: { error?: string | null }) {
  const b = useBag(), s = b.summary, why = error ?? s?.couponError, box = useRef<HTMLInputElement>(null), apply = () => void actions.coupon(box.current?.value ?? '')
  if (!why && s?.coupon && s.discount + (s.couponTitle ? 1 : 0) > 0) return <p className="rowx apart" style={{ flexWrap: 'nowrap' }}><span className="good"><b>{s.coupon}</b> {s.couponTitle}</span>{b.coupon && <button type="button" className="link" onClick={() => actions.coupon('')}>Remove</button>}</p>
  // Not a form: at the checkout it stands inside one, and HTML allows no form in a form.
  return <div className="f">
    <span className="rowx" style={{ flexWrap: 'nowrap' }}><input ref={box} placeholder="Discount code" aria-label="Discount code" autoCapitalize="characters" enterKeyHint="done" defaultValue={b.coupon} key={b.coupon} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply() } }} /><button type="button" className="btn quiet" onClick={apply}>Apply</button></span>
    {why && <em role="alert">{why}</em>}
  </div>
}
export function BagDrawer({ base }: { base: string }) {
  const b = useBag(), ref = useRef<HTMLDialogElement>(null), s = b.summary, n = b.items.length
  useEffect(() => { const d = ref.current!; if (b.open && !d.open) d.showModal(); if (!b.open && d.open) d.close() }, [b.open])
  const left = s?.freeAbove != null ? s.freeAbove - (s.subtotal - s.discount) : null
  return <dialog ref={ref} className="sheet right" aria-label="Your bag" onClose={() => actions.open(false)} onClick={(e) => { if (e.target === ref.current) actions.open(false) }}>
    <div className="sheet-head"><h2>Your bag</h2><button type="button" className="round" onClick={() => actions.open(false)} aria-label="Close"><Icon n="x" /></button></div>
    {!n ? <div className="empty"><Icon n="bag" size={40} /><h2>Nothing here yet</h2><p>Things you add will wait for you here, even if you close the page.</p><A className="btn" href={`${base}/c/all`} onClick={() => actions.open(false)}>Start shopping</A></div>
      : <><div style={{ padding: '0 1.25rem' }}>
        {left != null && <p className="small" style={{ paddingBottom: '.5rem' }}>{left > 0 ? `Add ${money(left)} more for free delivery.` : <span className="good">Your delivery is free.</span>}</p>}
        {s ? <Lines base={base} lines={s.lines} /> : <p className="mute" style={{ padding: '2rem 0' }}>Checking prices for {fmt(n)} {n === 1 ? 'item' : 'items'}…</p>}
        {s?.nudge && <p className="box small" style={{ margin: '.75rem 0', padding: '.6rem .8rem' }}>{s.nudge.replace(/^./, (c) => c.toUpperCase())}.</p>}
      </div>
      <div className="bagfoot"><Coupon />
        <dl className="sums">{!!s?.discount && <><dt>Discount</dt><dd className="good">−{money(s.discount)}</dd></>}<dt className="tot">Total</dt><dd className="tot">{s ? money(s.subtotal - s.discount) : '…'}</dd></dl>
        {s?.problem && <p className="bad small" role="alert">{s.problem}</p>}
        <A className="btn wide" href={`${base}/checkout`} aria-disabled={!!s?.problem} onClick={(e) => { if (s?.problem) e.preventDefault(); else actions.open(false) }}>Check out</A>
      </div></>}
  </dialog>
}
