import Link from 'next/link'
import { Suspense } from 'react'
import { env } from '#core/env.ts'
import { legalOn } from '#web/legal.tsx'
import { signUp } from '#web/www-data.ts'
import { Door } from '#web/www.tsx'
import { SignUpForm } from '#web/www-forms.tsx'
export const metadata = { title: 'Open a store', alternates: { canonical: '/signup' } }
export default async function SignUp() {
  const P = await signUp(), foot = <>Already have a store? <Link className="link" href="/login">Sign in</Link></>
  if (!P.signup) return <Door title="Open your store" foot={foot}><p>{P.closed}</p><a className="b pri big wide" href={`mailto:${env.supportEmail}?subject=${encodeURIComponent(`A store on ${env.platformName}`)}`}>Write to us</a></Door>
  return <Door title="Open your store" sub={`Free for ${P.trialDays} days. No card needed.`} foot={foot}><Suspense fallback={<div className="sk" style={{ height: '28rem' }} />}><SignUpForm /></Suspense>{legalOn && <p className="mute small">By opening a store you agree to the <Link className="link" href="/terms">terms</Link> and the <Link className="link" href="/privacy">privacy policy</Link>.</p>}</Door>
}
