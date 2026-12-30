'use client'
import { startTransition, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { renderSVG } from 'uqr'
import { money } from '#core/format.ts'
import { ActionForm, Dialog, Field, Refresh, Submit, toast, type FormState } from '#ui/client.tsx'
import type { Img } from '#core/types.ts'
import { CrewCamera } from './forms.tsx'
import { Icon } from '#ui/icon.tsx'
import { Thumb } from '#ui/kit.tsx'
import { crewIn, riderDone, riderFailed, riderOnline, shopOpen, shopProblem, shopStock } from './actions.ts'

export function CrewDoor({ slug, kind, name }: { slug: string; kind: 'seller' | 'rider'; name: string }) {
  return <div className="crewdoor"><div><h1>{name}</h1><p>{kind === 'seller' ? 'For the people behind the counter' : 'For riders'}</p></div><ActionForm action={crewIn.bind(null, slug, kind)} className="stack"><Field s={{ k: 'phone', label: 'Your mobile number', type: 'tel', pre: '+91', auto: 'tel-national', req: true }} /><Field s={{ k: 'pin', label: '6-digit PIN', type: 'password', req: true, auto: 'current-password', max: 6 }} /><Submit className="b pri big wide">Sign in</Submit></ActionForm></div>
}
export function Toggle({ slug, kind, on }: { slug: string; kind: 'open' | 'online'; on: boolean }) {
  // The switch moves at once and moves back if the answer is no, for example while a rider still carries an order.
  const [v, set] = useState(on), [busy, go] = useTransition()
  useEffect(() => set(on), [on])
  const flip = (x: boolean) => { set(x); go(async () => { const f = new FormData(); if (x) f.set(kind === 'open' ? 'open' : 'on', '1'); const r = await (kind === 'open' ? shopOpen(slug, {}, f) : riderOnline(slug, {}, f)).catch(() => ({ error: 'No connection. Try again.' }) as FormState); if (r.error) { toast(r.error, true); set(!x) } else if (r.ok) toast(r.ok) }) }
  return <label className="sw"><input type="checkbox" role="switch" checked={v} disabled={busy} onChange={(e) => flip(e.target.checked)} /><span className="strong">{kind === 'open' ? (v ? 'Open' : 'Closed') : v ? 'On duty' : 'Off duty'}</span></label>
}
/** Rings and shakes the phone when a new order comes in, even if nobody is looking at it. */
export function Bell({ count, label }: { count: number; label: string }) {
  const last = useRef<number | null>(null), ctx = useRef<AudioContext | null>(null)
  useEffect(() => { const wake = () => { ctx.current ??= new AudioContext(); void ctx.current.resume() }; addEventListener('pointerdown', wake, { once: true }); return () => removeEventListener('pointerdown', wake) }, [])
  useEffect(() => {
    if (last.current != null && count > last.current) {
      navigator.vibrate?.([250, 120, 250]); const c = ctx.current
      if (c) [0, 0.22, 0.44].forEach((t, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = [880, 1108, 1318][i]!; g.gain.setValueAtTime(0.0001, c.currentTime + t); g.gain.exponentialRampToValueAtTime(0.35, c.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + t + 0.5); o.connect(g).connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.55) })
      toast(label)
    }
    last.current = count; document.title = count ? `(${count}) ${document.title.replace(/^\(\d+\) /, '')}` : document.title.replace(/^\(\d+\) /, '')
  }, [count, label])
  return <Refresh every={12_000} />
}
/** Sends the rider's position while online, at most every 20 seconds, and only when it has changed. */
export function Tracker({ slug, on }: { slug: string; on: boolean }) {
  useEffect(() => {
    if (!on || !navigator.geolocation) return
    let sent = 0, at = [0, 0]
    const id = navigator.geolocation.watchPosition(({ coords: { latitude: a, longitude: b } }) => { const t = Date.now(); if (t - sent < 20_000 || (Math.abs(a - at[0]!) < 0.0002 && Math.abs(b - at[1]!) < 0.0002 && t - sent < 120_000)) return; sent = t; at = [a, b]; void fetch(`/api/crew/${slug}`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: a, lng: b }) }).catch(() => {}) }, () => {}, { enableHighAccuracy: true, maximumAge: 15_000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [slug, on])
  return null
}
export const Problem = ({ slug, parcel }: { slug: string; parcel: number }) => <Dialog label="Problem" className="b" title="What is wrong?">{(close) => <ActionForm action={shopProblem.bind(null, slug)} onDone={close} className="stack"><input type="hidden" name="parcel" value={parcel} /><Field s={{ k: 'why', label: 'Tell the store', placeholder: 'Size M is damaged, only L left', type: 'textarea' }} /><Submit>Send</Submit></ActionForm>}</Dialog>
export function StockRow({ slug, id, title, qty }: { slug: string; id: number; title: string; qty: number }) {
  const [n, set] = useState(qty), t = useRef<ReturnType<typeof setTimeout>>(undefined), save = (v: number) => { const x = Math.max(0, v); set(x); clearTimeout(t.current); t.current = setTimeout(() => startTransition(async () => { const r = await shopStock(slug, id, x); if (r.error) { toast(r.error, true); set(qty) } }), 700) }
  return <div className="rowx nowr apart" style={{ paddingBlock: '.35rem' }}><span>{title}</span><span className="rowx nowr"><button type="button" className="b sq" aria-label="One less" disabled={!n} onClick={() => save(n - 1)}><Icon n="minus" size={18} /></button><input className="in" inputMode="numeric" aria-label={`Stock of ${title}`} value={n} onChange={(e) => save(Number(e.target.value.replace(/\D/g, '')) || 0)} style={{ width: '3.6rem', textAlign: 'center', fontWeight: 700, color: n ? undefined : 'var(--bad)' }} /><button type="button" className="b sq" aria-label="One more" onClick={() => save(n + 1)}><Icon n="plus" size={18} /></button></span></div>
}
type Item = { id: number; title: string; variant: string; image: string | null; qty: number; total: number }
/** At the door: hand back, pay, code. The amount changes as items go back in the bag. */
export function DoorForm({ slug, parcel, items, tryOn, extra, credit, unpaid, upi, minutes }: { slug: string; parcel: number; items: Item[]; tryOn: boolean; extra: number; credit: number; unpaid: boolean; upi: { id: string; name: string; note: string } | null; minutes: number }) {
  const [back, setBack] = useState<Record<number, number>>({}), [how, setHow] = useState<'cash' | 'upi'>('cash'), [proof, setProof] = useState<Img | null>(null), [end, setEnd] = useState<number | null>(null), [, tick] = useState(0)
  useEffect(() => { if (!end) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t) }, [end])
  const kept = items.some((i) => i.qty - (back[i.id] ?? 0) > 0), due = !unpaid || !kept ? 0 : Math.max(0, items.reduce((a, i) => a + Math.round((i.total * (i.qty - (back[i.id] ?? 0))) / i.qty), 0) + extra - credit), left = end ? Math.max(0, Math.round((end - Date.now()) / 1000)) : 0
  const qr = useMemo(() => (upi && due ? renderSVG(`upi://pay?pa=${encodeURIComponent(upi.id)}&pn=${encodeURIComponent(upi.name)}&am=${(due / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(upi.note)}`, { border: 1 }) : ''), [upi, due])
  return <Dialog label="At the door" className="b mari big wide" title="At the door">{(close) => <ActionForm action={riderDone.bind(null, slug)} onDone={(s) => s.data?.done && close()} className="stack"><input type="hidden" name="parcel" value={parcel} />
    {tryOn && <><div className="rowx apart"><b className="strong">What are they handing back?</b>{end ? <span className={left ? 'strong' : 'bad strong'}>{left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left` : 'Time is up'}</span> : <button type="button" className="b sm" onClick={() => setEnd(Date.now() + minutes * 60_000)}><Icon n="clock" size={16} />Start {minutes} min</button>}</div>
      {items.map((i) => { const n = back[i.id] ?? 0; return <div key={i.id} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Thumb src={i.image} /><span>{i.title}<br /><span className="mute">{[i.variant, money(i.total)].filter(Boolean).join(', ')}</span></span><span className="rowx nowr" style={{ '--gap': '.35rem', gridRow: '1', gridColumn: '3' } as any}><button type="button" className="b sq" aria-label="Keep one more" disabled={!n} onClick={() => setBack({ ...back, [i.id]: n - 1 })}><Icon n="minus" size={18} /></button><b style={{ minWidth: '2ch', textAlign: 'center' }}>{n}</b><button type="button" className="b sq" aria-label="Hand one back" disabled={n >= i.qty} onClick={() => setBack({ ...back, [i.id]: n + 1 })}><Icon n="plus" size={18} /></button></span><input type="hidden" name={`back:${i.id}`} value={n} /></div> })}</>}
    {unpaid && <p className="due cash">{due ? 'Collect' : 'Nothing to collect'}<b>{money(due)}</b></p>}{!unpaid && <p className="due">Already paid<b>{money(0)}</b></p>}
    {due > 0 && <><input type="hidden" name="how" value={how} /><div className="rowx nowr"><button type="button" className={how === 'cash' ? 'b pri wide' : 'b wide'} aria-pressed={how === 'cash'} onClick={() => setHow('cash')}><Icon n="cash" size={20} />Cash</button>{upi && <button type="button" className={how === 'upi' ? 'b pri wide' : 'b wide'} aria-pressed={how === 'upi'} onClick={() => setHow('upi')}>UPI</button>}</div>{how === 'upi' && upi && <div style={{ display: 'grid', justifyItems: 'center', gap: '.4rem' }}><div style={{ width: '13rem', background: '#fff', padding: '.6rem', borderRadius: 10 }} dangerouslySetInnerHTML={{ __html: qr }} /><p className="mute small">They scan this. Check that it says “paid” on their phone.</p></div>}</>}
    <label className="fld"><span>Their 4-digit code</span><input name="otp" className="pinbox" inputMode="numeric" maxLength={4} autoComplete="off" required /><small>It is on their order page.</small></label><input type="hidden" name="proof" value={proof ? JSON.stringify([proof]) : ''} /><div className="rowx nowr">{proof && <span className="shot"><img src={`${proof.src}/240.webp`} alt="Photo at the door" /></span>}<CrewCamera slug={slug} door label={proof ? 'Take it again' : 'Photo of the parcel at the door'} className="b wide" onPhoto={setProof} /></div><Submit className="b pri big wide">{kept ? 'Delivered' : 'Everything came back'}</Submit></ActionForm>}</Dialog>
}
const WHY = ['Nobody at home', 'Phone not answered', 'Wrong address', 'They asked for another day', 'They do not want it']
export const FailForm = ({ slug, parcel }: { slug: string; parcel: number }) => <Dialog label="Could not deliver" className="b wide" title="What happened?">{(close) => <ActionForm action={riderFailed.bind(null, slug)} onDone={close} className="stack"><input type="hidden" name="parcel" value={parcel} />{WHY.map((w) => <label key={w} className="ck"><input type="radio" name="why" value={w} required />{w}</label>)}<Submit className="b pri big wide">Save</Submit></ActionForm>}</Dialog>
