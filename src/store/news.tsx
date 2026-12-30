'use client'
import { useState } from 'react'
import { post } from './bag.tsx'
export function NewsForm({ name, plain }: { name: string; plain?: boolean }) {
  const [m, set] = useState<{ ok?: boolean; bad?: string }>({}), [busy, setBusy] = useState(false)
  if (m.ok) return <p className="good" role="status" style={{ marginTop: plain ? 0 : '1.2rem' }}>Look in your inbox and press the button there. Then you are on the list.</p>
  return <form className="newsf" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const d = await post('join', { email: new FormData(e.currentTarget).get('email') }); setBusy(false); set(d.error ? { bad: d.error } : { ok: true }) }}>{!plain && <b style={{ fontWeight: 600 }}>News and offers by email</b>}<div><input type="email" name="email" required placeholder="you@example.com" aria-label={`Your email, for news from ${name}`} autoComplete="email" /><button className="btn" disabled={busy}>{busy ? 'One moment…' : 'Sign up'}</button></div>{m.bad && <p className="bad small" role="alert">{m.bad}</p>}</form>
}
/** Mail scanners open links by themselves, so opening this page changes nothing. The button does. */
export function NewsChoice({ e, c, s, name }: { e?: string; c?: string; s: string; name: string }) {
  const [done, set] = useState<'on' | 'off' | null>(null), [bad, setBad] = useState(''), go = async (on: boolean) => { const d = await post('news', { e, c, s, on }); if (d.error) setBad(d.error); else set(on ? 'on' : 'off') }
  if (done) return <div className="stack"><h1 style={{ fontSize: '2.2rem' }}>{done === 'on' ? 'You are on the list' : 'You are off the list'}</h1><p className="mute">{done === 'on' ? `We write when there is something worth telling. Every email has a link to stop.` : `${name} will not send you news any more. Updates about your own orders still arrive.`}</p>{done === 'off' && c && <p><button type="button" className="link" onClick={() => go(true)}>That was a mistake, put me back</button></p>}</div>
  return <div className="stack"><h1 style={{ fontSize: '2.2rem' }}>{e ? `Hear from ${name}?` : 'Stop these messages?'}</h1><p className="mute">{e ? `News and offers go to ${e}.` : `You will not get news and offers from ${name} any more.`}</p>{bad && <p className="msg" role="alert">{bad}</p>}<p><button type="button" className="btn" onClick={() => go(!!e)}>{e ? 'Yes, keep me posted' : 'Stop the messages'}</button></p></div>
}
export function Profile({ name, born, news }: { name: string; born: string; news: boolean }) {
  const [ok, set] = useState('')
  return <form className="stack" style={{ '--gap': '.8rem' } as any} onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget), d = await post('profile', { name: f.get('name'), born: f.get('born'), news: f.has('news') }); set(d.error ?? 'Saved') }}><label className="f"><span>Name</span><input name="name" defaultValue={name} autoComplete="name" /></label><label className="f"><span>Birthday <i>(optional)</i></span><input type="date" name="born" defaultValue={born} autoComplete="bday" /></label><label className="tick"><input type="checkbox" name="news" defaultChecked={news} /><span>Send me news and offers</span></label><p className="rowx"><button className="btn quiet slim">Save</button><span role="status" className="small mute">{ok}</span></p></form>
}
