'use client'
import { useState } from 'react'
import { ActionForm, CopyBox, Dialog, Field, Submit, toast } from '#ui/client.tsx'
import { putHook, putKey, seeSecret } from './actions/developers.ts'

type Opt = readonly (readonly [string, string])[]
export function KeyForm({ slug, perms }: { slug: string; perms: Opt }) {
  return <Dialog label="New key" title="New key" icon="plus" className="b pri">{(close) => <KeyInner slug={slug} perms={perms} close={close} />}</Dialog>
}
function KeyInner({ slug, perms, close }: { slug: string; perms: Opt; close: () => void }) {
  const [key, set] = useState<string | null>(null)
  if (key) return <div className="stack"><p className="note warn">Copy this key now and keep it somewhere safe. Nobody can show it again, not even us.</p><CopyBox label="Your key" text={key} /><div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b pri" onClick={close}>I have copied it</button></div></div>
  return <ActionForm action={putKey.bind(null, slug)} quiet onDone={(s) => s.data?.key && set(s.data.key)} className="stack"><Field s={{ k: 'name', label: 'What will use it?', placeholder: 'Accounting, till, my AI app', req: true, max: 60 }} /><fieldset className="picks"><legend>It may see and change</legend>{perms.map(([k, l]) => <label key={k} className="ck"><input type="checkbox" name="perms" value={k} />{l}</label>)}</fieldset><Field s={{ k: 'days', label: 'It stops working', type: 'select', options: [['', 'Never'], ['30', 'After 30 days'], ['90', 'After 90 days'], ['365', 'After a year']] }} /><div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b" onClick={close}>Close</button><Submit>Make key</Submit></div></ActionForm>
}
export function HookForm({ slug, topics, hook }: { slug: string; topics: Opt; hook?: { id: number; url: string; topics: string[]; note: string; active: boolean } }) {
  return <Dialog label={hook ? 'Edit' : 'Add webhook'} title={hook ? 'Edit webhook' : 'Add webhook'} icon={hook ? undefined : 'plus'} className={hook ? 'b sm' : 'b'}>{(close) => <HookInner slug={slug} topics={topics} hook={hook} close={close} />}</Dialog>
}
function HookInner({ slug, topics, hook, close }: { slug: string; topics: Opt; hook?: { id: number; url: string; topics: string[]; note: string; active: boolean }; close: () => void }) {
  const [secret, set] = useState<string | null>(null)
  if (secret) return <div className="stack"><p className="mute">Each call is signed with this secret. Your software uses it to check that a call really came from your shop.</p><CopyBox label="Signing secret" text={secret} /><div className="rowx" style={{ justifyContent: 'flex-end' }}><button type="button" className="b pri" onClick={close}>Done</button></div></div>
  return <ActionForm action={putHook.bind(null, slug, hook?.id ?? null)} onDone={(s) => (s.data?.secret ? set(s.data.secret) : close())} className="stack"><Field s={{ k: 'url', label: 'Address to call', placeholder: 'https://example.com/shop-events', req: true, type: 'url' }} value={hook?.url} /><fieldset className="picks"><legend>Call it when</legend>{topics.map(([k, l]) => <label key={k} className="ck"><input type="checkbox" name="topics" value={k} defaultChecked={hook?.topics.includes(k)} /><span>{l}<small className="mute"> {k}</small></span></label>)}</fieldset><Field s={{ k: 'note', label: 'Note', placeholder: 'For the accounting software', max: 120 }} value={hook?.note} />{hook && <Field s={{ k: 'active', label: 'On', type: 'switch' }} value={hook.active} />}
    <div className="rowx apart">{hook ? <button type="button" className="b bare" onClick={async () => { const r = await seeSecret(slug, hook.id); if (r.error) toast(r.error, true); else set(r.data.secret) }}>Show the signing secret</button> : <span />}<span className="rowx"><button type="button" className="b" onClick={close}>Close</button><Submit>Save</Submit></span></div></ActionForm>
}
