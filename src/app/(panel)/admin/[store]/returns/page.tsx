import Link from 'next/link'
import { tenant } from '#core/db.ts'
import { ago, dateTime, money, plural } from '#core/format.ts'
import { RETURN_STATUS, returnList, type ReturnStatus } from '#core/returns.ts'
import { Badge, Head, None, Segs } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Returns' }
const TABS: [string, string, ReturnStatus[]][] = [['ask', 'To answer', ['asked']], ['way', 'Coming back', ['approved', 'picked']], ['settle', 'To settle', ['received']], ['done', 'Done', ['closed', 'refused', 'withdrawn']]]
const WANTS = { refund: 'Money back', credit: 'Store credit', exchange: 'Exchange' } as const
export default async function Returns({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ tab?: string; before?: string }> }) {
  const s = await need((await params).store, 'orders'), sp = await searchParams, id = s.store.id, base = `/admin/${s.store.slug}/returns`
  const { counts, rows, tab, stats } = await tenant(id, async (q) => {
    const c = Object.fromEntries((await q`select status, count(*)::int as n from returns where store_id = ${id} and status in ('asked', 'approved', 'picked', 'received') group by status`).map((r) => [r.status, r.n as number])), tab = TABS.find(([k]) => k === sp.tab) ?? TABS.find(([, , st]) => st.some((x) => c[x])) ?? TABS[0]!
    const [stats] = await q<{ n: number; orders: number; why: string | null }[]>`select (select count(*)::int from returns where store_id = ${id} and created_at > now() - interval '90 days') as n, (select count(*)::int from orders where store_id = ${id} and delivered_at > now() - interval '90 days') as orders, (select reason from returns where store_id = ${id} and created_at > now() - interval '90 days' group by reason order by count(*) desc limit 1) as why`
    return { counts: c, tab, stats: stats!, rows: [...(await returnList(q, id, { status: tab[2], before: Number(sp.before) || undefined, limit: 41 }))] }
  })
  const list = rows.slice(0, 40)
  return <div className="main"><Head title="Returns and exchanges" sub={stats.n ? `${plural(stats.n, 'return')} in 90 days, ${stats.orders ? `${((stats.n / stats.orders) * 100).toFixed(1)}% of deliveries` : ''}. Most often: ${(stats.why ?? '').toLowerCase()}.` : 'Customers ask from their order page, and you answer here'} />
    <section className="panel"><Segs at={tab[0]} items={TABS.map(([k, l, st]) => [k, l, `${base}?tab=${k}`, k === 'done' ? 0 : st.reduce((a, x) => a + (counts[x] ?? 0), 0)])} />
      {list.length ? <><div className="tw"><table className="tbl"><thead><tr><th>Order</th><th>Customer</th><th>Wants</th><th className="xs">Why</th><th>Status</th><th className="num">Worth</th></tr></thead><tbody>{list.map((r) => <tr key={r.id}><td><Link className="go" href={`${base}/${r.id}`}>#{r.number}</Link><div className="mute small" title={dateTime(r.created_at)}>{ago(r.created_at)}</div></td><td>{r.name}<div className="mute small">{plural(r.pieces, 'piece')}</div></td><td>{WANTS[r.wants]}</td><td className="xs">{r.reason}{r.images.length > 0 && <div className="mute small">{plural(r.images.length, 'photo')}</div>}</td><td><Badge tone={RETURN_STATUS[r.status].tone}>{RETURN_STATUS[r.status].label}</Badge>{r.rider && r.status !== 'closed' && <div className="mute small">{r.rider}</div>}</td><td className="num strong">{money(r.settled ?? r.amount)}</td></tr>)}</tbody></table></div>{rows.length > 40 && <div className="pager"><span /><Link className="b sm" href={`${base}?tab=${tab[0]}&before=${list.at(-1)!.id}`}>Older</Link></div>}</>
        : <None icon="return" title="Nothing here right now">{tab[0] === 'ask' ? 'When a customer wants to send something back, it shows up here and you get a message.' : 'You are all caught up.'}</None>}</section></div>
}
