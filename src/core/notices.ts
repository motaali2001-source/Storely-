// The bell: things a shop team should know now. Each notice belongs to one permission, so a packer never sees marketing.
import { can, type Perm } from './auth.ts'
import { db, read, type Q } from './db.ts'
import { pushTo } from './push.ts'

export type NoticeKind = 'order' | 'attention' | 'return' | 'review' | 'stock' | 'campaign' | 'webhook' | 'day' | 'news' | 'support'
export type Notice = { id: number; kind: NoticeKind; title: string; body: string; href: string; created_at: Date; fresh: boolean }
/** Saved with the change that caused it. A job then rings the phones of the people it is for. */
export const notice = (q: Q, storeId: number, n: { kind: NoticeKind; title: string; body?: string; href?: string; perm?: Perm }) => q`with n as (insert into notices (store_id, kind, title, body, href, perm) values (${storeId}, ${n.kind}, ${n.title.slice(0, 160)}, ${(n.body ?? '').slice(0, 400)}, ${n.href ?? '/'}, ${n.perm ?? 'orders'}) returning id)
  insert into jobs (store_id, kind, payload) select ${storeId}, 'notice.push', jsonb_build_object('id', id) from n`
const permsOf = (allowed: (p: Perm) => boolean) => (['orders', 'products', 'customers', 'discounts', 'delivery', 'storefront', 'analytics', 'payments', 'settings', 'staff'] as Perm[]).filter(allowed)
export async function noticesFor(storeId: number, userId: number, allowed: (p: Perm) => boolean, limit = 30): Promise<Notice[]> {
  const [rows] = await read(storeId, (q) => [q<Notice[]>`select n.id, n.kind, n.title, n.body, n.href, n.created_at, n.id > coalesce((select seen_id from notice_seen where store_id = ${storeId} and user_id = ${userId}), 0) as fresh from notices n where n.store_id = ${storeId} and n.perm = any(${permsOf(allowed)}::text[]) order by n.id desc limit ${limit}`])
  return [...rows]
}
/** For the number on the bell. Looks at the newest 50 at most. */
export const freshCount = (q: Q, storeId: number, userId: number, allowed: (p: Perm) => boolean) => q<{ n: number }[]>`select count(*)::int as n from (select id, perm from notices where store_id = ${storeId} order by id desc limit 50) x where x.perm = any(${permsOf(allowed)}::text[]) and x.id > coalesce((select seen_id from notice_seen where store_id = ${storeId} and user_id = ${userId}), 0)`
export const seenAll = (q: Q, storeId: number, userId: number) => q`insert into notice_seen (store_id, user_id, seen_id) select ${storeId}, ${userId}, coalesce(max(id), 0) from notices where store_id = ${storeId} on conflict (store_id, user_id) do update set seen_id = greatest(notice_seen.seen_id, excluded.seen_id)`
/** Job: the phones of everyone in the team whose role may see it. */
export async function ringTeam(storeId: number, id: number) {
  const [n] = await db`select n.*, s.slug, s.name from notices n join stores s on s.id = n.store_id where n.store_id = ${storeId} and n.id = ${id}`
  if (!n) return
  const team = (await db`select user_id, role from members where store_id = ${storeId}`).filter((m) => can(m.role, n.perm)).map((m) => m.user_id as number)
  await pushTo('user', team, { title: n.title, body: n.body || n.name, url: `/admin/${n.slug}${n.href === '/' ? '' : n.href}`, tag: `${n.kind}-${n.id}` })
}
