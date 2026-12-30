'use client'
import { useEffect, useMemo, useState } from 'react'
import { money } from '#core/format.ts'
import { offerText } from '#core/pricing.ts'
import type { Option } from '#core/types.ts'
import type { OfferView } from '#web/data.ts'
import { Icon } from '#ui/icon.tsx'
import { actions, post } from './bag.tsx'
import { Copy, Left } from './bits.tsx'

export type BuyVariant = { id: number; o: (string | null)[]; price: number; mrp: number | null; qty: number; free: boolean; image: number | null }
const Price = ({ price, mrp }: { price: number; mrp: number | null }) => <span className="price"><b>{money(price)}</b>{mrp && mrp > price && <><s>{money(mrp)}</s><i>{Math.round(((mrp - price) * 100) / mrp)}% off</i></>}</span>

export function BuyBox({ options, variants, lowAt, title, offers = [], guide }: { options: Option[]; variants: BuyVariant[]; lowAt: number; title: string; offers?: OfferView[]; guide?: boolean }) {
  const can = (v: BuyVariant) => v.free || v.qty > 0
  const only = variants.length === 1 ? variants[0]! : null
  const [sel, setSel] = useState<(string | null)[]>(() => (only ? only.o : options.map((_, i) => (options[i]!.values.length === 1 ? options[i]!.values[0]! : null))))
  const [ask, setAsk] = useState(false)
  useEffect(() => { const id = Number(new URLSearchParams(location.search).get('v')), v = variants.find((x) => x.id === id); if (v) setSel(v.o) }, [variants])
  const picked = useMemo(() => variants.find((v) => options.every((_, i) => v.o[i] === sel[i])) ?? null, [sel, variants, options])
  const shown = picked ?? variants.filter(can).sort((a, b) => a.price - b.price)[0] ?? variants[0]!, missing = options.findIndex((_, i) => !sel[i])
  const choose = (i: number, v: string) => {
    const next = sel.map((x, k) => (k === i ? v : x)); setSel(next); setAsk(false)
    const hit = variants.find((x) => options.every((_, k) => x.o[k] === next[k]))
    if (hit?.image != null) document.getElementById(`shot-${hit.image}`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }
  const add = () => { if (!picked) { setAsk(true); document.getElementById('options')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return } actions.add(picked.id) }
  const gone = !variants.some(can), out = gone || (!!picked && !can(picked)), label = gone ? 'Sold out' : out ? 'Sold out in this choice' : 'Add to bag'
  return <div className="stack" style={{ '--gap': '1.4rem' } as any}>
    <div><Price price={shown.price} mrp={shown.mrp} /><p className="mute small">Inclusive of all taxes</p></div>
    {!!options.length && <div id="options" className="stack">{options.map((o, i) => <fieldset key={o.name} style={{ border: 0, padding: 0 }}>
      <legend style={{ marginBottom: '.5rem' }}><b style={{ fontWeight: 600 }}>{o.name}</b>{sel[i] && <span className="mute">: {sel[i]}</span>}{guide && /size/i.test(o.name) && <button type="button" className="link small" style={{ marginLeft: '.8rem' }} popoverTarget="size-guide">Size guide</button>}</legend>
      <div className="chips" role="radiogroup" aria-label={o.name}>{o.values.map((v) => {
        const fits = variants.filter((x) => x.o[i] === v && options.every((_, k) => k === i || !sel[k] || x.o[k] === sel[k]))
        return <button type="button" key={v} role="radio" aria-checked={sel[i] === v} disabled={!fits.length} data-out={!fits.some(can) || undefined} aria-label={fits.some(can) ? v : `${v}, sold out`} onClick={() => choose(i, v)}>{v}</button>
      })}</div></fieldset>)}
      {ask && missing >= 0 && <p className="bad" role="alert">Pick a {options[missing]!.name.toLowerCase()} first.</p>}
    </div>}
    {picked && !picked.free && picked.qty > 0 && picked.qty <= lowAt && <p className="bad">Only {picked.qty} left</p>}
    <Offers list={offers} />
    {out ? <TellMe key={(picked ?? shown).id} v={(picked ?? shown).id} what={picked && options.length ? sel.filter(Boolean).join(', ') : ''} /> : <button type="button" className="btn wide" onClick={add}>{label}</button>}
    <div className="buybar" aria-hidden={gone || undefined}><Price price={shown.price} mrp={shown.mrp} /><button type="button" className="btn" onClick={out ? () => document.getElementById('tell-me')?.scrollIntoView({ block: 'center', behavior: 'smooth' }) : add} aria-label={`${out ? 'Tell me when it is back' : label}: ${title}`}>{out ? 'Tell me' : label}</button></div>
    <PinCheck price={shown.price} v={shown.id} />
  </div>
}
/** Offers that fit this product. The clock on the phone decides which are on right now, so a cached page is never out of date. */
function Offers({ list }: { list: OfferView[] }) {
  const [now, set] = useState<number | null>(null)
  useEffect(() => { set(Date.now()); const t = setInterval(() => set(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const live = list.filter((o) => (now == null ? !o.starts : (!o.starts || o.starts <= now) && (!o.ends || o.ends > now))).slice(0, 3)
  return live.length ? <ul className="offers">{live.map((o) => <li key={o.code}><Icon n="tag" size={20} /><div><b>{o.title && o.title !== o.code ? o.title : offerText(o)}</b>{o.title && o.title !== o.code && <span className="mute small">{offerText(o)}</span>}{o.ends && o.ends - (now ?? 0) < 3 * 864e5 && <Left ends={o.ends} />}</div>{o.automatic ? <span className="small mute">Added by itself</span> : <Copy text={o.code} small />}</li>)}</ul> : null
}
function TellMe({ v, what }: { v: number; what: string }) {
  const [m, set] = useState<{ ok?: boolean; bad?: string }>({}), [busy, setBusy] = useState(false)
  if (m.ok) return <p className="msg ok" role="status" id="tell-me">Done. We will tell you once, when it is back.</p>
  return <form id="tell-me" className="box stack" style={{ '--gap': '.7rem' } as any} onSubmit={async (e) => { e.preventDefault(); setBusy(true); const d = await post('alert', { v, contact: new FormData(e.currentTarget).get('contact') }); setBusy(false); set(d.error ? { bad: d.error } : { ok: true }) }}>
    <label className="f"><span>{what ? `${what} is sold out.` : 'This is sold out.'} We can tell you when it is back.</span><input name="contact" required placeholder="Mobile number or email" aria-label="Mobile number or email" autoComplete="email" /></label>{m.bad && <p className="bad small" role="alert">{m.bad}</p>}<button className="btn wide" disabled={busy}>{busy ? 'Saving…' : 'Tell me when it is back'}</button></form>
}
/** "When will it arrive?", answered before checkout, for the size that is picked. */
function PinCheck({ price, v }: { price: number; v: number }) {
  const [pin, setPin] = useState(''), [asked, setAsked] = useState(''), [r, setR] = useState<{ quotes?: { name: string; eta: string; fee: number; freeAbove: number | null; mode: string; tryAtDoor: boolean }[]; hint?: string | null; error?: string } | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { try { const p = localStorage.getItem('pin'); if (p) { setPin(p); setAsked(p) } } catch { /* optional */ } }, [])
  useEffect(() => {
    if (!asked) return
    let on = true; setBusy(true)
    void post('pin', { pincode: asked, v }).then((d) => { if (!on) return; setBusy(false); setR(d); try { if (d.quotes?.length) localStorage.setItem('pin', asked) } catch { /* optional */ } })
    return () => { on = false }
  }, [asked, v])
  return <div className="box stack" style={{ '--gap': '.6rem' } as any}>
    <form className="rowx apart" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); setAsked(pin) }}><label className="f" style={{ flex: 1 }}><span>Deliver to</span><input value={pin} onChange={(e) => { const x = e.target.value.replace(/\D/g, '').slice(0, 6); setPin(x); if (x.length === 6) setAsked(x) }} inputMode="numeric" autoComplete="postal-code" placeholder="6-digit PIN code" /></label></form>
    <div aria-live="polite" style={{ opacity: busy ? 0.5 : 1 }}>{r?.error ? <p className="bad small">{r.error}</p> : r?.quotes?.map((q) => <p key={q.name}><b style={{ fontWeight: 600 }}>{q.eta}</b> <span className="mute">{q.fee && !(q.freeAbove != null && price >= q.freeAbove) ? `${money(q.fee)} delivery` : q.mode === 'pickup' ? 'No delivery fee' : 'Free delivery'}{q.tryAtDoor ? ', try it at your door' : ''}</span></p>)}{r?.hint && !r.error && <p className="small mute">{r.hint}</p>}</div>
  </div>
}
