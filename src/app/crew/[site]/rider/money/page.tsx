import { redirect } from 'next/navigation'
import { tenant } from '#core/db.ts'
import { count, date, dateTime, money, moneyRound, plural } from '#core/format.ts'
import { payouts, riderDues } from '#core/payouts.ts'
import { riderDays } from '#core/trip.ts'
import { Crew, riderTabs } from '#crew/frame.tsx'
import { rider } from '#crew/session.ts'
import { Trend } from '#ui/client.tsx'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Money' }
type Row = { key: string; number: number; status: string; fee: number; cash: number | null; at: Date }
const hours = (m: number) => Math.round(m / 6) / 10
export default async function RiderMoney({ params }: { params: Promise<{ site: string }> }) {
  const { slug, base } = parseSite((await params).site), s = await rider(slug)
  if (!s) redirect(`${base}/rider`)
  const id = s.store.id, who = s.me.id
  const { d, open, paid, days } = await tenant(id, async (q) => ({ d: (await riderDues(q, id, who))[0], paid: await payouts(q, id, 'rider', who, 12), days: await riderDays(q, id, who, 14, s.store.timezone),
    open: await q<Row[]>`select * from (select 'd' || f.id as key, o.number, f.status, f.rider_fee as fee, f.cash, coalesce(f.delivered_at, f.updated_at) as at from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id where f.store_id = ${id} and f.rider_id = ${who} and f.rider_payout_id is null and f.status in ('delivered', 'returned')
      union all select 'r' || r.id, o.number, 'collected', r.rider_fee, null, r.picked_at from returns r join orders o on o.store_id = r.store_id and o.id = r.order_id where r.store_id = ${id} and r.rider_id = ${who} and r.rider_payout_id is null and r.picked_at is not null) x order by at desc limit 60` }))
  const net = (d?.earned ?? 0) - (d?.cash ?? 0), sum = (k: 'earned' | 'trips' | 'minutes') => days.reduce((a, x) => a + x[k], 0), today = days.at(-1)!
  return <Crew title="Money" sub={s.me.name} tabs={riderTabs(base)} at={`${base}/rider/money`}><section className="job"><p className="due cash">Cash you hold<b>{money(d?.cash ?? 0)}</b></p><p className="due">You earned<b>{money(d?.earned ?? 0)}</b></p><p className="strong">{!d ? 'All settled.' : net >= 0 ? `The store owes you ${money(net)}.` : `Give the store ${money(-net)}. Your ${money(d.earned)} is already taken off.`}</p></section>
    <section className="job"><p className="due">Today<b>{money(today.earned)}</b></p><p className="mute">{plural(today.trips, 'trip')}{today.minutes > 0 && `, ${count(hours(today.minutes))} hours on duty`}.</p></section>
    <section className="panel"><Trend days={days.map((x) => x.day)} series={[{ key: 'earned', label: 'Earned, 14 days', money: true, total: moneyRound(sum('earned')), delta: null, values: days.map((x) => x.earned) }, { key: 'trips', label: 'Trips', total: count(sum('trips')), delta: null, values: days.map((x) => x.trips) }, { key: 'hours', label: 'Hours on duty', total: count(hours(sum('minutes'))), delta: null, values: days.map((x) => hours(x.minutes)) }]} /></section>
    {open.length > 0 && <section className="job"><h2>Since you last settled</h2><ul>{open.map((x) => <li key={x.key} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span>#{x.number}{x.status === 'returned' ? ', came back' : x.status === 'collected' ? ', return collected' : ''}<br /><span className="mute small">{dateTime(x.at)}</span></span><span className="right"><b className="strong">+{money(x.fee)}</b>{!!x.cash && <><br /><span className="mute small">{money(x.cash)} cash</span></>}</span></li>)}</ul></section>}
    {paid.length > 0 && <section className="job"><h2>Settled before</h2><ul>{paid.map((p) => <li key={p.id} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span>{date(p.created_at)}<br /><span className="mute small">{plural(p.parcels, 'trip')}, earned {money(p.earned)}</span></span><b className="strong">{p.amount >= 0 ? `Got ${money(p.amount)}` : `Gave ${money(-p.amount)}`}</b></li>)}</ul></section>}</Crew>
}
