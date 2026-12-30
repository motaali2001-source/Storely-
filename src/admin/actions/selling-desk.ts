'use server'
// Orders the shop writes down for someone, returns, reviews, store credit and gift cards.
import { refresh, revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { tenant, UserError } from '#core/db.ts'
import { paise, phone, phone10 } from '#core/format.ts'
import { enqueue } from '#core/jobs.ts'
import { buildCheckout, cleanItems, markPaid, payMethods, staffOrder } from '#core/orders.ts'
import { askReturn, decideReturn, receiveReturn, settleReturn } from '#core/returns.ts'
import { replyReview, setReview } from '#core/reviews.ts'
import { audit, patchSettings } from '#core/stores.ts'
import { giveCredit, makeGiftCard, voidGiftCard } from '#core/wallet.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { now, purgeProducts, tag } from '#web/cache.ts'
import { sendMoney } from '#web/refund.ts'
import { edit } from '#web/session.ts'

type Desk = { items: { v: number; q: number }[]; phone: string; name: string; email: string; line1: string; line2: string; city: string; pincode: string; zone: number | null; pay: 'link' | 'cod' | 'upi' | 'paid'; coupon: string; off: number; ship: number | null; note: string; total?: number }
const clean = (x: any): Desk => ({ items: cleanItems(x?.items), phone: String(x?.phone ?? '').slice(0, 20), name: String(x?.name ?? '').slice(0, 80), email: String(x?.email ?? '').trim().slice(0, 120), line1: String(x?.line1 ?? '').slice(0, 200), line2: String(x?.line2 ?? '').slice(0, 200), city: String(x?.city ?? '').slice(0, 60), pincode: String(x?.pincode ?? '').replace(/\D/g, '').slice(0, 6), zone: Number(x?.zone) || null, pay: ['link', 'cod', 'upi', 'paid'].includes(x?.pay) ? x.pay : 'link', coupon: String(x?.coupon ?? '').slice(0, 40), off: Math.max(0, Math.round(Number(x?.off) || 0)), ship: x?.ship == null ? null : Math.max(0, Math.round(Number(x.ship) || 0)), note: String(x?.note ?? '').slice(0, 500), total: Number.isInteger(x?.total) ? x.total : undefined })
export type StaffQuote = { lines: { v: number; discount: number; ok: boolean; max: number | null }[]; subtotal: number; discount: number; shipping: number; codFee: number; total: number; couponError: string | null; problem: string | null; quotes: { zoneId: number; name: string; eta: string; fee: number }[]; zone: number | null; online: boolean; cod: boolean
  known: { name: string; email: string; orders: number; spent: number; back: number; address: { line1?: string; line2?: string; city?: string; pincode?: string } } | null }
export async function quoteOrder(slug: string, raw: unknown): Promise<StaffQuote | { error: string }> {
  try {
    const s = await edit(slug, 'orders'), i = clean(raw), ph = phone(i.phone)
    return await tenant(s.store.id, async (q) => {
      const c = await buildCheckout(q, s.store, { items: i.items, coupon: i.coupon, phone: ph, place: /^\d{6}$/.test(i.pincode) ? { pincode: i.pincode } : null, zoneId: i.zone, payment: i.pay === 'cod' ? 'cod' : null, extraOff: i.off, shippingIs: i.ship }), all = await payMethods(q, s.store.id)
      const [k] = ph ? await q`select name, email, orders_n, spent, addresses -> 0 as a, (select count(*)::int from orders o where o.store_id = c.store_id and o.phone = c.phone and o.status = 'returned' and o.payment_method = 'cod') as back from customers c where store_id = ${s.store.id} and phone = ${ph}` : []
      return { lines: c.priced.lines.map((l) => ({ v: l.variantId, discount: l.discount, ok: l.ok, max: l.max === Infinity ? null : l.max })), subtotal: c.priced.subtotal, discount: c.priced.discount, shipping: c.priced.shipping, codFee: c.priced.codFee, total: c.priced.total, couponError: c.priced.couponError, problem: c.problem, quotes: c.quotes.map((x) => ({ zoneId: x.zoneId, name: x.name, eta: x.eta, fee: x.fee })), zone: c.quote?.zoneId ?? null, online: all.some((m) => m.online), cod: c.methods.some((m) => m.code === 'cod'),
        known: k && k.orders_n > 0 ? { name: k.name ?? '', email: k.email ?? '', orders: k.orders_n, spent: Number(k.spent), back: k.back, address: { line1: k.a?.line1 ?? '', line2: k.a?.line2 ?? '', city: k.a?.city ?? '', pincode: k.a?.pincode ?? '' } } : null }
    })
  } catch (e) { if (e instanceof UserError) return { error: e.message }; console.error('[quote]', e); return { error: 'The price could not be worked out. Try again.' } }
}
export async function makeOrder(slug: string, _: State, raw: unknown): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const s = await edit(slug, 'orders'), i = clean(raw), online = i.pay === 'link' ? await tenant(s.store.id, async (q) => (await payMethods(q, s.store.id)).find((m) => m.online)?.code) : null
    if (i.pay === 'link' && !online) throw new UserError('Connect an online payment company first, or choose another way to pay.')
    const p = await staffOrder(s.store, { items: i.items, name: i.name, phone: i.phone, email: i.email || null, address: { line1: i.line1, line2: i.line2, city: i.city, pincode: i.pincode }, zoneId: i.zone, coupon: i.coupon, extraOff: i.off, shippingIs: i.ship, payment: online ?? (i.pay === 'cod' ? 'cod' : 'upi'), note: i.note, source: 'phone', expectedTotal: i.total ?? null, staff: s.actor })
    if (i.pay === 'paid') await markPaid(s.store.id, p.order.id, { gateway: 'upi', actor: s.actor })
    if (p.online) await tenant(s.store.id, (q) => enqueue(q, s.store.id, 'notify', { orderId: p.order.id, event: 'pay_reminder' }, { dedupe: `notify:${p.order.id}:pay_reminder` }))
    await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, 'wrote', 'order', p.order.number)); purgeProducts(s.store.id, p.productIds); kick(); to = `/admin/${slug}/orders/${p.order.number}?made=1`
  })
  if (to) redirect(to)
  return r
}

// ───── Returns ─────
export async function addReturn(slug: string, orderId: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), items = [...f.entries()].filter(([k]) => k.startsWith('q:')).map(([k, v]) => ({ i: Number(k.slice(2)), q: Number(v) || 0, to: int(f, `to:${k.slice(2)}`) || null })).filter((x) => x.q > 0)
    await askReturn(s.store, { orderId, items, wants: (['refund', 'credit', 'exchange'].includes(str(f, 'wants')) ? str(f, 'wants') : 'refund') as 'refund', reason: str(f, 'reason'), note: str(f, 'note'), actor: s.actor }); kick(); refresh(); return 'Return added'
  })
}
export async function answerReturn(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'orders'), ok = str(f, 'ok') === '1'; await decideReturn(s.store.id, id, { ok, answer: str(f, 'answer'), how: (['pickup', 'shop', 'post'].includes(str(f, 'how')) ? str(f, 'how') : null) as 'shop' | null, outletId: int(f, 'outlet') || null, riderId: int(f, 'rider') || null }, s.actor); kick(); refresh(); return ok ? 'Return approved' : 'Return refused' })
}
export async function gotReturn(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'orders'), r = await receiveReturn(s.store.id, id, { got: Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith('got:')).map(([k, v]) => [k.slice(4), Number(v) || 0])), restock: flag(f, 'restock'), outletId: int(f, 'outlet') || null }, s.actor); purgeProducts(s.store.id, r.productIds); kick(); refresh(); return 'Marked as received' })
}
export async function closeReturn(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'), as = (['refund', 'credit', 'exchange'].includes(str(f, 'as')) ? str(f, 'as') : 'refund') as 'refund', m = sendMoney(s.store.id, flag(f, 'manual')), r = await settleReturn(s.store, id, as, paise(f.get('amount')) ?? 0, s.actor, m.send)
    purgeProducts(s.store.id, r.productIds); kick(); refresh()
    return r.newOrder ? `Exchanged. The new order is #${r.newOrder.number}.` : r.unsure ? 'No answer from the payment company yet. Check the refund there, then confirm it on the order.' : as === 'refund' ? (m.through() ? 'Refund sent to the customer’s account' : 'Refund written down') : 'Store credit given'
  })
}

// ───── Reviews ─────
export async function judgeReview(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), to = str(f, 'to') === 'hidden' ? 'hidden' : 'shown'; const pid = await tenant(s.store.id, (q) => setReview(q, s.store.id, int(f, 'id'), to, str(f, 'why'), s.actor)); purgeProducts(s.store.id, [pid]); refresh(); return to === 'hidden' ? 'Review hidden' : 'Review is on the product page' })
}
export async function answerReview(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), pid = await tenant(s.store.id, (q) => replyReview(q, s.store.id, id, str(f, 'reply'))); purgeProducts(s.store.id, [pid]); refresh(); return str(f, 'reply') ? 'Reply posted' : 'Reply removed' })
}

// ───── Store credit, rewards and gift cards ─────
const pct = (f: FormData, k: string, max: number) => Math.max(0, Math.min(max, Math.round((Number(str(f, k)) || 0) * 100)))
const bust = (id: number, slug: string) => { now(tag.store(id), tag.slug(slug)); refresh() }
export async function putRewards(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'discounts'), v = { on: flag(f, 'on'), back: pct(f, 'back', 5000), review: Math.min(100_000, paise(f.get('review')) ?? 0), give: Math.min(500_000, paise(f.get('give')) ?? 0), get: Math.min(500_000, paise(f.get('get')) ?? 0) }
    await patchSettings(s.store.id, { rewards: v }); await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, 'changed', 'rewards', '', v)); bust(s.store.id, slug); return v.on ? 'Rewards are on' : 'Rewards are off'
  })
}
export async function putGifts(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'discounts'), amounts = [...new Set(str(f, 'amounts').split(/[\s,]+/).map((x) => paise(x) ?? 0).filter((x) => x >= 10_000 && x <= 5_000_000))].sort((a, b) => a - b).slice(0, 8)
    if (flag(f, 'on') && !amounts.length) throw new UserError('Enter at least one amount from ₹100 to ₹50,000.', 'amounts')
    await patchSettings(s.store.id, { gifts: { on: flag(f, 'on'), amounts: amounts.length ? amounts : s.store.settings.gifts.amounts } }); bust(s.store.id, slug); return 'Saved'
  })
}
export async function issueGift(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'discounts'), to = str(f, 'to'), mail = to.includes('@') ? to.toLowerCase() : null, ph = mail ? null : phone(to)
    if (!mail && !ph) throw new UserError('Enter an email address or a 10-digit mobile number.', 'to')
    const amount = paise(f.get('amount')) ?? 0, months = int(f, 'months'), { card } = await tenant(s.store.id, async (q) => { const r = await makeGiftCard(q, s.store.id, { amount, toName: str(f, 'name'), toEmail: mail, toPhone: ph, fromName: str(f, 'from') || s.store.name, message: str(f, 'message'), actor: s.actor, expiresAt: months ? new Date(Date.now() + months * 30.44 * 864e5) : null }); await audit(q, s.store.id, s.actor, 'issued', 'gift card', r.card.last4, { amount }); return r })
    kick(); refresh(); return `Gift card ending ${card.last4} is on its way to ${mail ?? phone10(ph)}`
  })
}
export async function stopGift(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'discounts'); await tenant(s.store.id, (q) => voidGiftCard(q, s.store.id, int(f, 'id'), s.actor)); refresh(); return 'Gift card stopped' }) }
export async function changeCredit(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'customers'), n = paise(f.get('amount')) ?? 0, amount = str(f, 'way') === 'less' ? -n : n, note = str(f, 'note')
    if (n <= 0 || n > 10_000_000) throw new UserError('Enter an amount.', 'amount'); if (note.length < 3) throw new UserError('Write why, so your team understands it later.', 'note')
    await tenant(s.store.id, async (q) => { await giveCredit(q, s.store.id, { customerId: id, amount, kind: 'manual', note, actor: s.actor }); await audit(q, s.store.id, s.actor, 'changed store credit', 'customer', id, { amount, note }); if (amount > 0 && flag(f, 'tell')) await enqueue(q, s.store.id, 'credit.tell', { customerId: id, amount, kind: 'manual' }) }); kick(); revalidatePath(`/admin/${slug}/customers/${id}`); return amount > 0 ? 'Store credit added' : 'Store credit taken off'
  })
}
