// node scripts/delete-store.ts <store> "<Store name>"
// Deletes a closed store for good: products, orders, customers, staff access and photos. Nothing can bring it back except a backup.
// Invoices for its plan stay, because tax law asks for them, and so do your growth history and what partners earned. Close the store in the control room first.
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { db, type Q } from '../src/core/db.ts'
import { env } from '../src/core/env.ts'

/** Every table that belongs to stores, in an order where nothing is deleted while something else still points at it. */
async function tablesInOrder(q: Q) {
  const left = new Set((await q`select c.relname as t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'store_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relname not in ('plan_payments', 'plan_months', 'partner_earnings')`).map((r) => r.t as string)), order: string[] = []
  const links = await q<{ child: string; parent: string }[]>`select a.relname as child, b.relname as parent from pg_constraint k join pg_class a on a.oid = k.conrelid join pg_class b on b.oid = k.confrelid where k.contype = 'f' and a.oid <> b.oid`
  while (left.size) {
    const free = [...left].filter((t) => !links.some((l) => l.parent === t && left.has(l.child)))
    if (!free.length) throw new Error(`These tables point at each other: ${[...left].join(', ')}.`)
    for (const t of free) { order.push(t); left.delete(t) }
  }
  return order
}

/** Returns how much went. Throws, with nothing changed, unless the store is closed and the name matches. */
export async function deleteStore(slug: string, name: string) {
  const [s] = await db`select id, name, status from stores where slug = ${slug}`
  if (!s) throw new Error(`There is no store called "${slug}".`)
  if (s.status !== 'closed') throw new Error(`${s.name} is still ${s.status}. In the control room, open the store, choose Change plan and set "Store is" to Closed.`)
  if (s.name !== name) throw new Error(`To confirm, type the store's exact name: node scripts/delete-store.ts ${slug} "${s.name}"`)
  const [n] = await db`select (select count(*)::int from products where store_id = ${s.id}) as products, (select count(*)::int from orders where store_id = ${s.id}) as orders, (select count(*)::int from customers where store_id = ${s.id}) as customers`
  await db.begin(async (q) => {
    const team = (await q`select user_id from members where store_id = ${s.id}`).map((r) => r.user_id as number)
    for (const t of await tablesInOrder(q)) await q`delete from ${q(t)} where store_id = ${s.id}`
    await q`delete from stores where id = ${s.id}`
    // Of the people who worked for this store, those with no other store lose their account too. The platform team keeps theirs.
    const gone = team.length ? (await q`delete from users u where u.id in ${q(team)} and not u.is_ops and not exists (select 1 from members m where m.user_id = u.id) returning u.id`).map((r) => r.id as number) : []
    if (gone.length) await q`delete from sessions where kind = 'user' and subject_id in ${q(gone)}`
    if (gone.length) await q`delete from push_subs where kind = 'user' and subject_id in ${q(gone)}`
  })
  const root = resolve(env.media.dir), photos = resolve(root, String(s.id))
  if (!env.media.s3.bucket && photos.startsWith(root + sep) && existsSync(photos)) await rm(photos, { recursive: true })
  return { id: s.id as number, ...(n as unknown as { products: number; orders: number; customers: number }) }
}

if (import.meta.main) {
  const [slug, name] = process.argv.slice(2)
  try {
    if (!slug || !name) throw new Error('Use it like this: node scripts/delete-store.ts <store> "<Store name>"')
    const r = await deleteStore(slug, name)
    console.log(`Deleted ${name}: ${r.products} products, ${r.orders} orders, ${r.customers} customers.${env.media.s3.bucket ? ` Its photos are in the folder "${r.id}/" of the bucket ${env.media.s3.bucket}. Delete that folder there.` : ''}`)
  } catch (e) { console.error((e as Error).message); process.exitCode = 1 } finally { await db.end() }
}
