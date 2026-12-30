'use client'
import { useState } from 'react'
import { Dialog, toast, type FormState } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { aiAnswer } from './actions/ai.ts'
import { answerReview } from './actions/selling-desk.ts'
import { ActionForm, Submit } from '#ui/client.tsx'

/** "Write it for me": one question, then the form is filled and the person reads it. */
export function WriteHelp({ title, ask, placeholder, hint, need, run, onDone, className = 'b sm' }: { title: string; ask: string; placeholder: string; hint?: string; need?: boolean; run: (text: string) => Promise<FormState>; onDone: (data: any) => void; className?: string }) {
  return <Dialog label="Write it for me" title={title} icon="spark" className={className}>{(close) => <Inner {...{ ask, placeholder, hint, need, run, onDone, close }} />}</Dialog>
}
function Inner({ ask, placeholder, hint, need, run, onDone, close }: { ask: string; placeholder: string; hint?: string; need?: boolean; run: (text: string) => Promise<FormState>; onDone: (data: any) => void; close: () => void }) {
  const [text, set] = useState(''), [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); const r = await run(text).catch(() => ({ error: 'The connection broke. Try again.' }) as FormState); setBusy(false); if (r.error) return toast(r.error, true); onDone(r.data); close(); toast('Written. Read it before you save') }
  return <div className="stack"><label className="fld"><span>{ask}</span><textarea rows={3} value={text} autoFocus placeholder={placeholder} onChange={(e) => set(e.target.value)} />{hint && <small>{hint}</small>}</label><div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b" onClick={close}>Close</button><button type="button" className="b pri" disabled={busy || (need && text.trim().length < 3)} onClick={() => void go()}>{busy ? <span className="spin" /> : <Icon n="spark" size={18} />}{busy ? 'Writing' : 'Write'}</button></div></div>
}
export function ReplyForm({ slug, id, name, reply, ai }: { slug: string; id: number; name: string; reply: string; ai: boolean }) {
  return <Dialog label={reply ? 'Change reply' : 'Reply'} title={`Reply to ${name}`} className="b sm">{(close) => <ReplyInner {...{ slug, id, reply, ai, close }} />}</Dialog>
}
function ReplyInner({ slug, id, reply, ai, close }: { slug: string; id: number; reply: string; ai: boolean; close: () => void }) {
  const [text, set] = useState(reply), [busy, setBusy] = useState(false)
  return <ActionForm action={answerReview.bind(null, slug, id)} onDone={close} className="stack"><label className="fld"><span>Everyone can read this</span><textarea name="reply" rows={5} value={text} autoFocus onChange={(e) => set(e.target.value)} /></label><div className="rowx apart">{ai ? <button type="button" className="b sm" disabled={busy} onClick={async () => { setBusy(true); const r = await aiAnswer(slug, id); setBusy(false); if (r.error) toast(r.error, true); else set(r.data.text) }}>{busy ? <span className="spin" /> : <Icon n="spark" size={17} />}{busy ? 'Writing' : 'Write it for me'}</button> : <span />}<span className="rowx"><button type="button" className="b" onClick={close}>Close</button><Submit>Post reply</Submit></span></div></ActionForm>
}
