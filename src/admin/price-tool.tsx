'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { count, money, paise, plural } from '#core/format.ts'
import { Dialog, toast } from '#ui/client.tsx'
import { putPrices, seePrices } from './actions/products.ts'

/** New prices for the ticked products. The list shows every change before anything is saved. */
export function PriceTool({ slug }: { slug: string }) {
  const at = useRef<HTMLSpanElement>(null)
  return <span ref={at}><Dialog label="Change prices" title="Change prices" className="b sm">{(close) => <Inner slug={slug} close={close} ids={[...(at.current?.closest('form')?.querySelectorAll<HTMLInputElement>('input[name=id]:checked') ?? [])].map((x) => Number(x.value))} />}</Dialog></span>
}
type Move = { title: string; variant: string; price: number; to: number }
function Inner({ slug, ids: first, close }: { slug: string; ids: number[]; close: () => void }) {
  const [ids] = useState(first), [how, setHow] = useState<'down' | 'up' | 'set'>('down'), [v, setV] = useState(''), [nine, setNine] = useState(false), [keep, setKeep] = useState(true), [see, setSee] = useState<{ list: Move[]; n: number; error?: string } | null>(null), [busy, setBusy] = useState(false), seq = useRef(0), r = useRouter()
  const n = Number(v.replace(/[^\d.]/g, '')), rule = how === 'set' ? { productIds: ids, set: paise(v) } : { productIds: ids, percent: how === 'down' ? -n : n, ends9: nine, keepOld: how === 'down' && keep }, ready = ids.length > 0 && n > 0, key = JSON.stringify(rule)
  useEffect(() => { const mine = ++seq.current; if (!ready) return setSee(null); const t = setTimeout(async () => { const x = await seePrices(slug, JSON.parse(key)); if (mine === seq.current) setSee(x.error ? { list: [], n: 0, error: x.error } : x.data) }, 300); return () => clearTimeout(t) }, [key, ready, slug])
  if (!ids.length) return <p>Tick the products you want to change first.</p>
  const save = async () => { setBusy(true); const x = await putPrices(slug, rule); setBusy(false); if (x.error) return toast(x.error, true); toast(x.ok!); close(); r.refresh() }
  return <div className="stack" onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}><p className="mute">{plural(ids.length, 'product')} ticked, with every size and colour.</p>
    <div className="rowx" role="radiogroup" aria-label="Kind of change">{([['down', 'Lower by'], ['up', 'Raise by'], ['set', 'One new price']] as const).map(([k, l]) => <label key={k} className="ck"><input type="radio" checked={how === k} onChange={() => setHow(k)} />{l}</label>)}</div>
    <label className="fld"><span className="sr">Amount</span><span className="pre">{how === 'set' && <i>₹</i>}<input inputMode="decimal" autoFocus value={v} placeholder={how === 'set' ? '1,499' : '10'} aria-label={how === 'set' ? 'New price' : 'Per cent'} onChange={(e) => setV(e.target.value)} />{how !== 'set' && <i>%</i>}</span></label>
    {how !== 'set' && <label className="sw"><input type="checkbox" role="switch" checked={nine} onChange={(e) => setNine(e.target.checked)} /><span className="strong">Prices end in 9</span></label>}{how === 'down' && <label className="sw"><input type="checkbox" role="switch" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span className="strong">Show the old price crossed out</span><small>Only for a real reduction: the old price must be one you really asked.</small></label>}
    {see && (see.error ? <p className="note bad">{see.error}</p> : see.n ? <div className="tw" style={{ maxHeight: '14rem', overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8 }}><table className="tbl"><tbody>{see.list.map((m, i) => <tr key={i}><td>{m.title}{m.variant && <span className="mute"> ({m.variant})</span>}</td><td className="num mute nowrap"><s>{money(m.price)}</s></td><td className="num strong nowrap">{money(m.to)}</td></tr>)}{see.n > see.list.length && <tr><td colSpan={3} className="mute">and {count(see.n - see.list.length)} more</td></tr>}</tbody></table></div> : <p className="mute">No price would change.</p>)}
    <div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b" onClick={close}>Close</button><button type="button" className="b pri" disabled={busy || !see?.n} onClick={() => void save()}>{busy && <span className="spin" />}{see?.n ? `Change ${plural(see.n, 'price')}` : 'Change prices'}</button></div></div>
}
