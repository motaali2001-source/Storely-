'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { money, paise } from '#core/format.ts'
import { post } from './bag.tsx'
import { SignIn } from './checkout.tsx'
import { A } from './link.tsx'

export function GiftForm({ base, name, amounts, methods, whatsapp }: { base: string; name: string; amounts: number[]; methods: { code: string; label: string }[]; whatsapp: boolean }) {
  const r = useRouter(), [amount, setAmount] = useState(amounts[1] ?? amounts[0] ?? 100000), [own, setOwn] = useState(''), [e, set] = useState<{ error?: string; field?: string }>({}), [busy, setBusy] = useState(false), value = own ? (paise(own) ?? 0) : amount
  const send = async (ev: React.FormEvent<HTMLFormElement>) => { ev.preventDefault(); setBusy(true); set({}); const d = await post<{ next: string }>('giftorder', { ...Object.fromEntries(new FormData(ev.currentTarget)), amount: value }); if (d.next) r.push(base + d.next); else { setBusy(false); set(d) } }
  const F = (p: { k: string; label: string; opt?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) => { const { k, label, opt, ...x } = p; return <label className="f"><span>{label}{opt && <i> (optional)</i>}</span><input name={k} required={!opt} aria-invalid={e.field === k || undefined} {...x} />{e.field === k && <em role="alert">{e.error}</em>}</label> }
  return <form className="stack" onSubmit={send} style={{ '--gap': '1.25rem' } as any}>
    <div className="giftcard"><span>{name}</span><b>{money(value || 0)}</b><small>Gift card</small></div>
    <fieldset style={{ border: 0, padding: 0 }}><legend style={{ fontWeight: 600, marginBottom: '.5rem' }}>How much?</legend><div className="chips" role="radiogroup" aria-label="Amount">{amounts.map((a) => <button type="button" key={a} role="radio" aria-checked={!own && amount === a} onClick={() => { setAmount(a); setOwn('') }}>{money(a)}</button>)}</div>
      <label className="f" style={{ marginTop: '.75rem' }}><span>Another amount <i>(₹100 to ₹50,000)</i></span><input inputMode="numeric" value={own} onChange={(x) => setOwn(x.target.value.replace(/[^\d]/g, ''))} aria-invalid={e.field === 'amount' || undefined} />{e.field === 'amount' && <em role="alert">{e.error}</em>}</label></fieldset>
    <div className="two">{F({ k: 'toName', label: 'Their name', maxLength: 80 })}{F({ k: 'to', label: whatsapp ? 'Their email or mobile number' : 'Their email', type: whatsapp ? 'text' : 'email' })}</div>
    <label className="f"><span>Message <i>(optional)</i></span><textarea name="message" rows={3} maxLength={400} placeholder="Happy birthday! Pick something you love." /></label>
    <div className="two">{F({ k: 'name', label: 'Your name', autoComplete: 'name' })}{F({ k: 'phone', label: 'Your mobile number', type: 'tel', autoComplete: 'tel-national' })}</div>{F({ k: 'email', label: 'Your email', type: 'email', autoComplete: 'email', opt: true })}
    {methods.length > 1 ? <label className="f"><span>Pay with</span><select name="payment">{methods.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}</select></label> : <input type="hidden" name="payment" value={methods[0]?.code ?? ''} />}
    {e.error && !['amount', 'to', 'name', 'phone', 'toName'].includes(e.field ?? '') && <p className="msg" role="alert">{e.error}</p>}
    <button className="btn wide" disabled={busy || !value}>{busy ? 'One moment…' : `Pay ${money(value || 0)}`}</button></form>
}
/** Puts the card into the person's account. They sign in first, so the money has somewhere to go. */
export function GiftView({ code, base, name, whatsapp }: { code: string; base: string; name: string; whatsapp: boolean }) {
  const [me, setMe] = useState<{ name: string | null } | null | undefined>(undefined), [r, set] = useState<{ amount?: number; balance?: number; error?: string }>({}), [busy, setBusy] = useState(false), look = () => void post('me', {}).then((d) => setMe(d.me ?? null))
  useEffect(look, [])
  if (r.amount) return <div className="stack"><h1 style={{ fontSize: '2.2rem' }}>{money(r.amount)} is yours</h1><p className="mute">Your store credit at {name} is now {money(r.balance ?? 0)}. It is used at the checkout while you are signed in.</p><A className="btn" href={`${base}/c/all`}>Choose something</A></div>
  return <div className="stack" style={{ '--gap': '1.25rem' } as any}><h1 style={{ fontSize: '2.2rem' }}>You have a gift card</h1><div className="giftcard"><span>{name}</span><b style={{ fontSize: '1.5rem', letterSpacing: '.04em' }}>{code}</b><small>Gift card</small></div>
    {me === undefined ? <p className="mute">One moment…</p> : me ? <><button type="button" className="btn wide" disabled={busy} onClick={async () => { setBusy(true); set(await post('redeem', { code })); setBusy(false) }}>{busy ? 'Adding…' : 'Add it to my account'}</button>{r.error && <p className="msg" role="alert">{r.error}</p>}</> : <><p>Sign in to add it to your account. We send you a code, no password needed.</p><SignIn whatsapp={whatsapp} onDone={look} /></>}</div>
}
export function Redeem() {
  const [m, set] = useState<{ ok?: string; bad?: string }>({}), r = useRouter()
  return <form className="f" onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget, d = await post<{ amount: number }>('redeem', { code: new FormData(f).get('code') }); if (d.error) set({ bad: d.error }); else { f.reset(); set({ ok: `${money(d.amount)} added.` }); r.refresh() } }}><span>Have a gift card?</span><span className="rowx" style={{ flexWrap: 'nowrap' }}><input name="code" required placeholder="GIFT-AB23-CD45-EF67" autoCapitalize="characters" aria-label="Gift card code" /><button className="btn quiet">Add</button></span>{m.bad && <em role="alert">{m.bad}</em>}{m.ok && <span className="good small" role="status">{m.ok}</span>}</form>
}
