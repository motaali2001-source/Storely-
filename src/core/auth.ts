import { db, UserError } from './db.ts'
import { checkPassword, checkTotp, digits, hashPassword, open, seal, sha256, token } from './crypto.ts'

// ───── Roles ─────
export const PERMS = {
  orders: 'Orders', products: 'Products and stock', customers: 'Customers', discounts: 'Discounts', delivery: 'Delivery and shops',
  storefront: 'Online store and SEO', analytics: 'Analytics', payments: 'Payments and WhatsApp', settings: 'Settings', staff: 'Staff and billing',
} as const
export type Perm = keyof typeof PERMS
const all = Object.keys(PERMS) as Perm[]
export const ROLES: Record<string, { label: string; hint: string; perms: Perm[] }> = {
  owner: { label: 'Owner', hint: 'Everything, including billing', perms: all },
  manager: { label: 'Manager', hint: 'Everything except staff and billing', perms: all.filter((p) => p !== 'staff') },
  catalogue: { label: 'Catalogue', hint: 'Products, stock and the online store', perms: ['products', 'storefront'] },
  fulfilment: { label: 'Fulfilment', hint: 'Orders and delivery', perms: ['orders', 'delivery'] },
  support: { label: 'Support', hint: 'Orders and customers', perms: ['orders', 'customers'] },
  analyst: { label: 'Analyst', hint: 'Analytics only', perms: ['analytics'] },
}
export const can = (role: string, perm: Perm) => ROLES[role]?.perms.includes(perm) ?? false

// ───── Rate limits, shared by all servers ─────
export async function meter(key: string, max: number, seconds: number): Promise<{ ok: boolean; left: number; wait: number }> {
  const [r] = await db`insert into rate_limits as l (key, hits, resets_at) values (${key}, 1, now() + ${seconds + ' seconds'}::interval)
    on conflict (key) do update set hits = case when l.resets_at < now() then 1 else l.hits + 1 end,
      resets_at = case when l.resets_at < now() then excluded.resets_at else l.resets_at end
    returning hits, extract(epoch from resets_at - now())::int as wait`
  return { ok: r!.hits <= max, left: Math.max(0, max - r!.hits), wait: Math.max(1, r!.wait) }
}
export async function limit(key: string, max: number, seconds: number) {
  const r = await meter(key, max, seconds)
  if (!r.ok) throw new UserError(`Too many tries. Wait ${r.wait > 90 ? `${Math.ceil(r.wait / 60)} minutes` : `${r.wait} seconds`} and try again.`)
}
export const clearLimit = (key: string) => db`delete from rate_limits where key = ${key}`

// ───── Sessions ─────
export type SessionKind = 'user' | 'customer' | 'seller' | 'rider'
const DAYS: Record<SessionKind, number> = { user: 14, customer: 90, seller: 60, rider: 30 }
export async function startSession(kind: SessionKind, subjectId: number, storeId: number | null, meta: { ip?: string | null; agent?: string | null } = {}) {
  const t = token(32)
  await db`insert into sessions (token_hash, kind, subject_id, store_id, ip, agent, expires_at)
    values (${sha256(t)}, ${kind}, ${subjectId}, ${storeId}, ${meta.ip ?? null}, ${meta.agent?.slice(0, 200) ?? null}, now() + ${DAYS[kind] + ' days'}::interval)`
  if (kind === 'user') await db`update users set seen_at = now() where id = ${subjectId}`
  return { token: t, maxAge: DAYS[kind] * 86400 }
}
export async function session(kind: SessionKind, t: string | undefined | null) {
  if (!t || t.length < 40 || t.length > 60) return null
  const [r] = await db`select subject_id, store_id, created_at from sessions where token_hash = ${sha256(t)} and kind = ${kind} and expires_at > now()`
  return (r as unknown as { subject_id: number; store_id: number | null; created_at: Date } | undefined) ?? null
}
export const endSession = (t: string | undefined | null) => (t ? db`delete from sessions where token_hash = ${sha256(t)}` : Promise.resolve([]))
export const endAllSessions = (kind: SessionKind, subjectId: number, except?: string) =>
  db`delete from sessions where kind = ${kind} and subject_id = ${subjectId} ${except ? db`and token_hash <> ${sha256(except)}` : db``}`

// ───── People ─────
export type User = { id: number; email: string; name: string; phone: string | null; is_ops: boolean; status: string; has_totp: boolean }
export async function userById(id: number): Promise<User | null> {
  return ((await db`select id, email, name, phone, is_ops, status, totp_secret is not null as has_totp from users where id = ${id} and status = 'active'`)[0] as User) ?? null
}
export function passwordProblem(pw: string) {
  if (pw.length < 10) return 'Use at least 10 characters.'
  if (/^(.)\1+$/.test(pw) || /^(0123456789|1234567890|password\d*|qwertyuiop)$/i.test(pw)) return 'That password is too easy to guess.'
  return null
}
export async function createUser(o: { email: string; name: string; phone?: string | null; password: string; isOps?: boolean }): Promise<User> {
  const bad = passwordProblem(o.password)
  if (bad) throw new UserError(bad, 'password')
  try {
    const [u] = await db`insert into users (email, name, phone, password_hash, is_ops) values (${o.email.trim().toLowerCase()}, ${o.name.trim()}, ${o.phone ?? null}, ${await hashPassword(o.password)}, ${o.isOps ?? false}) returning id`
    return (await userById(u!.id))!
  } catch (e: any) {
    if (e?.constraint_name === 'users_email') throw new UserError('There is already an account with this email. Sign in instead.', 'email')
    throw e
  }
}
const totpAad = (id: number) => `user:${id}:totp`
export async function signIn(email: string, password: string, code: string | undefined, ip: string): Promise<{ user: User } | { needCode: true }> {
  const mail = email.trim().toLowerCase()
  await limit(`login:ip:${ip}`, 30, 900)
  await limit(`login:${mail}`, 8, 900)
  const [r] = await db`select id, password_hash, totp_secret, status from users where lower(email) = ${mail}`
  if (!(await checkPassword(password, r?.password_hash)) || r!.status !== 'active') throw new UserError('Email or password is wrong.')
  if (r!.totp_secret) {
    if (!code) return { needCode: true }
    const secret = open<string>(r!.totp_secret, totpAad(r!.id))
    if (!secret || !checkTotp(secret, code)) throw new UserError('That code is not right. Check the time on your phone and try the newest code.', 'code')
  }
  await clearLimit(`login:${mail}`)
  return { user: (await userById(r!.id))! }
}
export const setTotp = (id: number, secret: string | null) => db`update users set totp_secret = ${secret && seal(secret, totpAad(id))} where id = ${id}`
export async function setPassword(id: number, pw: string) {
  const bad = passwordProblem(pw)
  if (bad) throw new UserError(bad, 'password')
  await db`update users set password_hash = ${await hashPassword(pw)} where id = ${id}`
}

// ───── One-time codes: customer sign-in, password reset ─────
export async function makeOtp(purpose: string, address: string, storeId: number | null, ip: string) {
  await limit(`otp:ip:${ip}`, 15, 3600)
  await limit(`otp:${purpose}:${storeId}:${address}`, 4, 900)
  const code = digits(6)
  await db`delete from otps where purpose = ${purpose} and address = ${address} and store_id is not distinct from ${storeId}`
  await db`insert into otps (store_id, purpose, address, code_hash, expires_at) values (${storeId}, ${purpose}, ${address}, ${sha256(`${address}:${code}`)}, now() + interval '10 minutes')`
  return code
}
export async function useOtp(purpose: string, address: string, storeId: number | null, code: string) {
  // The try is counted before the code is compared, so parallel guesses cannot slip past the limit.
  const [r] = await db`update otps set tries = tries + 1 where id = (select id from otps where purpose = ${purpose} and address = ${address}
    and store_id is not distinct from ${storeId} and expires_at > now() order by id desc limit 1) and tries < 5 returning id, code_hash`
  if (!r) throw new UserError('That code has expired. Ask for a new one.', 'code')
  if (!Buffer.from(r.code_hash).equals(sha256(`${address}:${code.trim()}`))) throw new UserError('That code is not right.', 'code')
  await db`delete from otps where id = ${r.id}`
}
