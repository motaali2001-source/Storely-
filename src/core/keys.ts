// Keys that let other software work with one store. Each key can do only what it was given.
import { PERMS, type Perm } from './auth.ts'
import { sha256, token } from './crypto.ts'
import { db, UserError, type Q } from './db.ts'
import { hydrate, usage } from './stores.ts'
import type { Store } from './types.ts'

export type ApiKey = { id: number; name: string; prefix: string; perms: Perm[]; actor: string; created_at: Date; last_used_at: Date | null; expires_at: Date | null; revoked_at: Date | null }
/** Staff and billing can never be given to a machine. */
export const KEY_PERMS = (Object.keys(PERMS) as Perm[]).filter((p) => !['staff', 'payments', 'settings', 'delivery'].includes(p))
export async function makeKey(q: Q, storeId: number, i: { name: string; perms: string[]; days: number | null; actor: string }): Promise<{ id: number; key: string }> {
  const name = i.name.trim().slice(0, 60), perms = KEY_PERMS.filter((p) => i.perms.includes(p))
  if (name.length < 2) throw new UserError('Give the key a name, so you know later what uses it.', 'name')
  if (!perms.length) throw new UserError('Choose what this key may do.', 'perms')
  if ((await q`select count(*)::int as n from api_keys where store_id = ${storeId} and revoked_at is null`)[0]!.n >= 25) throw new UserError('A store can have up to 25 keys. Delete one you no longer use.')
  const key = `sk_${token(30).replace(/[-_]/g, 'x')}`
  const [r] = await q`insert into api_keys (store_id, name, prefix, hash, perms, actor, expires_at) values (${storeId}, ${name}, ${key.slice(0, 9)}, ${sha256(key)}, ${perms}, ${i.actor}, ${i.days ? new Date(Date.now() + i.days * 864e5) : null}) returning id`
  return { id: r!.id, key }
}
export const dropKey = (q: Q, storeId: number, id: number) => q`update api_keys set revoked_at = now() where store_id = ${storeId} and id = ${id} and revoked_at is null returning name`
export type Caller = { store: Store; id: number; name: string; perms: Perm[]; locked: boolean }
export const bearer = (h: Headers) => /^Bearer\s+(\S{20,120})$/i.exec(h.get('authorization') ?? '')?.[1] ?? null
/** Whose key this is, or null. The time of last use is written at most once a minute. */
export async function whoseKey(raw: string | null): Promise<Caller | null> {
  if (!raw?.startsWith('sk_')) return null
  const [r] = await db`select k.id as _id, k.name as _name, k.perms as _perms, k.last_used_at as _last, s.* from api_keys k join stores s on s.id = k.store_id where k.hash = ${sha256(raw)} and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()) and s.status <> 'closed'`
  if (!r) return null
  const { _id, _name, _perms, _last, ...row } = r, store = hydrate(row)!
  if (!_last || Date.now() - new Date(_last).getTime() > 60_000) void db`update api_keys set last_used_at = now() where store_id = ${store.id} and id = ${_id}`.then(() => {}, () => {})
  return { store, id: _id, name: _name, perms: _perms, locked: store.status === 'suspended' || (await usage(store)).locked }
}
