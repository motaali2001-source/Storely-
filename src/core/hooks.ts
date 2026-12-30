// Webhooks. Postgres queues "hook.fan" when something happens (see migration 0010); these two jobs tell every address that asked.
// Signed the way standardwebhooks.com describes, so ready-made libraries can check that a call really came from here.
import { hmacB64, open, seal, token } from './crypto.ts'
import { db, json, tenant, UserError, type Q } from './db.ts'
import { enqueue } from './jobs.ts'
import { checkUrl, post } from './net.ts'
import { notice } from './notices.ts'
import { fullOrder } from './orders.ts'
import { returnList } from './returns.ts'
import { reviewList } from './reviews.ts'
import { customerOut, loadProducts, orderOut, returnOut, reviewOut, type CustomerRow } from './shapes.ts'
import { primaryDomain, storeById, storeUrl } from './stores.ts'

export const TOPICS = {
  'order.placed': 'An order came in', 'order.paid': 'An order was paid', 'order.shipped': 'An order is on its way', 'order.delivered': 'An order was delivered', 'order.cancelled': 'An order was cancelled', 'order.returned': 'A parcel came back undelivered', 'order.refunded': 'Money was given back',
  'return.asked': 'A customer wants to send something back', 'return.closed': 'A return was settled', 'product.saved': 'A product was added or changed', 'product.removed': 'A product was deleted', 'stock.out': 'A product sold out', 'stock.back': 'A product is in stock again', 'customer.new': 'A new customer', 'review.new': 'A new review',
} as const
export type Topic = keyof typeof TOPICS
export type Hook = { id: number; url: string; topics: Topic[]; note: string; active: boolean; fails: number; last_ok_at: Date | null; last_error: string | null; created_at: Date }
const aad = (s: number) => `webhook:${s}`, GIVE_UP = 40

export async function saveHook(q: Q, storeId: number, i: { url: string; topics: string[]; note?: string; active?: boolean }, id: number | null): Promise<{ id: number; secret: string | null }> {
  const url = checkUrl(i.url).toString(), topics = [...new Set(i.topics)].filter((t) => Object.hasOwn(TOPICS, t))
  if (!topics.length) throw new UserError('Choose at least one thing to hear about.', 'topics')
  if (id) { const [r] = await q`update webhooks set url = ${url}, topics = ${topics}, note = ${(i.note ?? '').slice(0, 120)}, active = ${i.active ?? true}, fails = 0 where store_id = ${storeId} and id = ${id} returning id`; if (!r) throw new UserError('This webhook is gone.'); return { id, secret: null } }
  if ((await q`select count(*)::int as n from webhooks where store_id = ${storeId}`)[0]!.n >= 20) throw new UserError('A store can have up to 20 webhooks.')
  const secret = `whsec_${Buffer.from(token(24), 'base64url').toString('base64')}`, [r] = await q`insert into webhooks (store_id, url, topics, secret, note, active) values (${storeId}, ${url}, ${topics}, ${seal(secret, aad(storeId))}, ${(i.note ?? '').slice(0, 120)}, ${i.active ?? true}) returning id`
  return { id: r!.id, secret }
}
export const hookSecret = async (q: Q, storeId: number, id: number) => open<string>((await q`select secret from webhooks where store_id = ${storeId} and id = ${id}`)[0]?.secret, aad(storeId))
export const signHook = (secret: string, id: string, at: number, body: string) => `v1,${hmacB64(Buffer.from(secret.replace(/^whsec_/, ''), 'base64'), `${id}.${at}.${body}`)}`

/** What the call says about the thing it is about, as it is now. Null: it is gone again, so there is nothing to tell. */
async function load(q: Q, storeId: number, topic: Topic, id: number, base: string): Promise<unknown> {
  const kind = topic.split('.')[0]
  if (kind === 'order') { const o = await fullOrder(q, storeId, { id }); return o && orderOut(o, base) }
  if (topic === 'product.removed') return { id }
  if (kind === 'product' || kind === 'stock') return (await loadProducts(q, storeId, [id], base))[0] ?? null
  if (kind === 'return') { const [r] = await returnList(q, storeId, { id }); return r ? returnOut(r) : null }
  if (kind === 'review') { const [r] = await reviewList(q, storeId, { before: id + 1, limit: 1 }); return r?.id === id ? reviewOut(r) : null }
  const [c] = await q<CustomerRow[]>`select id, name, phone, email, addresses, orders_n, spent, last_order_at, credit, news_ok, tags, notes, created_at from customers where store_id = ${storeId} and id = ${id}`
  return c ? customerOut(c) : null
}
const queue = async (q: Q, storeId: number, hook: number, topic: string, data: unknown, at = new Date()) => {
  const [s] = await q`insert into webhook_sends (store_id, webhook_id, topic, payload) values (${storeId}, ${hook}, ${topic}, ${json({ type: topic, timestamp: at.toISOString(), data })}) returning id`
  await enqueue(q, storeId, 'hook.send', { id: s!.id })
  return s!.id as number
}
/** Job: one event becomes one call for each address that asked. */
export async function fanHook(storeId: number, topic: Topic, id: number) {
  const s = await storeById(storeId)
  if (!s) return
  const base = storeUrl(s, await primaryDomain(storeId))
  await tenant(storeId, async (q) => {
    const hooks = await q`select id from webhooks where store_id = ${storeId} and active and topics @> ${[topic]}::text[]`, data = hooks.length ? await load(q, storeId, topic, id, base) : null
    if (data) for (const h of hooks) await queue(q, storeId, h.id, topic, data)
  })
}
export async function tryHook(storeId: number, id: number) { return tenant(storeId, async (q) => { const [h] = await q`select id from webhooks where store_id = ${storeId} and id = ${id}`; if (!h) throw new UserError('This webhook is gone.'); return queue(q, storeId, id, 'test', { message: 'This is a test. Your address works.' }) }) }
/** Job: the call itself. An error makes the job try again later, further apart each time. */
export async function sendHook(storeId: number, id: number, last: boolean) {
  const [x] = await tenant(storeId, (q) => q`select s.id, s.topic, s.payload, s.status, s.tries, s.webhook_id, h.url, h.secret, h.active from webhook_sends s join webhooks h on h.store_id = s.store_id and h.id = s.webhook_id where s.store_id = ${storeId} and s.id = ${id}`)
  if (!x || x.status === 'sent' || (!x.active && x.topic !== 'test')) return
  const body = JSON.stringify(x.payload), at = Math.floor(Date.now() / 1000), msg = `msg_${storeId}_${id}`, secret = open<string>(x.secret, aad(storeId))!
  let code: number | null = null, why: string | null = null
  try { const r = await post(x.url, { 'Content-Type': 'application/json', 'User-Agent': 'Storely-Webhooks/1', 'webhook-id': msg, 'webhook-timestamp': String(at), 'webhook-signature': signHook(secret, msg, at, body) }, body); code = r.status; if (code < 200 || code > 299) why = `It answered ${code}${r.body ? `: ${r.body.replace(/\s+/g, ' ').slice(0, 140)}` : ''}` } catch (e: any) { why = String(e?.message ?? e).slice(0, 200) }
  await tenant(storeId, async (q) => {
    await q`update webhook_sends set status = ${why ? (last ? 'failed' : 'waiting') : 'sent'}, code = ${code}, error = ${why}, tries = tries + 1, sent_at = now() where store_id = ${storeId} and id = ${id}`
    if (!why) return void (await q`update webhooks set fails = 0, last_ok_at = now(), last_error = null where store_id = ${storeId} and id = ${x.webhook_id}`)
    const [h] = await q`update webhooks set fails = fails + 1, last_error = ${why} where store_id = ${storeId} and id = ${x.webhook_id} returning fails, active`
    // An address that has been dead for days is switched off, and the shop is told. Otherwise it would cost a try for every order, for ever.
    if (h && h.fails >= GIVE_UP && h.active) { await q`update webhooks set active = false where store_id = ${storeId} and id = ${x.webhook_id}`; await notice(q, storeId, { kind: 'webhook', title: 'A webhook was switched off', body: `${new URL(x.url).hostname} did not answer ${h.fails} times in a row. ${why}`, href: '/developers', perm: 'settings' }) }
  })
  if (why) throw new Error(why)
}
export const cleanSends = () => db`delete from webhook_sends where created_at < now() - interval '30 days'`
