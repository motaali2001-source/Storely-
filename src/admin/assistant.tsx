'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { ActionView, Chart, Item, Part, Said } from '#core/assistant.ts'
import { ago, count, moneyRound, plural } from '#core/format.ts'
import { toast } from '#ui/client.tsx'
import { Icon, type IconName } from '#ui/icon.tsx'
import { Words } from '#ui/words.tsx'

type Row = { id: number; title: string; updated_at: Date | string }
export type Idea = [icon: IconName, title: string, ask: string]
type Props = { base: string; chat: number | null; items: Item[]; chats: Row[]; left: number | null; ideas: Idea[]; name: string; ask?: string; remove: (id: number) => Promise<void> }
/** A new conversation gets its number while it runs. It has to stay the same screen then, or a tap on "Yes, do it" in that moment would be lost. */
export function Assistant(p: Props) {
  const [at, set] = useState({ chat: p.chat, mine: null as number | null, n: 0 }), [left, used] = useState(p.left)
  useEffect(() => used(p.left), [p.left])
  if (p.chat !== at.chat) { const same = at.chat === null && p.chat === at.mine; set({ chat: p.chat, mine: same ? at.mine : null, n: same ? at.n : at.n + 1 }) }
  return <Talk key={at.n} {...p} left={left} used={used} began={(id) => set((a) => ({ ...a, mine: id }))} fresh={() => p.chat === null && set((a) => ({ ...a, mine: null, n: a.n + 1 }))} />
}
function Talk({ base, chat, items: first, chats: saved, left, ideas, name, ask: start, remove, began, fresh, used }: Props & { began: (id: number) => void; fresh: () => void; used: (left: number | null) => void }) {
  const [items, setItems] = useState<Item[]>(first), [id, setId] = useState(chat), [busy, setBusy] = useState(false), [text, setText] = useState(''), [err, setErr] = useState<string | null>(null)
  const stop = useRef<AbortController | null>(null), box = useRef<HTMLTextAreaElement>(null), asked = useRef(false), r = useRouter(), path = usePathname()
  // The list is kept here: asking the server for it again would also move the page back to the top.
  const [chats, setChats] = useState(saved)
  useEffect(() => setChats(saved), [saved])
  // The screen follows the answer as it grows, until the person scrolls up to read something.
  const follow = useRef(true)
  useEffect(() => { let y = scrollY; const f = () => { if (innerHeight + scrollY > document.documentElement.scrollHeight - 80) follow.current = true; else if (scrollY < y - 4) follow.current = false; y = scrollY }; addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f) }, [])
  useEffect(() => { if (items.length && follow.current) scrollTo({ top: document.documentElement.scrollHeight }) }, [items, busy])
  const add = (p: Part) => setItems((all) => { const last = all.at(-1); return last?.who === 'ai' ? [...all.slice(0, -1), { who: 'ai', parts: [...last.parts, p] }] : [...all, { who: 'ai', parts: [p] }] })
  const more = (d: string) => setItems((all) => { const last = all.at(-1), p = last?.who === 'ai' ? last.parts.at(-1) : null; return p?.t === 'text' ? [...all.slice(0, -1), { who: 'ai', parts: [...last!.parts.slice(0, -1), { t: 'text', text: p.text + d }] }] : last?.who === 'ai' ? [...all.slice(0, -1), { who: 'ai', parts: [...last.parts, { t: 'text', text: d }] }] : [...all, { who: 'ai', parts: [{ t: 'text', text: d }] }] })
  const mark = (aid: number, to: Partial<ActionView>) => setItems((all) => all.map((i) => ({ ...i, parts: i.parts.map((p) => (p.t === 'action' && p.action.id === aid ? { t: 'action', action: { ...p.action, ...to } } : p)) })))

  async function send(o: { text?: string; decide?: { id: number; ok: boolean } }) {
    if (busy) return
    setBusy(true); setErr(null); follow.current = true
    if (o.text) { setItems((all) => [...all.map((i) => ({ ...i, parts: i.parts.map((p) => (p.t === 'action' && p.action.status === 'waiting' ? { t: 'action' as const, action: { ...p.action, status: 'declined' as const } } : p)) })), { who: 'you', parts: [{ t: 'text', text: o.text! }] }]) }
    const ac = new AbortController(); stop.current = ac
    try {
      const res = await fetch(`${base}/assistant/ask`, { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: id, ...o }) })
      if (!res.ok || !res.body) throw new Error('We could not reach the server. Check your connection and try again.')
      const read = res.body.getReader(), dec = new TextDecoder(); let buf = ''
      for (;;) {
        const { done, value } = await read.read(); if (done) break
        buf += dec.decode(value, { stream: true })
        for (let at; (at = buf.indexOf('\n\n')) >= 0; ) {
          const e = JSON.parse(buf.slice(6, at)) as Said | { t: 'error'; message: string }; buf = buf.slice(at + 2)
          if (e.t === 'chat') { if (e.id !== id) { setId(e.id); began(e.id); setChats((l) => [{ id: e.id, title: o.text?.slice(0, 80) ?? '', updated_at: new Date() }, ...l]); history.replaceState(null, '', `${base}/assistant?c=${e.id}`) } }
          else if (e.t === 'text') more(e.d); else if (e.t === 'doing') add({ t: 'doing', d: e.d }); else if (e.t === 'chart') add({ t: 'chart', chart: e.chart }); else if (e.t === 'ask') add({ t: 'action', action: e.action })
          else if (e.t === 'decided') { mark(e.id, { status: e.status, result: e.result }); if (e.status === 'done') toast('Done') } else if (e.t === 'done') used(e.left); else if (e.t === 'error') setErr(e.message)
        }
      }
    } catch (e: any) { if (e?.name !== 'AbortError') setErr(e?.message?.includes('fetch') ? 'The connection broke. Check your internet and try again.' : e.message) }
    setBusy(false); stop.current = null
  }
  useEffect(() => { if (start && !asked.current && !first.length) { asked.current = true; history.replaceState(null, '', path); void send({ text: start }) } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const go = () => { const t = text.trim(); if (!t || busy) return; setText(''); if (box.current) box.current.style.height = ''; void send({ text: t }) }
  const last = items.at(-1), quiet = busy && (last?.who !== 'ai' || !['text'].includes(last.parts.at(-1)?.t ?? ''))
  return <div className="talk">
    <header className="ph"><div><h1>Assistant</h1></div>
      {chats.length > 0 && <details className="past"><summary className="b"><Icon n="clock" size={18} />Earlier</summary><ul>{chats.map((c) => <li key={c.id}><Link href={`${base}/assistant?c=${c.id}`} aria-current={c.id === id ? 'page' : undefined}><span>{c.title || 'Conversation'}</span><small>{ago(c.updated_at)}</small></Link><button type="button" className="b bare sq" aria-label={`Delete "${c.title}"`} onClick={async () => { if (confirm('Delete this conversation?')) { await remove(c.id); setChats((l) => l.filter((x) => x.id !== c.id)); if (c.id === id) { fresh(); r.push(`${base}/assistant`) } } }}><Icon n="trash" size={17} /></button></li>)}</ul></details>}
      {items.length > 0 && <Link className="b" href={`${base}/assistant`} onClick={fresh}><Icon n="plus" size={18} />New</Link>}</header>
    <div className="said" aria-live="polite" aria-busy={busy}>
      {!items.length && <div className="hello"><h2>Hello {name}. What do you want to know, or get done?</h2><p className="mute">It reads your orders, products and numbers. It changes nothing until you say yes.</p><ul>{ideas.map(([i, t, a]) => <li key={t}><button type="button" onClick={() => void send({ text: a })}><Icon n={i} size={21} />{t}</button></li>)}</ul></div>}
      {items.map((m, i) => <div key={i} className={m.who}>{m.parts.map((p, n) => (p.t === 'text' ? <div key={n} className="words"><Words text={p.text} base={base} /></div> : p.t === 'chart' ? <Bar key={n} c={p.chart} /> : p.t === 'action' ? <Card key={n} a={p.action} busy={busy} onPick={(ok) => { mark(p.action.id, { status: ok ? 'done' : 'declined' }); void send({ decide: { id: p.action.id, ok } }) }} />
        : <p key={n} className="doing">{busy && i === items.length - 1 && n === m.parts.length - 1 ? <span className="spin" /> : <Icon n="check" size={15} />}{p.d}</p>))}</div>)}
      {quiet && last?.parts.at(-1)?.t !== 'doing' && <p className="doing"><span className="spin" />Thinking</p>}
      {err && <p className="note bad">{err}</p>}
    </div>
    <form className="ask" onSubmit={(e) => { e.preventDefault(); go() }}><textarea ref={box} rows={1} value={text} placeholder={items.length ? 'Ask on, or say what to change' : 'Ask about your shop, or say what to change'} aria-label="Your question" maxLength={6000} onChange={(e) => { setText(e.target.value); e.target.style.height = ''; e.target.style.height = `${Math.min(200, e.target.scrollHeight)}px` }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); go() } }} />
      {busy ? <button type="button" className="b sq" aria-label="Stop" onClick={() => stop.current?.abort()}><Icon n="stop" size={19} /></button> : <button className="b pri sq" aria-label="Send" disabled={!text.trim()}><Icon n="send" size={20} /></button>}</form>
    <p className="mute small fine">{left != null ? `${plural(left, 'answer')} left this month. ` : ''}It can be wrong. Check what matters.</p>
  </div>
}
function Card({ a, busy, onPick }: { a: ActionView; busy: boolean; onPick: (ok: boolean) => void }) {
  return <section className="card" data-state={a.status}><h3>{a.title}</h3><ul>{a.lines.map((l, i) => <li key={i}>{l}</li>)}{a.more ? <li className="mute">and {count(a.more)} more</li> : null}</ul>
    {a.status === 'waiting' ? <div className="rowx"><button type="button" className="b pri" disabled={busy} onClick={() => onPick(true)}>Yes, do it</button><button type="button" className="b" disabled={busy} onClick={() => onPick(false)}>No</button></div>
      : <p className={a.status === 'done' ? 'good strong' : a.status === 'failed' ? 'bad' : 'mute'}><Icon n={a.status === 'done' ? 'check' : a.status === 'failed' ? 'alert' : 'x'} size={17} />{a.status === 'done' ? (busy ? 'Doing it' : 'Done') : a.status === 'failed' ? (a.result ?? 'It did not work.') : 'Not done'}</p>}</section>
}
function Bar({ c }: { c: Chart }) {
  const max = Math.max(1, ...c.rows.map((r) => Math.abs(r.value))), f = (v: number) => (c.money ? moneyRound(v * 100) : new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(v))
  return <figure className="fig-c"><figcaption>{c.title}</figcaption><ul className="bars">{c.rows.map((r, i) => <li key={i}><span>{r.label}</span><b className="strong right">{f(r.value)}</b><span className="bar" aria-hidden><i style={{ width: `${(Math.max(0, r.value) / max) * 100}%` }} /></span></li>)}</ul></figure>
}
