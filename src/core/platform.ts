// The control room: how the platform grows, who needs a hand, support, announcements, coupons and partners.
import type { User } from './auth.ts'
import { sha256, sign, token, verify } from './crypto.ts'
import { db, json, UserError, type Q } from './db.ts'
import { SWITCH_ON, WHERE } from './domains.ts'
import { env } from './env.ts'
import { date, phone as normPhone, plural } from './format.ts'
import { mailOn, sendMail } from './mail.ts'
import { notice } from './notices.ts'
import { createStore } from './stores.ts'
import type { Extras, Img, Plan, Store } from './types.ts'

// ───────────── Settings of the platform ─────────────
export type Platform = { signup: boolean; trialDays: number; trialPlan: string; closed: string; replies: { t: string; b: string }[] }
export const PLATFORM: Platform = { signup: true, trialDays: 14, trialPlan: '', closed: 'New stores open by invitation at the moment. Write to us and we will get back to you.', replies: [] }
export async function platform(): Promise<Platform> { return { ...PLATFORM, ...((await db`select data from platform_settings`)[0]?.data ?? {}) } }
export const savePlatform = (p: Partial<Platform>) => db`update platform_settings set data = data || ${json(p)}, updated_at = now()`
/** The plan a new store tries out: the one that was chosen, or the biggest. */
export async function trialPlan(p: Platform) { return p.trialPlan && (await db`select 1 from plans where id = ${p.trialPlan} and active`).length ? p.trialPlan : undefined }

// ───────────── Growth ─────────────
export const monthlyOf = (q: Q) => q`case when s.renews_at > now() and s.status not in ('suspended', 'closed') then coalesce((select pp.amount / pp.months from plan_payments pp where pp.store_id = s.id and pp.status = 'paid' order by pp.id desc limit 1), p.price) else 0 end`
/** Every hour: today's numbers, and what each store pays this month. The last hour of a month stays as its final number. */
export async function snapshot() {
  await db`insert into plan_months (month, store_id, mrr) select date_trunc('month', now() at time zone 'Asia/Kolkata')::date, s.id, ${monthlyOf(db)} from stores s join plans p on p.id = s.plan_id where s.renews_at is not null or exists (select 1 from plan_months m where m.store_id = s.id) on conflict (month, store_id) do update set mrr = excluded.mrr where plan_months.mrr <> excluded.mrr`
  await db`insert into platform_days (day, paying, trials, mrr, opened, gmv, orders) select d.day, x.paying, x.trials, x.mrr, x.opened, o.gmv, o.n from (select (now() at time zone 'Asia/Kolkata')::date as day, (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') as t) d,
      lateral (select count(*) filter (where s.renews_at > now() and s.status not in ('suspended', 'closed'))::int as paying, count(*) filter (where s.renews_at is null and s.trial_ends_at > now() and s.status not in ('suspended', 'closed'))::int as trials, coalesce(sum(${monthlyOf(db)}), 0)::bigint as mrr, count(*) filter (where s.created_at >= d.t)::int as opened from stores s join plans p on p.id = s.plan_id) x,
      lateral (select coalesce(sum(total - refunded), 0)::bigint as gmv, count(*)::int as n from orders where created_at >= d.t and status not in ('pending', 'cancelled')) o
    on conflict (day) do update set paying = excluded.paying, trials = excluded.trials, mrr = excluded.mrr, opened = excluded.opened, gmv = excluded.gmv, orders = excluded.orders`
}
export type Growth = { month: string; start: number; fresh: number; up: number; down: number; lost: number; end: number; paying: number; joined: number; left: number }
/** Month by month: what new stores added, what grew or shrank, and what was lost. */
export async function growth(months = 12): Promise<Growth[]> {
  // One look at the months asked for and the one before, each store's month next to its last one.
  const rows = await db`with r as materialized (select month, store_id, mrr from plan_months where month >= (date_trunc('month', now() at time zone 'Asia/Kolkata') - make_interval(months => ${months}))::date),
      x as (select coalesce(b.month, (a.month + interval '1 month')::date) as month, coalesce(a.mrr, 0) as was, coalesce(b.mrr, 0) as now from r b full join r a on a.store_id = b.store_id and (a.month + interval '1 month')::date = b.month)
    select to_char(month, 'YYYY-MM') as month, sum(was)::bigint as start, coalesce(sum(now) filter (where was = 0), 0)::bigint as fresh, coalesce(sum(now - was) filter (where was > 0 and now > was), 0)::bigint as up, coalesce(sum(was - now) filter (where now > 0 and now < was), 0)::bigint as down, coalesce(sum(was) filter (where was > 0 and now = 0), 0)::bigint as lost, sum(now)::bigint as end,
      count(*) filter (where now > 0)::int as paying, count(*) filter (where was = 0 and now > 0)::int as joined, count(*) filter (where was > 0 and now = 0)::int as left from x where month in (select month from r) and month > (date_trunc('month', now() at time zone 'Asia/Kolkata') - make_interval(months => ${months}))::date group by month order by month`
  return rows.map((r) => ({ ...r, start: Number(r.start), fresh: Number(r.fresh), up: Number(r.up), down: Number(r.down), lost: Number(r.lost), end: Number(r.end) })) as unknown as Growth[]
}
/** Of the stores opened in each month, how many ever paid. */
export const conversion = (months = 6) => db<{ month: string; opened: number; sold: number; paid: number }[]>`select to_char(date_trunc('month', s.created_at at time zone 'Asia/Kolkata'), 'YYYY-MM') as month, count(*)::int as opened, count(*) filter (where exists (select 1 from orders o where o.store_id = s.id and o.status not in ('pending', 'cancelled')))::int as sold, count(*) filter (where exists (select 1 from plan_payments pp where pp.store_id = s.id and pp.status = 'paid'))::int as paid from stores s where s.created_at >= date_trunc('month', now()) - make_interval(months => ${months - 1}) group by 1 order by 1`

// ───────────── Who needs a hand ─────────────
export type Sick = { id: number; name: string; slug: string; phone: string | null; email: string | null; why: string[]; score: number; stage: string }
export async function needsHand(limit = 30): Promise<Sick[]> {
  const rows = await db`select s.id, s.name, s.slug, s.phone, s.email, s.created_at, s.renews_at, s.trial_ends_at, case when s.renews_at > now() then 'paying' when s.trial_ends_at > now() then 'trial' else 'ended' end as stage,
      (select count(*)::int from products where store_id = s.id and status = 'active') as products, (select max(created_at) from orders where store_id = s.id and status not in ('pending', 'cancelled')) as last, (select count(*)::int from orders where store_id = s.id and created_at > now() - interval '14 days' and status not in ('pending', 'cancelled')) as n14, (select count(*)::int from orders where store_id = s.id and created_at between now() - interval '28 days' and now() - interval '14 days' and status not in ('pending', 'cancelled')) as was14,
      exists (select 1 from integrations where store_id = s.id and kind = 'payment' and enabled and provider <> 'cod') as pay, (select count(*)::int from jobs where store_id = s.id and failed_at > now() - interval '7 days') as failed, (select count(*)::int from tickets where store_id = s.id and status = 'open') as open, (select count(*)::int from orders where store_id = s.id and status = 'new' and created_at < now() - interval '2 days') as stuck,
      (select hostname from domains where store_id = s.id and status = 'pending' and last_error = ${SWITCH_ON} limit 1) as domain
    from stores s where s.status = 'active' and coalesce(s.renews_at, s.trial_ends_at) > now() - interval '7 days' order by s.created_at desc limit 2000`
  return rows.map((r) => {
    const age = (Date.now() - new Date(r.created_at).getTime()) / 864e5, end = r.renews_at ?? r.trial_ends_at, left = end ? (new Date(end).getTime() - Date.now()) / 864e5 : 99, why: [number, string][] = []
    if (r.domain) why.push([60, `${r.domain} is ready. Add it in ${WHERE}`]); if (r.stuck) why.push([35, `${plural(r.stuck, 'order')} not accepted for two days`]); if (r.failed) why.push([20, `${plural(r.failed, 'background job')} failed this week`]); if (r.open) why.push([25, `${plural(r.open, 'open question')} to us`])
    if (!r.products && age > 3) why.push([40, `No product after ${plural(Math.floor(age), 'day')}`]); else if (!r.last && age > 10) why.push([30, 'Has never sold anything']); else if (r.last && !r.n14) why.push([35, `No order since ${date(r.last)}`]); else if (r.was14 >= 6 && r.n14 < r.was14 / 2) why.push([25, `Orders fell from ${r.was14} to ${r.n14} in two weeks`])
    if (r.products && !r.pay && age > 5) why.push([10, 'Takes no online payments']); if (left < 0) why.push([30, 'Plan or trial has ended']); else if (left < 5 && r.stage === 'trial') why.push([r.n14 ? 25 : 15, `Trial ends ${left < 1 ? 'today' : `in ${plural(Math.ceil(left), 'day')}`}`])
    return { id: r.id, name: r.name, slug: r.slug, phone: r.phone, email: r.email, stage: r.stage, why: why.sort((a, b) => b[0] - a[0]).map(([, w]) => w), score: why.reduce((a, [n]) => a + n, 0) * (r.stage === 'paying' ? 1.4 : 1) }
  }).filter((s) => s.score >= 20).sort((a, b) => b.score - a.score).slice(0, limit)
}

// ───────────── Extras, and stores we open for someone ─────────────
export async function saveExtras(id: number, x: Extras) { await db`update stores set extras = ${json(x)} where id = ${id}` }
export async function openFor(i: { store: string; business?: string; owner: string; email: string; phone?: string | null; planId: string; days: number; partnerId?: number | null; actor: string }): Promise<Store> {
  const mail = i.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) throw new UserError('Check the email address.', 'email')
  if (!(i.days >= 1 && i.days <= 365)) throw new UserError('Give the trial 1 to 365 days.', 'days')
  const [u] = await db`select id, name from users where lower(email) = ${mail} and status = 'active'`, ph = normPhone(i.phone)
  const s = await createStore({ ownerId: u?.id ?? null, name: i.store, business: i.business, phone: ph, email: mail, trialDays: i.days, planId: i.planId, partnerId: i.partnerId })
  let link = `${env.appUrl}/admin/${s.slug}`
  // Someone new gets an invitation as the owner and chooses their own password. We never know it.
  if (!u) { const t = token(24); await db`insert into invites (token_hash, store_id, email, role, invited_by, expires_at) values (${sha256(t)}, ${s.id}, ${mail}, 'owner', ${i.actor}, now() + interval '30 days')`; link = `${env.appUrl}/invite/${t}` }
  await sendMail({ to: mail, subject: `Your store ${s.name} is ready`, text: `Hi ${i.owner || u?.name || 'there'},\n\nWe have opened ${s.name} for you on ${env.platformName}. ${u ? 'You can sign in with your usual password.' : 'Open the link, choose a password, and it is yours.'} You can try everything for ${plural(i.days, 'day')}.`, button: { label: u ? 'Open my store' : 'Take over my store', href: link } }).catch((e) => console.error('[mail]', e))
  return s
}

// ───────────── Coupons for plans ─────────────
export type PlanCoupon = { code: string; title: string; off_bps: number; plans: string[]; period: 'month' | 'year' | null; times: number; usage_limit: number | null; used: number; ends_at: Date | null; active: boolean; created_at: Date }
export async function couponFor(storeId: number, raw: string, plan: Pick<Plan, 'id' | 'name'>, period: 'month' | 'year'): Promise<PlanCoupon | null> {
  const code = raw.trim().toUpperCase()
  if (!code) return null
  const [c] = await db<PlanCoupon[]>`select * from plan_coupons where code = ${code}`
  if (!c || !c.active || (c.ends_at && c.ends_at < new Date()) || (c.usage_limit != null && c.used >= c.usage_limit)) throw new UserError('This code does not work any more.', 'coupon')
  if (c.plans.length && !c.plans.includes(plan.id)) throw new UserError(`This code is not for the ${plan.name} plan.`, 'coupon')
  if (c.period && c.period !== period) throw new UserError(`This code is for ${c.period === 'year' ? 'yearly' : 'monthly'} payments.`, 'coupon')
  const [n] = await db`select count(*)::int as n from plan_payments where coupon = ${code} and store_id = ${storeId} and status = 'paid'`
  if (n!.n >= c.times) throw new UserError('You have already used this code.', 'coupon')
  return c
}
export async function saveCoupon(i: Omit<PlanCoupon, 'used' | 'created_at'>, fresh: boolean) {
  const code = i.code.trim().toUpperCase()
  if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw new UserError('Use 3 to 24 letters and numbers.', 'code'); if (!(i.off_bps >= 100 && i.off_bps <= 9000)) throw new UserError('Enter 1 to 90 per cent.', 'off'); if (!(i.times >= 1 && i.times <= 60)) throw new UserError('Enter 1 to 60 payments.', 'times')
  const row = { title: i.title.slice(0, 120), off_bps: i.off_bps, plans: i.plans, period: i.period, times: i.times, usage_limit: i.usage_limit, ends_at: i.ends_at, active: i.active }
  if (!fresh) return void (await db`update plan_coupons set ${db(row as any)} where code = ${code}`)
  if (!(await db`insert into plan_coupons ${db({ code, ...row } as any)} on conflict do nothing returning 1`).length) throw new UserError('There is already a code with this name.', 'code')
}

// ───────────── Partners who bring stores ─────────────
export type Partner = { id: number; name: string; email: string | null; phone: string | null; code: string; share_bps: number; months: number; active: boolean; note: string; created_at: Date }
export async function savePartner(i: Omit<Partner, 'id' | 'created_at'>, id: number | null) {
  const code = i.code.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
  if (i.name.trim().length < 2) throw new UserError('Enter a name.', 'name'); if (code.length < 3) throw new UserError('Use at least 3 letters or numbers.', 'code'); if (!(i.share_bps >= 0 && i.share_bps <= 10000)) throw new UserError('Enter 0 to 100 per cent.', 'share'); if (!(i.months >= 1 && i.months <= 120)) throw new UserError('Enter 1 to 120 months.', 'months')
  if ((await db`select 1 from partners where code = ${code} ${id ? db`and id <> ${id}` : db``}`).length) throw new UserError('Another partner has this code.', 'code')
  const row = { name: i.name.trim().slice(0, 80), email: i.email?.trim().toLowerCase() || null, phone: normPhone(i.phone), code, share_bps: i.share_bps, months: i.months, active: i.active, note: i.note.slice(0, 500) }
  if (id) await db`update partners set ${db(row as any)} where id = ${id}`; else await db`insert into partners ${db(row as any)}`
}
export const partnerByCode = async (code: string) => (await db<Partner[]>`select * from partners where code = ${code.trim().toLowerCase()} and active`)[0] ?? null
/** A partner's own page. The signature is the key, so the number in it cannot be changed to someone else's. */
export const partnerLink = (id: number) => `${env.appUrl}/partner/${id}.${sign(`partner:${id}`)}`
export async function partnerPage(key: string) {
  const [id, sig] = key.split('.')
  if (!/^\d{1,9}$/.test(id ?? '') || !verify(`partner:${id}`, sig)) return null
  const [p] = await db<Partner[]>`select * from partners where id = ${Number(id)}`
  if (!p) return null
  const [stores, log] = await Promise.all([db<{ name: string; created_at: Date; stage: string; earned: number }[]>`select s.name, s.created_at, case when s.renews_at > now() then 'paying' when s.trial_ends_at > now() then 'trial' else 'ended' end as stage, coalesce((select sum(amount) from partner_earnings e where e.partner_id = ${p.id} and e.store_id = s.id), 0)::bigint as earned from stores s where s.partner_id = ${p.id} order by s.created_at desc limit 200`, db<{ store_name: string; amount: number; created_at: Date; paid_at: Date | null }[]>`select store_name, amount, created_at, paid_at from partner_earnings where partner_id = ${p.id} order by id desc limit 100`])
  return { p, stores, log, open: log.filter((e) => !e.paid_at).reduce((a, e) => a + e.amount, 0), earned: stores.reduce((a, s) => a + Number(s.earned), 0) }
}
/** Called in the same transaction as the payment, so a partner's share can never be missed or counted twice. */
export async function payPartner(q: Q, paymentId: number) {
  await q`insert into partner_earnings (partner_id, store_id, store_name, payment_id, amount) select r.id, s.id, s.name, pp.id, round(pp.amount::numeric * r.share_bps / 10000)::int from plan_payments pp join stores s on s.id = pp.store_id join partners r on r.id = s.partner_id
    where pp.id = ${paymentId} and pp.status = 'paid' and r.active and s.created_at > now() - make_interval(months => r.months) and round(pp.amount::numeric * r.share_bps / 10000) > 0 on conflict (payment_id) do nothing`
}

// ───────────── Announcements ─────────────
export type News = { id: number; title: string; body: string; href: string | null; tone: 'news' | 'warn'; plans: string[]; starts_at: Date; ends_at: Date | null; told_at: Date | null; actor: string; created_at: Date }
export async function saveNews(i: Pick<News, 'title' | 'body' | 'href' | 'tone' | 'plans' | 'starts_at' | 'ends_at'>, id: number | null, actor: string) {
  if (i.title.trim().length < 3) throw new UserError('Give it a title.', 'title'); if (i.href && !/^(\/[\w\-/?=&#.]*|https:\/\/\S+)$/.test(i.href)) throw new UserError('The link must start with / or https://', 'href'); if (i.ends_at && i.ends_at <= i.starts_at) throw new UserError('The end must be after the start.', 'ends_at')
  const row = { title: i.title.trim().slice(0, 140), body: i.body.trim().slice(0, 1000), href: i.href || null, tone: i.tone, plans: i.plans, starts_at: i.starts_at, ends_at: i.ends_at }
  if (id) await db`update announcements set ${db(row as any)} where id = ${id}`; else await db`insert into announcements ${db({ ...row, actor } as any)}`
}
/** What this person has not closed yet, newest first. */
export const newsFor = (planId: string, userId: number) => db<News[]>`select a.* from announcements a where a.starts_at <= now() and (a.ends_at is null or a.ends_at > now()) and a.starts_at > now() - interval '60 days' and (cardinality(a.plans) = 0 or ${planId} = any(a.plans)) and not exists (select 1 from announcement_closed c where c.user_id = ${userId} and c.announcement_id = a.id) order by a.starts_at desc limit 2`
export const closeNews = (id: number, userId: number) => db`insert into announcement_closed (user_id, announcement_id) select ${userId}, id from announcements where id = ${id} on conflict do nothing`
/** Rings the bell of every store it is for, once, when its time has come. */
export async function tellNews() {
  const list = await db<News[]>`with pick as materialized (select id from announcements where told_at is null and starts_at <= now() and (ends_at is null or ends_at > now()) for update skip locked) update announcements a set told_at = now() from pick where a.id = pick.id returning a.*`
  for (const a of list) await db`insert into notices (store_id, kind, title, body, href, perm) select s.id, 'news', ${a.title}, left(${a.body}::text, 400), ${a.href?.startsWith('/') ? a.href : '/'}, 'settings' from stores s where s.status in ('active', 'paused') and coalesce(s.renews_at, s.trial_ends_at) > now() - interval '30 days' ${a.plans.length ? db`and s.plan_id = any(${a.plans}::text[])` : db``}`
  return list.length
}

// ───────────── Support ─────────────
export type Ticket = { id: number; store_id: number; user_id: number | null; owner_id: number | null; subject: string; status: 'open' | 'answered' | 'done'; urgent: boolean; stars: number | null; created_at: Date; last_at: Date; first_answer_at: Date | null }
export type TicketMsg = { id: number; from_us: boolean; author: string; body: string; images: Img[]; private: boolean; created_at: Date }
export const TICKET = { open: { label: 'Waiting for us', tone: 'warn' }, answered: { label: 'Answered', tone: 'good' }, done: { label: 'Solved', tone: '' } } as const
const words = (s: string) => { const t = s.trim().slice(0, 6000); if (t.length < 2) throw new UserError('Write a message first.', 'body'); return t }
export async function askUs(store: Pick<Store, 'id' | 'name'>, u: Pick<User, 'id' | 'name' | 'email'>, i: { subject: string; body: string; urgent?: boolean; images?: Img[] }): Promise<number> {
  const subject = i.subject.trim().slice(0, 140), body = words(i.body)
  if (subject.length < 3) throw new UserError('Say in a few words what it is about.', 'subject')
  const id = await db.begin(async (q) => { const [t] = await q`insert into tickets (store_id, user_id, subject, urgent) values (${store.id}, ${u.id}, ${subject}, ${!!i.urgent}) returning id`; await q`insert into ticket_messages (ticket_id, from_us, author, body, images) values (${t!.id}, false, ${u.name}, ${body}, ${json(i.images ?? [])})`; return t!.id as number })
  if (mailOn()) await sendMail({ to: env.supportEmail, from: store.name, replyTo: u.email, subject: `${i.urgent ? 'Urgent: ' : ''}${subject} (${store.name})`, text: `${u.name} from ${store.name} writes:\n\n${body}`, button: { label: 'Answer', href: `${env.appUrl}/ops/support/${id}` } }).catch((e) => console.error('[mail]', e))
  return id
}
export async function readTicket(id: number, storeId: number | null): Promise<(Ticket & { store: string; slug: string; asker: string | null; email: string | null; owner: string | null; messages: TicketMsg[] }) | null> {
  const [t] = await db`select t.*, s.name as store, s.slug, u.name as asker, u.email, o.name as owner from tickets t join stores s on s.id = t.store_id left join users u on u.id = t.user_id left join users o on o.id = t.owner_id where t.id = ${id} ${storeId ? db`and t.store_id = ${storeId}` : db``}`
  return t ? ({ ...t, messages: [...(await db<TicketMsg[]>`select id, from_us, author, body, images, private, created_at from ticket_messages where ticket_id = ${id} ${storeId ? db`and not private` : db``} order by id`)] } as any) : null
}
export async function replyTicket(id: number, by: { fromUs: boolean; userId: number; name: string; storeId?: number }, raw: string, o: { private?: boolean; done?: boolean; images?: Img[] } = {}) {
  const body = words(raw), hush = by.fromUs && !!o.private
  const t = await db.begin(async (q) => {
    const [t] = await q`select t.*, s.name as store, s.slug from tickets t join stores s on s.id = t.store_id where t.id = ${id} ${by.fromUs ? q`` : q`and t.store_id = ${by.storeId ?? 0}`} for update of t`
    if (!t) throw new UserError('This conversation is gone.')
    await q`insert into ticket_messages (ticket_id, from_us, author, body, images, private) values (${id}, ${by.fromUs}, ${by.name}, ${body}, ${json(o.images ?? [])}, ${hush})`
    if (!hush) await q`update tickets set status = ${by.fromUs ? (o.done ? 'done' : 'answered') : 'open'}, last_at = now(), first_answer_at = coalesce(first_answer_at, ${by.fromUs ? new Date() : null}), owner_id = coalesce(owner_id, ${by.fromUs ? by.userId : null}) where id = ${id}`
    if (by.fromUs && !hush) await notice(q, t.store_id, { kind: 'support', title: `${env.platformName} answered: ${t.subject}`, body, href: `/help/${id}`, perm: 'settings' })
    return t
  })
  if (hush || !mailOn()) return
  const [u] = by.fromUs ? await db`select email, name from users where id = ${t.user_id}` : []
  if (by.fromUs ? u : true) await sendMail(by.fromUs ? { to: u!.email, subject: `Re: ${t.subject}`, replyTo: env.supportEmail, text: `Hi ${u!.name.split(' ')[0]},\n\n${body}`, button: { label: 'Answer', href: `${env.appUrl}/admin/${t.slug}/help/${id}` } } : { to: env.supportEmail, from: t.store, subject: `Re: ${t.subject} (${t.store})`, text: `${by.name} writes:\n\n${body}`, button: { label: 'Answer', href: `${env.appUrl}/ops/support/${id}` } }).catch((e) => console.error('[mail]', e))
}
export const endTicket = (id: number, storeId: number | null, stars: number | null) => db`update tickets set status = 'done', stars = coalesce(${stars}, stars), last_at = now() where id = ${id} ${storeId ? db`and store_id = ${storeId}` : db``} returning id`
