'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { money, phone as okPhone } from '#core/format.ts'
import { stateFromPin, STATES } from '#core/geo.ts'
import { Icon } from '#ui/icon.tsx'
import type { CheckoutView } from '#web/shop.ts'
import { actions, campaign, Coupon, hit, post, source, sync, useBag } from './bag.tsx'
import { A } from './link.tsx'
import { mergeSaved } from './saved.tsx'

const BLANK = { phone: '', name: '', email: '', line1: '', line2: '', city: '', state: '', pincode: '', note: '' }
type Form = typeof BLANK
type Me = { name: string | null; email: string | null; phone: string | null; credit: number; address: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string } | null }
export function CheckoutForm({ base, slug, local, notes, whatsapp }: { base: string; slug: string; local: boolean; notes: boolean; whatsapp: boolean }) {
  const b = useBag(), router = useRouter(), [f, setF] = useState<Form>(BLANK), [remind, setRemind] = useState(false), [zone, setZone] = useState<number | null>(null), [pay, setPay] = useState(''), [spot, setSpot] = useState<{ lat: number; lng: number } | null>(null)
  const [v, setV] = useState<CheckoutView | null>(null), [err, setErr] = useState<{ error: string; field?: string } | null>(null), [busy, setBusy] = useState(false), [geo, setGeo] = useState(''), [ready, setReady] = useState(false), [me, setMe] = useState<Me | null>(null), [credit, setCredit] = useState(true), [news, setNews] = useState(false), seq = useRef(0), form = useRef<HTMLFormElement>(null)
  useEffect(() => { try { setF((x) => ({ ...x, ...JSON.parse(localStorage.getItem('me') ?? '{}'), note: '' })) } catch { /* first visit */ } setReady(true); hit('checkout') }, [])
  // Someone who is signed in gets the empty fields filled from last time.
  const greet = () => void post<{ me: Me | null }>('me', {}).then(({ me: m }) => { setMe(m); if (m) setF((x) => ({ ...x, name: x.name || m.name || '', email: x.email || m.email || '', phone: x.phone || (m.phone ?? '').replace(/^91(?=\d{10}$)/, ''), ...(x.pincode ? {} : { line1: m.address?.line1 ?? '', line2: m.address?.line2 ?? '', city: m.address?.city ?? '', state: m.address?.state ?? '', pincode: m.address?.pincode ?? '' }) })) })
  useEffect(greet, [])
  useEffect(() => { if (ready && b.items.length && !b.token) void sync() }, [ready, b.items.length, b.token])
  const items = JSON.stringify(b.items), ph = okPhone(f.phone) ? f.phone : ''
  useEffect(() => {
    if (!ready || items === '[]') return
    const mine = ++seq.current, t = setTimeout(async () => {
      const d = await post<CheckoutView>('quote', { items: JSON.parse(items), coupon: b.coupon, token: b.token, zone, payment: pay, phone: ph, name: f.name, email: f.email, remind, credit: credit && !!me, place: f.pincode.length === 6 ? { pincode: f.pincode, ...spot } : null })
      if (mine !== seq.current || d.error) return
      setV(d); if (!d.methods.some((m) => m.code === pay)) setPay(d.methods[0]?.code ?? ''); if (d.zone !== zone && d.quotes.length) setZone(d.zone)
    }, 250)
    return () => clearTimeout(t)
    // Name and email are sent along with the next change rather than on every letter.
  }, [ready, items, b.coupon, b.token, zone, pay, ph, f.pincode, spot, remind, credit, me]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof Form) => (e: { target: { value: string } }) => { const x = e.target.value; setErr(null); setF((o) => ({ ...o, [k]: x, ...(k === 'pincode' && x.length === 6 ? { state: stateFromPin(x) || o.state } : {}) })) }
  const locate = () => { setGeo('Finding you…'); navigator.geolocation?.getCurrentPosition((p) => { setSpot({ lat: p.coords.latitude, lng: p.coords.longitude }); setGeo('Your location is set. We use it only for this delivery.') }, () => setGeo('We could not get your location. Your PIN code is enough.'), { enableHighAccuracy: true, timeout: 12_000 }) }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || !v) return
    setBusy(true); setErr(null)
    try { const { note: _n, ...me } = f; localStorage.setItem('me', JSON.stringify(me)) } catch { /* optional */ }
    const d = await post<{ next: string }>('order', { items: b.items, token: b.token, coupon: b.coupon, zone, payment: pay, name: f.name, phone: f.phone, email: f.email, address: { line1: f.line1, line2: f.line2, city: f.city, state: f.state, pincode: f.pincode }, place: spot, note: f.note, total: v.due, credit: credit && !!me, news, cp: campaign(), source: source() })
    if (d.next) { router.push(base + d.next); actions.clear(); return }
    setBusy(false); setErr({ error: d.error ?? 'Try again.', field: d.field }); if (!d.field) void sync(); else setTimeout(() => form.current?.querySelector<HTMLElement>(`[name="${d.field}"]`)?.focus(), 30)
  }
  const F = (p: { k: keyof Form; label: string; opt?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) => { const { k, label, opt, ...rest } = p; return <label className="f"><span>{label}{opt && <i> (optional)</i>}</span><input name={k} value={f[k]} onChange={set(k)} required={!opt} aria-invalid={err?.field === k || undefined} {...rest} />{err?.field === k && <em role="alert">{err.error}</em>}</label> }
  if (ready && !b.items.length && !busy) return <div className="empty"><Icon n="bag" size={40} /><h1>Your bag is empty</h1><p>Add something first, then come back here to order it.</p><A className="btn" href={`${base}/c/all`}>Start shopping</A></div>
  const place = f.pincode.length === 6, free = !!v && v.credit > 0 && v.due === 0
  return <form className="co" data-focus onSubmit={submit} ref={form} noValidate>
    <div>
      <section><h2>Who is it for?</h2><div className="stack">
        {me ? <p className="small mute">Signed in as {me.email ?? me.phone}.</p> : <details className="signin"><summary className="link small">Sign in for store credit and saved details</summary><div style={{ paddingTop: '.8rem' }}><SignIn whatsapp={whatsapp} onDone={greet} /></div></details>}
        {F({ k: 'phone', label: 'Mobile number', type: 'tel', inputMode: 'tel', autoComplete: 'tel-national', placeholder: '98300 11223' })}
        <p className="small mute" style={{ marginTop: '-.5rem' }}>We send order updates to this number on WhatsApp. Reply STOP any time.</p>
        <div className="two">{F({ k: 'name', label: 'Full name', autoComplete: 'name' })}{F({ k: 'email', label: 'Email', opt: true, type: 'email', autoComplete: 'email' })}</div>
        <label className="tick"><input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} /><span>Remind me once if I leave without finishing</span></label>
        <label className="tick"><input type="checkbox" checked={news} onChange={(e) => setNews(e.target.checked)} /><span>Tell me about new things and offers. I can stop any time.</span></label>
      </div></section>
      <section><h2>Where should it go?</h2><div className="stack">
        <div className="two">{F({ k: 'pincode', label: 'PIN code', inputMode: 'numeric', maxLength: 6, autoComplete: 'postal-code' })}{F({ k: 'city', label: 'Town or city', autoComplete: 'address-level2' })}</div>
        {F({ k: 'line1', label: 'House number and street', autoComplete: 'address-line1' })}{F({ k: 'line2', label: 'Area or landmark', opt: true, autoComplete: 'address-line2' })}
        <label className="f"><span>State</span><select name="state" value={f.state} onChange={set('state')} autoComplete="address-level1"><option value="">Choose</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
        {local && <p className="rowx"><button type="button" className="btn quiet slim" onClick={locate}><Icon n="pin" size={18} />Use my location for same-day delivery</button><span className="small mute" role="status">{geo}</span></p>}
      </div></section>
      <section><h2>How should it arrive?</h2>
        {!place ? <p className="mute">Enter your PIN code to see delivery times.</p> : v?.quotes.length ? <div className="pick" role="radiogroup" aria-label="Delivery">{v.quotes.map((q) => <label key={q.zoneId}><input type="radio" name="zone" checked={zone === q.zoneId} onChange={() => setZone(q.zoneId)} /><b>{q.name}</b><span className="nums">{q.fee && !(q.freeAbove != null && v.subtotal - v.discount >= q.freeAbove) && !v.freeShipping ? money(q.fee) : 'Free'}</span><small>{q.eta}{q.tryAtDoor ? '. Try it on before you pay.' : ''}</small></label>)}</div> : <p className="mute">{v?.problem ?? 'Checking…'}</p>}
        {place && v?.hint && <p className="small mute" style={{ marginTop: '.6rem' }}>{v.hint}</p>}
      </section>
      <section><h2>How would you like to pay?</h2>
        {v && v.balance > 0 && <label className="tick box" style={{ marginBottom: '1rem' }}><input type="checkbox" checked={credit} onChange={(e) => setCredit(e.target.checked)} /><span>Use my store credit<br /><span className="small mute">You have {money(v.balance)}{credit && v.credit > 0 ? `. ${money(v.credit)} goes towards this order.` : '.'}</span></span></label>}
        {free ? <p className="mute">Your store credit covers everything. There is nothing more to pay.</p> : <div className="pick" role="radiogroup" aria-label="Payment">{v?.methods.map((m) => <label key={m.code}><input type="radio" name="payment" checked={pay === m.code} onChange={() => setPay(m.code)} /><b>{m.label}</b><span className="nums">{m.fee ? `+ ${money(m.fee)}` : ''}</span><small>{m.note}</small></label>)}</div>}
        {v && !v.methods.length && <p className="bad">This shop has not set up payments yet.</p>}
        {notes && <label className="f" style={{ marginTop: '1.25rem' }}><span>Note for the shop <i>(optional)</i></span><textarea name="note" rows={2} value={f.note} onChange={set('note')} maxLength={500} /></label>}
      </section>
    </div>
    <aside className="stack"><h2 style={{ margin: 0 }}>Your order</h2>
      <ul>{(v?.lines ?? b.summary?.lines ?? []).map((l) => <li className="line" key={l.v} style={{ gridTemplateColumns: '3.5rem 1fr auto', paddingBlock: '.6rem' }}>{l.image ? <img src={`${l.image}/240.webp`} alt="" width={56} height={70} style={{ width: '3.5rem', gridRow: 'span 2' }} /> : <span />}<span>{l.title}</span><span className="p">{money(l.total)}</span><span className="mute small">{[l.variant, `${l.q} ${l.q === 1 ? 'piece' : 'pieces'}`].filter(Boolean).join(', ')}</span><span />{!l.ok && <span className="warn">{l.max ? `Only ${l.max} left` : 'Sold out'}</span>}</li>)}</ul>
      <Coupon error={v?.couponError} />
      {v && <dl className="sums"><dt>Items</dt><dd>{money(v.subtotal)}</dd>{v.discount > 0 && <><dt>Discount</dt><dd className="good">−{money(v.discount)}</dd></>}<dt>Delivery</dt><dd>{!v.quotes.length ? 'Enter PIN code' : v.shipping ? money(v.shipping) : 'Free'}</dd>{v.codFee > 0 && <><dt>Pay on delivery charge</dt><dd>{money(v.codFee)}</dd></>}{v.credit > 0 && <><dt>Store credit</dt><dd className="good">−{money(v.credit)}</dd></>}<dt className="tot">To pay</dt><dd className="tot">{money(v.due)}</dd></dl>}
      {v?.nudge && <p className="small">{v.nudge.replace(/^./, (c) => c.toUpperCase())}.</p>}
      {v && v.savings > 0 && <p className="good small">You save {money(v.savings)} on this order.</p>}
      {(err && (!err.field || err.field === 'coupon' || err.field === 'payment')) || (v?.problem && place) ? <p className="msg" role="alert">{err ? err.error : v?.problem}</p> : null}
      <button className="btn wide" disabled={busy || !v || (!!v.problem && place)}>{busy ? <><span className="spin" />Placing your order…</> : pay === 'cod' || free || !v ? 'Place order' : `Pay ${money(v.due)}`}</button>
      <p className="small mute">By ordering you agree to our <a className="link" href={`${base}/pages/terms`}>terms</a> and <a className="link" href={`${base}/pages/privacy`}>privacy policy</a>.</p>
    </aside>
    <input type="hidden" value={slug} readOnly />
  </form>
}

const script = (src: string) => new Promise<void>((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => no(new Error('blocked')); document.head.append(s) })
export function PayNow({ token, base, back, failed, total }: { token: string; base: string; back: string; failed: boolean; total: number }) {
  const [e, set] = useState(failed ? 'The payment did not go through. No money was taken, or it will come back within a few days. You can try again.' : ''), [busy, setBusy] = useState(false), once = useRef(false)
  const go = async () => {
    setBusy(true); set('')
    const d = await post<{ view?: any; redirect?: string }>('pay', { token, path: !!base })
    try {
      if (d.error) throw new Error(d.error)
      if (d.redirect) return void (location.href = d.redirect)
      const v = d.view
      if (v.kind === 'razorpay') { await script('https://checkout.razorpay.com/v1/checkout.js'); new (window as any).Razorpay({ ...v.options, callback_url: location.origin + back.replace('*', 'razorpay'), redirect: true, modal: { ondismiss: () => setBusy(false) } }).open() }
      else if (v.kind === 'cashfree') { await script('https://sdk.cashfree.com/js/v3/cashfree.js'); await (window as any).Cashfree({ mode: v.mode }).checkout({ paymentSessionId: v.session, redirectTarget: '_self' }) }
      else { const f = document.createElement('form'); f.method = 'POST'; f.action = v.action; for (const [k, x] of Object.entries(v.fields)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = String(x); f.append(i) } document.body.append(f); f.submit() }
    } catch (x: any) { setBusy(false); set(x.message === 'blocked' ? 'The payment window could not load. Check your connection or ad blocker and try again.' : x.message) }
  }
  useEffect(() => { if (!failed && !once.current) { once.current = true; void go() } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="stack">{e && <p className="msg" role="alert">{e}</p>}<button type="button" className="btn wide" onClick={go} disabled={busy}>{busy ? <><span className="spin" />Opening payment…</> : `Pay ${money(total)}`}</button></div>
}
export function PaidUpi({ token, to }: { token: string; to: string }) {
  const router = useRouter(), [e, set] = useState('')
  return <form className="stack" onSubmit={async (ev) => { ev.preventDefault(); const d = await post('claim', { token, ref: new FormData(ev.currentTarget).get('ref') }); if (d.error) set(d.error); else router.push(to) }}><label className="f"><span>UPI reference number <i>(optional, helps the shop find it)</i></span><input name="ref" inputMode="numeric" /></label>{e && <p className="bad">{e}</p>}<button className="btn wide">I have paid</button></form>
}
/** Keeps an open order page current while the order is still moving. */
export function Live({ every }: { every: number }) { const r = useRouter(); useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') r.refresh() }, every); return () => clearInterval(t) }, [r, every]); return null }
/** A code by email, or on WhatsApp when the shop has it connected. No passwords to forget. */
export function SignIn({ whatsapp, onDone }: { whatsapp?: boolean; onDone?: () => void }) {
  const r = useRouter(), [to, setTo] = useState(''), [sent, setSent] = useState(false), [e, set] = useState(''), [busy, setBusy] = useState(false)
  // Not a form of its own: the checkout shows this inside its form.
  const go = async (code?: string) => { setBusy(true); set(''); const d = await post(sent ? 'signin' : 'code', { to, code }); setBusy(false); if (d.error) set(d.error); else if (sent) { void mergeSaved(); if (onDone) onDone(); else r.refresh() } else setSent(true) }
  const enter = (ev: React.KeyboardEvent<HTMLInputElement>) => { if (ev.key === 'Enter') { ev.preventDefault(); void go(sent ? (document.getElementById('signin-code') as HTMLInputElement)?.value : undefined) } }
  return <div className="stack" role="group" aria-label="Sign in"><label className="f"><span>{whatsapp ? 'Email or mobile number' : 'Email'}</span><input type={whatsapp ? 'text' : 'email'} autoComplete={whatsapp ? 'username' : 'email'} value={to} onKeyDown={enter} onChange={(x) => { setTo(x.target.value); setSent(false) }} /></label>
    {sent && <label className="f"><span>6-digit code</span><input id="signin-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus onKeyDown={enter} onChange={(x) => { if (/^\d{6}$/.test(x.target.value)) void go(x.target.value) }} /><span className="mute small" style={{ fontWeight: 400 }}>We sent it to {to}. It works for 10 minutes.</span></label>}
    {e && <p className="bad" role="alert">{e}</p>}<button type="button" className="btn quiet" disabled={busy || to.trim().length < 5} onClick={() => go((document.getElementById('signin-code') as HTMLInputElement)?.value)}>{busy ? 'One moment…' : sent ? 'Sign in' : 'Send me a code'}</button></div>
}
export function SignOut() { const r = useRouter(); return <button type="button" className="link" onClick={async () => { await post('leave', {}); r.refresh() }}>Sign out</button> }
