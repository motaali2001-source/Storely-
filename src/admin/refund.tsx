'use client'
import { useState } from 'react'
import { money, rupees } from '#core/format.ts'
import { ActionForm, Dialog, Submit, type Act } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'

type Item = { id: number; title: string; variant: string; left: number; each: number }
/** Pick what came back and the amount fills itself in; or type any amount for a goodwill refund. */
export function RefundForm({ action, number, due, items, auto, stocked, credit }: { action: Act; number: number; due: number; items: Item[]; auto: string | null; stocked: boolean; credit?: boolean }) {
  const [back, setBack] = useState<Record<number, number>>({}), [typed, setTyped] = useState<string | null>(null), [to, setTo] = useState('source')
  const sum = Math.min(due, items.reduce((a, i) => a + i.each * (back[i.id] ?? 0), 0)), amount = typed ?? (sum ? rupees(sum) : stocked ? '' : rupees(due))
  return <Dialog label="Refund" title={`Refund order #${number}`}>{(close) => <ActionForm action={action} onDone={close} className="stack"><input type="hidden" name="order" value={number} />
    {stocked && items.length > 0 && <fieldset style={{ border: 0, padding: 0 }}><legend className="strong">What came back?</legend>{items.map((i) => { const n = back[i.id] ?? 0, set = (v: number) => { setBack({ ...back, [i.id]: v }); setTyped(null) }; return <div className="line" key={i.id} style={{ gridTemplateColumns: '1fr auto' }}><span>{i.title}{i.variant && <span className="mute">, {i.variant}</span>}<br /><span className="mute small">{money(i.each)} each</span></span><span className="rowx nowr"><button type="button" className="b sq sm" aria-label="One less" disabled={!n} onClick={() => set(n - 1)}><Icon n="minus" size={16} /></button><b style={{ minWidth: '3.2ch', textAlign: 'center' }}>{n} of {i.left}</b><button type="button" className="b sq sm" aria-label="One more" disabled={n >= i.left} onClick={() => set(n + 1)}><Icon n="plus" size={16} /></button></span><input type="hidden" name={`back:${i.id}`} value={n} /></div> })}<p className="mute small">These go back in stock. Leave at 0 if the customer keeps them.</p></fieldset>}
    <label className="fld"><span>Amount</span><span className="pre"><i>₹</i><input name="amount" inputMode="decimal" value={amount} onChange={(e) => setTyped(e.target.value)} /><button type="button" className="b bare sm" onClick={() => setTyped(rupees(due))}>All {money(due)}</button></span></label>
    <label className="fld"><span>Reason</span><input name="reason" placeholder="Wrong size" /></label>
    {credit && <div className="rowx" role="radiogroup" aria-label="Give it back as"><label className="ck"><input type="radio" name="to" value="source" checked={to === 'source'} onChange={() => setTo('source')} />Money</label><label className="ck"><input type="radio" name="to" value="credit" checked={to === 'credit'} onChange={() => setTo('credit')} />Store credit</label></div>}
    {to === 'credit' ? <p className="note">The customer can spend it at once, on the website or at the counter.</p> : auto ? <label className="sw"><input type="checkbox" role="switch" name="manual" /><span className="strong">I have already refunded this myself</span><small>Leave off to send the money back through {auto}.</small></label> : <p className="note">This order was paid in cash or straight to your UPI, so send the money yourself. This records it.</p>}
    <div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b" onClick={close}>Close</button><Submit>Refund{amount && ` ₹${amount}`}</Submit></div></ActionForm>}</Dialog>
}
