// The livelier half of the demo: reviews, returns, offers, store credit, suppliers and purchase orders.
import { db, json, tenant } from '../src/core/db.ts'
import { askReturn, decideReturn, receiveReturn } from '../src/core/returns.ts'
import { savePurchase, saveSupplier, receivePurchase, setPurchase } from '../src/core/buying.ts'
import { storeById } from '../src/core/stores.ts'
import { giveCredit, makeGiftCard, refCode } from '../src/core/wallet.ts'

type Rnd = { rnd: () => number; pick: <T>(a: readonly T[]) => T; between: (a: number, b: number) => number }
const SAID: Record<string, [number, string][]> = {
  ethnic: [
    [5, 'Wore it to my cousin’s wedding in Tamluk. Three aunties asked where I got it.'], [5, 'The colour is exactly like the photo, maybe a little deeper in daylight. Very happy.'], [4, 'Lovely fabric. The blouse piece needs a good tailor, so keep a week for that.'], [5, 'Came the same evening and the rider waited while I tried it on. I kept the M.'],
    [4, 'Good stitching inside and out. I am 5 ft 4 and it needed no alteration.'], [3, 'Nice piece, but the delivery took five days instead of three.'], [5, 'Second time I ordered from here. The packing alone feels like a gift.'], [2, 'The fit is loose at the shoulders. They exchanged it without any fuss, so one star back for that.'], [5, 'Light enough for the whole day of puja. Washed it twice, no colour has come out.'], [4, ''], [5, ''], [5, 'Bought it for my mother. She called me just to say she likes it, which never happens.'], [4, 'The zari has a soft shine, not the plastic kind. Worth the price.']],
  electronics: [
    [5, 'Wearing it for a month now. It has lost maybe two seconds.'], [5, 'The dial looks better in real life than in the photos.'], [4, 'Strap is stiff for the first week, then it becomes yours.'], [4, 'Good weight, clean finishing. I wish the lume was a bit brighter.'], [5, 'Gifted it to my father when he retired. He has not taken it off.'], [3, 'Nice watch, but the box came with a dent.'], [5, ''], [4, 'The studio on Park Street adjusted the bracelet for free.']],
  home: [
    [5, 'No two mugs are the same and that is the whole point. Tea tastes better in them.'], [4, 'A little smaller than I thought. Read the measurements. Beautiful glaze.'], [5, 'Packed so well that I nearly could not open it. Nothing broken.'], [5, 'My plants look like they finally got a house of their own.'], [4, 'The cushion cover washes well. The zip is good quality.'], [3, 'Lovely colour but one of the four had a small chip. They sent another in two days.'], [5, ''], [5, 'Bought six as wedding gifts. I kept two.']],
}
const NAMES = ['Mousumi', 'Riya', 'Sk. Imran', 'Debasmita', 'Priyanka', 'Arnab', 'Tanushree', 'Farhana', 'Sourav', 'Ankita', 'Rahul', 'Shreya', 'Moumita', 'Joydeep', 'Nasrin', 'Kabita', 'Subham', 'Ishita']

export async function seedMore(storeId: number, kind: string, local: boolean, outlets: number[], r: Rnd) {
  const { pick, between } = r, said = SAID[kind]!, day = (n: number) => new Date(Date.now() - n * 864e5)
  // Money features, switched on so the demo shows them.
  await db`update stores set settings = settings || ${json({ rewards: { on: true, back: 300, review: 2500, give: 15000, get: 15000 }, reviews: { on: true, check: false, ask: 4 }, gifts: { on: true, amounts: [50000, 100000, 250000, 500000] }, exchange: true, cod: { strikes: 3 } })} where id = ${storeId}`
  // Sales leave a trail in the stock book, so "runs out in 9 days" has something to work with.
  await db`insert into stock_moves (store_id, variant_id, outlet_id, delta, reason, ref, actor, created_at) select i.store_id, i.variant_id, i.outlet_id, -(i.qty - i.returned), 'order', '#' || o.number, 'shopper', o.created_at from order_items i join orders o on o.store_id = i.store_id and o.id = i.order_id where i.store_id = ${storeId} and o.status not in ('cancelled', 'pending') and i.returned < i.qty and o.created_at > now() - interval '45 days'`

  // Reviews, only on orders that were delivered and kept.
  const bought = await db`select distinct on (i.order_id, i.product_id) i.order_id, i.product_id, o.customer_id, o.name, o.delivered_at from order_items i join orders o on o.store_id = i.store_id and o.id = i.order_id where i.store_id = ${storeId} and o.status = 'delivered' and o.delivered_at < now() - interval '3 days' and i.product_id is not null`
  // Nobody writes the same sentence twice under one product. When the sentences run out, people only leave stars.
  const used = new Set<string>(), words = (pid: number, from: number): [number, string] => { for (let k = 0; k < said.length; k++) { const x = said[(from + k) % said.length]!; if (!x[1]) return x; if (!used.has(`${pid}:${x[1]}`)) { used.add(`${pid}:${x[1]}`); return x } } return [5, ''] }
  const rows = bought.filter(() => r.rnd() < 0.3).map((b, n) => { const [stars, body] = words(b.product_id, n * 7 + between(0, 3)); return { store_id: storeId, product_id: b.product_id, order_id: b.order_id, customer_id: b.customer_id, name: (b.name as string).split(' ')[0]!, stars, body, status: 'shown', created_at: new Date(new Date(b.delivered_at).getTime() + Math.min(Date.now() - 36e5 - new Date(b.delivered_at).getTime(), 9 * 864e5) * (.15 + r.rnd() * .84)) } }).sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
  for (let i = 0; i < rows.length; i += 300) await db`insert into reviews ${db(rows.slice(i, i + 300) as any)}`
  await db`update reviews set reply = 'Thank you, that made our day.', replied_at = created_at + interval '5 hours' where store_id = ${storeId} and stars = 5 and length(body) > 60 and id % 5 = 0`
  await db`update reviews set reply = 'Sorry about that. Send us a message and we will put it right.', replied_at = created_at + interval '3 hours' where store_id = ${storeId} and stars < 3`
  await db`update reviews set status = 'waiting', body = 'Good, but I found the same on www.cheap-deals.example for less.' where store_id = ${storeId} and id = (select max(id) from reviews where store_id = ${storeId})`

  // Offers of each kind.
  const [c1, c2] = await db`select id, title from collections where store_id = ${storeId} and handle <> 'all' order by position limit 2`
  if (kind === 'ethnic') {
    const [kurta] = await db`select id from collections where store_id = ${storeId} and handle = 'kurtas'`, [dup] = await db`select id from collections where store_id = ${storeId} and handle = 'dupattas'`
    await db`insert into discounts (store_id, code, title, kind, automatic, rule, collections) values (${storeId}, 'KURTA3', 'Buy 2 kurtas, get 1 free', 'bxgy', true, ${json({ buy: 2, get: 1, off: 10000 })}, ${[kurta!.id]}::bigint[])`
    await db`insert into discounts (store_id, code, title, kind, value, automatic, collections, starts_at, ends_at) values (${storeId}, 'DUPATTA48', 'Dupatta days', 'percent', 1500, true, ${[dup!.id]}::bigint[], now() - interval '5 hours', now() + interval '43 hours')`
  } else await db`insert into discounts (store_id, code, title, kind, automatic, rule) values (${storeId}, 'MORE', ${kind === 'home' ? 'Fill the shelf' : 'Two are better'}, 'tiers', true, ${json({ steps: kind === 'home' ? [[3, 500], [6, 1000]] : [[2, 500]] })})`
  await db`update discounts set listed = true where store_id = ${storeId} and code in ('WELCOME100', 'BARAAT10')`
  void c1; void c2
  if (kind === 'ethnic') await db`insert into pages (store_id, handle, title, body) values (${storeId}, 'size-guide', 'Size guide', ${'Measure over a well-fitting kurta, laid flat.\n\n## Women\n\n- XS: bust 32, waist 26\n- S: bust 34, waist 28\n- M: bust 36, waist 30\n- L: bust 38, waist 32\n- XL: bust 40, waist 34\n\n## Men\n\n- S or 38: chest 38\n- M or 40: chest 40\n- L or 42: chest 42\n- XL or 44: chest 44\n\nBetween two sizes? Take the bigger one. Our tailor takes it in for free.'}) on conflict do nothing`

  const store = (await storeById(storeId))!, people = await db`select id, name, phone from customers where store_id = ${storeId} and orders_n > 1 order by spent desc limit 12`
  await tenant(storeId, async (q) => {
    for (const [i, p] of people.entries()) { await giveCredit(q, storeId, { customerId: p.id, amount: between(3, 60) * 1000, kind: i % 3 ? 'reward' : 'friend', note: i % 3 ? 'From earlier orders' : `${pick(NAMES)} ordered with your code` }); if (i < 6) await refCode(q, storeId, p.id) }
    await makeGiftCard(q, storeId, { amount: 100000, toName: 'Tuli', toEmail: 'tuli@example.com', fromName: 'Asha', message: 'Happy birthday! Pick something you love.', actor: 'Demo Owner' })
    await makeGiftCard(q, storeId, { amount: 250000, toName: 'Mr and Mrs Sen', toPhone: '9830012345', fromName: store.name, message: 'With our best wishes for the wedding.', actor: 'Demo Owner' })
  })
  await db`update gift_cards set sent_at = now() where store_id = ${storeId}`; await db`update jobs set done_at = now() where store_id = ${storeId} and kind in ('gift.send', 'credit.tell') and done_at is null`

  // Returns at every stage.
  const sold = await db`select o.id, o.mode, (select jsonb_agg(jsonb_build_object('id', i.id, 'p', i.product_id, 'v', i.variant_id) order by i.id) from order_items i where i.store_id = o.store_id and i.order_id = o.id) as items from orders o where o.store_id = ${storeId} and o.status = 'delivered' and o.delivered_at > now() - interval '6 days' and o.total > 100000 order by o.id desc limit 60`, back = local ? [...sold.filter((o) => o.mode !== 'local').slice(0, 2), ...sold.filter((o) => o.mode === 'local').slice(0, 3)] : sold.slice(0, 5)
  for (const [n, o] of back.entries()) {
    const it = (o.items as { id: number; p: number; v: number }[])[0]!, [swap] = await db`select v.id from variants v where v.store_id = ${storeId} and v.product_id = ${it.p} and v.id <> ${it.v} and exists (select 1 from inventory i where i.store_id = v.store_id and i.variant_id = v.id and i.qty > 0) limit 1`
    const x = await askReturn(store, { orderId: o.id, items: [{ i: it.id, q: 1, to: n % 2 === 0 ? swap?.id : null }], wants: n % 2 === 0 && swap ? 'exchange' : n === 3 ? 'credit' : 'refund', reason: ['Size does not fit', 'Looks different from the photo', 'Size does not fit', 'Changed my mind', 'Damaged or faulty'][n]!, note: ['One size bigger, please.', '', '', '', 'There is a pulled thread near the hem.'][n] }).catch(() => null)
    if (!x || n < 2) continue
    const [rider] = o.mode === 'local' ? await db`select id from riders where store_id = ${storeId} order by id limit 1` : []
    await decideReturn(storeId, x.id, { ok: true, how: rider ? 'pickup' : 'post', outletId: outlets[0]!, riderId: rider?.id ?? null, answer: n === 2 ? 'No problem. Keep the tags on, please.' : '' }, 'Demo Owner')
    if (n > 2) await receiveReturn(storeId, x.id, { got: {}, restock: n !== 4 }, 'Rina Packing')
  }

  // Suppliers and what is on its way from them.
  const sup = { ethnic: [['Shantipur Weavers Co-op', '9830045678'], ['Kutch Bandhani House', '9825012345'], ['Lucknow Chikan Works', '9839055512']], electronics: [['Bengaluru Movements', '9845033221'], ['Kanpur Leather Straps', '9839177665']], home: [['Bolpur Potters', '9830077881'], ['Jaipur Block Prints', '9829066554']] }[kind] as [string, string][]
  const vs = await db`select v.id, v.cost, v.price, coalesce((select sum(qty) from inventory i where i.store_id = v.store_id and i.variant_id = v.id), 0)::int as have from variants v where v.store_id = ${storeId} order by 4, v.id limit 24`
  await tenant(storeId, async (q) => {
    const made: { id: number }[] = []
    for (const [name, phone] of sup) made.push(await saveSupplier(q, storeId, { name, phone, note: 'Pays on delivery, 2% off for advance.' }, null))
    const po = async (s: number, from: number, note: string, due: number) => savePurchase(q, storeId, { supplierId: made[s % made.length]!.id, outletId: outlets[0]!, due: day(-due).toISOString().slice(0, 10), note, items: Array.from({ length: Math.min(5, vs.length) }, (_, i) => vs[(from + i) % vs.length]!).map((v) => ({ v: v.id, qty: between(3, 12), cost: v.cost ?? Math.round(v.price / 2) })) }, null, 'Demo Owner')
    const a = await po(0, 0, 'Before the wedding season, please.', 6); await setPurchase(q, storeId, a.id, 'ordered', 'Demo Owner')
    const b = await po(1, 6, '', 2); await setPurchase(q, storeId, b.id, 'ordered', 'Demo Owner'); await receivePurchase(q, storeId, b.id, { [vs[6 % vs.length]!.id]: 2, [vs[7 % vs.length]!.id]: 3 }, 'Rina Packing')
    await po(0, 12, 'Ask about the new colours.', 14)
  })
  // People waiting for something sold out.
  const [gone] = await db`select v.id from variants v where v.store_id = ${storeId} and coalesce((select sum(qty) from inventory i where i.store_id = v.store_id and i.variant_id = v.id), 0) <= 0 limit 1`
  if (gone) for (let i = 0; i < 4; i++) await db`insert into stock_alerts (store_id, variant_id, contact, created_at) values (${storeId}, ${gone.id}, ${`91983007${String(1000 + i * 13)}`}, ${day(i + 1)}) on conflict do nothing`
  await db`update jobs set done_at = now() where store_id = ${storeId} and kind in ('return.tell', 'stock.back', 'order.reward', 'review.ask') and done_at is null`
}
