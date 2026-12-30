// The shop floor and marketing half of the demo: counter bills, cash drawers, riders' hours, campaigns, automatic messages and a blog.
import { db, json } from '../src/core/db.ts'
import { ownBarcode } from '../src/core/buying.ts'
import { counterSale } from '../src/core/orders.ts'
import { storeById } from '../src/core/stores.ts'
import { AUTOS, type AutoKind } from '../src/core/marketing.ts'

type Rnd = { pick: <T>(a: readonly T[]) => T; between: (a: number, b: number) => number }
const POSTS: Record<string, [string, string, string, string][]> = {
  ethnic: [
    ['how-to-pick-a-banarasi', 'How to tell a real Banarasi from a print', 'Three things to look at before you spend: the back of the weave, the weight, and the pallu.', 'A Banarasi is woven, not printed, and you can see it in two minutes.\n\n## Turn it over\n\nOn the back you should see the loose threads of the gold work. A print looks flat, and the same on both sides or blank.\n\n## Hold the pallu\n\nWoven gold has weight. Let the pallu hang from your hand: it falls straight down and swings slowly.\n\n## Rub the border\n\nReal zari stays cool and does not crackle. Plastic thread warms up quickly.\n\n- Ask for the weaver’s name or the co-op\n- Keep the bill, it helps when you want to alter it later\n- Store it folded in cotton, never in plastic\n\nWhen you are ready, look at [our sarees](/c/all). Every one says who wove it.'],
    ['what-to-wear-to-a-haldi', 'What to wear to a haldi, and what to keep away', 'Yellow gets everywhere. Here is how to look good and still save the outfit.', 'Haldi stains, so plan for it instead of fearing it.\n\n## Wear cotton\n\nIt washes. Silk does not forgive.\n\n## Choose marigold, not white\n\nA yellow or orange kurta hides the splashes, and the photos glow.\n\n## Leave these at home\n\n- Your grandmother’s saree\n- Suede shoes\n- Anything you borrowed\n\nWash the same evening, in cold water, without soap first.'],
  ],
  electronics: [['looking-after-an-automatic', 'Looking after an automatic watch', 'It runs on your movement. Four habits keep it honest for decades.', 'An automatic winds itself when you wear it.\n\n## Wear it, or wind it\n\nLeft in a drawer it stops after about 40 hours. Thirty slow turns of the crown wake it up.\n\n## Set the date in the morning\n\nBetween nine at night and three in the morning the date wheel is moving. Leave it alone then.\n\n## Keep it away from speakers\n\nMagnets make it run fast.']],
  home: [['first-week-with-a-clay-pot', 'The first week with a new clay pot', 'Soak it, warm it slowly, and cook rice in it first.', 'A clay pot is thirsty when it is new.\n\n## Soak it overnight\n\nIt stops bubbling when it has had enough.\n\n## Start with rice\n\nThe starch closes the smallest pores.\n\n## Warm it slowly\n\nLow flame for five minutes, then higher. A cold pot on a high flame cracks.\n\nNever use soap. Hot water and a coconut scrub are enough.']],
}
export async function seedFloor(storeId: number, kind: string, r: Rnd) {
  const store = (await storeById(storeId))!, { pick, between } = r, ago = (d: number, h = 0) => new Date(Date.now() - d * 864e5 - h * 36e5), shops = await db`select id, name, kind from outlets where store_id = ${storeId} order by position, id`, main = shops.find((o) => o.kind === 'own')!
  await db`update outlets set rights = case when kind = 'own' then '{bill,stock,returns,money,add,live}' else '{bill,stock,returns,add}' end::text[], upi = case when kind = 'partner' then 'meena.crafts@okaxis' end where store_id = ${storeId}`
  // A barcode on every size and colour, so the scanner has something to read.
  for (const v of await db`select id from variants where store_id = ${storeId}`) await db`update variants set barcode = ${ownBarcode(v.id)} where store_id = ${storeId} and id = ${v.id}`
  // Two weeks of bills at the main counter. Made with the real code, then dated back.
  const vs = await db`select v.id, v.price from variants v join products p on p.store_id = v.store_id and p.id = v.product_id where v.store_id = ${storeId} and p.outlet_id is null and p.status = 'active' order by v.price, v.id limit 30`, people = await db`select name, phone from customers where store_id = ${storeId} order by id limit 30`, staff = ['Asha', 'Rina', 'Bapi']
  for (let d = 13; d >= 0; d--) for (let k = 0, n = d === 0 ? 2 : between(2, 5); k < n; k++) {
    const c = between(0, 2) ? pick(people) : null, at = ago(d, d === 0 ? k + 1 : between(-3, 4)), how = pick(['cash', 'cash', 'upi', 'upi', 'card'] as const)
    const { order } = await counterSale(store, { outletId: main.id, items: [{ v: pick(vs)!.id, q: 1 }, ...(between(0, 3) ? [] : [{ v: pick(vs)!.id, q: between(1, 2) }])], name: c?.name, phone: c?.phone ?? null, paidBy: how, staff: pick(staff) })
    await db`update orders set created_at = ${at}, paid_at = ${at}, delivered_at = ${at} where id = ${order.id}`; await db`update fulfilments set created_at = ${at}, delivered_at = ${at} where order_id = ${order.id}`; await db`update payments set created_at = ${at} where order_id = ${order.id}`; await db`update order_events set created_at = ${at} where order_id = ${order.id}`
  }
  await db`delete from stats where store_id = ${storeId} and kind = 'order' and key = 'counter'`; await db`insert into stats (store_id, day, kind, key, shard, n, value) select store_id, (created_at at time zone 'Asia/Kolkata')::date, 'order', 'counter', 0, count(*), sum(total) from orders where store_id = ${storeId} and mode = 'counter' group by 1, 2`
  const cash = await db`select (o.created_at at time zone 'Asia/Kolkata')::date::text as day, sum(p.amount)::int as n from orders o join payments p on p.store_id = o.store_id and p.order_id = o.id and p.gateway = 'cash' where o.store_id = ${storeId} and o.mode = 'counter' group by 1`
  for (let d = 6; d > 0; d--) { const day = new Date(ago(d).getTime() + 198e5).toISOString().slice(0, 10), sold = (cash.find((c) => c.day === day)?.n as number) ?? 0, off = d === 3 ? -20000 : 0; await db`insert into tills ${db({ store_id: storeId, outlet_id: main.id, float: 200000, opened_by: main.name, opened_at: new Date(`${day}T10:05:00+05:30`), expected: 200000 + sold, counted: 200000 + sold + off, note: off ? 'Tea and biscuits for the team, no bill' : '', closed_by: 'Asha', closed_at: new Date(`${day}T21:10:00+05:30`) })}` }
  await db`insert into tills ${db({ store_id: storeId, outlet_id: main.id, float: 200000, opened_by: 'Asha', opened_at: ago(0, 5) })} on conflict do nothing`

  // Riders' shifts for two weeks.
  const riders = await db`select id, online from riders where store_id = ${storeId} order by id`, shifts: any[] = []
  for (const [i, x] of riders.entries()) for (let d = 13; d >= 0; d--) { if ((d + i) % 7 === 3) continue; const day = new Date(ago(d).getTime() + 198e5).toISOString().slice(0, 10), from = new Date(`${day}T${String(10 + (i % 2)).padStart(2, '0')}:${String(between(0, 50)).padStart(2, '0')}:00+05:30`), to = new Date(from.getTime() + between(5, 9) * 36e5); if (d === 0) { if (x.online) shifts.push({ store_id: storeId, rider_id: x.id, started_at: ago(0, 3), ended_at: null }) } else shifts.push({ store_id: storeId, rider_id: x.id, started_at: from, ended_at: to }) }
  if (shifts.length) await db`insert into rider_shifts ${db(shifts)}`

  // Marketing: people who said yes, a campaign that brought orders, one that is planned, and messages that send themselves.
  await db`update customers set news_ok = true, news_at = created_at where store_id = ${storeId} and (id % 5 < 2 or orders_n > 3 and id % 3 <> 0)`
  if (kind === 'ethnic') {
    const [sarees] = await db`select id from collections where store_id = ${storeId} and handle = 'sarees'`
    await db`insert into customer_groups ${db({ store_id: storeId, name: 'Saree lovers who spent over ₹5,000', rules: json([{ field: 'spent', op: 'gte', value: '5000' }, ...(sarees ? [{ field: 'bought', op: 'is', value: String(sarees.id) }] : [])]) })}`
    const [c] = await db`insert into campaigns ${db({ store_id: storeId, name: 'Wedding season opens', channel: 'whatsapp', audience: 'regulars', body: 'Hi {name}, the new wedding sarees and sherwanis are in at {store}. Come and see them first.', link: '/c/all', button: 'See them', code: 'BARAAT10', status: 'sent', send_at: ago(9), started_at: ago(9), done_at: ago(9, -0.2), people: 0, clicks: 0, actor: 'Demo Owner', created_at: ago(10) })} returning id`
    await db`insert into campaign_sends (store_id, campaign_id, customer_id, status, sent_at, clicked_at) select store_id, ${c!.id}, id, 'sent', ${ago(9)}, case when id % 4 = 0 then ${ago(9, -2)}::timestamptz end from customers where store_id = ${storeId} and news_ok and phone is not null and orders_n > 2`
    await db`update campaigns c set people = (select count(*)::int from campaign_sends where store_id = c.store_id and campaign_id = c.id), sent = (select count(*)::int from campaign_sends where store_id = c.store_id and campaign_id = c.id and status = 'sent'), clicks = (select count(*)::int from campaign_sends where store_id = c.store_id and campaign_id = c.id and clicked_at is not null) where store_id = ${storeId} and id = ${c!.id}`
    await db`update orders set campaign_id = ${c!.id} where store_id = ${storeId} and id in (select o.id from orders o join campaign_sends s on s.store_id = o.store_id and s.customer_id = o.customer_id and s.clicked_at is not null where o.store_id = ${storeId} and o.mode <> 'counter' and o.created_at between ${ago(9)} and ${ago(3)} limit 9)`
    await db`insert into campaigns ${db({ store_id: storeId, name: 'Last pieces before the new year', channel: 'email', audience: 'everyone', subject: 'Eleven sarees, one of each', body: 'Hi {name},\n\nthese are the last single pieces of the season. When they are gone, they are gone.\n\nAsha from {store}', link: '/c/all?sort=price', button: 'Have a look', status: 'scheduled', send_at: new Date(Date.now() + 2 * 864e5), actor: 'Demo Owner' })}`
  }
  const autos: [AutoKind, boolean, number][] = [['welcome', true, 0], ['second', true, 21], ['winback', true, 75], ['birthday', false, 0]]
  await db`insert into automations ${db(autos.map(([k, enabled, days]) => ({ store_id: storeId, kind: k, enabled, days, subject: AUTOS[k].subject, body: AUTOS[k].body })))} on conflict do nothing`
  await db`insert into automation_runs (store_id, kind, customer_id, key, created_at) select store_id, 'welcome', id, 'once', created_at from customers where store_id = ${storeId} and news_ok and id % 3 = 0 on conflict do nothing`

  const pics = (await db`select images -> 0 ->> 'src' as src from products where store_id = ${storeId} and status = 'active' order by sold desc, id limit 6`).map((p) => p.src as string)
  for (const [i, [handle, title, excerpt, body]] of (POSTS[kind] ?? []).entries()) await db`insert into pages ${db({ store_id: storeId, handle, title, body, kind: 'post', excerpt, author: 'Asha', image: pics[i * 2] ?? pics[0] ?? null, published: true, published_at: ago(6 + i * 13) })} on conflict do nothing`
  await db`update jobs set done_at = now() where store_id = ${storeId} and done_at is null and kind in ('notify', 'return.tell', 'order.reward', 'review.ask', 'notice.push', 'automation.one')`
}
