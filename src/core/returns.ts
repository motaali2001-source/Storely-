// Returns and exchanges, from "I want to send this back" to the money, the credit or the other size.
import { moveStock } from './catalog.ts'
import { token } from './crypto.ts'
import { json, tenant, UserError, type Q } from './db.ts'
import { money, plural } from './format.ts'
import { enqueue } from './jobs.ts'
import { event, place, refund } from './orders.ts'
import { audit } from './stores.ts'
import type { Img, Order, OrderItem, Store } from './types.ts'
import { giveCredit } from './wallet.ts'

export type ReturnItem = { i: number; q: number; to?: number | null }
export type ReturnStatus = 'asked' | 'approved' | 'picked' | 'received' | 'closed' | 'refused' | 'withdrawn'
export type Return = {
  id: number; order_id: number; customer_id: number | null; wants: 'refund' | 'credit' | 'exchange'; status: ReturnStatus; items: ReturnItem[]; amount: number; reason: string; note: string; images: Img[]
  how: 'pickup' | 'shop' | 'post' | null; outlet_id: number | null; rider_id: number | null; rider_fee: number; answer: string; settled: number | null; settled_as: string | null; new_order_id: number | null
  created_at: Date; decided_at: Date | null; picked_at: Date | null; received_at: Date | null; closed_at: Date | null
}
export const RETURN_STATUS: Record<ReturnStatus, { label: string; tone: 'info' | 'warn' | 'good' | 'bad' | 'mute' }> = {
  asked: { label: 'Waiting for your answer', tone: 'warn' }, approved: { label: 'Coming back', tone: 'info' }, picked: { label: 'With the rider', tone: 'info' }, received: { label: 'Received, not settled', tone: 'warn' },
  closed: { label: 'Done', tone: 'good' }, refused: { label: 'Refused', tone: 'bad' }, withdrawn: { label: 'Taken back by customer', tone: 'mute' },
}
export const REASONS = ['Size does not fit', 'Damaged or faulty', 'Wrong item came', 'Looks different from the photo', 'Quality is not good', 'Changed my mind'] as const
export const HOW = { pickup: 'We collect it', shop: 'Customer brings it to a shop', post: 'Customer sends it by post' } as const
const OPEN = ['asked', 'approved', 'picked', 'received']
/** Products with one of these tags cannot come back: inner wear, food, made to order. */
const FINAL = ['final sale', 'no returns', 'no return', 'non-returnable']

export type Returnable = OrderItem & { left: number; final: boolean; swaps: { id: number; title: string; qty: number; price: number }[] }
/** What can still go back, and the sizes or colours each piece can be exchanged for. */
export async function returnable(q: Q, store: Pick<Store, 'id' | 'settings'>, o: Pick<Order, 'id' | 'status' | 'mode' | 'delivered_at'>): Promise<{ open: boolean; until: Date | null; items: Returnable[] }> {
  const until = o.delivered_at ? new Date(new Date(o.delivered_at).getTime() + store.settings.returnDays * 864e5) : null
  if (o.status !== 'delivered' || o.mode === 'digital' || !until || until < new Date()) return { open: false, until, items: [] }
  const items = await q<(OrderItem & { tags: string[] | null })[]>`select i.*, p.tags from order_items i left join products p on p.store_id = i.store_id and p.id = i.product_id where i.store_id = ${store.id} and i.order_id = ${o.id} order by i.id`
  const busy = new Map<number, number>()
  for (const r of await q<{ items: ReturnItem[] }[]>`select items from returns where store_id = ${store.id} and order_id = ${o.id} and status in ('asked', 'approved', 'picked')`) for (const x of r.items) busy.set(x.i, (busy.get(x.i) ?? 0) + x.q)
  const ids = [...new Set(items.map((i) => i.product_id).filter((x): x is number => x != null))]
  const others = ids.length ? await q`select v.id, v.product_id, v.title, v.price, case when not v.track or v.backorder then 99 else coalesce((select sum(greatest(n.qty, 0)) from inventory n join outlets x on x.store_id = n.store_id and x.id = n.outlet_id and x.active where n.store_id = v.store_id and n.variant_id = v.id), 0) end::int as qty
    from variants v join products p on p.store_id = v.store_id and p.id = v.product_id and p.status = 'active' where v.store_id = ${store.id} and v.product_id = any(${ids}::bigint[]) order by v.position, v.id` : []
  return { open: true, until, items: items.map((i) => ({ ...i, left: Math.max(0, i.qty - i.returned - (busy.get(i.id) ?? 0)), final: (i.tags ?? []).some((t) => FINAL.includes(t.toLowerCase())),
    swaps: others.filter((v) => v.product_id === i.product_id && v.id !== i.variant_id && v.qty > 0).map((v) => ({ id: v.id, title: v.title, qty: v.qty, price: v.price })) })) }
}
const tell = (q: Q, storeId: number, id: number, what: string) => enqueue(q, storeId, 'return.tell', { id, what }, { dedupe: `return:${storeId}:${id}:${what}` })

export async function askReturn(store: Store, i: { token?: string; orderId?: number; items: ReturnItem[]; wants: Return['wants']; reason: string; note?: string; images?: Img[]; actor?: string; quiet?: boolean }): Promise<Return> {
  const reason = i.reason.trim().slice(0, 120)
  if (reason.length < 3) throw new UserError('Choose a reason.', 'reason')
  if (i.wants === 'exchange' && !store.settings.exchange) throw new UserError('This shop does not exchange. Ask for your money back instead.')
  return tenant(store.id, async (q) => {
    const [o] = await q<Order[]>`select * from orders where store_id = ${store.id} and ${i.token ? q`token = ${i.token}` : q`id = ${i.orderId ?? 0}`} for update`
    if (!o) throw new UserError('Order not found.')
    const r = await returnable(q, store, o)
    if (!r.open) throw new UserError(o.status === 'delivered' ? `Returns are open for ${plural(store.settings.returnDays, 'day')} after delivery.` : 'Only delivered orders can be returned.')
    const picked = i.items.map((x) => ({ x, it: r.items.find((y) => y.id === x.i) })).filter((p) => p.it && p.x.q > 0)
    if (!picked.length) throw new UserError('Choose what you want to send back.', 'items')
    let amount = 0
    const items: ReturnItem[] = picked.map(({ x, it }) => {
      if (it!.final) throw new UserError(`"${it!.title}" cannot be returned.`)
      const n = Math.min(it!.left, Math.floor(x.q)), swap = i.wants === 'exchange' ? it!.swaps.find((s) => s.id === x.to) : null
      if (!n) throw new UserError(`"${it!.title}" is already on its way back.`)
      if (i.wants === 'exchange' && !swap) throw new UserError(`Choose what you want instead of "${it!.title}".`, 'items')
      if (swap && swap.qty < n) throw new UserError(`Only ${swap.qty} of ${swap.title} left.`, 'items')
      amount += Math.round((it!.total * n) / it!.qty)
      return { i: it!.id, q: n, to: swap?.id ?? null }
    })
    const [row] = await q<Return[]>`insert into returns (store_id, order_id, customer_id, wants, items, amount, reason, note, images) values (${store.id}, ${o.id}, ${o.customer_id}, ${i.wants}, ${json(items)}, ${amount}, ${reason}, ${(i.note ?? '').trim().slice(0, 600)}, ${json((i.images ?? []).slice(0, 5))}) returning *`
    // Handled at the counter there and then: nobody has to be told or to decide.
    if (i.quiet) { await event(q, store.id, o.id, 'return', `Brought back to the shop: ${reason}. ${plural(items.reduce((a, x) => a + x.q, 0), 'piece')}, ${money(amount)}.`, i.actor); return row! }
    await event(q, store.id, o.id, 'attention', `${({ refund: 'Return', credit: 'Return for store credit', exchange: 'Exchange' } as const)[i.wants]} asked for: ${reason}. ${plural(items.reduce((a, x) => a + x.q, 0), 'piece')}, ${money(amount)}.`, i.actor ?? o.name)
    await tell(q, store.id, row!.id, 'asked')
    return row!
  })
}
const lock = async (q: Q, storeId: number, id: number, from: ReturnStatus[]) => {
  const [r] = await q<Return[]>`select * from returns where store_id = ${storeId} and id = ${id} for update`
  if (!r) throw new UserError('Return not found.')
  if (!from.includes(r.status)) throw new UserError(`This return is already ${({ closed: 'done', refused: 'refused', withdrawn: 'taken back', received: 'received', picked: 'with the rider', approved: 'approved', asked: 'open' } as const)[r.status]}.`)
  return r
}
export async function withdrawReturn(storeId: number, orderToken: string, id: number) {
  await tenant(storeId, async (q) => {
    const r = await lock(q, storeId, id, ['asked', 'approved']), [o] = await q`select id, name from orders where store_id = ${storeId} and token = ${orderToken} and id = ${r.order_id}`
    if (!o) throw new UserError('Return not found.')
    await q`update returns set status = 'withdrawn', closed_at = now(), updated_at = now() where store_id = ${storeId} and id = ${id}`
    await event(q, storeId, r.order_id, 'return', 'The customer is keeping the items after all.', o.name)
  })
}
export async function decideReturn(storeId: number, id: number, d: { ok: boolean; answer?: string; how?: Return['how']; outletId?: number | null; riderId?: number | null }, actor: string) {
  return tenant(storeId, async (q) => {
    const r = await lock(q, storeId, id, ['asked', 'approved']), answer = (d.answer ?? '').trim().slice(0, 600)
    if (!d.ok && answer.length < 5) throw new UserError('Tell the customer why.', 'answer')
    if (d.ok && !d.how) throw new UserError('Choose how the items come back.', 'how')
    const [rider] = d.ok && d.riderId ? await q`select id, fee, name from riders where store_id = ${storeId} and id = ${d.riderId} and status = 'active'` : []
    const [to] = d.ok ? await q`select id from outlets where store_id = ${storeId} and id = ${d.outletId || 0}` : []
    if (d.ok && !to) throw new UserError('Choose the shop it comes back to.', 'outlet')
    const [row] = await q<Return[]>`update returns set status = ${d.ok ? 'approved' : 'refused'}, answer = ${answer}, how = ${d.ok ? d.how! : null}, outlet_id = ${to?.id ?? null}, rider_id = ${rider?.id ?? null}, rider_fee = ${rider?.fee ?? 0}, decided_at = now(), closed_at = ${d.ok ? null : new Date()}, updated_at = now() where store_id = ${storeId} and id = ${id} returning *`
    await event(q, storeId, r.order_id, 'return', d.ok ? `Return approved. ${HOW[d.how!]}${rider ? `, ${rider.name} is going` : ''}.${answer ? ` ${answer}` : ''}` : `Return refused. ${answer}`, actor)
    await tell(q, storeId, id, d.ok ? 'approved' : 'refused')
    if (rider && r.rider_id !== rider.id) await enqueue(q, storeId, 'rider.tell', { return: id }, { dedupe: `rider:${storeId}:r${id}:${rider.id}` })
    return row!
  })
}
export async function collectReturn(storeId: number, id: number, riderId: number, actor: string) {
  await tenant(storeId, async (q) => {
    const r = await lock(q, storeId, id, ['approved'])
    if (r.rider_id !== riderId) throw new UserError('This pickup belongs to another rider.')
    await q`update returns set status = 'picked', picked_at = now(), updated_at = now() where store_id = ${storeId} and id = ${id}`
    await event(q, storeId, r.order_id, 'return', 'Collected from the customer.', actor)
  })
}
/** The pieces are back in the shop. Good ones go on the shelf again; damaged ones are written down and stay out of stock. */
export async function receiveReturn(storeId: number, id: number, x: { got: Record<string, number>; restock: boolean; outletId?: number | null; quiet?: boolean }, actor: string): Promise<{ productIds: number[] }> {
  return tenant(storeId, async (q) => {
    const [ref] = await q`select order_id from returns where store_id = ${storeId} and id = ${id}`
    const [o] = ref ? await q<Order[]>`select * from orders where store_id = ${storeId} and id = ${ref.order_id} for update` : []
    if (!o) throw new UserError('Return not found.')
    const r = await lock(q, storeId, id, ['asked', 'approved', 'picked']), rows = await q<OrderItem[]>`select * from order_items where store_id = ${storeId} and order_id = ${o.id} and id = any(${r.items.map((i) => i.i)}::bigint[]) order by variant_id, id`
    const outlet = x.outletId || r.outlet_id, kept: ReturnItem[] = [], productIds: number[] = []
    let amount = 0
    for (const it of rows) {
      const want = r.items.find((i) => i.i === it.id)!, n = Math.min(want.q, it.qty - it.returned, Math.max(0, Math.floor(x.got[String(it.id)] ?? want.q)))
      if (!n) continue
      kept.push({ ...want, q: n }); amount += Math.round((it.total * n) / it.qty)
      await q`update order_items set returned = returned + ${n} where store_id = ${storeId} and id = ${it.id}`
      if (x.restock && it.variant_id && (outlet || it.outlet_id)) { await moveStock(q, storeId, { variantId: it.variant_id, outletId: (outlet || it.outlet_id)!, delta: n }, 'return', `#${o.number}`, actor); if (it.product_id) productIds.push(it.product_id) }
    }
    if (!kept.length) throw new UserError('Nothing came back. Refuse the return instead.')
    await q`update returns set status = 'received', items = ${json(kept)}, amount = ${amount}, received_at = now(), updated_at = now() where store_id = ${storeId} and id = ${id}`
    await event(q, storeId, o.id, 'return', `Came back: ${rows.filter((it) => kept.some((k) => k.i === it.id)).map((it) => `${kept.find((k) => k.i === it.id)!.q} × ${it.title}${it.variant ? ` (${it.variant})` : ''}`).join(', ')}.${x.restock ? ' Back on the shelf.' : ' Not put back in stock.'}`, actor)
    if (!x.quiet) await tell(q, storeId, id, 'received')
    return { productIds }
  })
}
type Send = Parameters<typeof refund>[4]
/** Closes a return: money back the way it came, store credit, or a new parcel with the other size. */
export async function settleReturn(store: Store, id: number, as: 'refund' | 'credit' | 'exchange', amount: number, actor: string, send: Send): Promise<{ unsure: string | null; newOrder: Order | null; productIds: number[] }> {
  const [r] = await tenant(store.id, (q) => q<(Return & { number: number })[]>`select r.*, o.number from returns r join orders o on o.store_id = r.store_id and o.id = r.order_id where r.store_id = ${store.id} and r.id = ${id}`)
  if (!r) throw new UserError('Return not found.')
  if (r.status !== 'received') throw new UserError(r.status === 'closed' ? 'This return is already settled.' : 'Mark the items as received first.')
  if (as === 'exchange') {
    // One transaction: the old piece becomes store credit, and the same credit pays for the new one. Both happen, or neither.
    const made = await tenant(store.id, async (q) => {
      const [o] = await q<Order[]>`select * from orders where store_id = ${store.id} and id = ${r.order_id} for update`
      await lock(q, store.id, id, ['received'])
      const value = Math.min(r.amount, o!.total - o!.refunded)
      if (!o!.customer_id || value <= 0) throw new UserError('This order has no paid amount left to exchange. Settle it another way.')
      const items = r.items.filter((x) => x.to).map((x) => ({ v: x.to!, q: x.q }))
      if (!items.length) throw new UserError('Choose what the customer gets instead, or settle it as money or store credit.')
      if (o!.mode === 'counter') throw new UserError('This was sold at the counter. Give store credit, then bill the new item there.')
      await giveCredit(q, store.id, { customerId: o!.customer_id, amount: value, kind: 'refund', orderId: o!.id, note: `Exchange for order #${o!.number}`, actor })
      await q`insert into payments (store_id, order_id, gateway, kind, amount, status) values (${store.id}, ${o!.id}, 'credit', 'refund', ${value}, 'done')`
      await q`update orders set refunded = refunded + ${value}, payment_status = ${o!.refunded + value >= o!.total ? 'refunded' : 'part_refunded'}, updated_at = now() where store_id = ${store.id} and id = ${o!.id}`
      await q`update customers set spent = greatest(spent - ${value}, 0) where store_id = ${store.id} and id = ${o!.customer_id}`
      const cart = token(18)
      await q`insert into carts (store_id, token, lines) values (${store.id}, ${cart}, ${json(items)})`
      const p = await place(q, store, { items, cartToken: cart, name: o!.name, phone: o!.phone, email: o!.email, address: o!.address, lat: o!.lat, lng: o!.lng, payment: 'cod', customerId: o!.customer_id, useCredit: true, creditUpTo: value, shippingIs: 0, whatsappOk: o!.whatsapp_ok, source: 'exchange', note: `Exchange for order #${o!.number}`, staff: actor, plain: true }).catch((e) => { throw e instanceof UserError && e.field === 'payment' ? new UserError('The new item costs more, and this customer cannot pay the difference on delivery. Give store credit and let them order it.') : e })
      await q`update returns set status = 'closed', settled = ${value}, settled_as = 'exchange', new_order_id = ${p.order.id}, closed_at = now(), updated_at = now() where store_id = ${store.id} and id = ${id}`
      await event(q, store.id, o!.id, 'return', `Exchanged. The new order is #${p.order.number}.`, actor); await event(q, store.id, p.order.id, 'return', `Sent in exchange for order #${o!.number}.`, actor)
      await tell(q, store.id, id, 'exchanged')
      return p
    })
    return { unsure: null, newOrder: made.order, productIds: made.productIds }
  }
  if (amount < 0 || amount > r.amount) throw new UserError(`You can give back up to ${money(r.amount)}.`, 'amount')
  // Close it first, so two people pressing the button together cannot pay twice; open it again if the gateway says no.
  await tenant(store.id, async (q) => { await lock(q, store.id, id, ['received']); await q`update returns set status = 'closed', settled = ${amount}, settled_as = ${as}, closed_at = now(), updated_at = now() where store_id = ${store.id} and id = ${id}` })
  if (!amount) return { unsure: null, newOrder: null, productIds: [] }
  try {
    const x = await refund(store.id, r.number, amount, { reason: `Return: ${r.reason}`, restock: false, actor, to: as === 'credit' ? 'credit' : 'source' }, send)
    await tenant(store.id, async (q) => { await tell(q, store.id, id, as === 'credit' ? 'credited' : 'refunded'); await audit(q, store.id, actor, 'settled', 'return', id, { amount, as }) })
    return { unsure: x.unsure, newOrder: null, productIds: [] }
  } catch (e) {
    await tenant(store.id, (q) => q`update returns set status = 'received', settled = null, settled_as = null, closed_at = null, updated_at = now() where store_id = ${store.id} and id = ${id}`)
    throw e
  }
}
export type ReturnRow = Return & { number: number; token: string; name: string; phone: string; outlet: string | null; rider: string | null; new_number: number | null; pieces: number }
export const returnList = (q: Q, storeId: number, o: { status?: string[]; before?: number; limit?: number; orderId?: number; id?: number; outletId?: number }) => q<ReturnRow[]>`select r.*, o.number, o.token, o.name, o.phone, x.name as outlet, d.name as rider, n.number as new_number, (select sum((e ->> 'q')::int)::int from jsonb_array_elements(r.items) e) as pieces
  from returns r join orders o on o.store_id = r.store_id and o.id = r.order_id left join outlets x on x.store_id = r.store_id and x.id = r.outlet_id left join riders d on d.store_id = r.store_id and d.id = r.rider_id left join orders n on n.store_id = r.store_id and n.id = r.new_order_id
  where r.store_id = ${storeId} ${o.id ? q`and r.id = ${o.id}` : q``} ${o.orderId ? q`and r.order_id = ${o.orderId}` : q``} ${o.outletId ? q`and r.outlet_id = ${o.outletId}` : q``} ${o.status?.length ? q`and r.status = any(${o.status}::text[])` : q``} ${o.before ? q`and r.id < ${o.before}` : q``} order by r.id desc limit ${o.limit ?? 30}`
export { OPEN as OPEN_RETURNS }
