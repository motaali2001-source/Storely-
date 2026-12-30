import { existsSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createUser } from '#core/auth.ts'
import { finishPlan, invoiceNo, planTax, recordPayment, type PlanInvoice, type PlanPayment } from '#core/billing.ts'
import { db, tenant } from '#core/db.ts'
import { saveImage } from '#core/media.ts'
import { placeOrder } from '#core/orders.ts'
import { feed, GAPS, inSearch, seoAudit, sitemap, xml, type Gap } from '#core/seo.ts'
import { storeById, updateStore } from '#core/stores.ts'
import type { Store } from '#core/types.ts'
import { deleteStore } from '../scripts/delete-store.ts'
import { addProduct, makeStore, order, variantId } from './helpers.ts'

let A: Awaited<ReturnType<typeof makeStore>>, B: typeof A
beforeAll(async () => {
  A = await makeStore('Rangmahal'); B = await makeStore('Samay')
  await updateStore(A.store.id, { legal_name: 'Rangmahal Retail LLP', gstin: '19ABCDE1234F1Z5', address: { line1: '4 Station Road', city: 'Panskura', state: 'West Bengal', pincode: '721139' } })
})
afterAll(() => db.end())
const pay = async (s: Store, amount = 149900, period: 'month' | 'year' = 'month') => { const g = `order_${Math.random().toString(36).slice(2)}`; await db`insert into plan_payments (store_id, plan_id, period, months, amount, gateway_order_id) values (${s.id}, 'pro', ${period}, ${period === 'year' ? 12 : 1}, ${amount}, ${g})`; return g }
const paid = async (id: number) => (await db<PlanPayment[]>`select * from plan_payments where store_id = ${id} and status = 'paid' order by id`)

describe('what search engines are told', () => {
  test('the count on the Google page and the list behind “Fix” always agree', async () => {
    const s = A.store, img = { src: '/media/1/x', w: 10, h: 10, alt: 'Red saree on a rail' }, long = 'A hand-woven cotton saree with a plain red border, made in Bolpur by two sisters.'
    await addProduct(s, A.outletId, { title: 'Good saree', description: long, images: [img] })
    await addProduct(s, A.outletId, { title: 'No photo', description: long })
    await addProduct(s, A.outletId, { title: 'Two words', description: 'Nice saree', images: [img] })
    await addProduct(s, A.outletId, { title: 'Silent photo', description: long, images: [img, { ...img, alt: '' }] })
    await addProduct(s, A.outletId, { title: 'Handwoven Banarasi silk saree with gold zari border and matching blouse', description: long, images: [img] })
    await addProduct(s, A.outletId, { title: 'Handwoven Kanjivaram silk saree with gold zari border and matching blouse', seo_title: 'Kanjivaram silk saree', description: long, images: [img] })
    await addProduct(s, A.outletId, { title: 'A draft with nothing', status: 'draft' })
    await tenant(s.id, async (q) => {
      const n = await seoAudit(q, s.id)
      expect(n).toEqual({ live: 6, photo: 1, words: 1, alt: 1, title: 1 })
      for (const g of Object.keys(GAPS) as Gap[]) expect((await q`select 1 from products p where p.store_id = ${s.id} and p.status = 'active' and ${GAPS[g].where(q)}`).length, g).toBe(n[g])
    })
  })
  test('a paused store stays in Google; a hidden, suspended or closed one does not', () => {
    const at = (status: Store['status'], hidden = false) => inSearch({ status, seo: { hidden } })
    expect([at('active'), at('paused'), at('active', true), at('suspended'), at('closed')]).toEqual([true, true, false, false, false])
  })
  test('the sitemap says when the home page really changed, not “now”', async () => {
    const day = '2026-01-05T08:00:00Z', s = { ...B.store, seo: { homeAt: day } } as Store
    await tenant(B.store.id, (q) => q`update collections set updated_at = '2025-11-01' where store_id = ${B.store.id}`)
    expect(await sitemap(s, 'https://x.in', 'pages')).toContain('<loc>https://x.in/</loc><lastmod>2026-01-05T08:00:00Z</lastmod>')
  })
  test('a stray control character from a spreadsheet cannot break the Google feed', async () => {
    expect(xml('Red\u000b & "gold"\u0007 <saree>')).toBe('Red &amp; &quot;gold&quot; &lt;saree&gt;')
    await addProduct(B.store, B.outletId, { title: 'Steel\u000b watch\u0001', brand: 'Sa\u0002may' })
    const text = await new Response(feed(B.store, 'https://x.in')).text()
    // eslint-disable-next-line no-control-regex
    expect(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)).toBe(false); expect(text).toContain('<g:brand>Samay</g:brand>'); expect(text.trim().endsWith('</channel></rss>')).toBe(true)
  })
})

describe('invoices for plans', () => {
  test('payments arriving together get numbers in a row, without gaps or doubles', async () => {
    const stores = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => makeStore(`Brand ${i}`))), orders = await Promise.all(stores.map((s) => pay(s.store)))
    // The browser and the webhook report each one at the same moment.
    const r = await Promise.all(orders.flatMap((g, i) => [finishPlan(g, `pay_${i}`, 'x'), finishPlan(g, `pay_${i}`, 'x')]))
    expect(r.filter(Boolean).length).toBe(6)
    const n = (await db`select invoice_no as n from plan_payments where status = 'paid' order by invoice_no`).map((x) => x.n as number)
    expect(n).toEqual(Array.from({ length: n.length }, (_, i) => i + 1)); expect(invoiceNo(n[0]!)).toBe('PLAN-0001')
  })
  test('an invoice keeps the names and dates of the day it was paid', async () => {
    await finishPlan(await pay(A.store), 'pay_a', 'x')
    await updateStore(A.store.id, { legal_name: 'Another Name Pvt Ltd', gstin: '27ABCDE1234F1Z5' })
    const [p] = await paid(A.store.id), i = p!.invoice!, s = (await storeById(A.store.id))!
    expect(i.to).toMatchObject({ name: 'Rangmahal Retail LLP', gstin: '19ABCDE1234F1Z5', state: 'West Bengal', address: '4 Station Road, Panskura, 721139' })
    expect(new Date(i.ends).getTime()).toBe(s.renews_at!.getTime()); expect((new Date(i.ends).getTime() - new Date(i.starts).getTime()) / 864e5).toBeGreaterThan(27)
    // Paying again early starts where the paid time ends.
    await finishPlan(await pay(A.store, 1499000, 'year'), 'pay_b', 'x')
    const [, next] = await paid(A.store.id); expect(next!.invoice!.starts).toBe(i.ends); expect(next!.invoice!.to.name).toBe('Another Name Pvt Ltd')
  })
  test('tax: half and half inside one state, all IGST across states, none without a GSTIN', () => {
    const inv = (from: string, to: string, state = ''): PlanInvoice => ({ from: { name: 'P', address: '', state: '', gstin: from, email: '', phone: '' }, to: { name: 'B', address: '', state, gstin: to, email: '', phone: '' }, plan: 'Grow', sac: '9983', bps: from ? 1800 : 0, starts: '', ends: '' })
    expect(planTax({ amount: 149900 }, inv('19AAAAA0000A1Z5', '19BBBBB0000B1Z5'))).toEqual({ tax: 22866, taxable: 127034, taxes: [{ name: 'CGST', amount: 11433 }, { name: 'SGST', amount: 11433 }], code: '19', state: 'West Bengal' })
    expect(planTax({ amount: 149900 }, inv('19AAAAA0000A1Z5', '', 'Maharashtra'))).toMatchObject({ taxes: [{ name: 'IGST', amount: 22866 }], code: '27', state: 'Maharashtra' })
    expect(planTax({ amount: 149900 }, inv('', '19BBBBB0000B1Z5'))).toMatchObject({ tax: 0, taxable: 149900, taxes: [] })
  })
  test('money collected by hand makes an invoice for exactly the days it pays for', async () => {
    const s = B.store, ends = new Date(Date.now() + 92 * 864e5)
    await db.begin((q) => recordPayment(q, { storeId: s.id, planId: 'pro', amount: 420000, ends, how: 'Bank transfer' }))
    const [p] = await paid(s.id); expect(p).toMatchObject({ months: 3, amount: 420000, gateway_payment_id: 'Bank transfer', status: 'paid' }); expect(p!.invoice!.ends).toBe(ends.toISOString()); expect(p!.invoice_no).toBeGreaterThan(0)
    await db`update stores set renews_at = ${ends} where id = ${s.id}`
    await expect(db.begin((q) => recordPayment(q, { storeId: s.id, planId: 'pro', amount: 1, ends: new Date(Date.now() + 5 * 864e5), how: '' }))).rejects.toThrow('after the time already paid for')
  })
})

describe('deleting a store for good', () => {
  test('refuses an open store and a wrong name; then takes everything but the invoices', async () => {
    const C = await makeStore('Leaving'), s = C.store, other = await makeStore('Staying'), helper = await createUser({ email: `helper-${s.id}@example.com`, name: 'Helper', password: 'correct horse battery' })
    await db`insert into members (store_id, user_id, role) values (${s.id}, ${helper.id}, 'manager'), (${other.store.id}, ${helper.id}, 'manager')`
    const p = await addProduct(s, C.outletId), v = await variantId(s, p.id); await placeOrder(s, await order(s, [{ v, q: 1 }])); await finishPlan(await pay(s), 'pay_c', 'x')
    const img = await saveImage(s.id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>')), folder = `uploads/${s.id}`
    expect(img.src).toContain(`/media/${s.id}/`); expect(existsSync(folder)).toBe(true)
    await expect(deleteStore(s.slug, s.name)).rejects.toThrow('still active')
    await db`update stores set status = 'closed' where id = ${s.id}`
    await expect(deleteStore(s.slug, 'Wrong name')).rejects.toThrow('exact name'); expect(await storeById(s.id)).toBeTruthy()
    expect(await deleteStore(s.slug, s.name)).toMatchObject({ products: 1, orders: 1, customers: 1 })
    expect(await storeById(s.id)).toBeFalsy(); expect(existsSync(folder)).toBe(false)
    const left = await db`select table_name as t from information_schema.columns where column_name = 'store_id' and table_schema = 'public' and table_name in (select tablename from pg_tables where schemaname = 'public')`
    for (const { t } of left) expect((await db`select 1 from ${db(t)} where store_id = ${s.id} limit 1`).length, `rows left in ${t}`).toBe(0)
    const [kept] = await db<PlanPayment[]>`select * from plan_payments where gateway_payment_id = 'pay_c'`; expect(kept!.store_id).toBeNull(); expect(kept!.invoice!.to.name).toBe(s.name)
    const people = (await db`select id from users where id in ${db([C.user.id, helper.id])}`).map((r) => r.id); expect(people).toEqual([helper.id])
  })
})
