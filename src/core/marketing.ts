// Who to write to, what to say, and what came of it. Only people who said yes to news ever get a campaign.
import { getConn } from './connect.ts'
import { sign, verify } from './crypto.ts'
import { db, tenant, UserError, type Q } from './db.ts'
import { env } from './env.ts'
import { first, plural } from './format.ts'
import { due, enqueue } from './jobs.ts'
import { mailOn, sendMail } from './mail.ts'
import { notice } from './notices.ts'
import { primaryDomain, storeById, storeUrl } from './stores.ts'
import type { Discount, Store } from './types.ts'
import { offerText } from './pricing.ts'
import { EVENTS, sendTemplate } from './whatsapp.ts'

// ───────────── Groups ─────────────
export const FIELDS = {
  orders: { label: 'Number of orders', kind: 'number', ops: ['gte', 'lte', 'eq'] }, spent: { label: 'Spent in all', kind: 'money', ops: ['gte', 'lte'] }, last: { label: 'Days since the last order', kind: 'number', ops: ['gte', 'lte'] }, since: { label: 'Days since they joined', kind: 'number', ops: ['gte', 'lte'] },
  credit: { label: 'Store credit', kind: 'money', ops: ['gte'] }, tag: { label: 'Tag', kind: 'text', ops: ['is', 'not'] }, state: { label: 'State', kind: 'text', ops: ['is', 'not'] }, city: { label: 'Town or city', kind: 'text', ops: ['is', 'not'] }, bought: { label: 'Bought from collection', kind: 'collection', ops: ['is', 'not'] },
} as const
export type GroupRule = { field: keyof typeof FIELDS; op: 'gte' | 'lte' | 'eq' | 'is' | 'not'; value: string }
export type Group = { id: number; name: string; rules: GroupRule[]; created_at: Date }
/** Groups every shop needs, ready from day one. */
export const READY: Record<string, { label: string; hint: string; rules: GroupRule[] }> = {
  everyone: { label: 'Everyone', hint: 'News goes to those of them who said yes', rules: [] },
  once: { label: 'Bought once', hint: 'One order so far. The second is the hardest to get', rules: [{ field: 'orders', op: 'eq', value: '1' }] },
  regulars: { label: 'Regulars', hint: 'Three orders or more', rules: [{ field: 'orders', op: 'gte', value: '3' }] },
  best: { label: 'Best customers', hint: 'Spent ₹10,000 or more', rules: [{ field: 'spent', op: 'gte', value: '10000' }] },
  quiet: { label: 'Gone quiet', hint: 'No order for 60 days', rules: [{ field: 'last', op: 'gte', value: '60' }] },
  fresh: { label: 'New this month', hint: 'Joined in the last 30 days', rules: [{ field: 'since', op: 'lte', value: '30' }] },
  credit: { label: 'Has store credit', hint: 'Money waiting to be spent', rules: [{ field: 'credit', op: 'gte', value: '1' }] },
}
const int = (v: string, by = 1) => Math.max(0, Math.min(2_000_000_000, Math.round((Number(v.replace(/[^\d.]/g, '')) || 0) * by)))
const cond = (q: Q, storeId: number, r: GroupRule) => {
  const v = r.value.trim(), yes = r.op !== 'not', cmp = (col: any, n: number) => (r.op === 'lte' ? q`${col} <= ${n}` : r.op === 'eq' ? q`${col} = ${n}` : q`${col} >= ${n}`)
  switch (r.field) {
    case 'orders': return cmp(q`c.orders_n`, int(v))
    case 'spent': return cmp(q`c.spent`, int(v, 100))
    case 'credit': return cmp(q`c.credit`, int(v, 100))
    case 'last': return r.op === 'lte' ? q`c.last_order_at >= now() - make_interval(days => ${int(v)})` : q`c.last_order_at < now() - make_interval(days => ${int(v)})`
    case 'since': return r.op === 'lte' ? q`c.created_at >= now() - make_interval(days => ${int(v)})` : q`c.created_at < now() - make_interval(days => ${int(v)})`
    case 'tag': return yes ? q`c.tags @> ${[v]}::text[]` : q`not (c.tags @> ${[v]}::text[])`
    case 'state': return yes ? q`c.addresses -> 0 ->> 'state' = ${v}` : q`c.addresses -> 0 ->> 'state' is distinct from ${v}`
    case 'city': return yes ? q`lower(c.addresses -> 0 ->> 'city') = lower(${v})` : q`lower(c.addresses -> 0 ->> 'city') is distinct from lower(${v})`
    case 'bought': { const hit = q`exists (select 1 from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id join collection_products cp on cp.store_id = i.store_id and cp.product_id = i.product_id where o.store_id = ${storeId} and o.customer_id = c.id and o.status not in ('pending', 'cancelled') and cp.collection_id = ${Number(v) || 0})`; return yes ? hit : q`not ${hit}` }
  }
}
export const cleanRules = (x: unknown): GroupRule[] => (Array.isArray(x) ? x : []).filter((r) => r && Object.hasOwn(FIELDS, r.field) && (FIELDS[r.field as GroupRule['field']].ops as readonly string[]).includes(r.op) && String(r.value ?? '').trim()).slice(0, 8).map((r) => ({ field: r.field, op: r.op, value: String(r.value).trim().slice(0, 80) }))
export const where = (q: Q, storeId: number, rules: GroupRule[]) => rules.map((r) => cond(q, storeId, r)).reduce((a, b) => q`${a} and ${b}`, q`c.store_id = ${storeId}`)
export async function rulesOf(q: Q, storeId: number, audience: string): Promise<{ name: string; rules: GroupRule[] } | null> {
  if (Object.hasOwn(READY, audience)) return { name: READY[audience]!.label, rules: READY[audience]!.rules }
  const [g] = audience.startsWith('g:') ? await q<Group[]>`select name, rules from customer_groups where store_id = ${storeId} and id = ${Number(audience.slice(2)) || 0}` : []
  return g ? { name: g.name, rules: cleanRules(g.rules) } : null
}
export type Size = { all: number; whatsapp: number; email: number }
/** The sizes of many groups. The customers are read once, however many groups there are; only "bought from" needs a look of its own. */
export async function sizesOf(q: Q, storeId: number, groups: GroupRule[][]): Promise<Size[]> {
  const out: Size[] = Array(groups.length), plain = groups.flatMap((g, i) => (g.some((r) => r.field === 'bought') ? [] : [i])), hit = (i: number) => groups[i]!.map((r) => cond(q, storeId, r)).reduce((a, b) => q`${a} and ${b}`, q`true`)
  if (plain.length) {
    const cols = plain.map((i) => q`count(*) filter (where ${hit(i)})::int as ${q(`a${i}`)}, count(*) filter (where ${hit(i)} and c.news_ok and c.phone is not null)::int as ${q(`w${i}`)}, count(*) filter (where ${hit(i)} and c.news_ok and c.email is not null)::int as ${q(`e${i}`)}`), [r] = await q`select ${cols.reduce((a, b) => q`${a}, ${b}`)} from customers c where c.store_id = ${storeId}`
    for (const i of plain) out[i] = { all: r![`a${i}`], whatsapp: r![`w${i}`], email: r![`e${i}`] }
  }
  for (const [i, g] of groups.entries()) out[i] ??= await sizeOf(q, storeId, g)
  return out
}
/** How many are in a group, and how many of them can be written to on each channel. */
export async function sizeOf(q: Q, storeId: number, rules: GroupRule[]): Promise<Size> {
  const [r] = await q<Size[]>`select count(*)::int as all, count(*) filter (where c.news_ok and c.phone is not null)::int as whatsapp, count(*) filter (where c.news_ok and c.email is not null)::int as email from customers c where ${where(q, storeId, rules)}`
  return r!
}

// ───────────── Links that need no sign-in ─────────────
export const newsLink = (base: string, storeId: number, customerId: number) => `${base}/news?c=${customerId}&s=${sign(`news:${storeId}:${customerId}`)}`
/** Mail programs press this one themselves when someone taps their own "Unsubscribe". */
const oneTap = (base: string, slug: string, href: string) => `${new URL(base).origin}/api/store/${slug}/unsubscribe${new URL(href).search}`
export async function leaveNews(storeId: number, customerId: number, sig: string, on = false): Promise<boolean> {
  if (!verify(`news:${storeId}:${customerId}`, sig)) return false
  return (await tenant(storeId, (q) => q`update customers set news_ok = ${on}, news_at = now() where store_id = ${storeId} and id = ${customerId} returning id`)).length > 0
}
/** Someone typed an email into "News and offers". Nothing is sent until they press the button in the first message, so nobody can sign up a stranger. */
export async function askNews(store: Store, raw: string) {
  const email = raw.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new UserError('Check your email address.', 'email')
  const base = storeUrl(store, await primaryDomain(store.id)), link = `${base}/news?e=${encodeURIComponent(email)}&s=${sign(`join:${store.id}:${email}`)}`
  await tenant(store.id, (q) => enqueue(q, store.id, 'mail.send', { to: email, from: store.name, replyTo: store.email, subject: `One tap to hear from ${store.name}`, text: `Press the button to get news and offers from ${store.name}. If this was not you, ignore this email and nothing happens.`, button: { label: 'Yes, keep me posted', href: link } }, { dedupe: `join:${store.id}:${email}` }))
}
export async function joinNews(storeId: number, email: string, sig: string): Promise<boolean> {
  if (!verify(`join:${storeId}:${email}`, sig)) return false
  await tenant(storeId, async (q) => {
    const [c] = await q`update customers set news_ok = true, news_at = now() where store_id = ${storeId} and id = (select id from customers where store_id = ${storeId} and email = ${email.toLowerCase()} order by email_ok desc, id limit 1) returning id`
    const id = c?.id ?? (await q`insert into customers (store_id, email, news_ok, news_at) values (${storeId}, ${email}, true, now()) returning id`)[0]!.id
    await enqueue(q, storeId, 'automation.one', { kind: 'welcome', customerId: id }, { dedupe: `auto:${storeId}:welcome:${id}` })
  })
  return true
}

// ───────────── Campaigns ─────────────
export type Campaign = { id: number; name: string; channel: 'whatsapp' | 'email'; audience: string; subject: string; body: string; image: string | null; link: string; button: string; code: string | null; template: string | null; status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'stopped'; send_at: Date | null; started_at: Date | null; done_at: Date | null; people: number; clicks: number; actor: string; created_at: Date }
export const CAMPAIGN_STATUS = { draft: { label: 'Draft', tone: 'mute' }, scheduled: { label: 'Planned', tone: 'info' }, sending: { label: 'Sending', tone: 'warn' }, sent: { label: 'Sent', tone: 'good' }, stopped: { label: 'Stopped', tone: 'bad' } } as const
/** {name}, {store} and {code} in a message become the person's first name, the shop and the code. */
export const fillIn = (s: string, v: { name: string; store: string; code?: string | null }) => s.replace(/\{name\}/gi, v.name || 'there').replace(/\{store\}/gi, v.store).replace(/\{code\}/gi, v.code ?? '').trim()
export type CampaignInput = Pick<Campaign, 'name' | 'channel' | 'audience' | 'subject' | 'body' | 'image' | 'link' | 'button' | 'code' | 'template'>
export async function saveCampaign(q: Q, storeId: number, i: CampaignInput, id: number | null, actor: string): Promise<Campaign> {
  const body = i.body.trim().slice(0, 3000), link = i.link.trim() || '/'
  if (!i.name.trim()) throw new UserError('Give the campaign a name. Only your team sees it.', 'name')
  if (!body) throw new UserError('Write the message.', 'body')
  if (i.channel === 'email' && !i.subject.trim()) throw new UserError('Write a subject. It decides whether people open it.', 'subject')
  if (i.channel === 'whatsapp' && body.length > 600) throw new UserError(`Keep a WhatsApp message under 600 letters. This one has ${body.length}.`, 'body')
  if (!/^(\/|https:\/\/)/.test(link)) throw new UserError('The link must start with / or https://', 'link')
  if (!(await rulesOf(q, storeId, i.audience))) throw new UserError('Choose who gets it.', 'audience')
  if (i.code && !(await q`select 1 from discounts where store_id = ${storeId} and code = ${i.code.toUpperCase()}`).length) throw new UserError('There is no offer with this code.', 'code')
  const row = { name: i.name.trim().slice(0, 80), channel: i.channel, audience: i.audience, subject: i.subject.trim().slice(0, 150), body, image: i.image || null, link, button: i.button.trim().slice(0, 40) || 'Shop now', code: i.code?.toUpperCase() || null, template: i.template?.trim() || null }
  const [c] = id ? await q<Campaign[]>`update campaigns set ${q(row as any)} where store_id = ${storeId} and id = ${id} and status in ('draft', 'scheduled') returning *` : await q<Campaign[]>`insert into campaigns ${q({ store_id: storeId, actor, ...row } as any)} returning *`
  if (!c) throw new UserError('This campaign has already gone out, so it cannot be changed.')
  return c
}
/** Fixes the list of people at the moment of sending, one row each, so nobody can get it twice. */
export async function startCampaign(storeId: number, id: number, at: Date | null) {
  return tenant(storeId, async (q) => {
    const [c] = await q<Campaign[]>`select * from campaigns where store_id = ${storeId} and id = ${id} and status in ('draft', 'scheduled') for update`
    if (!c) throw new UserError('This campaign has already gone out.')
    if (at && at > new Date(Date.now() + 60_000)) { await q`update campaigns set status = 'scheduled', send_at = ${at} where store_id = ${storeId} and id = ${id}`; return { people: 0, later: true } }
    const g = await rulesOf(q, storeId, c.audience)
    if (!g) throw new UserError('The group this was for has been deleted.')
    const n = (await q`insert into campaign_sends (store_id, campaign_id, customer_id) select ${storeId}, ${id}, c.id from customers c where ${where(q, storeId, g.rules)} and c.news_ok and ${c.channel === 'email' ? q`c.email is not null` : q`c.phone is not null`} on conflict do nothing`).count
    if (!n) throw new UserError('Nobody in this group has said yes to news on this channel yet.')
    await q`update campaigns set status = 'sending', started_at = now(), send_at = null, people = ${n} where store_id = ${storeId} and id = ${id}`
    await enqueue(q, storeId, 'campaign.send', { id, round: 0 }, { dedupe: `campaign:${storeId}:${id}:0` })
    return { people: n, later: false }
  })
}
const ROUND = 60
/** Counted once when a campaign ends, so the list of campaigns never has to count hundreds of thousands of messages again. */
const tally = (q: Q, storeId: number, id: number) => q`(sent, failed) = (select count(*) filter (where status = 'sent'), count(*) filter (where status = 'failed') from campaign_sends where store_id = ${storeId} and campaign_id = ${id})`
/** Sends one round and queues the next, so ten thousand messages never block an order confirmation. A message that may have gone out is not sent again. */
export async function sendRound(storeId: number, id: number, round: number) {
  const s = (await storeById(storeId))!, base = storeUrl(s, await primaryDomain(storeId))
  const { c, wa, people } = await tenant(storeId, async (q) => {
    const [c] = await q<Campaign[]>`select * from campaigns where store_id = ${storeId} and id = ${id}`
    if (c?.status !== 'sending') return { c: null, wa: null, people: [] }
    // The people are picked once, then marked. As a plain "in (select … limit)" Postgres may run the inner part again for every row, and a big list never gets going.
    const ids = (await q`with pick as materialized (select customer_id from campaign_sends where store_id = ${storeId} and campaign_id = ${id} and status = 'waiting' order by customer_id limit ${ROUND} for update skip locked)
      update campaign_sends s set status = 'sending', sent_at = now() from pick where s.store_id = ${storeId} and s.campaign_id = ${id} and s.customer_id = pick.customer_id returning s.customer_id`).map((r) => r.customer_id as number)
    return { c, wa: c.channel === 'whatsapp' ? await getConn(q, storeId, 'whatsapp', 'meta') : null, people: ids.length ? [...(await q`select id, name, phone, email, news_ok from customers where store_id = ${storeId} and id = any(${ids}::bigint[])`)] : [] }
  })
  if (!c) return
  const [offer] = c.code && people.length ? await tenant(storeId, (q) => q<Discount[]>`select * from discounts where store_id = ${storeId} and code = ${c.code}`) : []
  const link = (cust: number) => { const u = new URL(c.link, `${base}/`); u.searchParams.set('utm_source', c.channel === 'email' ? 'email' : 'whatsapp'); u.searchParams.set('utm_campaign', String(id)); u.searchParams.set('cp', `${id}.${cust}.${sign(`cp:${storeId}:${id}:${cust}`).slice(0, 12)}`); return (c.link.startsWith('/') ? base + c.link.replace(/\?.*$/, '') + u.search : u.toString()).replace(/([^:])\/\//g, '$1/') }
  const one = async (p: any): Promise<string | null> => {
    if (!p.news_ok) return 'Left the list'
    const text = fillIn(c.body, { name: first(p.name), store: s.name, code: c.code }), to = link(p.id), off = newsLink(base, storeId, p.id)
    if (c.channel === 'email') {
      if (!mailOn()) return 'Email is not set up'
      await sendMail({ to: p.email, from: s.name, replyTo: s.email, subject: fillIn(c.subject, { name: first(p.name), store: s.name, code: c.code }), text: `${text}${offer ? `\n\n${offerText(offer)} with the code ${c.code}` : ''}`, image: c.image ? (c.image.startsWith('http') ? c.image : `${env.appUrl}${c.image}/share.jpg`) : undefined, button: { label: c.button, href: to }, leave: { href: off, one: oneTap(base, s.slug, off), text: `You get this because you said yes to news from ${s.name}.` } })
      return null
    }
    if (!wa?.enabled) return 'WhatsApp is not connected'
    const r = await sendTemplate(wa, { to: p.phone, event: 'news', template: c.template || wa.settings.templates?.news || EVENTS.news!.template, lang: wa.settings.lang, params: [first(p.name) || 'there', s.name, `${text}${c.code && !text.toUpperCase().includes(c.code) ? ` Code: ${c.code}.` : ''}`, to] })
    return r.ok ? null : r.error
  }
  for (let i = 0; i < people.length; i += 6) await Promise.all(people.slice(i, i + 6).map(async (p) => {
    const why = await one(p).catch((e) => String(e?.message ?? e))
    await tenant(storeId, (q) => q`update campaign_sends set status = ${why ? 'failed' : 'sent'}, error = ${why?.slice(0, 300) ?? null} where store_id = ${storeId} and campaign_id = ${id} and customer_id = ${p.id}`)
  }))
  await tenant(storeId, async (q) => {
    // Stopped, or finished by another round, while this one was on its way: these last messages count too.
    const [now] = await q`select status from campaigns where store_id = ${storeId} and id = ${id} for update`
    if (now?.status !== 'sending') { await q`update campaigns set ${tally(q, storeId, id)} where store_id = ${storeId} and id = ${id}`; return }
    const [left] = await q`select 1 from campaign_sends where store_id = ${storeId} and campaign_id = ${id} and status = 'waiting' limit 1`
    if (left) await enqueue(q, storeId, 'campaign.send', { id, round: round + 1 }, { dedupe: `campaign:${storeId}:${id}:${round + 1}` })
    else {
      const [done] = await q`update campaigns set status = 'sent', done_at = now(), ${tally(q, storeId, id)} where store_id = ${storeId} and id = ${id} and status = 'sending' returning people`
      if (done) await notice(q, storeId, { kind: 'campaign', title: `"${c.name}" has gone out`, body: `Sent to ${plural(done.people, 'person', 'people')}. Orders from it show up on its page.`, href: `/campaigns/${id}`, perm: 'discounts' })
    }
  })
}
export const stopCampaign = (q: Q, storeId: number, id: number) => q`update campaigns set status = 'stopped', done_at = now(), send_at = null, ${tally(q, storeId, id)} where store_id = ${storeId} and id = ${id} and status in ('scheduled', 'sending')`
/** The campaign behind a link, when the link is really ours. */
export const campaignOf = (storeId: number, raw: string): number | null => { const [id, cust, sig] = raw.split('.'); return id && cust && sign(`cp:${storeId}:${id}:${cust}`).slice(0, 12) === sig ? Number(id) : null }
/** "cp=12.340.ab12…" from a campaign link: counted once per person, and remembered so an order can be credited to the campaign. */
export async function clicked(storeId: number, raw: string): Promise<number | null> {
  const id = campaignOf(storeId, raw), cust = Number(raw.split('.')[1])
  if (!id) return null
  await tenant(storeId, async (q) => { const [x] = await q`update campaign_sends set clicked_at = now() where store_id = ${storeId} and campaign_id = ${id} and customer_id = ${cust} and clicked_at is null returning 1`; if (x) await q`update campaigns set clicks = clicks + 1 where store_id = ${storeId} and id = ${id}` })
  return id
}
export type CampaignRow = Campaign & { sent: number; failed: number; orders: number; sales: number }
export const campaignList = (q: Q, storeId: number, id?: number) => q<CampaignRow[]>`select c.*, coalesce(x.sent, c.sent)::int as sent, coalesce(x.failed, c.failed)::int as failed, coalesce(o.n, 0)::int as orders, coalesce(o.sales, 0)::bigint as sales from (select * from campaigns where store_id = ${storeId} ${id ? q`and id = ${id}` : q``} order by id desc limit 100) c
  left join lateral (select count(*) filter (where status = 'sent') as sent, count(*) filter (where status = 'failed') as failed from campaign_sends s where s.store_id = c.store_id and s.campaign_id = c.id) x on c.done_at is null and c.started_at is not null
  left join lateral (select count(*) as n, sum(total - refunded) as sales from orders o where o.store_id = c.store_id and o.campaign_id = c.id and o.status not in ('pending', 'cancelled')) o on true order by c.id desc`

// ───────────── Messages that send themselves ─────────────
export type AutoKind = 'welcome' | 'second' | 'winback' | 'birthday'
export type Automation = { kind: AutoKind; enabled: boolean; days: number; subject: string; body: string; code: string | null }
export const AUTOS: Record<AutoKind, { label: string; hint: string; days?: { label: string; value: number; max: number }; subject: string; body: string }> = {
  welcome: { label: 'Welcome', hint: 'When someone says yes to news', subject: 'Welcome to {store}', body: 'Hi {name}, good to have you. We write when something new comes in, never every day.' },
  second: { label: 'Second order', hint: 'Some days after the first order arrives', days: { label: 'Days after the first delivery', value: 14, max: 90 }, subject: 'Something to go with it?', body: 'Hi {name}, we hope you like your first order from {store}. Here is something for the next one.' },
  winback: { label: 'We miss you', hint: 'When a customer has not ordered for a while', days: { label: 'Days without an order', value: 75, max: 365 }, subject: 'A lot is new since you were here', body: 'Hi {name}, it has been a while. Have a look at what came in.' },
  birthday: { label: 'Birthday', hint: 'On the day, for customers who told you theirs', subject: 'Happy birthday, {name}', body: 'Happy birthday, {name}! Here is a small present from all of us at {store}.' },
}
export async function autoList(q: Q, storeId: number): Promise<(Automation & { sent: number })[]> {
  const rows = await q<(Automation & { sent: number })[]>`select a.*, (select count(*)::int from automation_runs r where r.store_id = a.store_id and r.kind = a.kind and r.created_at > now() - interval '30 days') as sent from automations a where a.store_id = ${storeId}`
  return (Object.keys(AUTOS) as AutoKind[]).map((kind) => rows.find((r) => r.kind === kind) ?? { kind, enabled: false, days: AUTOS[kind].days?.value ?? 0, subject: AUTOS[kind].subject, body: AUTOS[kind].body, code: null, sent: 0 })
}
export async function saveAuto(q: Q, storeId: number, a: Automation) {
  const d = AUTOS[a.kind]
  if (!d) throw new UserError('Unknown message.')
  if (!a.body.trim() || !a.subject.trim()) throw new UserError('Write a subject and a message.', a.subject.trim() ? 'body' : 'subject')
  if (a.code && !(await q`select 1 from discounts where store_id = ${storeId} and code = ${a.code.toUpperCase()}`).length) throw new UserError('There is no offer with this code.', 'code')
  const row = { enabled: a.enabled, days: d.days ? Math.max(1, Math.min(d.days.max, a.days || d.days.value)) : 0, subject: a.subject.trim().slice(0, 150), body: a.body.trim().slice(0, 600), code: a.code?.toUpperCase() || null, updated_at: new Date() }
  await q`insert into automations ${q({ store_id: storeId, kind: a.kind, ...row } as any)} on conflict (store_id, kind) do update set ${q(row as any)}`
}
/** Once a day per shop. Each person gets each message once: once ever, or once a year for a birthday. */
export async function runAuto(storeId: number, kind: AutoKind, only?: number) {
  const s = (await storeById(storeId))!, year = String(new Date().getUTCFullYear())
  const { a, people } = await tenant(storeId, async (q) => {
    const [a] = await q<Automation[]>`select * from automations where store_id = ${storeId} and kind = ${kind} and enabled`
    // Without a way to reach people nobody is ticked off, so they still get it once there is one.
    const wa = !!(await getConn(q, storeId, 'whatsapp', 'meta'))?.enabled, mail = mailOn()
    if (!a || !(wa || mail)) return { a: null, people: [] }
    const who = kind === 'welcome' ? q`c.id = ${only ?? 0}` : kind === 'second' ? q`c.orders_n = 1 and exists (select 1 from orders o where o.store_id = c.store_id and o.customer_id = c.id and o.status = 'delivered' and o.delivered_at < now() - make_interval(days => ${a.days}) and o.delivered_at > now() - make_interval(days => ${a.days + 7}))`
      : kind === 'winback' ? q`c.last_order_at < now() - make_interval(days => ${a.days}) and c.last_order_at > now() - make_interval(days => ${a.days + 14})` : q`c.id in (select id from my_customers where store_id = ${storeId} and extract(month from born) = extract(month from now() at time zone ${s.timezone}) and extract(day from born) = extract(day from now() at time zone ${s.timezone}))`
    const people = await q`with who as (select c.id from customers c where c.store_id = ${storeId} and c.news_ok and (${wa}::boolean and c.phone is not null or ${mail}::boolean and c.email is not null) and ${who} order by c.id limit 500),
        fresh as (insert into automation_runs (store_id, kind, customer_id, key) select ${storeId}, ${kind}, id, ${kind === 'birthday' ? year : kind === 'winback' ? new Date().toISOString().slice(0, 7) : 'once'} from who on conflict do nothing returning customer_id)
      select c.id, c.name, c.phone, c.email from fresh join customers c on c.store_id = ${storeId} and c.id = fresh.customer_id`
    return { a, people: [...people] }
  })
  if (!a || !people.length) return 0
  const base = storeUrl(s, await primaryDomain(storeId))
  await tenant(storeId, async (q) => {
    const wa = await getConn(q, storeId, 'whatsapp', 'meta'), [offer] = a.code ? await q<Discount[]>`select * from discounts where store_id = ${storeId} and code = ${a.code} and active` : []
    for (const p of people) {
      const v = { name: first(p.name), store: s.name, code: a.code }, text = `${fillIn(a.body, v)}${offer ? ` ${offerText(offer)} with the code ${offer.code}.` : ''}`, key = `auto:${storeId}:${kind}:${p.id}:${year}`
      if (wa?.enabled && p.phone) await enqueue(q, storeId, 'wa.send', { to: p.phone, event: 'news', template: wa.settings.templates?.news || EVENTS.news!.template, lang: wa.settings.lang, params: [v.name || 'there', s.name, text, `${base}/?utm_source=whatsapp`] }, { dedupe: `wa:${key}` })
      else if (p.email) await enqueue(q, storeId, 'mail.send', { to: p.email, from: s.name, replyTo: s.email, subject: fillIn(a.subject, v), text, button: { label: 'Have a look', href: `${base}/?utm_source=email` }, leave: { href: newsLink(base, storeId, p.id), one: oneTap(base, s.slug, newsLink(base, storeId, p.id)), text: `You get this because you said yes to news from ${s.name}.` } }, { dedupe: `mail:${key}` })
    }
  })
  return people.length
}
/** Called every minute: starts planned campaigns, and the daily messages at eleven in the shop's own morning. */
export async function marketingTick() {
  for (const c of await db`select store_id, id from campaigns where status = 'scheduled' and send_at <= now() order by send_at limit 20`) await startCampaign(c.store_id, c.id, null).catch((e) => tenant(c.store_id, (q) => q`update campaigns set status = 'stopped', done_at = now() where store_id = ${c.store_id} and id = ${c.id} and status = 'scheduled'`).then(() => console.error('[campaign]', c.store_id, c.id, String(e?.message ?? e))))
  // Late in the morning where the shop is, once a day.
  if (!(await due('automations', '15 minutes'))) return
  await db`insert into jobs (store_id, kind, payload, dedupe) select a.store_id, 'automation.run', jsonb_build_object('kind', a.kind), 'autorun:' || a.store_id || ':' || a.kind || ':' || (now() at time zone s.timezone)::date from automations a join stores s on s.id = a.store_id
    where a.enabled and a.kind <> 'welcome' and s.status = 'active' and extract(hour from now() at time zone s.timezone) between 11 and 13
      and not exists (select 1 from jobs j where j.store_id = a.store_id and j.dedupe = 'autorun:' || a.store_id || ':' || a.kind || ':' || (now() at time zone s.timezone)::date) on conflict do nothing`
}
