import { db, read, type Q } from './db.ts'
import { moneyRound, plural } from './format.ts'

const SOURCES: [RegExp, string][] = [[/google\./, 'Google'], [/bing\.|duckduckgo|yahoo\./, 'Other search'], [/instagram/, 'Instagram'], [/facebook|fb\.com|fb\.me/, 'Facebook'], [/whatsapp|wa\.me/, 'WhatsApp'], [/youtu\.?be/, 'YouTube'], [/t\.co|twitter|x\.com/, 'X'], [/pinterest/, 'Pinterest'], [/chatgpt|openai|claude\.ai|perplexity|gemini|ai-app/, 'AI assistants']]
export function sourceOf(ref: string, utm: string, host: string) {
  if (utm) return (SOURCES.find(([r]) => r.test(utm.toLowerCase()))?.[1] ?? utm.slice(0, 40))
  try { const h = new URL(ref).hostname; return !h || h === host ? 'Direct' : (SOURCES.find(([r]) => r.test(h))?.[1] ?? h.replace(/^www\./, '')) } catch { return 'Direct' }
}

export type Hit = { kind: 'view' | 'product' | 'cart' | 'checkout' | 'search'; path: string; sid: string; first: boolean; source: string; device: 'phone' | 'computer'; productId?: number; term?: string; found?: number }
/** No cookies, no IP addresses, no profiles: just counters. */
export async function track(storeId: number, h: Hit) {
  const rows: [string, string, number][] = [[h.kind === 'product' ? 'view' : h.kind, h.kind === 'search' ? (h.term ?? '').toLowerCase().slice(0, 60) : '', h.kind === 'search' ? (h.found ?? 0) : 0]]
  if (h.kind === 'product' && h.productId) rows.push(['product', String(h.productId), 0])
  if (h.kind === 'view' || h.kind === 'product') rows.push(['path', h.path, 0])
  if (h.first) rows.push(['visitor', '', 0], ['source', h.source, 0], ['device', h.device, 0])
  await db.batch([
    ...rows.map(([k, key, v]) => db`select bump(${storeId}, ${k}, ${key}, 1, ${v})`),
    db`insert into live_visitors (store_id, sid, path) values (${storeId}, ${h.sid}, ${h.path}) on conflict (store_id, sid) do update set path = excluded.path, seen_at = now()`,
  ] as any)
}

export type Range = 1 | 7 | 30 | 90
/** web: orders placed on the website, without the counter and the phone. Only those can be compared with visits. */
export type Point = { day: string; sales: number; orders: number; web: number; visitors: number }
const DONE = ['pending', 'cancelled']

/** Every number on the dashboard, in one round trip. */
export async function dashboard(storeId: number, days: Range, tz = 'Asia/Kolkata') {
  const from = (q: Q, back: number) => q`((date_trunc('day', now() at time zone ${tz}) - ${back + ' days'}::interval) at time zone ${tz})`
  const day0 = (q: Q, back: number) => q`((now() at time zone ${tz})::date - ${back}::int)`
  const [series, prev, funnel, top, sources, open, low, live, terms, pay] = await read(storeId, (q) => [
    q<Point[]>`with d as (select generate_series(${day0(q, days - 1)}, ${day0(q, 0)}, '1 day')::date as day),
        o as (select (created_at at time zone ${tz})::date as day, sum(total - refunded)::bigint as sales, count(*)::int as n, count(*) filter (where mode <> 'counter' and staff is null)::int as web from orders
          where store_id = ${storeId} and created_at >= ${from(q, days - 1)} and status <> all(${DONE}) and mode <> 'digital' group by 1),
        v as (select day, sum(n)::int as n from stats where store_id = ${storeId} and kind = 'visitor' and day >= ${day0(q, days - 1)} group by 1)
      select d.day::text as day, coalesce(o.sales, 0)::bigint as sales, coalesce(o.n, 0) as orders, coalesce(o.web, 0) as web, coalesce(v.n, 0) as visitors from d left join o using (day) left join v using (day) order by d.day`,
    q<{ sales: number; orders: number; visitors: number }[]>`select coalesce(sum(total - refunded), 0)::bigint as sales, count(*)::int as orders,
        (select coalesce(sum(n), 0)::int from stats where store_id = ${storeId} and kind = 'visitor' and day >= ${day0(q, days * 2 - 1)} and day < ${day0(q, days - 1)}) as visitors
      from orders where store_id = ${storeId} and created_at >= ${from(q, days * 2 - 1)} and created_at < ${from(q, days - 1)} and status <> all(${DONE}) and mode <> 'digital'`,
    q<{ kind: string; n: number }[]>`select kind, sum(n)::int as n from stats where store_id = ${storeId} and kind in ('visitor', 'product', 'cart', 'checkout', 'order') and day >= ${day0(q, days - 1)} group by kind`,
    q<{ id: number; title: string; image: string | null; units: number; sales: number }[]>`select i.product_id as id, max(i.title) as title, max(i.image) as image, sum(i.qty - i.returned)::int as units, sum(i.total)::bigint as sales
      from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id where o.store_id = ${storeId} and o.created_at >= ${from(q, days - 1)} and o.status <> all(${DONE}) and i.product_id is not null group by i.product_id order by sales desc limit 8`,
    q<{ key: string; n: number }[]>`select key, sum(n)::int as n from stats where store_id = ${storeId} and kind = 'source' and day >= ${day0(q, days - 1)} group by key order by n desc limit 6`,
    q<{ status: string; n: number }[]>`select status, count(*)::int as n from orders where store_id = ${storeId} and status in ('new', 'confirmed', 'packed', 'shipped') group by status`,
    q<{ id: number; title: string; stock: number }[]>`select id, title, stock from products where store_id = ${storeId} and status = 'active' and low order by stock, id limit 6`,
    q<{ n: number }[]>`select count(*)::int as n from live_visitors where store_id = ${storeId} and seen_at > now() - interval '5 minutes'`,
    q<{ key: string; n: number; found: number }[]>`select key, sum(n)::int as n, (sum(value) / greatest(sum(n), 1))::int as found from stats where store_id = ${storeId} and kind = 'search' and day >= ${day0(q, days - 1)} and key <> '' group by key order by n desc limit 10`,
    q<{ key: string; n: number; sales: number }[]>`select payment_method as key, count(*)::int as n, sum(total - refunded)::bigint as sales from orders where store_id = ${storeId} and created_at >= ${from(q, days - 1)} and status <> all(${DONE}) and mode <> 'digital' group by 1 order by 3 desc`,
  ] as const)
  const sum = (k: 'sales' | 'orders' | 'visitors' | 'web') => series.reduce((a, p) => a + Number(p[k]), 0)
  const f = Object.fromEntries(funnel.map((r) => [r.kind, r.n]))
  const now = { sales: sum('sales'), orders: sum('orders'), visitors: sum('visitors') }
  return {
    series: [...series].map((p) => ({ ...p, sales: Number(p.sales) })), now, prev: prev[0]!, live: live[0]?.n ?? 0,
    funnel: { visitors: now.visitors, product: Math.min(f.product ?? 0, 1e9), cart: f.cart ?? 0, checkout: f.checkout ?? 0, orders: sum('web') },
    top: [...top], sources: [...sources], open: Object.fromEntries(open.map((r) => [r.status, r.n])) as Record<string, number>, low: [...low], terms: [...terms], pay: [...pay],
  }
}
export type Dash = Awaited<ReturnType<typeof dashboard>>

// ───────────── Profit ─────────────
export type Profit = { sales: number; tax: number; cost: number; unknown: number; discount: number; delivery: number; riders: number; partners: number; rewards: number; orders: number; units: number; back: number }
export type ProductProfit = { id: number; title: string; image: string | null; units: number; back: number; sales: number; tax: number; cost: number | null; discount: number }
/** What is left after GST, the goods, riders, partner shops and rewards. Rent, salaries and adverts are the shop's own sum. */
export async function profit(storeId: number, days: number, tz = 'Asia/Kolkata', limit = 200): Promise<{ total: Profit; products: ProductProfit[] }> {
  const kept = (q: Q, c: string) => q`round(i.${q(c)}::numeric * (i.qty - i.returned) / i.qty)`
  const [[t], [o], products] = await read(storeId, (q) => {
    const from = q`((date_trunc('day', now() at time zone ${tz}) - ${days - 1 + ' days'}::interval) at time zone ${tz})`, ok = q`o.store_id = ${storeId} and o.created_at >= ${from} and o.status not in ('pending', 'cancelled') and o.mode <> 'digital'`
    return [
      q`select coalesce(sum(${kept(q, 'total')}), 0)::bigint as sales, coalesce(sum(${kept(q, 'tax')}), 0)::bigint as tax, coalesce(sum(i.cost::bigint * (i.qty - i.returned)), 0)::bigint as cost, coalesce(sum(${kept(q, 'total')}) filter (where i.cost is null and not f.partner), 0)::bigint as unknown, coalesce(sum(i.discount), 0)::bigint as discount, coalesce(sum(i.qty - i.returned), 0)::int as units, coalesce(sum(i.returned), 0)::int as back,
          coalesce(sum(${kept(q, 'total')} * (10000 - f.commission_bps) / 10000) filter (where f.partner), 0)::bigint as partners, coalesce(sum(i.cost::bigint * (i.qty - i.returned)) filter (where f.partner), 0)::bigint as pcost
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id left join fulfilments f on f.store_id = i.store_id and f.id = i.fulfilment_id where ${ok}`,
      q`select count(*)::int as orders, coalesce(sum(case when o.status = 'returned' then 0 else o.shipping + o.cod_fee end), 0)::bigint as delivery, coalesce((select sum(f.rider_fee) from fulfilments f where f.store_id = ${storeId} and f.rider_id is not null and f.delivered_at >= ${from}), 0)::bigint + coalesce((select sum(r.rider_fee) from returns r where r.store_id = ${storeId} and r.rider_id is not null and r.picked_at >= ${from}), 0)::bigint as riders,
          coalesce((select sum(m.amount) from credit_moves m where m.store_id = ${storeId} and m.created_at >= ${from} and m.kind in ('reward', 'friend', 'review')), 0)::bigint as rewards from orders o where ${ok}`,
      q<ProductProfit[]>`select i.product_id as id, max(i.title) as title, max(i.image) as image, sum(i.qty - i.returned)::int as units, sum(i.returned)::int as back, sum(${kept(q, 'total')})::bigint as sales, sum(${kept(q, 'tax')})::bigint as tax, case when bool_and(i.cost is not null) then sum(i.cost::bigint * (i.qty - i.returned))::bigint end as cost, sum(i.discount)::bigint as discount
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id where ${ok} and i.product_id is not null group by i.product_id order by 6 desc limit ${limit}`,
    ] as const
  })
  const n = (x: unknown) => Number(x ?? 0)
  // A partner's goods are paid for through their share, so their cost must not be counted a second time.
  return { total: { sales: n(t!.sales), tax: n(t!.tax), cost: n(t!.cost) - n(t!.pcost), unknown: n(t!.unknown), discount: n(t!.discount), units: t!.units, back: t!.back, partners: n(t!.partners), orders: o!.orders, delivery: n(o!.delivery), riders: n(o!.riders), rewards: n(o!.rewards) }, products: products.map((p) => ({ ...p, sales: n(p.sales), tax: n(p.tax), cost: p.cost == null ? null : n(p.cost), discount: n(p.discount) })) }
}
export const leftOver = (t: Profit) => t.sales - t.tax + t.delivery - t.cost - t.partners - t.riders - t.rewards

/** Of the people who first ordered in a month, how many came back one, two, three… months later. */
export type Cohort = { month: string; size: number; back: number[] }
export async function cohorts(storeId: number, tz = 'Asia/Kolkata', months = 7): Promise<Cohort[]> {
  const [rows] = await read(storeId, (q) => [q`with o as (select customer_id, date_trunc('month', created_at at time zone ${tz}) as m from orders where store_id = ${storeId} and customer_id is not null and status not in ('pending', 'cancelled') and mode <> 'digital' group by 1, 2),
      f as (select customer_id, min(m) as first from o group by 1)
    select to_char(f.first, 'YYYY-MM') as month, (extract(year from age(o.m, f.first)) * 12 + extract(month from age(o.m, f.first)))::int as k, count(*)::int as n from f join o using (customer_id) where f.first >= date_trunc('month', now() at time zone ${tz}) - make_interval(months => ${months - 1}) group by 1, 2 order by 1, 2`])
  const by = new Map<string, Cohort>()
  for (const r of rows) { const c = by.get(r.month) ?? { month: r.month, size: 0, back: [] }; if (r.k === 0) c.size = r.n; else c.back[r.k - 1] = r.n; by.set(r.month, c) }
  return [...by.values()]
}

/** How many customers come back, how long they take, and how much more they are worth. */
export async function loyalty(storeId: number, tz = 'Asia/Kolkata') {
  const [months, [[t], spread]] = await Promise.all([cohorts(storeId, tz), read(storeId, (q) => [
    q<{ all: number; again: number; gap: number | null; once: number; more: number }[]>`select count(*)::int as all, count(*) filter (where orders_n > 1)::int as again, coalesce(avg(spent) filter (where orders_n = 1), 0)::float as once, coalesce(avg(spent) filter (where orders_n > 1), 0)::float as more,
      (select percentile_cont(0.5) within group (order by d)::int from (select extract(epoch from created_at - lag(created_at) over (partition by customer_id order by id)) / 86400 as d from orders where store_id = ${storeId} and customer_id is not null and status not in ('pending', 'cancelled') and mode <> 'digital' and created_at > now() - interval '1 year') x where d >= 1) as gap from customers where store_id = ${storeId} and orders_n > 0`,
    q<{ n: number; people: number }[]>`select least(orders_n, 6) as n, count(*)::int as people from customers where store_id = ${storeId} and orders_n > 0 group by 1 order by 1`,
  ] as const)])
  return { months, t: { ...t! }, spread: spread.map((x) => ({ ...x })) }
}

// ───────────── Yesterday in a few lines ─────────────
/** For the morning message. Null when there is nothing worth saying. */
export async function dayBrief(s: { id: number; name: string; timezone: string; settings: { lowStock: number } }): Promise<{ title: string; lines: string[] } | null> {
  const [[r], top] = await read(s.id, (q) => {
    const day = q`date_trunc('day', now() at time zone ${s.timezone})`, at = (n: number) => q`((${day} - ${n + ' days'}::interval) at time zone ${s.timezone})`, ok = q`store_id = ${s.id} and status not in ('pending', 'cancelled') and mode <> 'digital'`
    return [q`select (select coalesce(sum(total - refunded), 0)::bigint from orders where ${ok} and created_at >= ${at(1)} and created_at < ${at(0)}) as sales, (select count(*)::int from orders where ${ok} and created_at >= ${at(1)} and created_at < ${at(0)}) as orders, (select coalesce(sum(total - refunded), 0)::bigint from orders where ${ok} and created_at >= ${at(8)} and created_at < ${at(7)}) as before,
        (select count(*)::int from orders where store_id = ${s.id} and status = 'new') as fresh, (select count(*)::int from orders where store_id = ${s.id} and status in ('confirmed', 'packed')) as pack, (select count(*)::int from returns where store_id = ${s.id} and status in ('asked', 'received')) as back, (select count(*)::int from reviews where store_id = ${s.id} and status = 'waiting') as words, (select count(*)::int from products where store_id = ${s.id} and status = 'active' and low) as low`,
      q`select i.title, sum(i.qty)::int as n from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id where o.store_id = ${s.id} and o.status not in ('pending', 'cancelled') and o.mode <> 'digital' and o.created_at >= ${at(1)} and o.created_at < ${at(0)} group by i.product_id, i.title order by n desc limit 1`] as const
  })
  const x = r as any, sales = Number(x.sales), was = Number(x.before), d = was ? Math.round(((sales - was) / was) * 100) : null
  if (!x.orders && !x.fresh && !x.pack && !x.back && !x.words) return null
  const lines = [x.orders ? `${plural(x.orders, 'order')} yesterday, ${moneyRound(sales)}${d == null ? '' : d === 0 ? ', the same as a week before' : `, ${Math.abs(d)}% ${d > 0 ? 'more' : 'less'} than a week before`}.` : 'No orders yesterday.', top[0] ? `Best seller: ${top[0].title} (${top[0].n}).` : '', x.fresh || x.pack ? `Waiting for you: ${[x.fresh && `${plural(x.fresh, 'new order')}`, x.pack && `${x.pack} to pack and send`].filter(Boolean).join(', ')}.` : '', x.back ? `${plural(x.back, 'return')} to answer or settle.` : '', x.words ? `${plural(x.words, 'review')} to look at.` : '', x.low ? `${plural(x.low, 'product')} running low or sold out.` : ''].filter(Boolean)
  return { title: `${s.name} yesterday: ${moneyRound(sales)}`, lines }
}
