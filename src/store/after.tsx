'use client'
// After the sale: cancel, return, exchange, order again.
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { money } from '#core/format.ts'
import type { Img } from '#core/types.ts'
import { Icon } from '#ui/icon.tsx'
import { actions, post } from './bag.tsx'
import { PhotoPick } from './reviews.tsx'

export function CancelOrder({ token }: { token: string }) {
  const r = useRouter(), [m, set] = useState(''), [open, setOpen] = useState(false)
  return <div className="stack">{m && <p className="msg ok" role="status">{m}</p>}{open ? <div className="box stack"><p>Cancel this order? The items go back on the shelf for others.</p><div className="rowx"><button type="button" className="btn slim" onClick={async () => { const d = await post('cancel', { token }); setOpen(false); set(d.error ?? 'Your order is cancelled.'); r.refresh() }}>Cancel my order</button><button type="button" className="btn quiet slim" onClick={() => setOpen(false)}>Keep it</button></div></div> : <button type="button" className="link" style={{ justifySelf: 'start' }} onClick={() => setOpen(true)}>Cancel order</button>}</div>
}
export function BuyAgain({ items }: { items: { v: number; q: number }[] }) {
  return <button type="button" className="btn quiet slim" onClick={() => actions.addAll(items)}><Icon n="return" size={18} />Buy these again</button>
}
export type ReturnLine = { id: number; title: string; variant: string; image: string | null; left: number; each: number; final: boolean; swaps: { id: number; title: string; price: number }[] }
export function ReturnForm({ token, items, reasons, exchange, until }: { token: string; items: ReturnLine[]; reasons: readonly string[]; exchange: boolean; until: string }) {
  const [open, setOpen] = useState(false), [pick, setPick] = useState<Record<number, { q: number; to: number | null }>>({}), [wants, setWants] = useState<'refund' | 'credit' | 'exchange'>('refund'), [images, setImages] = useState<Img[]>([]), [e, set] = useState(''), [busy, setBusy] = useState(false), r = useRouter()
  const chosen = items.filter((i) => pick[i.id]), total = chosen.reduce((a, i) => a + i.each * pick[i.id]!.q, 0), swap = exchange && items.some((i) => i.swaps.length)
  if (!open) return <button type="button" className="btn quiet slim" style={{ justifySelf: 'start' }} onClick={() => setOpen(true)}><Icon n="return" size={18} />Return or exchange</button>
  const send = async (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault(); const f = new FormData(ev.currentTarget); setBusy(true); set('')
    const d = await post('sendback', { token, wants, reason: f.get('reason'), note: f.get('note'), images, items: chosen.map((i) => ({ i: i.id, q: pick[i.id]!.q, to: wants === 'exchange' ? pick[i.id]!.to : null })) })
    setBusy(false); if (d.error) set(d.error); else { setOpen(false); r.refresh() }
  }
  return <form className="box stack" onSubmit={send} style={{ '--gap': '1.2rem' } as any}><div className="rowx apart"><h2 style={{ fontSize: '1.3rem' }}>Return or exchange</h2><button type="button" className="round" aria-label="Close" onClick={() => setOpen(false)}><Icon n="x" /></button></div>
    <div className="pick" role="radiogroup" aria-label="What would you like?">{([['refund', 'My money back', 'The way you paid'], ['credit', 'Store credit', 'The quickest way, ready as soon as the shop has the item'], ...(swap ? [['exchange', 'Another size or colour', 'The shop sends it once your item is back'] as const] : [])] as const).map(([k, l, h]) => <label key={k}><input type="radio" name="wants" checked={wants === k} onChange={() => setWants(k)} /><b>{l}</b><span /><small>{h}</small></label>)}</div>
    <fieldset style={{ border: 0, padding: 0 }}><legend style={{ fontWeight: 600, marginBottom: '.4rem' }}>What is coming back?</legend><ul>{items.map((i) => { const p = pick[i.id], off = i.final || !i.left || (wants === 'exchange' && !i.swaps.length); return <li key={i.id} style={{ padding: '.7rem 0', borderBottom: '1px solid var(--line)' }}><label className="tick" style={{ opacity: off ? 0.55 : 1 }}><input type="checkbox" disabled={off} checked={!!p && !off} onChange={(x) => setPick((o) => { const n = { ...o }; if (x.target.checked) n[i.id] = { q: i.left, to: i.swaps[0]?.id ?? null }; else delete n[i.id]; return n })} /><span>{i.title}{i.variant && <span className="mute">, {i.variant}</span>}<br /><span className="small mute">{i.final ? 'Cannot be returned' : !i.left ? 'Already on its way back' : wants === 'exchange' && !i.swaps.length ? 'No other size or colour is in stock' : money(i.each)}</span></span></label>
      {p && !off && <div className="rowx" style={{ paddingLeft: '1.9rem', marginTop: '.5rem' }}>{i.left > 1 && <label className="f"><span>How many</span><select value={p.q} onChange={(x) => setPick({ ...pick, [i.id]: { ...p, q: Number(x.target.value) } })}>{Array.from({ length: i.left }, (_, n) => <option key={n}>{n + 1}</option>)}</select></label>}{wants === 'exchange' && <label className="f"><span>Change to</span><select value={p.to ?? ''} onChange={(x) => setPick({ ...pick, [i.id]: { ...p, to: Number(x.target.value) } })}>{i.swaps.map((s) => <option key={s.id} value={s.id}>{s.title}{s.price > i.each ? ` (${money(s.price - i.each)} more)` : ''}</option>)}</select></label>}</div>}</li> })}</ul></fieldset>
    <label className="f"><span>Why?</span><select name="reason" required defaultValue=""><option value="" disabled>Choose a reason</option>{reasons.map((x) => <option key={x}>{x}</option>)}</select></label>
    <label className="f"><span>Anything the shop should know? <i>(optional)</i></span><textarea name="note" rows={2} maxLength={600} /></label>
    <PhotoPick token={token} value={images} onChange={setImages} label="Add photos" />
    {e && <p className="msg" role="alert">{e}</p>}<button className="btn" disabled={busy || !chosen.length}>{busy ? 'Sending…' : wants === 'exchange' ? 'Ask for an exchange' : `Ask to return ${chosen.length ? `items worth ${money(total)}` : 'these items'}`}</button>
    <p className="small mute">Returns are open until {until}. The shop answers first, then you send the items.</p></form>
}
export function KeepItems({ token, id }: { token: string; id: number }) { const r = useRouter(), [e, set] = useState(''); return <><button type="button" className="link small" onClick={async () => { const d = await post('keep', { token, id }); if (d.error) set(d.error); else r.refresh() }}>I will keep it after all</button>{e && <span className="bad small">{e}</span>}</> }
