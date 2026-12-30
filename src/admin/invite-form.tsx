'use client'
import { useState } from 'react'
import { invite } from '#admin/actions/settings.ts'
import { ActionForm, CopyBox, Dialog, Fields, Submit } from '#ui/client.tsx'
export function InviteForm({ slug, roles }: { slug: string; roles: (readonly [string, string])[] }) {
  const [link, set] = useState('')
  return <Dialog label="Invite someone" icon="plus" className="b pri" title="Invite someone">{link ? <div className="stack"><p>They get this link by email. You can also send it yourself.</p><CopyBox text={link} /><div><button type="button" className="b" onClick={() => set('')}>Invite another</button></div></div> : <ActionForm action={invite.bind(null, slug)} onDone={(s) => set(s.data?.link ?? '')} className="stack"><Fields specs={[{ k: 'email', label: 'Their email', type: 'email', req: true, full: true }, { k: 'role', label: 'What they will do', type: 'select', options: roles, full: true }]} values={{ role: 'fulfilment' }} /><div><Submit>Send invitation</Submit></div></ActionForm>}</Dialog>
}
