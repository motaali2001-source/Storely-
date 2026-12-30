// Groups, consent, campaigns, automatic messages and the blog.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { db, tenant } from '#core/db.ts'
import { blogFeed, sitemap } from '#core/seo.ts'
import { madeUp } from '#core/mail.ts'
import { placeOrder } from '#core/orders.ts'
import { campaignList, campaignOf, cleanRules, clicked, fillIn, joinNews, leaveNews, marketingTick, READY, runAuto, saveAuto, saveCampaign, sendRound, sizeOf, startCampaign } from '#core/marketing.ts'
import { sign } from '#core/crypto.ts'
import { storeById } from '#core/stores.ts'
import type { Store } from '#core/types.ts'
import { addProduct, makeStore, order, variantId } from './helpers.ts'

let store: Store, outlet: number
const add = async (o: { name: string; phone?: string; email?: string; orders?: number; spent?: number; last?: number; news?: boolean; born?: string; tags?: string[]; city?: string }) => (await db`insert into customers (store_id, name, phone, email, orders_n, spent, last_order_at, news_ok, born, tags, addresses) values (${store.id}, ${o.name}, ${o.phone ?? null}, ${o.email ?? null}, ${o.orders ?? 0}, ${o.spent ?? 0}, ${o.last == null ? null : new Date(Date.now() - o.last * 864e5)}, ${o.news ?? true}, ${o.born ?? null}, ${o.tags ?? []}, ${db.json([{ city: o.city ?? 'Kolkata', state: 'West Bengal' }])}) returning id`)[0]!.id as number
beforeAll(async () => {
  const m = await makeStore('Marketing'); store = m.store; outlet = m.outletId; process.env.MAIL_TO_LOG = '1'
  await db`insert into integrations (store_id, kind, provider, enabled) values (${store.id}, 'payment', 'cod', true) on conflict (store_id, kind, provider) do update set enabled = true`
})
const input = (o: object = {}) => ({ name: 'Puja', channel: 'email' as const, audience: 'everyone', subject: '{name}, look', body: 'Hi {name}, new at {store}.', image: null, link: '/c/all', button: 'See them', code: null, template: null, ...o })

describe('groups', () => {
  it('sorts people by what they did', async () => {
    await add({ name: 'One', phone: '919831000001', email: 'one@example.com', orders: 1, spent: 100000, last: 5 }); await add({ name: 'Reg', phone: '919831000002', orders: 5, spent: 2_000_000, last: 90, tags: ['VIP'] }); await add({ name: 'No', phone: '919831000003', email: 'no@example.com', orders: 2, last: 70, news: false, city: 'Tamluk' })
    const n = (rules: unknown) => tenant(store.id, (q) => sizeOf(q, store.id, cleanRules(rules)))
    expect(await n([])).toEqual({ all: 3, whatsapp: 2, email: 1 }); expect((await n(READY.regulars!.rules)).all).toBe(1); expect((await n(READY.quiet!.rules)).all).toBe(2); expect((await n(READY.once!.rules)).all).toBe(1)
    expect((await n([{ field: 'tag', op: 'is', value: 'VIP' }, { field: 'spent', op: 'gte', value: '₹10,000' }])).all).toBe(1); expect((await n([{ field: 'city', op: 'not', value: 'kolkata' }])).all).toBe(1)
  })
  it('throws away rules it does not know', () => expect(cleanRules([{ field: 'orders; drop table', op: 'gte', value: '1' }, { field: 'orders', op: 'is', value: '1' }, { field: 'orders', op: 'gte', value: '' }, null, { field: 'orders', op: 'gte', value: '1' }])).toEqual([{ field: 'orders', op: 'gte', value: '1' }]))
  it('finds buyers of a collection', async () => {
    const p = await addProduct(store, outlet, { title: 'Grouped', price: 50000 }), [c] = await db`insert into collections (store_id, handle, title) values (${store.id}, 'grouped', 'Grouped') returning id`; await db`insert into collection_products (store_id, collection_id, product_id) values (${store.id}, ${c!.id}, ${p.id})`
    await placeOrder(store, await order(store, [{ v: await variantId(store, p.id), q: 1 }], { phone: '9831000009' }))
    expect((await tenant(store.id, (q) => sizeOf(q, store.id, [{ field: 'bought', op: 'is', value: String(c!.id) }]))).all).toBe(1)
  })
})

describe('consent', () => {
  it('needs a signed link to join and to leave, and nobody can forge one', async () => {
    expect(await joinNews(store.id, 'new@example.com', 'nope')).toBe(false); expect(await joinNews(store.id, 'new@example.com', sign(`join:${store.id}:new@example.com`))).toBe(true)
    const [c] = await db`select id, news_ok from customers where store_id = ${store.id} and email = 'new@example.com'`; expect(c!.news_ok).toBe(true)
    expect(await leaveNews(store.id, c!.id, sign(`news:${store.id}:${c!.id + 1}`))).toBe(false); expect(await leaveNews(store.id, c!.id, sign(`news:${store.id}:${c!.id}`))).toBe(true)
    expect((await db`select news_ok from customers where id = ${c!.id}`)[0]!.news_ok).toBe(false)
  })
})

describe('campaigns', () => {
  it('goes once to each person who said yes, counts clicks once, and credits the order', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {}), c = await tenant(store.id, (q) => saveCampaign(q, store.id, input(), null, 'test'))
    const both = await Promise.allSettled([startCampaign(store.id, c.id, null), startCampaign(store.id, c.id, null)]); expect(both.filter((x) => x.status === 'fulfilled').length).toBe(1)
    await Promise.all([sendRound(store.id, c.id, 0), sendRound(store.id, c.id, 0)]); const mails = log.mock.calls.map((x) => String(x[0])).filter((x) => x.includes('[email to')); log.mockRestore()
    expect(mails.length).toBe(1); expect(mails[0]).toContain('one@example.com'); expect(mails[0]).toContain('One, look'); expect(mails[0]).toContain('Hi One, new at')
    const cp = /cp=([\w.-]+)/.exec(mails[0]!)![1]!; expect(await clicked(store.id, cp)).toBe(c.id); await clicked(store.id, cp); expect(await clicked(store.id, cp.replace(/.$/, (x) => (x === 'a' ? 'b' : 'a')))).toBeNull()
    const p = await addProduct(store, outlet, { price: 70000 }); await placeOrder(store, await order(store, [{ v: await variantId(store, p.id), q: 1 }], { phone: '9831000001', campaignId: campaignOf(store.id, cp) }))
    const [r] = await tenant(store.id, (q) => campaignList(q, store.id, c.id)); expect([r!.status, r!.people, r!.sent, r!.failed, r!.clicks, r!.orders]).toEqual(['sent', 1, 1, 0, 1, 1]); expect(Number(r!.sales)).toBeGreaterThanOrEqual(70000)
    await expect(tenant(store.id, (q) => saveCampaign(q, store.id, input({ body: 'Changed' }), c.id, 'test'))).rejects.toThrow(/already gone out/)
  })
  it('skips someone who left between planning and sending, and says why nothing can go out', async () => {
    const id = await add({ name: 'Leaver', email: 'leaver@example.com' }), c = await tenant(store.id, (q) => saveCampaign(q, store.id, input({ name: 'Two' }), null, 'test')); await startCampaign(store.id, c.id, null); await db`update customers set news_ok = false where id = ${id}`
    const log = vi.spyOn(console, 'log').mockImplementation(() => {}); await sendRound(store.id, c.id, 0); log.mockRestore()
    expect((await db`select status, error from campaign_sends where campaign_id = ${c.id} and customer_id = ${id}`)[0]).toEqual({ status: 'failed', error: 'Left the list' })
    const w = await tenant(store.id, (q) => saveCampaign(q, store.id, input({ channel: 'whatsapp', audience: 'credit' }), null, 'test')); await expect(startCampaign(store.id, w.id, null)).rejects.toThrow(/Nobody in this group/)
    await expect(tenant(store.id, (q) => saveCampaign(q, store.id, input({ code: 'NOPE' }), null, 'test'))).rejects.toThrow(/no offer/); await expect(tenant(store.id, (q) => saveCampaign(q, store.id, input({ link: 'javascript:alert(1)' }), null, 'test'))).rejects.toThrow(/link must start/)
  })
  it('starts by itself at the planned time', async () => {
    const c = await tenant(store.id, (q) => saveCampaign(q, store.id, input({ name: 'Later' }), null, 'test')); expect(await startCampaign(store.id, c.id, new Date(Date.now() + 3.6e6))).toEqual({ people: 0, later: true })
    await marketingTick(); expect((await db`select status from campaigns where id = ${c.id}`)[0]!.status).toBe('scheduled')
    await db`update campaigns set send_at = now() - interval '1 minute' where id = ${c.id}`; await marketingTick(); expect((await db`select status from campaigns where id = ${c.id}`)[0]!.status).toBe('sending')
  })
  it('writes to real people only: mail to the made-up ones in the demo stores could only bounce', () => { expect(['riya@example.com', 'demo@storely.test', 'a@shop.example'].every(madeUp)).toBe(true); expect(['riya@example.in', 'contest@test.com', 'a@latest'].some(madeUp)).toBe(false) })
  it('fills in names, and never leaves an empty hole', () => { expect(fillIn('Hi {NAME} from {store}: {code}', { name: '', store: 'Shop', code: 'X1' })).toBe('Hi there from Shop: X1') })
})

describe('messages that send themselves', () => {
  it('reaches the right people, once', async () => {
    const today = new Date(Date.now() + 198e5).toISOString().slice(5, 10); await add({ name: 'Bday', email: 'bday@example.com', born: `1990-${today}` })
    await tenant(store.id, (q) => saveAuto(q, store.id, { kind: 'birthday', enabled: true, days: 0, subject: 'Happy birthday, {name}', body: 'From {store}', code: null }))
    // Nobody is ticked off while there is no way to reach them: once email works, they still get it.
    delete process.env.MAIL_TO_LOG; expect(await runAuto(store.id, 'birthday')).toBe(0); process.env.MAIL_TO_LOG = '1'
    expect(await runAuto(store.id, 'birthday')).toBe(1); expect(await runAuto(store.id, 'birthday')).toBe(0)
    const [j] = await db`select payload from jobs where store_id = ${store.id} and kind = 'mail.send' and payload ->> 'to' = 'bday@example.com'`; expect(j!.payload.subject).toBe('Happy birthday, Bday'); expect(j!.payload.leave.one).toContain('/unsubscribe?c=')
    await tenant(store.id, (q) => saveAuto(q, store.id, { kind: 'winback', enabled: true, days: 80, subject: 'x', body: 'y', code: null }))
    // The regular last bought 90 days ago, but left only a phone number, and this shop has no WhatsApp.
    expect(await runAuto(store.id, 'winback')).toBe(0); await db`update customers set email = 'reg@example.com' where store_id = ${store.id} and name = 'Reg'`; expect(await runAuto(store.id, 'winback')).toBe(1)
    await tenant(store.id, (q) => saveAuto(q, store.id, { kind: 'winback', enabled: false, days: 80, subject: 'x', body: 'y', code: null })); expect(await runAuto(store.id, 'winback')).toBe(0)
  })
})

describe('blog', () => {
  it('shows a post on its day, in the sitemap and in the feed', async () => {
    await db`insert into pages (store_id, handle, title, body, kind, published_at) values (${store.id}, 'care', 'How to care for silk', 'Fold it in cotton.', 'post', now() - interval '1 day'), (${store.id}, 'future', 'Not yet', 'x', 'post', now() + interval '1 day')`
    const s = (await storeById(store.id))!, map = (await sitemap(s, 'https://x.test', 'pages'))!, feed = (await blogFeed(s, 'https://x.test'))!
    expect(map).toContain('https://x.test/blog/care'); expect(map).toContain('<loc>https://x.test/blog</loc>'); expect(map).not.toContain('future'); expect(map).toContain('https://x.test/pages/terms'); expect(feed).toContain('How to care for silk'); expect(feed).not.toContain('Not yet')
  })
})
