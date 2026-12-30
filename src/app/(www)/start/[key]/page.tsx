import Link from 'next/link'
import { Suspense } from 'react'
import { verify } from '#core/crypto.ts'
import { db } from '#core/db.ts'
import { env } from '#core/env.ts'
import { Door } from '#web/www.tsx'
import { StartForm } from '#web/www-forms.tsx'
export const metadata = { title: 'Your control room', robots: { index: false } }
/** The first control-room account. The link is signed, and it ends as soon as the control room has an owner. */
async function Start({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params, open = verify('first-owner', key) && !(await db`select 1 from users where is_ops limit 1`).length
  return open ? <Door title="Set up your control room" sub={`From here you run every store on ${env.platformName}. Choose a password only you know.`}><StartForm k={key} /></Door>
    : <Door title="This link has ended" sub="The control room has an owner already, or part of the link is missing." foot={<Link className="link" href="/login">Sign in</Link>}><span /></Door>
}
export default function StartPage(p: { params: Promise<{ key: string }> }) { return <Suspense fallback={<main className="door" />}><Start {...p} /></Suspense> }
