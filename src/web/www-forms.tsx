'use client'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { BUSINESS } from '#core/themes.ts'
import { ActionForm, Field, Submit } from '#ui/client.tsx'
import { firstOwner, forgot, joinStore, logIn, register, reset } from '#web/auth-actions.ts'

export function LogInForm() {
  const next = useSearchParams().get('next') ?? '', [step, setStep] = useState(false)
  return <ActionForm action={logIn} onDone={(s) => s.data?.needCode && setStep(true)} className="stack"><input type="hidden" name="next" value={next} />
    <div hidden={step} className="stack"><Field s={{ k: 'email', label: 'Email', type: 'email', req: true, auto: 'username' }} /><Field s={{ k: 'password', label: 'Password', type: 'password', req: true, auto: 'current-password' }} /></div>
    {step && <Field s={{ k: 'code', label: 'Code from your authenticator app', type: 'number', max: 6, auto: 'one-time-code' }} />}
    <Submit className="b pri big wide">{step ? 'Confirm' : 'Sign in'}</Submit>{!step && <p style={{ textAlign: 'center' }}><Link className="link" href="/forgot">Forgot your password?</Link></p>}</ActionForm>
}
export function SignUpForm() {
  const q = useSearchParams(), name = q.get('store') ?? '', [ref, setRef] = useState(q.get('ref') ?? '')
  useEffect(() => { if (!ref) try { setRef(localStorage.getItem('ref') ?? '') } catch { /* fine */ } }, [ref])
  return <ActionForm action={register} className="stack">{ref && <input type="hidden" name="ref" value={ref} />}<Field s={{ k: 'store', label: 'Store name', req: true, placeholder: 'Rangmahal Sarees', hint: 'You can change it later' }} value={name.slice(0, 60)} /><Field s={{ k: 'business', label: 'What do you sell?', type: 'select', options: Object.entries(BUSINESS).map(([k, v]) => [k, v.label] as const) }} /><Field s={{ k: 'name', label: 'Your name', req: true, auto: 'name' }} /><Field s={{ k: 'phone', label: 'Mobile number', type: 'tel', req: true, auto: 'tel-national', pre: '+91' }} /><Field s={{ k: 'email', label: 'Email', type: 'email', req: true, auto: 'email' }} /><Field s={{ k: 'password', label: 'Password', type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters' }} /><Submit className="b mari big wide">Open my store</Submit></ActionForm>
}
/** Remembers whose link brought this visitor, so it still counts after a look around. */
export function KeepRef() { const q = useSearchParams().get('ref'); useEffect(() => { if (q && /^[a-z0-9-]{3,30}$/i.test(q)) try { localStorage.setItem('ref', q.toLowerCase()) } catch { /* fine */ } }, [q]); return null }
export function ForgotForm() {
  const [mail, set] = useState('')
  return mail ? <ActionForm action={reset} className="stack"><input type="hidden" name="email" value={mail} /><p className="note good">If {mail} has an account, a 6-digit code is on its way.</p><Field s={{ k: 'code', label: 'Code from the email', type: 'number', req: true, max: 6, auto: 'one-time-code' }} /><Field s={{ k: 'password', label: 'New password', type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters' }} /><Submit className="b pri big wide">Save and sign in</Submit></ActionForm>
    : <ActionForm action={forgot} quiet onDone={(s) => set(s.data?.sent ?? '')} className="stack"><Field s={{ k: 'email', label: 'Email', type: 'email', req: true, auto: 'username' }} /><Submit className="b pri big wide">Send me a code</Submit></ActionForm>
}
export function StartForm({ k }: { k: string }) {
  return <ActionForm action={firstOwner.bind(null, k)} className="stack"><Field s={{ k: 'name', label: 'Your name', req: true, auto: 'name' }} /><Field s={{ k: 'email', label: 'Email', type: 'email', req: true, auto: 'username' }} /><Field s={{ k: 'password', label: 'Choose a password', type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters' }} /><Submit className="b pri big wide">Open the control room</Submit></ActionForm>
}
export function JoinForm({ token, signedIn }: { token: string; signedIn: boolean }) {
  return <ActionForm action={joinStore.bind(null, token)} className="stack">{!signedIn && <><Field s={{ k: 'name', label: 'Your name', req: true, auto: 'name' }} /><Field s={{ k: 'password', label: 'Choose a password', type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters' }} /></>}<Submit className="b pri big wide">Join the team</Submit></ActionForm>
}
