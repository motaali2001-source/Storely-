// What brands pay the platform. Uses the platform's own Razorpay account; the brands' sales never pass through it.
import { hmacHex, same } from './crypto.ts'
import { db, json, UserError, type Q } from './db.ts'
import { env } from './env.ts'
import { GST_CODE } from './geo.ts'
import { splitTax } from './gst.ts'
import { razorpayOrder, razorpaySigOk } from './payments/index.ts'
import { couponFor, payPartner } from './platform.ts'
import { taxInside } from './pricing.ts'
import { audit, hydrate, usage } from './stores.ts'
import { FEATURES, type Plan, type Store } from './types.ts'

export type Period = 'month' | 'year'
export type Party = { name: string; address: string; state: string; gstin: string; email: string; phone: string }
export type PlanInvoice = { from: Party; to: Party; plan: string; sac: string; bps: number; starts: string; ends: string }
export type PlanPayment = { id: number; store_id: number | null; plan_id: string; period: Period; months: number; amount: number; status: string; gateway_order_id: string | null; gateway_payment_id: string | null; created_at: Date; paid_at: Date | null; invoice_no: number | null; invoice: PlanInvoice | null; coupon: string | null; off: number }
export const billingReady = () => !!(env.razorpay.keyId && env.razorpay.keySecret)

/** A smaller plan is refused while the store holds more than it allows, instead of silently locking products away. */
export async function fits(store: Store, plan: Plan) {
  const u = await usage(store), over = ([['product_limit', 'products', u.products], ['staff_limit', 'staff members', u.staff], ['outlet_limit', 'shops', u.outlets]] as const).filter(([k, , n]) => plan[k] != null && n > plan[k]!)
  const [used] = await db`select exists (select 1 from domains where store_id = ${store.id}) as domain, exists (select 1 from zones where store_id = ${store.id} and mode = 'local' and active) as riders, exists (select 1 from outlets where store_id = ${store.id} and kind = 'partner' and active) as partners`
  const lost = (['domain', 'riders', 'partners'] as const).filter((f) => used![f] && !plan.allows.includes(f))
  if (lost.length) throw new UserError(`${plan.name} does not include what you use now: ${lost.map((f) => FEATURES[f].toLowerCase()).join(', ')}. Turn it off first, or pick a bigger plan.`)
  if (over.length) throw new UserError(`${plan.name} allows ${over.map(([k, l, n]) => `${plan[k]} ${l} (you have ${n})`).join(' and ')}. Remove some first, or pick a bigger plan.`)
}
export async function startPlan(store: Store, planId: string, period: Period, coupon = '') {
  if (!billingReady()) throw new UserError(`Online billing is not set up yet. Write to ${env.supportEmail} and we will change your plan.`)
  const [plan] = (await db`select * from plans where id = ${planId} and active`) as unknown as [Plan?]
  if (!plan) throw new UserError('Pick a plan.')
  await fits(store, plan)
  const full = period === 'year' ? plan.yearly : plan.price, c = await couponFor(store.id, coupon, plan, period), off = c ? Math.round((full * c.off_bps) / 10000) : 0, amount = full - off
  const o = await razorpayOrder({ key_id: env.razorpay.keyId, key_secret: env.razorpay.keySecret }, { amount, receipt: `plan-${store.id}-${Date.now().toString(36)}`, notes: { store: store.slug, plan: plan.id, period } })
  await db`insert into plan_payments (store_id, plan_id, period, months, amount, gateway_order_id, coupon, off) values (${store.id}, ${plan.id}, ${period}, ${period === 'year' ? 12 : 1}, ${amount}, ${o.id}, ${c?.code ?? null}, ${off})`
  return { key: env.razorpay.keyId, order_id: o.id, amount, currency: 'INR', name: env.platformName, description: `${plan.name}, one ${period}` }
}
export const planSigOk = (orderId: string, paymentId: string, sig: string) => razorpaySigOk(env.razorpay.keySecret, orderId, paymentId, sig)

// ───── Invoices ─────
/** GST on software services. Prices include it, and only a platform with a GSTIN may charge it. */
const PLAN_GST = 1800
export const invoiceNo = (n: number | null) => `PLAN-${String(n ?? 0).padStart(4, '0')}`
/** Gives a paid plan its number and saves both sides' details. Numbers are handed out one at a time until the payment is saved, so there is never a gap or a double. */
async function makeInvoice(q: Q, id: number, s: Store, plan: string, starts: Date, ends: Date) {
  const c = env.company, a = s.address, invoice: PlanInvoice = {
    from: { name: c.name || env.platformName, address: c.address, state: c.state, gstin: c.gstin, email: env.supportEmail, phone: c.phone },
    to: { name: s.legal_name || s.name, address: [a.line1, a.city, a.pincode].filter(Boolean).join(', '), state: a.state ?? '', gstin: s.gstin ?? '', email: s.email ?? '', phone: s.phone ?? '' },
    plan, sac: c.sac, bps: c.gstin ? PLAN_GST : 0, starts: starts.toISOString(), ends: ends.toISOString(),
  }
  await q`select pg_advisory_xact_lock(721140)`
  await q`update plan_payments set invoice_no = (select coalesce(max(invoice_no), 0) + 1 from plan_payments), invoice = ${json(invoice)} where id = ${id}`
}
/** What the invoice says about tax. The buyer's GSTIN decides the state; without one, the address does. */
export function planTax(p: Pick<PlanPayment, 'amount'>, i: PlanInvoice) {
  const tax = i.bps ? taxInside(p.amount, i.bps) : 0, code = i.to.gstin.slice(0, 2) || GST_CODE[i.to.state] || ''
  return { tax, taxable: p.amount - tax, taxes: tax ? splitTax(tax, i.from.gstin.slice(0, 2), code) : [], code, state: Object.keys(GST_CODE).find((s) => GST_CODE[s] === code) ?? i.to.state }
}
/** Locks the store and says when newly paid time begins: today, or after the time already paid for. */
async function lockStore(q: Q, id: number) {
  const [r] = await q`select *, greatest(coalesce(renews_at, now()), now()) as starts from stores where id = ${id} for update`
  if (!r) throw new UserError('This store is gone.')
  return { store: hydrate(r)!, starts: r.starts as Date }
}
const planName = async (q: Q, id: string) => (await q`select name from plans where id = ${id}`)[0]?.name as string | undefined

/** Money that came another way, such as cash, UPI or a bank transfer, entered by the platform team. */
export async function recordPayment(q: Q, o: { storeId: number; planId: string; amount: number; ends: Date; how: string }) {
  const { store, starts } = await lockStore(q, o.storeId), months = Math.max(1, Math.round((o.ends.getTime() - starts.getTime()) / (30.44 * 864e5)))
  if (o.ends <= starts) throw new UserError('Pick a date after the time already paid for.', 'end')
  const [p] = await q`insert into plan_payments ${q({ store_id: o.storeId, plan_id: o.planId, period: months >= 12 ? 'year' : 'month', months, amount: o.amount, status: 'paid', paid_at: new Date(), gateway_payment_id: o.how.slice(0, 80) || 'Paid directly' })} returning id`
  await makeInvoice(q, p!.id, store, (await planName(q, o.planId)) ?? o.planId, starts, o.ends); await payPartner(q, p!.id)
}

/** The browser and the webhook both call this; only the first one counts. Paying early adds to the time left. */
export async function finishPlan(gatewayOrderId: string, paymentId: string, actor: string) {
  return db.begin(async (q) => {
    const [p] = (await q`update plan_payments set status = 'paid', gateway_payment_id = ${paymentId}, paid_at = now() where gateway_order_id = ${gatewayOrderId} and status <> 'paid' returning *`) as unknown as [PlanPayment?]
    if (!p?.store_id) return null
    const { store, starts } = await lockStore(q, p.store_id)
    const [s] = await q`update stores set plan_id = ${p.plan_id}, trial_ends_at = null, status = case when status = 'suspended' then status else 'active' end, renews_at = ${starts}::timestamptz + ${p.period === 'year' ? '1 year' : '1 month'}::interval where id = ${p.store_id} returning renews_at`
    await audit(q, p.store_id, actor, 'paid for', 'plan', p.plan_id, { amount: p.amount, period: p.period })
    await makeInvoice(q, p.id, store, (await planName(q, p.plan_id)) ?? p.plan_id, starts, s!.renews_at); await payPartner(q, p.id)
    if (p.coupon) await q`update plan_coupons set used = used + 1 where code = ${p.coupon}`
    return p
  })
}
export const planHookOk = (raw: string, sig: string | null) => { const k = process.env.PLATFORM_RAZORPAY_WEBHOOK_SECRET; return !!k && same(hmacHex(k, raw), sig) }
