'use client'
// A conversation with support, seen from both sides.
import { useRef, useState } from 'react'
import { dateTime } from '#core/format.ts'
import type { TicketMsg } from '#core/platform.ts'
import type { Img } from '#core/types.ts'
import { ActionForm, Dialog, Submit, type Act } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { cx } from '#core/format.ts'
import { upload } from './photos.tsx'

/** Up to five screenshots or photos under a message. */
export function Attach({ slug }: { slug: string }) {
  const [list, set] = useState<Img[]>([]), [busy, setBusy] = useState(false), input = useRef<HTMLInputElement>(null)
  return <div className="rowx"><input type="hidden" name="images" value={JSON.stringify(list)} />{list.map((i) => <span key={i.src} className="shot"><img src={`${i.src}/240.webp`} alt="Your photo" /><button type="button" aria-label="Remove photo" onClick={() => set(list.filter((x) => x !== i))}><Icon n="x" size={14} /></button></span>)}
    {list.length < 5 && <button type="button" className="b sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? <span className="spin" /> : <Icon n="camera" size={17} />}Add a photo or screenshot</button>}
    <input ref={input} type="file" accept="image/*" multiple hidden onChange={async (e) => { const files = [...(e.target.files ?? [])].slice(0, 5 - list.length); e.target.value = ''; setBusy(true); for (const f of files) { const i = await upload(slug, f, 'help'); if (i) set((x) => [...x, i]) } setBusy(false) }} /></div>
}
export function Messages({ list, us }: { list: TicketMsg[]; us: boolean }) {
  return <ol className="msgs">{list.map((m) => <li key={m.id} className={cx(m.from_us === us && 'me', m.private && 'hush')}><p className="small"><b className="strong">{m.author}</b> <span className="mute">{m.private && 'Note for our team, '}{dateTime(m.created_at)}</span></p><div>{m.body}</div>{m.images.length > 0 && <div className="rowx">{m.images.map((i) => <a key={i.src} href={`${i.src}/1280.webp`} target="_blank" rel="noopener" className="shot"><img src={`${i.src}/240.webp`} alt="Photo with this message" /></a>)}</div>}</li>)}</ol>
}
/** Our side: saved answers, notes only we see, and "send and solve". */
export function Reply({ slug, action, replies, name }: { slug: string; action: Act; replies: { t: string; b: string }[]; name: string }) {
  const [text, set] = useState(''), [hush, setHush] = useState(false), [k, again] = useState(0)
  return <ActionForm key={k} action={action} onDone={() => { set(''); setHush(false); again((n) => n + 1) }} className="stack"><label className="fld"><span>{hush ? 'Note for our team' : 'Your answer'}</span><textarea name="body" rows={5} required value={text} onChange={(e) => set(e.target.value)} placeholder={hush ? 'Only our team sees this.' : `Hi ${name},`} /></label><Attach slug={slug} />
    <div className="rowx">{replies.length > 0 && !hush && <select className="in" style={{ width: 'auto', maxWidth: '15rem' }} aria-label="Saved answers" value="" onChange={(e) => { const r = replies[Number(e.target.value)]; if (r) set((x) => (x.trim() ? `${x.trimEnd()}\n\n${r.b}` : r.b).replaceAll('{name}', name)) }}><option value="">Saved answers</option>{replies.map((r, i) => <option key={i} value={i}>{r.t}</option>)}</select>}<label className="ck"><input type="checkbox" name="private" value="1" checked={hush} onChange={(e) => setHush(e.target.checked)} />Only for our team</label></div>
    <div className="rowx" style={{ justifyContent: 'flex-end' }}>{!hush && <Submit className="b" name="then" value="done">Send and mark solved</Submit>}<Submit icon={hush ? undefined : 'send'}>{hush ? 'Save note' : 'Send'}</Submit></div></ActionForm>
}
/** The store's side. */
export function Answer({ slug, action }: { slug: string; action: Act }) {
  const [k, again] = useState(0)
  return <ActionForm key={k} action={action} onDone={() => again((n) => n + 1)} className="stack"><label className="fld"><span>Write back</span><textarea name="body" rows={4} required /></label><Attach slug={slug} /><div className="rowx" style={{ justifyContent: 'flex-end' }}><Submit icon="send">Send</Submit></div></ActionForm>
}
export function AskUs({ slug, action, about }: { slug: string; action: Act; about?: string }) {
  return <Dialog label="Write to us" title="Write to us" icon="help" className="b pri" open={!!about}><ActionForm action={action} className="stack"><label className="fld"><span>What is it about?</span><input name="subject" required maxLength={140} defaultValue={about} placeholder="My domain does not open" /></label><label className="fld"><span>Tell us what happens</span><textarea name="body" rows={6} required placeholder="What did you do, what did you expect, and what did you see instead?" /></label><Attach slug={slug} /><label className="sw"><input type="checkbox" role="switch" name="urgent" /><span className="strong">Shoppers cannot buy right now</span><small>We look at these first.</small></label><div className="rowx" style={{ justifyContent: 'flex-end' }}><Submit icon="send">Send</Submit></div></ActionForm></Dialog>
}
export function Stars({ action }: { action: Act }) {
  return <ActionForm action={action}><fieldset className="rowx nowr" style={{ border: 0, padding: 0, '--gap': '.25rem' } as any}><legend className="sr">How was our help?</legend>{[1, 2, 3, 4, 5].map((n) => <Submit key={n} name="stars" value={String(n)} className="b sq">{n}</Submit>)}</fieldset></ActionForm>
}
