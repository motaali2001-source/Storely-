// Who an order belongs to. A phone number or email typed at the checkout proves nothing: anyone can type someone else's.
// So an account only ever shows what its owner has proved with a code, and an order never moves one person's history to another.
import { json, tenant, UserError, type Q } from './db.ts'
import { audit } from './stores.ts'
import type { Address } from './types.ts'

export type Contact = { phone: string; name: string | null; email?: string | null; whatsappOk?: boolean; address?: Address | null }
const addresses = (q: Q) => q`(select jsonb_agg(a) from (select a from jsonb_array_elements(excluded.addresses || customers.addresses) with ordinality t (a, n) group by a order by min(n) limit 5) x)`

/** The customer behind an order by someone who is not signed in: matched by phone number, or new. */
export async function guest(q: Q, storeId: number, c: Contact): Promise<number> {
  // The number is on an account that was only ever proved by email, and this order does not carry that email. It may be another person, so the number leaves that account.
  await q`update customers set phone = null where store_id = ${storeId} and phone = ${c.phone} and email_ok and not phone_ok and email is distinct from ${c.email?.toLowerCase() ?? null}`
  const [r] = await q`insert into customers (store_id, name, phone, email, whatsapp_ok, addresses) values (${storeId}, ${c.name || null}, ${c.phone}, ${c.email?.toLowerCase() || null}, ${c.whatsappOk ?? true}, ${json(c.address ? [c.address] : [])})
    on conflict (store_id, phone) where phone is not null do update set name = coalesce(excluded.name, customers.name), email = case when customers.email_ok then customers.email else coalesce(excluded.email, customers.email) end, whatsapp_ok = ${c.whatsappOk == null ? q`customers.whatsapp_ok` : q`excluded.whatsapp_ok`}, addresses = coalesce(${addresses(q)}, '[]') returning id`
  return r!.id
}
/** Someone who is signed in orders for themselves or for anyone else: it is their order either way. */
export async function member(q: Q, storeId: number, id: number, c: Contact): Promise<number | null> {
  const [r] = await q`update customers set name = coalesce(name, ${c.name}), whatsapp_ok = ${c.whatsappOk ?? true}, addresses = (select jsonb_agg(a) from (select a from jsonb_array_elements(${json([c.address ?? {}])}::jsonb || addresses) with ordinality t (a, n) group by a order by min(n) limit 5) x) where store_id = ${storeId} and id = ${id} returning id, phone`
  if (r && !r.phone) await q`update customers set phone = ${c.phone} where store_id = ${storeId} and id = ${id} and not exists (select 1 from customers where store_id = ${storeId} and phone = ${c.phone})`
  return r?.id ?? null
}

/** After the code from an email was typed in: the account for this email, made on the first visit. */
export const accountByEmail = (storeId: number, email: string): Promise<number> => tenant(storeId, async (q) => {
  // An older record with this email is theirs only if every order on it was placed with this email.
  const [mine] = await q`select id from customers c where store_id = ${storeId} and email = ${email} and (email_ok or not exists (select 1 from orders o where o.store_id = c.store_id and o.customer_id = c.id and o.email is distinct from ${email})) order by email_ok desc, last_order_at desc nulls last limit 1 for update`
  if (mine) { await q`update customers set email_ok = true where store_id = ${storeId} and id = ${mine.id}`; return mine.id }
  return (await q`insert into customers (store_id, email, email_ok) values (${storeId}, ${email}, true) returning id`)[0]!.id
})
/** After a WhatsApp code: the number is theirs. If it sits on somebody's email-only account, it moves to its real owner. */
export const accountByPhone = (storeId: number, phone: string, signedInAs: number | null): Promise<number> => tenant(storeId, async (q) => {
  const [r] = await q`select id, email_ok, phone_ok from customers where store_id = ${storeId} and phone = ${phone} for update`
  if (r && (r.phone_ok || !r.email_ok || r.id === signedInAs)) { await q`update customers set phone_ok = true where store_id = ${storeId} and id = ${r.id}`; return r.id }
  if (r) await q`update customers set phone = null where store_id = ${storeId} and id = ${r.id}`
  if (signedInAs) { const [me] = await q`update customers set phone = ${phone}, phone_ok = true where store_id = ${storeId} and id = ${signedInAs} and phone is null returning id`; if (me) return me.id }
  return (await q`insert into customers (store_id, phone, phone_ok) values (${storeId}, ${phone}, true) returning id`)[0]!.id
})
export type AccountOrder = { number: number; token: string; status: string; mode: string; total: number; created_at: Date; n: number; image: string | null }
/** Orders placed while signed in, plus any placed earlier with an email or number the person has proved. */
export const accountOrders = (q: Q, storeId: number, id: number, limit = 50) => q<AccountOrder[]>`with me as materialized (select id, case when email_ok then email end as email, case when phone_ok then phone end as phone from customers where store_id = ${storeId} and id = ${id}),
    ids as (select o.id from orders o, me where o.store_id = ${storeId} and o.customer_id = me.id union select o.id from orders o, me where o.store_id = ${storeId} and o.email = me.email union select o.id from orders o, me where o.store_id = ${storeId} and o.phone = me.phone)
  select o.number, o.token, o.status, o.mode, o.total, o.created_at, (select sum(qty)::int from order_items i where i.store_id = o.store_id and i.order_id = o.id) as n, (select image from order_items i where i.store_id = o.store_id and i.order_id = o.id order by id limit 1) as image
  from orders o where o.store_id = ${storeId} and o.id in (select id from ids) order by o.id desc limit ${limit}`
/** India's data protection law gives people the right to be forgotten. Order totals stay for the books, without a name on them. */
export async function eraseCustomer(q: Q, storeId: number, id: number, actor: string) {
  if ((await q`select 1 from orders where store_id = ${storeId} and customer_id = ${id} and status in ('new', 'confirmed', 'packed', 'shipped') limit 1`).length) throw new UserError('This customer still has an order on the way. Finish or cancel it first.')
  const [c] = await q`select name, phone, email from customers where store_id = ${storeId} and id = ${id}`
  if (!c) return
  const phone = (c.phone as string | null) ?? '-', mail = ((c.email as string | null) ?? '-').toLowerCase(), theirs = q`(select id from orders where store_id = ${storeId} and customer_id = ${id})`
  await q`update fulfilments set proof = null where store_id = ${storeId} and proof is not null and order_id in ${theirs}`
  if (c.name) await q`update order_events set actor = 'Customer' where store_id = ${storeId} and actor = ${c.name} and order_id in ${theirs}`
  await q`update reviews set name = 'Customer', images = '[]' where store_id = ${storeId} and customer_id = ${id}`
  await q`update returns set note = '', images = '[]' where store_id = ${storeId} and customer_id = ${id}`
  await q`update gift_cards set from_name = '', message = '' where store_id = ${storeId} and order_id in ${theirs}`
  await q`update gift_cards set to_name = '', to_phone = null, to_email = null, message = '' where store_id = ${storeId} and (customer_id = ${id} or to_phone = ${phone} or lower(to_email) = ${mail})`
  await q`update orders set name = 'Removed', phone = '0', email = null, address = jsonb_build_object('state', address ->> 'state'), lat = null, lng = null, note = '', staff_note = '' where store_id = ${storeId} and customer_id = ${id}`
  await q`delete from messages where store_id = ${storeId} and phone = ${phone}`; await q`delete from carts where store_id = ${storeId} and phone = ${phone}`; await q`delete from stock_alerts where store_id = ${storeId} and contact in (${phone}, ${mail})`
  await q`update orders set customer_id = null where store_id = ${storeId} and customer_id = ${id}`; await q`delete from customers where store_id = ${storeId} and id = ${id}`
  await audit(q, storeId, actor, 'erased', 'customer', id)
}
