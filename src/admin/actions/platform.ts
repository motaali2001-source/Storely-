'use server'
// The control room's own work: sign-up, coupons, partners, announcements, support, and stores opened for someone.
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { db, UserError } from '#core/db.ts'
import { money, plural } from '#core/format.ts'
import { audit } from '#core/stores.ts'
import { endTicket, openFor, PLATFORM, replyTicket, saveCoupon, saveExtras, saveNews, savePartner, savePlatform, tellNews } from '#core/platform.ts'
import { FEATURES, type Extras, type Feature } from '#core/types.ts'
import { ownPhotos } from '#core/images.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { ops } from '#web/session.ts'

const at = (v: string) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v) ? new Date(`${v}:00+05:30`) : null), many = (f: FormData, k: string) => f.getAll(k).map(String).filter(Boolean)
const bps = (v: string) => Math.round((Number(v) || 0) * 100)

export async function putPlatform(_: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), days = int(f, 'trialDays', 14), plan = str(f, 'trialPlan')
    if (days < 1 || days > 180) throw new UserError('Enter 1 to 180 days.', 'trialDays')
    if (plan && !(await db`select 1 from plans where id = ${plan} and active`).length) throw new UserError('Pick a plan that is offered.', 'trialPlan')
    await savePlatform({ signup: flag(f, 'signup'), trialDays: days, trialPlan: plan, closed: str(f, 'closed').slice(0, 300) || PLATFORM.closed })
    await audit(db, null, u.name, 'changed', 'platform settings'); now('platform'); refresh(); return 'Saved'
  })
}
/** Answers the support team sends often. One block for each: the first line is its name. */
export async function putReplies(_: State, f: FormData): Promise<State> {
  return attempt(async () => {
    await ops()
    const replies = str(f, 'replies').split(/\n\s*\n---+\s*\n|\n---+\n/).map((b) => { const [t, ...rest] = b.trim().split('\n'); return { t: (t ?? '').slice(0, 80).trim(), b: rest.join('\n').trim().slice(0, 3000) } }).filter((x) => x.t && x.b).slice(0, 40)
    await savePlatform({ replies }); refresh(); return replies.length ? `${plural(replies.length, 'saved answer')}` : 'Saved'
  })
}

// ───── Coupons and partners ─────
export async function putCoupon(code: string | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), c = code ?? str(f, 'code'), limit = str(f, 'usage_limit'), ends = str(f, 'ends_at')
    await saveCoupon({ code: c, title: str(f, 'title'), off_bps: bps(str(f, 'off')), plans: many(f, 'plans'), period: ({ month: 'month', year: 'year' } as const)[str(f, 'period') as 'month'] ?? null, times: int(f, 'times', 1), usage_limit: limit ? Math.max(1, int(f, 'usage_limit')) : null, ends_at: ends ? new Date(`${ends}T23:59:59+05:30`) : null, active: flag(f, 'active') }, !code)
    await audit(db, null, u.name, code ? 'changed' : 'added', 'plan coupon', c.toUpperCase()); refresh(); return 'Coupon saved'
  })
}
export async function dropCoupon(code: string): Promise<State> { return attempt(async () => { const u = await ops(); await db`delete from plan_coupons where code = ${code} and used = 0`; await audit(db, null, u.name, 'removed', 'plan coupon', code); refresh(); return 'Removed' }) }
export async function putPartner(id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops()
    await savePartner({ name: str(f, 'name'), email: str(f, 'email') || null, phone: str(f, 'phone') || null, code: str(f, 'code'), share_bps: bps(str(f, 'share')), months: int(f, 'months', 12), active: flag(f, 'active'), note: str(f, 'note') }, id)
    await audit(db, null, u.name, id ? 'changed' : 'added', 'partner', str(f, 'name')); refresh(); return 'Partner saved'
  })
}
/** Marks what was on the screen as paid. Earnings that came in since then stay open. */
export async function paidPartner(id: number, upTo: number, _: State, _f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), [r] = await db`with x as (update partner_earnings set paid_at = now() where partner_id = ${id} and paid_at is null and id <= ${upTo} returning amount) select count(*)::int as n, coalesce(sum(amount), 0)::int as sum from x`
    if (!r!.n) throw new UserError('This was already marked as paid.')
    await audit(db, null, u.name, 'paid', 'partner', id, { amount: r!.sum }); refresh(); return `${money(r!.sum)} marked as paid`
  })
}

// ───── Announcements ─────
export async function putNews(id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), start = at(str(f, 'starts_at')) ?? new Date(), end = at(str(f, 'ends_at'))
    await saveNews({ title: str(f, 'title'), body: str(f, 'body'), href: str(f, 'href') || null, tone: str(f, 'tone') === 'warn' ? 'warn' : 'news', plans: many(f, 'plans'), starts_at: start, ends_at: end }, id, u.name)
    const n = await tellNews(); if (n) kick(); refresh(); return n ? 'Sent to the stores' : 'Saved'
  })
}
export async function dropNews(id: number): Promise<State> { return attempt(async () => { await ops(); await db`delete from announcements where id = ${id}`; refresh(); return 'Removed' }) }

// ───── Support ─────
export async function answerTicket(id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), hush = flag(f, 'private'), done = str(f, 'then') === 'done', [t] = await db`select store_id from tickets where id = ${id}`
    if (!t) throw new UserError('This conversation is gone.')
    await replyTicket(id, { fromUs: true, userId: u.id, name: u.name }, str(f, 'body'), { private: hush, done, images: ownPhotos(t.store_id, str(f, 'images')) }); if (hush && done) await endTicket(id, null, null)
    kick(); refresh(); return hush ? 'Note saved' : done ? 'Sent and solved' : 'Sent'
  })
}
export async function moveTicket(id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), what = str(f, 'do')
    if (what === 'done') await endTicket(id, null, null)
    else if (what === 'open') await db`update tickets set status = 'open', last_at = now() where id = ${id}`
    else if (what === 'owner') { const to = int(f, 'owner') || null; if (to && !(await db`select 1 from users where id = ${to} and is_ops`).length) throw new UserError('Pick someone from the team.'); await db`update tickets set owner_id = ${to} where id = ${id}` }
    else if (what === 'mine') await db`update tickets set owner_id = ${u.id} where id = ${id}`
    else if (what === 'urgent') await db`update tickets set urgent = not urgent where id = ${id}`
    refresh(); return { done: 'Solved', open: 'Open again', owner: 'Saved', mine: 'It is yours', urgent: 'Saved' }[what]
  })
}

// ───── Stores ─────
export async function openStoreFor(_: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const u = await ops(), plan = str(f, 'plan_id')
    if (!(await db`select 1 from plans where id = ${plan}`).length) throw new UserError('Pick a plan.', 'plan_id')
    const s = await openFor({ store: str(f, 'store'), business: str(f, 'business'), owner: str(f, 'owner').slice(0, 80), email: str(f, 'email'), phone: str(f, 'phone') || null, planId: plan, days: int(f, 'days', 14), partnerId: int(f, 'partner') || null, actor: u.name })
    await audit(db, s.id, `${u.name} (platform)`, 'opened', 'store', s.slug); now(tag.slug(s.slug)); kick(); to = `/ops/stores/${s.id}?opened=1`
  })
  if (to) redirect(to)
  return r
}
const LIMITS = ['product_limit', 'staff_limit', 'outlet_limit', 'ai_limit'] as const
export async function putExtras(id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), x: Extras = { allows: (Object.keys(FEATURES) as Feature[]).filter((k) => flag(f, `a:${k}`)) }, why = str(f, 'why').slice(0, 200)
    for (const k of LIMITS) { const how = str(f, `${k}:how`); if (how === 'none') x[k] = null; if (how === 'own') { const n = str(f, k); if (!/^\d{1,7}$/.test(n)) throw new UserError('Enter a number, or choose "As the plan says".', k); x[k] = Number(n) } }
    if (why) x.why = why; if (!x.allows!.length) delete x.allows
    await saveExtras(id, x); await audit(db, id, `${u.name} (platform)`, 'changed', 'extras', null, x); now(tag.store(id)); refresh(); return 'Saved'
  })
}
export async function putStorePartner(id: number, _: State, f: FormData): Promise<State> { return attempt(async () => { const u = await ops(), p = int(f, 'partner') || null; await db`update stores set partner_id = ${p} where id = ${id}`; await audit(db, id, `${u.name} (platform)`, 'changed', 'partner', p); refresh(); return 'Saved' }) }
