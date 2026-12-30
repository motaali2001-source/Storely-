// Life for the control room: two dozen small stores with a history, partners, coupons, questions and announcements. All names are made up.
import { hashPassword, token } from '../src/core/crypto.ts'
import { saveProduct } from '../src/core/catalog.ts'
import { db, json, tenant } from '../src/core/db.ts'
import { snapshot } from '../src/core/platform.ts'
import { createStore } from '../src/core/stores.ts'

type Way = 'stays' | 'grew' | 'shrank' | 'left' | 'trial' | 'gone'
// name, business, months since it opened, plan, what happened, partner, orders a month, four things it sells
const STORES: [string, string, number, string, Way, number | null, number, [string, number][]][] = [
  ['Shantipur Tant Ghar', 'ethnic', 13, 'grow', 'stays', 0, 46, [['Cotton tant saree', 1450], ['Jamdani saree', 5200], ['Gamcha', 180]]], ['Digha Shell Crafts', 'home', 12, 'start', 'stays', null, 18, [['Conch lamp', 650], ['Shell curtain', 1200], ['Coral bookends', 890]]],
  ['Kalna Terracotta', 'home', 12, 'start', 'left', 0, 0, [['Bankura horse', 950], ['Wall plate', 420]]], ['Nolen Gur Co.', 'grocery', 11, 'grow', 'grew', null, 88, [['Nolen gur, 500 g', 320], ['Patali gur', 260], ['Gur sandesh box', 540], ['Gur coffee', 390]]],
  ['Bow Barracks Bakes', 'grocery', 11, 'start', 'stays', 1, 61, [['Plum cake', 480], ['Ginger biscuits', 220], ['Rose cookies', 240]]], ['Kumartuli Studio', 'home', 10, 'start', 'left', null, 0, [['Clay Ganesh', 760], ['Mask', 540]]],
  ['Darjeeling First Flush', 'grocery', 10, 'grow', 'stays', 1, 73, [['First flush, 100 g', 890], ['Muscatel, 100 g', 760], ['Tea tasting box', 1450]]], ['Murshidabad Silk House', 'ethnic', 9, 'scale', 'grew', 0, 96, [['Garad saree', 7400], ['Baluchari saree', 15800], ['Silk stole', 1900]]],
  ['Little Banyan Toys', 'kids', 9, 'start', 'stays', null, 27, [['Wooden train', 690], ['Stacking birds', 480]]], ['Sundarban Honey', 'grocery', 8, 'start', 'shrank', null, 33, [['Wild honey, 500 g', 520], ['Honey and comb', 780]]],
  ['Park Street Frames', 'home', 8, 'start', 'left', 1, 0, [['Teak frame', 1100], ['Box frame', 1650]]], ['Hooghly Handbags', 'fashion', 7, 'grow', 'stays', null, 52, [['Canvas tote', 1290], ['Leather sling', 3400], ['Jute clutch', 850]]],
  ['Barrackpore Cycles', 'electronics', 6, 'grow', 'stays', 2, 24, [['City cycle', 9800], ['Helmet', 1450], ['Bell', 190]]], ['Alta and Co.', 'beauty', 6, 'start', 'stays', 0, 41, [['Alta, 60 ml', 140], ['Kumkum', 120], ['Hibiscus oil', 360]]],
  ['Ganga Ghat Yoga', 'fashion', 5, 'start', 'gone', null, 0, [['Cotton mat', 1350]]], ['Mishti Ledger', 'grocery', 5, 'start', 'stays', null, 66, [['Sandesh box', 380], ['Mihidana', 240], ['Chanachur', 160]]],
  ['Studio Kantha', 'ethnic', 4, 'grow', 'stays', 2, 37, [['Kantha quilt', 4200], ['Kantha stole', 1600], ['Cushion cover', 720]]], ['Howrah Tool Shed', 'electronics', 4, 'start', 'gone', null, 0, [['Spanner set', 990]]],
  ['Blue Lotus Skincare', 'beauty', 3, 'grow', 'stays', 1, 49, [['Rose water', 240], ['Clay mask', 390], ['Neem soap', 95]]], ['Tiny Tabla', 'kids', 2, 'start', 'stays', null, 15, [['Junior tabla', 2600], ['Ghungroo', 340]]],
  ['Marigold Paper', 'home', 1, 'start', 'stays', 0, 12, [['Handmade notebook', 350], ['Wedding envelopes', 220]]], ['Chowringhee Hats', 'fashion', 0.5, 'scale', 'trial', null, 4, [['Straw hat', 890], ['Flat cap', 760]]],
  ['Asansol Audio', 'electronics', 0.42, 'scale', 'trial', 2, 0, [['Bookshelf speakers', 8900]]], ['Pather Pickles', 'grocery', 0.2, 'scale', 'trial', null, 0, []],
]
const PRICE: Record<string, number> = { start: 49900, grow: 149900, scale: 499900 }, M = 30.4 * 864e5, first = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), ymd = (d: Date) => d.toISOString().slice(0, 10)

export async function seedPlatform(owner: { id: number; name: string } | null) {
  let s0 = 4711
  const rnd = () => { s0 = (s0 * 1664525 + 1013904223) >>> 0; return s0 / 4294967296 }, now = Date.now(), pass = await hashPassword(token(18)), ago = (d: number) => new Date(now - d * 864e5)
  const partners = await db`insert into partners ${db([{ name: 'Kolkata Web Works', code: 'kolkata-web', email: 'hello@kolkataweb.example', phone: '919830011001', share_bps: 2000, months: 12, note: 'UPI kolkataweb@example. Pay on the 5th.' }, { name: 'Tuhina Design', code: 'tuhina', email: 'tuhina@example.com', phone: '919830011002', share_bps: 1500, months: 12, note: '' }, { name: 'Surat Trade Circle', code: 'surat-circle', email: null, phone: '919830011003', share_bps: 1000, months: 24, note: 'Met at the October fair' }])} returning id, share_bps`
  await db`insert into plan_coupons ${db([{ code: 'LAUNCH50', title: 'First 100 stores', off_bps: 5000, plans: [], times: 1, usage_limit: 100, active: true }, { code: 'YEAR20', title: 'For everyone who moves to yearly', off_bps: 2000, plans: ['grow', 'scale'], period: 'year', times: 1, active: true }, { code: 'PUJA2026', title: 'October offer', off_bps: 2500, plans: [], times: 2, ends_at: ago(55), active: true }].map((c) => ({ period: null, usage_limit: null, ends_at: null, ...c })) as any)}`
  const mrr: { id: number; from: Date; to: Date; amount: number }[] = [], pays: any[] = [], made: { id: number; at: Date; way: Way; end: Date }[] = [], ids: Record<string, number> = {}
  for (const [name, business, months, plan, way, by, perMonth, sells] of STORES) {
    const at = new Date(now - months * M), person = ['Mitali Das', 'Rezaul Karim', 'Sanchita Pal', 'Biplab Ghosh', 'Farida Begum', 'Anirban Roy', 'Lipika Saha', 'Imran Mondal'][Math.floor(rnd() * 8)]!, mail = `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/\.$/, '')}@example.com`, ph = `9198310${String(10000 + Math.floor(rnd() * 89999))}`
    const [u] = await db`insert into users (email, name, phone, password_hash, seen_at) values (${mail}, ${person}, ${ph}, ${pass}, ${ago(rnd() * 6)}) returning id`, s = await createStore({ ownerId: u!.id, name, business, phone: ph, email: mail, partnerId: by == null ? null : partners[by]!.id }), trialEnd = new Date(at.getTime() + 14 * 864e5); ids[name] = s.id
    for (const [title, price] of sells) await tenant(s.id, (q) => saveProduct(q, s.id, { title, status: 'active', variants: [{ price: price * 100, stock: {} }] }, null, person))
    if (sells.length) await db`insert into integrations (store_id, kind, provider, enabled, settings) values (${s.id}, 'payment', 'upi', true, ${json({ upiId: `shop${s.id}@example` })}) on conflict do nothing`
    // Payments, one a month from the day the trial ran out. "Grew" and "shrank" change plan half-way.
    let end = trialEnd, cur = plan
    if (!['trial', 'gone'].includes(way)) for (let k = 0, t = trialEnd.getTime(); t < now; k++, t += M) {
      const age = (now - t) / M; if (way === 'left' && age < 3 + (s.id % 3)) break
      cur = way === 'grew' && age > 4 ? (plan === 'scale' ? 'grow' : 'start') : way === 'shrank' && age > 3 ? 'grow' : plan
      const off = k === 0 && by == null && s.id % 2 ? PRICE[cur]! / 2 : 0, paid = new Date(t - rnd() * 864e5); end = new Date(t + M)
      pays.push({ store_id: s.id, plan_id: cur, period: 'month', months: 1, amount: PRICE[cur]! - off, off, coupon: off ? 'LAUNCH50' : null, status: 'paid', gateway_payment_id: `pay_demo${s.id}${k}`, created_at: paid, paid_at: paid, _s: { name, by } }); mrr.push({ id: s.id, from: new Date(t), to: end, amount: PRICE[cur]! })
    }
    const pays$ = !['trial', 'gone', 'left'].includes(way)
    await db`update stores set created_at = ${at}, trial_ends_at = ${way === 'trial' ? new Date(at.getTime() + 15.2 * 864e5) : trialEnd}, renews_at = ${pays$ || way === 'left' ? end : null}, plan_id = ${way === 'trial' ? 'scale' : cur} where id = ${s.id}`
    made.push({ id: s.id, at, way, end: way === 'trial' ? new Date(at.getTime() + 15.2 * 864e5) : trialEnd })
    const rows: any[] = [], upto = way === 'left' || way === 'gone' ? 0 : perMonth * Math.min(months, 4)
    for (let n = 0; n < upto; n++) { const p = sells[Math.floor(rnd() * sells.length)]!, total = p[1] * 100 * (1 + Math.floor(rnd() * 2)), d = new Date(at.getTime() + rnd() * (now - at.getTime())); if (now - d.getTime() > 120 * 864e5) continue; rows.push({ store_id: s.id, number: 1001 + rows.length, token: token(18), name: 'Demo shopper', phone: `9198${String(Math.floor(rnd() * 1e8)).padStart(8, '0')}`, status: now - d.getTime() > 3 * 864e5 ? 'delivered' : 'confirmed', payment_method: 'upi', payment_status: 'paid', subtotal: total, total, created_at: d }) }
    if (rows.length) { await db`insert into orders ${db(rows)}`; await db`update stores set next_order_no = ${1001 + rows.length} where id = ${s.id}` }
  }
  // Invoice numbers run in the order the money came in.
  pays.sort((a, b) => a.paid_at.getTime() - b.paid_at.getTime())
  for (const [i, { _s, ...p }] of pays.entries()) {
    const [r] = await db`insert into plan_payments ${db({ ...p, invoice_no: i + 1, invoice: json({ from: { name: 'Storely', address: '', state: 'West Bengal', gstin: '', email: '', phone: '' }, to: { name: _s.name, address: '', state: 'West Bengal', gstin: '', email: '', phone: '' }, plan: p.plan_id[0].toUpperCase() + p.plan_id.slice(1), sac: '998315', bps: 0, starts: p.paid_at.toISOString(), ends: new Date(p.paid_at.getTime() + M).toISOString() }) } as any)} returning id`
    const by = _s.by == null ? null : partners[_s.by]!; if (by) await db`insert into partner_earnings ${db({ partner_id: by.id, store_id: p.store_id, store_name: _s.name, payment_id: r!.id, amount: Math.round((p.amount * by.share_bps) / 10000), paid_at: now - p.paid_at.getTime() > 36 * 864e5 ? new Date(p.paid_at.getTime() + 20 * 864e5) : null, created_at: p.paid_at } as any)}`
  }
  await db`update plan_coupons c set used = (select count(*)::int from plan_payments where coupon = c.code and status = 'paid')`
  // The history the hourly snapshot would have written.
  const months: any[] = [], days: any[] = [], start = first(new Date(now - 14 * M))
  for (let m = start; m < first(new Date(now)); m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) { const close = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1) - 36e5); for (const s of made) { const x = mrr.find((r) => r.id === s.id && r.from <= close && r.to > close); if (x || mrr.some((r) => r.id === s.id && r.from < m)) months.push({ month: ymd(m), store_id: s.id, mrr: x?.amount ?? 0 }) } }
  if (months.length) await db`insert into plan_months ${db(months)}`
  const sales = new Map((await db`select (created_at at time zone 'Asia/Kolkata')::date::text as day, sum(total - refunded)::bigint as gmv, count(*)::int as n from orders where status not in ('pending', 'cancelled') group by 1`).map((r) => [r.day as string, r]))
  for (let d = 89; d > 0; d--) { const t = ago(d), live = mrr.filter((r) => r.from <= t && r.to > t), k = new Date(t.getTime() + 198e5).toISOString().slice(0, 10), o = sales.get(k); days.push({ day: k, paying: live.length, trials: made.filter((s) => s.at <= t && s.end > t && !live.some((r) => r.id === s.id)).length + 3, mrr: live.reduce((a, r) => a + r.amount, 0), opened: made.filter((s) => ymd(s.at) === ymd(t)).length, gmv: Number(o?.gmv ?? 0), orders: o?.n ?? 0 }) }
  await db`insert into platform_days ${db(days)}`; await snapshot()

  // Questions, at every stage.
  const [main] = await db`select id from stores where slug = 'rangmahal'`, me = owner ?? { id: null as unknown as number, name: 'Rahul' }
  const ask = async (store: number, subject: string, status: string, hours: number, o: { urgent?: boolean; stars?: number; mine?: boolean }, talk: [boolean, string, boolean?][]) => {
    const [who] = await db`select u.id, u.name from members m join users u on u.id = m.user_id where m.store_id = ${store} and m.role = 'owner'`, at = new Date(now - hours * 36e5), step = Math.min(3, hours / (talk.length + 1)), us = talk.findIndex(([x, , p]) => x && !p)
    const [t] = await db`insert into tickets ${db({ store_id: store, user_id: who?.id ?? null, owner_id: o.mine ? me.id : null, subject, status, urgent: !!o.urgent, stars: o.stars ?? null, created_at: at, last_at: new Date(at.getTime() + (talk.length - 1) * step * 36e5), first_answer_at: us > 0 ? new Date(at.getTime() + us * step * 36e5) : null })} returning id`
    for (const [i, [from, body, hush]] of talk.entries()) await db`insert into ticket_messages ${db({ ticket_id: t!.id, from_us: from, author: from ? me.name : (who?.name ?? 'Owner'), body, private: !!hush, created_at: new Date(at.getTime() + i * step * 36e5) })}`
  }
  await ask(ids['Darjeeling First Flush']!, 'Shoppers see an error when they pay', 'open', 1.4, { urgent: true }, [[false, 'Since this morning three people wrote that the payment window closes by itself. UPI works, cards do not.']])
  await ask(ids['Pather Pickles']!, 'How do I add jars of two sizes?', 'open', 5, {}, [[false, 'Each pickle comes as 200 g and 400 g. Do I add it twice?']])
  await ask(ids['Hooghly Handbags']!, 'Can our second shop use the same stock?', 'answered', 30, { mine: true }, [[false, 'We open a second counter in Serampore on Saturday. Should it have its own stock or share ours?'], [true, 'Give it its own. Open Delivery, then Shops, and add Serampore. Then move the pieces under Products, Stock. The website adds both together.\n\nOnce it is there, the counter gets its own app and drawer.']])
  await ask(main!.id, 'Invoice with our GSTIN', 'done', 100, { stars: 5, mine: true }, [[false, 'Our accountant needs the plan invoice with our GSTIN on it.'], [true, 'They may move to a yearly plan in January.', true], [true, 'Add it under Settings, then GST. Every invoice from now on carries it.'], [false, 'Found it. Thank you, that was quick.']])
  await ask(main!.id, 'Moving our domain from another provider', 'answered', 21, { mine: true }, [[false, 'We own rangmahal.example at another company. Does the shop go offline while we move it?'], [true, 'No. Your free address keeps working the whole time. Open Online store, then Web address, type the name and add the two records it shows. We check them by ourselves every few minutes.']])
  await ask(ids['Bow Barracks Bakes']!, 'Plum cake is sold by weight', 'done', 260, { stars: 4 }, [[false, 'Can the price depend on the weight?'], [true, 'Add an option called Weight with the sizes you sell, such as 500 g and 1 kg. Each gets its own price.']])

  await db`insert into announcements ${db([{ title: 'Bill at the counter from your phone', body: 'Scan a barcode, take cash or UPI, and the stock is counted down everywhere at once.', href: '/till', tone: 'news', plans: [], starts_at: ago(2), ends_at: null, told_at: ago(2), actor: me.name }, { title: 'Short maintenance on Sunday night', body: 'Between 1 and 1:20 AM you may not be able to save changes. Shoppers will notice nothing.', href: null, tone: 'warn', plans: [], starts_at: new Date(now + 4 * 864e5), ends_at: new Date(now + 5 * 864e5), told_at: null, actor: me.name }, { title: 'Card fees went down', body: 'Razorpay lowered its fees for stores on our platform.', href: null, tone: 'news', plans: ['grow', 'scale'], starts_at: ago(48), ends_at: ago(30), told_at: ago(48), actor: me.name }] as any)}`
  await db`update platform_settings set data = data || ${json({ replies: [{ t: 'Connect a domain', b: 'Hi {name},\n\nopen Online store, then Web address, and type the name you own. It shows two records. Add them where you bought the domain, usually under DNS. We check every few minutes and switch it on by ourselves.' }, { t: 'First steps', b: 'Hi {name},\n\nthree things bring the first order: ten products with good photos, a way to pay, and your delivery areas. The list on your first page takes you through them. Tell me where you get stuck and I will help.' }] })}`
}
