import Link from 'next/link'
import { Suspense } from 'react'
import { ROLES } from '#core/auth.ts'
import { sha256 } from '#core/crypto.ts'
import { db } from '#core/db.ts'
import { me } from '#web/session.ts'
import { Door } from '#web/www.tsx'
import { JoinForm } from '#web/www-forms.tsx'
export const metadata = { title: 'Join a team', robots: { index: false } }
async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, [i] = await db`select i.email, i.role, i.invited_by, s.name, exists (select 1 from users u where lower(u.email) = lower(i.email)) as known from invites i join stores s on s.id = i.store_id where i.token_hash = ${sha256(token)} and i.expires_at > now()`, u = await me()
  if (!i) return <Door title="This invitation has ended" sub="It may have been used already, or it is more than 7 days old. Ask for a new one." foot={<Link className="link" href="/login">Sign in</Link>}><span /></Door>
  const next = encodeURIComponent(`/invite/${token}`), right = u?.email === i.email.toLowerCase()
  return <Door title={`Join ${i.name}`} sub={`${i.invited_by} invited ${i.email} to help as ${ROLES[i.role]?.label.toLowerCase()}. ${ROLES[i.role]?.hint}.`}>{u && !right ? <p className="note warn">You are signed in as {u.email}. Sign out first, then open this link again.</p> : !u && i.known ? <Link className="b pri big wide" href={`/login?next=${next}`}>Sign in to join</Link> : <JoinForm token={token} signedIn={!!u} />}</Door>
}
export default function InvitePage(p: { params: Promise<{ token: string }> }) { return <Suspense fallback={<main className="door" />}><Invite {...p} /></Suspense> }
