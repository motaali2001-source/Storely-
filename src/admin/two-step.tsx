'use client'
import { startTransition, useActionState, useMemo } from 'react'
import { renderSVG } from 'uqr'
import { finishTwoStep, startTwoStep, stopTwoStep } from '#admin/actions/settings.ts'
import { ActionForm, Dialog, Field, Submit } from '#ui/client.tsx'
import { Badge } from '#ui/kit.tsx'
export function TwoStep({ on, email }: { on: boolean; email: string }) {
  const [s, go, busy] = useActionState(startTwoStep, {}), d = s.data, svg = useMemo(() => (d ? renderSVG(d.uri, { border: 1 }) : ''), [d])
  if (on) return <div className="stack"><p>{email} <Badge tone="good">Two-step sign-in is on</Badge></p><div><Dialog label="Turn off" title="Turn off two-step sign-in">{(close) => <ActionForm action={stopTwoStep} onDone={close} className="stack"><Field s={{ k: 'code', label: 'Current code from your app', type: 'number', max: 6, auto: 'one-time-code' }} /><div><Submit className="b danger">Turn off</Submit></div></ActionForm>}</Dialog></div></div>
  return <div className="stack"><p className="mute">Two-step sign-in asks for a code from your phone as well as your password, so a stolen password is not enough to reach your orders and payments.</p>
    {!d ? <div><button type="button" className="b" disabled={busy} onClick={() => startTransition(() => go())}>{busy && <span className="spin" />}Turn on two-step sign-in</button></div> : <ActionForm action={finishTwoStep} className="stack"><input type="hidden" name="proof" value={d.proof} /><p>1. Scan this with Google Authenticator, Authy or any code app.</p><div style={{ width: '11rem', background: '#fff', padding: '.5rem', borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: svg }} /><p className="small mute">Cannot scan? Type this key: <b className="strong" style={{ wordBreak: 'break-all' }}>{d.secret}</b></p><Field s={{ k: 'code', label: '2. Type the 6-digit code it shows', type: 'number', max: 6, auto: 'one-time-code' }} /><div><Submit>Turn on</Submit></div></ActionForm>}</div>
}
