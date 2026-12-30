// Store credit: money the shop owes a customer. It comes from refunds, rewards, gift cards and friends,
// and is spent like cash at checkout, so GST and sales figures stay as they are.
import { randomInt } from 'node:crypto'
import { open, seal, sha256 } from './crypto.ts'
import { tenant, UserError, type Q } from './db.ts'
import { first, phone as normPhone } from './format.ts'
import { enqueue } from './jobs.ts'
import { audit } from './stores.ts'
import type { Discount, Order, Store } from './types.ts'

export type MoveKind = 'reward' | 'friend' | 'refund' | 'gift' | 'order' | 'undo' | 'manual' | 'review'
export const MOVE: Record<MoveKind, string> = { reward: 'Reward for an order', friend: 'Thank you for a friend', refund: 'Refund as store credit', gift: 'Gift card', order: 'Spent on an order', undo: 'Given back from an order', manual: 'Changed by the shop', review: 'Thank you for a review' }

/** Changes a balance and writes it down. The update locks the customer, so two orders cannot spend the same rupee. */
export async function giveCredit(q: Q, storeId: number, m: { customerId: number; amount: number; kind: MoveKind; orderId?: number | null; note?: string; actor?: string }): Promise<number> {
  const [c] = await q`update customers set credit = credit + ${m.amount} where store_id = ${storeId} and id = ${m.customerId} and credit + ${m.amount} >= 0 returning credit`
  if (!c) throw new UserError('There is not enough store credit any more. Check your order again.')
  await q`insert into credit_moves (store_id, customer_id, amount, kind, order_id, note, actor) values (${storeId}, ${m.customerId}, ${m.amount}, ${m.kind}, ${m.orderId ?? null}, ${(m.note ?? '').slice(0, 200)}, ${m.actor ?? 'system'})`
  return c.credit as number
}

// ───── Codes people read out loud, so no 0/O or 1/I ─────
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const code = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')

/** The customer's own code to share. Made the first time it is needed. */
export async function refCode(q: Q, storeId: number, customerId: number): Promise<string | null> {
  const [c] = await q`select name, ref_code from customers where store_id = ${storeId} and id = ${customerId}`
  if (!c) return null
  if (c.ref_code) return c.ref_code
  const name = first(c.name ?? '').normalize('NFKD').replace(/[^a-z]/gi, '').slice(0, 8).toUpperCase() || 'FRIEND'
  for (let i = 0; i < 5; i++) {
    const mine = `${name}-${code(4)}`, [r] = await q`update customers set ref_code = ${mine} where store_id = ${storeId} and id = ${customerId} and not exists (select 1 from customers where store_id = ${storeId} and ref_code = ${mine}) returning ref_code`
    if (r) return r.ref_code
  }
  return null
}
export type FriendOffer = { discount: Discount; referrerId: number }
/** A friend's code works like a first-order discount. Nobody can use their own. */
export async function friendOffer(q: Q, store: Pick<Store, 'id' | 'settings'>, raw: string, ph: string | null, me?: number | null): Promise<FriendOffer | null> {
  const r = store.settings.rewards
  if (!r.on || !r.give || !/^[A-Z]{1,8}-[A-Z0-9]{4}$/.test(raw)) return null
  const [c] = await q`select id, name, phone from customers where store_id = ${store.id} and ref_code = ${raw}`
  if (!c || c.id === me || (ph && c.phone === ph)) return null
  return { referrerId: c.id, discount: { id: 0, code: raw, title: `From ${first(c.name ?? '') || 'a friend'}`, kind: 'fixed', value: r.give, min_subtotal: r.give * 3, max_off: null, usage_limit: null, used: 0, per_customer: null, first_order: true, automatic: false, starts_at: null, ends_at: null, active: true, rule: {}, collections: [], products: [] } }
}

/** Runs once the return window has closed, so nobody earns from an order they send back. */
export async function rewardOrder(store: Store, orderId: number) {
  const r = store.settings.rewards
  if (!r.on) return
  await tenant(store.id, async (q) => {
    const [o] = await q<Order[]>`select * from orders where store_id = ${store.id} and id = ${orderId} for update`
    if (!o || o.status !== 'delivered' || !o.customer_id || !['paid', 'part_refunded'].includes(o.payment_status)) return
    // Delivery charges and credit that was spent do not earn anything.
    const spent = Math.max(0, o.total - o.refunded - o.credit - o.shipping - o.cod_fee), back = Math.floor((spent * r.back) / 10000 / 100) * 100
    const once = async (customerId: number, amount: number, kind: 'reward' | 'friend', note: string) => {
      const [had] = await q`select 1 from credit_moves where store_id = ${store.id} and order_id = ${o.id} and kind = ${kind}`
      if (had || amount <= 0) return
      await giveCredit(q, store.id, { customerId, amount, kind, orderId: o.id, note })
      await enqueue(q, store.id, 'credit.tell', { customerId, amount, kind }, { dedupe: `credit:${o.id}:${kind}` })
    }
    await once(o.customer_id, back, 'reward', `Order #${o.number}`)
    if (o.referrer_id && spent > 0) await once(o.referrer_id, r.get, 'friend', `${first(o.name)} ordered with your code`)
  })
}

// ───── Gift cards ─────
export type GiftCard = { id: number; sealed: string; last4: string; amount: number; status: 'waiting' | 'active' | 'used' | 'void'; to_name: string; to_email: string | null; to_phone: string | null; from_name: string; message: string; order_id: number | null; customer_id: number | null; actor: string; sent_at: Date | null; used_at: Date | null; expires_at: Date | null; created_at: Date }
const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^GIFT/, '')
const hash = (storeId: number, s: string) => sha256(`gift:${storeId}:${clean(s)}`).toString('hex')
export const giftCode = (storeId: number, g: Pick<GiftCard, 'sealed'>) => open<{ code: string }>(g.sealed, `gift:${storeId}`)?.code ?? ''
export async function makeGiftCard(q: Q, storeId: number, g: { amount: number; toName?: string; toEmail?: string | null; toPhone?: string | null; fromName?: string; message?: string; orderId?: number | null; actor?: string; expiresAt?: Date | null; waiting?: boolean }) {
  if (g.amount < 100 || g.amount > 10_000_000) throw new UserError('A gift card can hold ₹1 to ₹1,00,000.', 'amount')
  const c = code(12), pretty = `GIFT-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`
  const [r] = await q<GiftCard[]>`insert into gift_cards ${q({ store_id: storeId, code_hash: hash(storeId, pretty), sealed: seal({ code: pretty }, `gift:${storeId}`), last4: c.slice(8), amount: g.amount, to_name: (g.toName ?? '').slice(0, 80), to_email: g.toEmail || null, to_phone: normPhone(g.toPhone) ?? null, from_name: (g.fromName ?? '').slice(0, 80), message: (g.message ?? '').slice(0, 400), order_id: g.orderId ?? null, actor: g.actor ?? 'system', expires_at: g.expiresAt ?? null, status: g.waiting ? 'waiting' : 'active' } as any)} returning *`
  if (!g.waiting) await enqueue(q, storeId, 'gift.send', { id: r!.id }, { dedupe: `gift:${storeId}:${r!.id}` })
  return { card: r!, code: pretty }
}
/** The payment arrived: the card works from now on, and its message goes out. */
export async function wakeGiftCards(q: Q, storeId: number, orderId: number) {
  for (const g of await q`update gift_cards set status = 'active' where store_id = ${storeId} and order_id = ${orderId} and status = 'waiting' returning id`) await enqueue(q, storeId, 'gift.send', { id: g.id }, { dedupe: `gift:${storeId}:${g.id}` })
}
/** Moves the whole card into the customer's store credit. Limit how often this can be tried at the place that calls it. */
export async function redeemGiftCard(storeId: number, customerId: number, raw: string) {
  if (clean(raw).length !== 12) throw new UserError('A gift card code looks like GIFT-AB23-CD45-EF67.', 'code')
  return tenant(storeId, async (q) => {
    const [g] = await q<GiftCard[]>`select * from gift_cards where store_id = ${storeId} and code_hash = ${hash(storeId, raw)} for update`
    if (!g || g.status === 'void' || g.status === 'waiting') throw new UserError('We do not know this gift card. Check the code.', 'code')
    if (g.status === 'used') throw new UserError('This gift card has already been added to an account.', 'code')
    if (g.expires_at && g.expires_at < new Date()) throw new UserError('This gift card has expired. Ask the shop for help.', 'code')
    await q`update gift_cards set status = 'used', customer_id = ${customerId}, used_at = now() where store_id = ${storeId} and id = ${g.id}`
    return { amount: g.amount, balance: await giveCredit(q, storeId, { customerId, amount: g.amount, kind: 'gift', note: `Gift card ending ${g.last4}`, actor: 'customer' }) }
  })
}
export async function voidGiftCard(q: Q, storeId: number, id: number, actor: string) {
  const [g] = await q`update gift_cards set status = 'void' where store_id = ${storeId} and id = ${id} and status = 'active' returning last4, amount`
  if (!g) throw new UserError('This card has already been used or stopped.')
  await audit(q, storeId, actor, 'stopped', 'gift card', g.last4, { amount: g.amount })
}
