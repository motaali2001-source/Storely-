'use server'
import { getConn } from '#core/connect.ts'
import { bookShiprocket } from '#core/couriers.ts'
import { tenant, UserError } from '#core/db.ts'
import { paise } from '#core/format.ts'
import { closeRefund, advance, assignRider, cancelOrder, event, markPaid, refund } from '#core/orders.ts'
import { audit } from '#core/stores.ts'
import type { FulfilmentStatus } from '#core/types.ts'
import { sendText } from '#core/whatsapp.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { purgeProducts } from '#web/cache.ts'
import { sendMoney } from '#web/refund.ts'
import { edit } from '#web/session.ts'
import { refresh } from 'next/cache'

const DONE: Partial<Record<FulfilmentStatus, string>> = { accepted: 'Accepted', packed: 'Marked as packed', picked: 'Sent', delivered: 'Marked as delivered', failed: 'Marked as not delivered', returned: 'Marked as returned' }
export async function moveParcel(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), to = str(f, 'to') as FulfilmentStatus
    if (!DONE[to]) throw new UserError('Unknown step.')
    const r = await advance(s.store.id, int(f, 'parcel'), to, s.actor, { skipOtp: true, note: str(f, 'note').slice(0, 200), ...(f.has('courier') ? { courier: str(f, 'courier').slice(0, 60) || null, awb: str(f, 'awb').slice(0, 60) || null, trackingUrl: /^https:\/\//.test(str(f, 'url')) ? str(f, 'url').slice(0, 300) : null } : {}) })
    purgeProducts(s.store.id, r.productIds); kick(); refresh()
    return DONE[to]
  })
}
export async function bulkOrders(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), to = str(f, 'to') as FulfilmentStatus, ids = f.getAll('order').map(Number).filter(Boolean).slice(0, 100)
    if (!ids.length) throw new UserError('Tick at least one order first.')
    const from = to === 'accepted' ? ['new'] : to === 'packed' ? ['new', 'accepted'] : null
    if (!from) throw new UserError('Unknown step.')
    const rows = await tenant(s.store.id, (q) => q`select id from fulfilments where store_id = ${s.store.id} and order_id = any(${ids}::bigint[]) and status = any(${from}) order by id`)
    for (const r of rows) await advance(s.store.id, r.id, to, s.actor)
    kick(); refresh()
    return rows.length ? `${rows.length} ${rows.length === 1 ? 'parcel' : 'parcels'} ${to}` : { error: 'Those orders are already past this step.' }
  })
}
export async function giveRider(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'orders'); await assignRider(s.store.id, int(f, 'parcel'), int(f, 'rider') || null, s.actor); refresh(); return int(f, 'rider') ? 'Rider assigned' : 'Rider removed' }) }
export async function bookCourier(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'orders'); await bookShiprocket(s.store, int(f, 'order'), int(f, 'parcel'), { kg: Number(str(f, 'kg')) || undefined, l: int(f, 'l') || undefined, b: int(f, 'b') || undefined, h: int(f, 'h') || undefined }, s.actor).catch((e) => { throw e instanceof UserError ? e : new UserError(`Shiprocket: ${e.message}`) }); refresh(); return 'Courier booked' }) }
export async function paidByHand(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'orders'); await markPaid(s.store.id, int(f, 'id'), { gateway: str(f, 'how') === 'cash' ? 'cash' : 'upi', paymentId: str(f, 'ref').slice(0, 60) || null, actor: s.actor }); await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, 'marked paid', 'order', str(f, 'order'))); kick(); refresh(); return 'Marked as paid' }) }
export async function cancel(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), r = await cancelOrder(s.store.id, { number: int(f, 'order') }, str(f, 'reason').slice(0, 200), s.actor)
    await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, 'cancelled', 'order', int(f, 'order'), { reason: str(f, 'reason') })); purgeProducts(s.store.id, r.productIds); kick(); refresh()
    return 'Order cancelled and stock returned'
  })
}
export async function giveRefund(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), amount = paise(f.get('amount'))
    if (!amount) throw new UserError('Enter an amount.', 'amount')
    const back = Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith('back:')).map(([k, v]) => [k.slice(5), Number(v) || 0])), m = sendMoney(s.store.id, flag(f, 'manual')), to = str(f, 'to') === 'credit' ? 'credit' : 'source'
    const r = await refund(s.store.id, int(f, 'order'), amount, { reason: str(f, 'reason').slice(0, 200), restock: back, actor: s.actor, to }, m.send)
    purgeProducts(s.store.id, r.productIds); refresh()
    return r.unsure ? 'No answer yet. Check the refund with your payment company, then confirm it under Payment.' : to === 'credit' ? 'Store credit given' : m.through() ? 'Refund sent to the customer’s account' : 'Refund recorded'
  })
}
export async function confirmRefund(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'orders'), went = flag(f, 'went'); await closeRefund(s.store.id, int(f, 'payment'), went, s.actor); refresh(); return went ? 'Refund confirmed' : 'Marked as not refunded' }) }
export async function saveNote(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'orders'); await tenant(s.store.id, (q) => q`update orders set staff_note = ${str(f, 'staff_note').slice(0, 1000)}, tags = ${str(f, 'tags').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10)}, updated_at = now() where store_id = ${s.store.id} and number = ${int(f, 'order')}`); refresh(); return 'Saved' }) }
export async function writeCustomer(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), text = str(f, 'text').slice(0, 1000)
    if (!text) throw new UserError('Write a message first.', 'text')
    const { o, c } = await tenant(s.store.id, async (q) => ({ o: (await q`select id, phone from orders where store_id = ${s.store.id} and number = ${int(f, 'order')}`)[0], c: await getConn(q, s.store.id, 'whatsapp', 'meta') }))
    if (!o || !c?.enabled) throw new UserError('Connect WhatsApp first.')
    const r = await sendText(c, o.phone, text, o.id)
    await tenant(s.store.id, (q) => event(q, s.store.id, o.id, 'message', r.ok ? `WhatsApp sent: ${text}` : `WhatsApp failed: ${r.error}`, s.actor)); refresh()
    return r.ok ? 'Message sent' : { error: r.error }
  })
}
