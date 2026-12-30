import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { can, endSession, session, startSession, userById, type Perm, type SessionKind, type User } from '#core/auth.ts'
import { db, UserError } from '#core/db.ts'
import { env } from '#core/env.ts'
import { hydrate, usage } from '#core/stores.ts'
import type { Store } from '#core/types.ts'

const secure = env.appUrl.startsWith('https://')
/** Each store gets its own cookie name, because in path mode many stores share one host. */
export const cookieName = (kind: SessionKind, storeId?: number) => (kind === 'user' ? 'sid' : `${kind[0]}sid_${storeId}`)
export async function ip() { const h = await headers(); return (h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0] ?? 'local').trim() }
export async function signInAs(kind: SessionKind, subjectId: number, storeId?: number) {
  const s = await startSession(kind, subjectId, storeId ?? null, { ip: await ip(), agent: (await headers()).get('user-agent') })
  ;(await cookies()).set(cookieName(kind, storeId), s.token, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: s.maxAge })
}
export async function signOut(kind: SessionKind, storeId?: number) {
  const c = await cookies(), n = cookieName(kind, storeId)
  await endSession(c.get(n)?.value); c.delete(n)
}
export const whoIs = cache(async (kind: SessionKind, storeId?: number) => {
  const s = await session(kind, (await cookies()).get(cookieName(kind, storeId))?.value)
  return s && (kind === 'user' || s.store_id === storeId) ? s : null
})
export const me = cache(async (): Promise<User | null> => { const s = await whoIs('user'); return s ? userById(s.subject_id) : null })
export async function mustSignIn(next: string): Promise<User> { return (await me()) ?? redirect(`/login?next=${encodeURIComponent(next)}`) }

export type Staff = { user: User; store: Store; role: string; support: boolean; can: (p: Perm) => boolean }
/** Who is asking, for which store, and what they may do. Every admin page and action starts here. */
export const staff = cache(async (slug: string): Promise<Staff> => {
  const user = await mustSignIn(`/admin/${slug}`)
  const [r] = await db`select s.*, m.role as _role from stores s left join members m on m.store_id = s.id and m.user_id = ${user.id} where s.slug = ${slug}`
  if (!r || (!r._role && !user.is_ops)) notFound()
  const { _role, ...row } = r!, role = (_role as string | null) ?? 'owner'
  return { user, store: hydrate(row)!, role, support: !_role, can: (p) => can(role, p) }
})
export async function need(slug: string, perm: Perm): Promise<Staff> { const s = await staff(slug); if (!s.can(perm)) redirect(`/admin/${slug}?no=${perm}`); return s }
/** For actions that change something: also refuses when the plan has run out. */
export async function edit(slug: string, perm: Perm): Promise<Staff & { actor: string }> {
  const s = await staff(slug)
  if (!s.can(perm)) throw new UserError('Your role does not allow this. Ask the store owner.')
  if (!s.support && (s.store.status === 'suspended' || (await usage(s.store)).locked)) throw new UserError('Your plan has ended. Choose a plan under Plan and billing to make changes.')
  return { ...s, actor: s.support ? `${s.user.name} (support)` : s.user.name }
}
export async function ops(): Promise<User> { const u = await mustSignIn('/ops'); if (!u.is_ops) notFound(); return u }
