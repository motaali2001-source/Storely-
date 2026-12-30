'use server'
import { redirect } from 'next/navigation'
import { createUser, endAllSessions, limit, makeOtp, setPassword, signIn, useOtp } from '#core/auth.ts'
import { sha256, verify } from '#core/crypto.ts'
import { db, UserError } from '#core/db.ts'
import { env } from '#core/env.ts'
import { phone } from '#core/format.ts'
import { sendMail } from '#core/mail.ts'
import { partnerByCode, platform, trialPlan } from '#core/platform.ts'
import { audit, createStore } from '#core/stores.ts'
import { attempt, str, type State } from './action.ts'
import { now, tag } from './cache.ts'
import { ip, me, signInAs, signOut } from './session.ts'

const email = (f: FormData) => { const e = str(f, 'email').toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) || e.length > 200) throw new UserError('Check your email address.', 'email'); return e }
const inside = (n: string) => (/^\/(admin|ops|invite)(\/|$|\?)/.test(n) ? n : '/admin')

export async function register(_: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    await limit(`signup:${await ip()}`, 6, 3600)
    const mail = email(f), ph = phone(str(f, 'phone')), P = await platform(), by = str(f, 'ref') ? await partnerByCode(str(f, 'ref')) : null
    if (!P.signup) throw new UserError(P.closed)
    if (str(f, 'name').length < 2) throw new UserError('Enter your name.', 'name')
    if (!ph) throw new UserError('Enter a 10-digit mobile number.', 'phone')
    if (str(f, 'store').length < 2) throw new UserError('Give your store a name.', 'store')
    const user = await createUser({ email: mail, name: str(f, 'name').slice(0, 80), phone: ph, password: String(f.get('password') ?? '') })
    const s = await createStore({ ownerId: user.id, name: str(f, 'store'), business: str(f, 'business'), phone: ph, email: mail, trialDays: P.trialDays, planId: await trialPlan(P), partnerId: by?.id })
    await audit(db, s.id, user.name, 'opened', 'store', s.slug); now(tag.slug(s.slug)); await signInAs('user', user.id); to = `/admin/${s.slug}`
  })
  if (to) redirect(to)
  return r
}
export async function openStore(_: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const u = await me(); if (!u) throw new UserError('Sign in first.')
    await limit(`store:${u.id}`, 5, 86400)
    const P = await platform(); if (!P.signup && !u.is_ops) throw new UserError(P.closed)
    const s = await createStore({ ownerId: u.id, name: str(f, 'store'), business: str(f, 'business'), phone: u.phone, email: u.email, trialDays: P.trialDays, planId: await trialPlan(P) })
    await audit(db, s.id, u.name, 'opened', 'store', s.slug); now(tag.slug(s.slug)); to = `/admin/${s.slug}`
  })
  if (to) redirect(to)
  return r
}
/** The very first control-room account, from the signed link that the database setup prints. */
export async function firstOwner(key: string, _: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    await limit(`first:${await ip()}`, 10, 3600)
    if (!verify('first-owner', key) || (await db`select 1 from users where is_ops limit 1`).length) throw new UserError('This link has ended. Sign in instead.')
    if (str(f, 'name').length < 2) throw new UserError('Enter your name.', 'name')
    const u = await createUser({ email: email(f), name: str(f, 'name').slice(0, 80), password: String(f.get('password') ?? ''), isOps: true })
    await audit(db, null, u.name, 'opened', 'control room', u.email); await signInAs('user', u.id); to = '/ops'
  })
  if (to) redirect(to)
  return r
}
export async function logIn(_: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const x = await signIn(email(f), String(f.get('password') ?? ''), str(f, 'code') || undefined, await ip())
    if ('needCode' in x) return { data: { needCode: true } }
    await signInAs('user', x.user.id); to = x.user.is_ops && !str(f, 'next') ? '/ops' : inside(str(f, 'next'))
  })
  if (to) redirect(to)
  return r
}
export async function logOut() { await signOut('user'); redirect('/login') }
export async function forgot(_: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const mail = email(f), code = await makeOtp('reset', mail, null, await ip())
    if ((await db`select 1 from users where lower(email) = ${mail} and status = 'active'`).length) await sendMail({ to: mail, subject: `${code} is your password code`, text: `Use this code to set a new ${env.platformName} password: ${code}\n\nIt works for 10 minutes. If you did not ask for it, you can ignore this email.` })
    return { ok: 'If that email has an account, a code is on its way.', data: { sent: mail } }
  })
}
export async function reset(_: State, f: FormData): Promise<State> {
  let done = false
  const r = await attempt(async () => {
    const mail = email(f); await useOtp('reset', mail, null, str(f, 'code'))
    const [u] = await db`select id from users where lower(email) = ${mail}`
    if (!u) throw new UserError('That code has expired. Ask for a new one.', 'code')
    await setPassword(u.id, String(f.get('password') ?? '')); await endAllSessions('user', u.id); await signInAs('user', u.id); done = true
  })
  if (done) redirect('/admin')
  return r
}
export async function joinStore(token: string, _: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const [i] = await db`select i.*, s.slug from invites i join stores s on s.id = i.store_id where token_hash = ${sha256(token)} and expires_at > now()`
    if (!i) throw new UserError('This invitation has expired. Ask for a new one.')
    let u = await me()
    if (u && u.email !== i.email) throw new UserError(`This invitation is for ${i.email}. Sign out, then open the link again.`)
    if (!u) { u = await createUser({ email: i.email, name: str(f, 'name') || i.email.split('@')[0], password: String(f.get('password') ?? '') }); await signInAs('user', u.id) }
    await db`insert into members (store_id, user_id, role) values (${i.store_id}, ${u.id}, ${i.role}) on conflict (store_id, user_id) do update set role = excluded.role`
    await db`delete from invites where token_hash = ${sha256(token)}`; await audit(db, i.store_id, u.name, 'joined', 'staff', u.email, { role: i.role }); to = `/admin/${i.slug}`
  })
  if (to) redirect(to)
  return r
}
