import { redirect } from 'next/navigation'
import { tenant } from '#core/db.ts'
import { shopDays, tillList, tillNow } from '#core/desk.ts'
import { count, date, money, moneyRound, plural } from '#core/format.ts'
import { partnerDues, payouts } from '#core/payouts.ts'
import { Drawer, DrawerLog } from '#admin/drawer.tsx'
import { crewDrawer } from '#crew/desk.ts'
import { Crew, sellerTabs } from '#crew/frame.tsx'
import { seller } from '#crew/session.ts'
import { Trend } from '#ui/client.tsx'
import { Bars, Delta, Segs, Thumb } from '#ui/kit.tsx'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Money' }
const PAID: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Store credit' }
export default async function Money({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ days?: string }> }) {
  const { slug, base } = parseSite((await params).site), s = await seller(slug), n = (await searchParams).days === '30' ? 30 : 7
  if (!s) redirect(`${base}/seller`)
  const id = s.store.id, me = s.me, partner = me.kind === 'partner', bills = me.rights.includes('bill')
  const { d, due, paid, now, tills } = await tenant(id, async (q) => ({ d: await shopDays(q, id, me.id, n, s.store.timezone), due: partner ? (await partnerDues(q, id, me.id))[0] : undefined, paid: partner ? await payouts(q, id, 'partner', me.id, 12) : [], now: bills ? await tillNow(q, id, me.id) : null, tills: bills ? await tillList(q, id, me.id, 8) : [] }))
  const sum = (k: 'counter' | 'online' | 'n') => d.days.reduce((a, x) => a + x[k], 0), today = d.days.at(-1)!, before = d.days.at(-2), net = due ? due.earned - due.cash : 0
  return <Crew title={partner ? 'Money' : 'Today'} sub={me.name} tabs={sellerTabs(base, me)} at={`${base}/seller/money`}>
    {partner && <section className="job">{!due ? <p className="due">All settled<b>{money(0)}</b></p> : <><p className={net >= 0 ? 'due cash' : 'due'}>{net >= 0 ? 'The store owes you' : 'You owe the store'}<b>{moneyRound(Math.abs(net))}</b></p><p className="mute">{moneyRound(due.earned)} earned from {plural(due.parcels, 'order')}, after {me.commission_bps / 100}% commission{due.cash > 0 && `, minus ${moneyRound(due.cash)} you took at your own counter`}.</p></>}</section>}
    <section className="job"><p className="due">Sold today<b>{moneyRound(today.counter + today.online)}</b></p><p className="mute">{plural(today.n, 'order')}. <Delta now={today.counter + today.online} prev={before ? before.counter + before.online : 0} days={1} /></p></section>
    {bills && <section className="job"><h2>Cash drawer</h2><Drawer now={now} act={crewDrawer.bind(null, slug)} />{tills.some((t) => t.closed_at) && <details className="tab" style={{ marginInline: '-1rem', marginBottom: '-1rem' }}><summary>Earlier days</summary><div style={{ padding: '0 1rem .6rem' }}><DrawerLog rows={tills} /></div></details>}</section>}
    <section className="panel"><Segs at={String(n)} items={[['7', '7 days', `${base}/seller/money`], ['30', '30 days', `${base}/seller/money?days=30`]]} /><Trend days={d.days.map((x) => x.day)} series={[{ key: 'all', label: 'Sold', money: true, total: moneyRound(sum('counter') + sum('online')), delta: <small>{plural(sum('n'), 'order')}</small>, values: d.days.map((x) => x.counter + x.online) }, { key: 'counter', label: 'At the counter', money: true, total: moneyRound(sum('counter')), delta: null, values: d.days.map((x) => x.counter) }, { key: 'online', label: 'From the website', money: true, total: moneyRound(sum('online')), delta: null, values: d.days.map((x) => x.online) }]} /></section>
    {d.paid.length > 0 && <section className="job"><h2>How people paid here</h2><Bars rows={d.paid.map((p) => ({ label: PAID[p.how] ?? p.how, n: p.amount }))} format={moneyRound} empty="" /></section>}
    {d.top.length > 0 && <section className="job"><h2>Selling best</h2><ul>{d.top.map((x) => <li key={x.title} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Thumb src={x.image} /><span>{x.title}<br /><span className="mute small">{plural(x.n, 'piece')}</span></span><b className="strong">{moneyRound(x.sales)}</b></li>)}</ul></section>}
    {d.staff.length > 1 && <section className="job"><h2>Who billed</h2><Bars rows={d.staff.map((p) => ({ label: p.name, n: p.sales, note: `in ${count(p.n)}` }))} format={moneyRound} empty="" /></section>}
    {partner && paid.length > 0 && <section className="job"><h2>Settled with the store</h2><ul>{paid.map((p) => <li key={p.id} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span>{date(p.created_at)}<br /><span className="mute small">{plural(p.parcels, 'order')}{p.note && `, ${p.note}`}</span></span><b className="strong">{p.amount >= 0 ? `Got ${moneyRound(p.amount)}` : `Gave ${moneyRound(-p.amount)}`}</b></li>)}</ul></section>}</Crew>
}
