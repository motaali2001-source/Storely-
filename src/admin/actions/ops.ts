'use server'
import { refresh } from 'next/cache'
import { db, UserError } from '#core/db.ts'
import { paise } from '#core/format.ts'
import { recordPayment } from '#core/billing.ts'
import { audit, forgetHosts, storeById } from '#core/stores.ts'
import { FEATURES, type Plan } from '#core/types.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { ops } from '#web/session.ts'

const day = (v: string) => (/^\d{4}-\d\d-\d\d$/.test(v) ? new Date(`${v}T23:59:00+05:30`) : null)
export async function opsStore(id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), s = await storeById(id), status = str(f, 'status'), plan = str(f, 'plan_id'), kind = str(f, 'kind'), end = day(str(f, 'end')), amount = paise(f.get('amount')) ?? 0, why = str(f, 'why').slice(0, 200)
    if (!s) throw new UserError('This store is gone.'); if (!['active', 'paused', 'suspended', 'closed'].includes(status)) throw new UserError('Pick a status.', 'status')
    if (!(await db`select 1 from plans where id = ${plan}`).length) throw new UserError('Pick a plan.', 'plan_id'); if (!end) throw new UserError('Pick a date.', 'end')
    if (amount < 0 || amount > 2e9) throw new UserError('Check the amount.', 'amount'); if (amount && kind !== 'paid') throw new UserError('Choose Paid to record a payment.', 'kind')
    await db.begin(async (q) => {
      if (amount) await recordPayment(q, { storeId: id, planId: plan, amount, ends: end, how: why })
      await q`update stores set status = ${status}, plan_id = ${plan}, renews_at = ${kind === 'paid' ? end : null}, trial_ends_at = ${kind === 'paid' ? null : end} where id = ${id}`
      await audit(q, id, `${u.name} (platform)`, 'changed', 'the plan', plan, { status, until: end.toISOString().slice(0, 10), kind, why, ...(amount ? { amount } : {}) })
    })
    forgetHosts(); now(tag.store(id), tag.slug(s.slug)); refresh(); return amount ? 'Saved, and the invoice is ready' : 'Saved'
  })
}
export async function opsPlan(id: string | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), key = id ?? str(f, 'id').toLowerCase().replace(/[^a-z0-9-]/g, ''), name = str(f, 'name').slice(0, 40), price = paise(f.get('price')), yearly = paise(f.get('yearly')), cap = (k: string) => (str(f, k) ? Math.max(0, int(f, k)) : null)
    if (key.length < 2) throw new UserError('Give it a short code, such as grow.', 'id'); if (!name) throw new UserError('Give it a name.', 'name'); if (price == null || price < 0) throw new UserError('Enter a price.', 'price')
    const row: Omit<Plan, 'position'> & { position: number } = { id: key, name, blurb: str(f, 'blurb').slice(0, 120), price, yearly: yearly ?? price * 10, product_limit: cap('product_limit'), staff_limit: cap('staff_limit'), outlet_limit: cap('outlet_limit'), ai_limit: cap('ai_limit'), features: str(f, 'features').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 12), allows: (Object.keys(FEATURES) as (keyof typeof FEATURES)[]).filter((k) => flag(f, `a:${k}`)), position: int(f, 'position'), active: flag(f, 'active') }
    if (id) await db`update plans set ${db(row as any)} where id = ${id}`; else await db`insert into plans ${db(row as any)}`
    await audit(db, null, u.name, id ? 'changed' : 'added', 'plan', name, { price }); now('plans'); refresh(); return 'Plan saved'
  })
}
export async function opsJob(_: State, f: FormData): Promise<State> {
  return attempt(async () => {
    await ops(); const what = str(f, 'do'), id = int(f, 'id'), kind = str(f, 'kind')
    if (what === 'retry') await db`update jobs set failed_at = null, attempts = 0, run_at = now(), locked_until = null where id = ${id} and failed_at is not null and not exists (select 1 from jobs j where j.dedupe = jobs.dedupe and j.id <> jobs.id and j.done_at is null and j.failed_at is null)`
    else if (what === 'retry-kind') await db`update jobs set failed_at = null, attempts = 0, run_at = now(), locked_until = null, dedupe = null where failed_at is not null and kind = ${kind}`
    else if (what === 'drop') await db`delete from jobs where id = ${id} and failed_at is not null`
    else if (what === 'drop-kind') await db`delete from jobs where failed_at is not null and kind = ${kind}`
    kick(); refresh(); return what.startsWith('retry') ? 'Trying again' : 'Removed'
  })
}
export async function opsTeam(_: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const u = await ops(), mail = str(f, 'email').toLowerCase(), on = flag(f, 'on')
    if (!on && mail === u.email) throw new UserError('Ask someone else on the team to remove you.')
    const [x] = await db`update users set is_ops = ${on} where lower(email) = ${mail} returning id, name`
    if (!x) throw new UserError('Nobody has an account with this email yet. Ask them to sign up first.', 'email')
    if (!on) await db`delete from sessions where kind = 'user' and subject_id = ${x.id}`
    await audit(db, null, u.name, on ? 'added to' : 'removed from', 'the platform team', x.name); refresh(); return on ? `${x.name} can now open the control room` : `${x.name} was removed`
  })
}
