'use server'
import { refresh } from 'next/cache'
import { clearLimit, limit } from '#core/auth.ts'
import { checkPassword } from '#core/crypto.ts'
import { setStock } from '#core/catalog.ts'
import { tenant, UserError } from '#core/db.ts'
import { mustBe } from '#core/desk.ts'
import { money, phone } from '#core/format.ts'
import { ownPhotos } from '#core/images.ts'
import { advance, assignRider, event } from '#core/orders.ts'
import { toCollect } from '#core/payouts.ts'
import { collectReturn, receiveReturn } from '#core/returns.ts'
import { duty } from '#core/trip.ts'
import type { FulfilmentStatus, Order, OrderItem } from '#core/types.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { now, purgeProducts, tag } from '#web/cache.ts'
import { getStore } from '#web/data.ts'
import { ip, signInAs, signOut } from '#web/session.ts'
import { must, rider, seller } from './session.ts'

/** Phone and 6-digit PIN. Eight wrong tries lock that number for 15 minutes. */
export async function crewIn(slug: string, kind: 'seller' | 'rider', _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const store = await getStore(slug), ph = phone(f.get('phone')), pin = str(f, 'pin')
    if (!store) throw new UserError('This store is not open.'); if (!ph) throw new UserError('Enter your 10-digit mobile number.', 'phone')
    await limit(`crew:ip:${await ip()}`, 40, 900); await limit(`crew:${kind}:${store.id}:${ph}`, 8, 900)
    const [r] = await tenant(store.id, (q) => (kind === 'seller' ? q`select id, pin_hash from outlets where store_id = ${store.id} and phone = ${ph} and active` : q`select id, pin_hash from riders where store_id = ${store.id} and phone = ${ph} and status = 'active'`))
    if (!(await checkPassword(pin, r?.pin_hash))) throw new UserError('That number and PIN do not match. Ask the store if you forgot your PIN.', 'pin')
    await clearLimit(`crew:${kind}:${store.id}:${ph}`); await signInAs(kind, r!.id, store.id)
    if (kind === 'rider') await tenant(store.id, (q) => duty(q, store.id, r!.id, true))
    refresh()
  })
}
export async function crewOut(slug: string, kind: 'seller' | 'rider') {
  const s = kind === 'rider' ? await rider(slug) : await seller(slug)
  if (!s) return
  if (kind === 'rider') await tenant(s.store.id, (q) => duty(q, s.store.id, s.me.id, false, true))
  await signOut(kind, s.store.id); refresh()
}

// ───── Shop ─────
export async function shopStep(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await must(seller(slug)), id = s.store.id, to = str(f, 'to') as FulfilmentStatus, pid = int(f, 'parcel')
    const [p] = await tenant(id, (q) => q`select f.status, o.mode from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id where f.store_id = ${id} and f.id = ${pid} and f.outlet_id = ${s.me.id}`)
    if (!p) throw new UserError('This order belongs to another shop.')
    if (!['accepted', 'packed'].includes(to) && !(to === 'delivered' && p.mode === 'pickup') && !(to === 'returned' && ['picked', 'failed'].includes(p.status))) throw new UserError('The shop cannot do this step.')
    const r = await advance(id, pid, to, s.actor, to === 'delivered' ? { otp: str(f, 'otp') } : {}); purgeProducts(id, r.productIds); kick(); refresh()
    return { accepted: 'Accepted. Start packing.', packed: 'Packed and ready', delivered: 'Handed over', returned: 'Back in stock' }[to as 'packed']
  })
}
/** The shop cannot find an item. The store is told at once and decides what to do. */
export async function shopProblem(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await must(seller(slug)), id = s.store.id, why = str(f, 'why').slice(0, 200)
    if (!why) throw new UserError('Write what is wrong.', 'why')
    await tenant(id, async (q) => { const [p] = await q`select order_id from fulfilments where store_id = ${id} and id = ${int(f, 'parcel')} and outlet_id = ${s.me.id}`; if (!p) throw new UserError('This order belongs to another shop.'); await event(q, id, p.order_id, 'attention', `${s.me.name}: ${why}`, s.actor) })
    refresh(); return 'The store has been told'
  })
}
export async function shopOpen(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await must(seller(slug)), id = s.store.id, on = flag(f, 'open'); await tenant(id, (q) => q`update outlets set is_open = ${on} where store_id = ${id} and id = ${s.me.id}`); now(tag.store(id)); refresh(); return on ? 'You are open' : 'You are closed' })
}
export async function shopStock(slug: string, variant: number, qty: number): Promise<State> {
  return attempt(async () => {
    const s = await must(seller(slug)), id = s.store.id
    mustBe(s.me, 'stock')
    if (!Number.isInteger(qty) || qty < 0 || qty > 100000) throw new UserError('Stock must be a whole number.')
    const pid = await tenant(id, async (q) => { const [v] = await q`select v.product_id, p.outlet_id from variants v join products p on p.store_id = v.store_id and p.id = v.product_id where v.store_id = ${id} and v.id = ${variant}`; if (!v || (s.me.kind === 'partner' ? v.outlet_id !== s.me.id : v.outlet_id != null && v.outlet_id !== s.me.id)) throw new UserError('This product belongs to another shop.'); await setStock(q, id, variant, s.me.id, qty, 'seller', s.actor); return v.product_id as number })
    now(tag.catalog(id), tag.product(id, pid))
  })
}

// ───── Rider ─────
export async function riderOnline(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await must(rider(slug)), on = flag(f, 'on'); await tenant(s.store.id, (q) => duty(q, s.store.id, s.me.id, on)); refresh(); return on ? 'You are on duty. New deliveries ring here' : 'Off duty. Rest well' }) }
export async function riderTake(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await must(rider(slug)); if (!s.me.online) throw new UserError('Go on duty first.'); await assignRider(s.store.id, int(f, 'parcel'), s.me.id, `rider:${s.actor}`); refresh(); return 'It is yours. Go to the shop.' }) }
const mine = async (slug: string, parcel: number) => {
  const s = await must(rider(slug)), [p] = await tenant(s.store.id, (q) => q`select f.id, f.order_id, f.status from fulfilments f where f.store_id = ${s.store.id} and f.id = ${parcel} and f.rider_id = ${s.me.id}`)
  if (!p) throw new UserError('This delivery is not yours any more.')
  return { ...s, p }
}
export async function riderPicked(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await mine(slug, int(f, 'parcel')); if (!['packed', 'accepted', 'failed'].includes(s.p.status)) throw new UserError('The shop is still packing this.'); await advance(s.store.id, s.p.id, 'picked', s.actor); kick(); refresh(); return 'Ride safe' }) }
/** The door: what came back, what was paid, and the customer's code, all in one step. The server works out the money again. */
export async function riderDone(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await mine(slug, int(f, 'parcel')), id = s.store.id, returned = Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith('back:')).map(([k, v]) => [k.slice(5), Math.max(0, Number(v) || 0)]))
    await limit(`door:${id}:${s.p.id}`, 10, 600)
    const due = await tenant(id, async (q) => { const [o] = await q<Order[]>`select * from orders where store_id = ${id} and id = ${s.p.order_id}`, items = await q<OrderItem[]>`select * from order_items where store_id = ${id} and order_id = ${s.p.order_id} order by id`, all = await q`select id from fulfilments where store_id = ${id} and order_id = ${s.p.order_id} and status <> 'cancelled'`; if (Object.values(returned).some((n) => n > 0) && !o!.try_at_door) throw new UserError('This order was not sold with “try at the door”.'); return toCollect(o!, items, all.map((x) => x.id as number), s.p.id, returned) })
    const upi = str(f, 'how') === 'upi', r = await advance(id, s.p.id, 'delivered', s.actor, { otp: str(f, 'otp'), returned, proof: ownPhotos(id, str(f, 'proof'), 1)[0] ?? null, cash: due && !upi ? due : 0, note: due ? (upi ? `${money(due)} paid by UPI at the door.` : `${money(due)} taken in cash.`) : '' })
    purgeProducts(id, r.productIds); kick(); refresh()
    return { ok: due && !upi ? `Done. You hold ${money(due)} from this one.` : 'Done. Well ridden.', data: { done: true } }
  })
}
export async function riderFailed(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await mine(slug, int(f, 'parcel')), why = str(f, 'why').slice(0, 200); if (!why) throw new UserError('Pick a reason.', 'why'); await advance(s.store.id, s.p.id, 'failed', s.actor, { note: why }); await tenant(s.store.id, (q) => event(q, s.store.id, s.p.order_id, 'attention', `${s.actor} could not deliver: ${why}`, s.actor)); kick(); refresh(); return 'Noted. Take it back to the shop, or try again later.' }) }
/** A return the store has agreed to is back at this shop. The store settles the money. */
export async function shopGotBack(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await must(seller(slug)), sid = s.store.id; mustBe(s.me, 'returns')
    const [r] = await tenant(sid, (q) => q`select outlet_id, order_id from returns where store_id = ${sid} and id = ${id}`); if (r?.outlet_id !== s.me.id) throw new UserError('This return goes to another shop.')
    const got = Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith('got:')).map(([k, v]) => [k.slice(4), Math.max(0, Math.floor(Number(v)) || 0)])), x = await receiveReturn(sid, id, { got, restock: flag(f, 'restock'), outletId: s.me.id }, s.actor)
    await tenant(sid, (q) => event(q, sid, r.order_id, 'attention', `${s.me.name} has the returned items. Settle the money under Returns.`, s.actor))
    purgeProducts(sid, x.productIds); kick(); refresh(); return 'Written down. The store settles the money'
  })
}
/** The rider has the pieces a customer is sending back. */
export async function riderCollected(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await must(rider(slug)); await collectReturn(s.store.id, int(f, 'return'), s.me.id, s.actor); kick(); refresh(); return 'Take it to the shop' }) }
/** Everything packed at one shop goes in the bag with one tap. */
export async function riderPickedAll(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await must(rider(slug)), id = s.store.id, rows = await tenant(id, (q) => q`select id from fulfilments where store_id = ${id} and rider_id = ${s.me.id} and outlet_id = ${int(f, 'shop')} and status = 'packed' order by id limit 40`)
    if (!rows.length) throw new UserError('Nothing here is packed yet.')
    for (const r of rows) await advance(id, r.id, 'picked', s.actor)
    kick(); refresh(); return `${rows.length} ${rows.length === 1 ? 'parcel' : 'parcels'} in your bag. Ride safe`
  })
}
