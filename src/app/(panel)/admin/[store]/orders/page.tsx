import Link from 'next/link'
import { read } from '#core/db.ts'
import { ago, dateTime, money, plural } from '#core/format.ts'
import { ORDER_STATUS } from '#core/types.ts'
import { bulkOrders } from '#admin/actions/orders.ts'
import { cursor, qs } from '#admin/cursor.ts'
import { RISKY } from '#core/orders.ts'
import { METHOD, MODE, orderList, TABS, type OrderQuery } from '#admin/orders.ts'
import { ActionForm, Submit } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None, Paid, Segs } from '#ui/kit.tsx'
import { need } from '#web/session.ts'

export const metadata = { title: 'Orders' }
type P = { params: Promise<{ store: string }>; searchParams: Promise<OrderQuery> }
export default async function Orders({ params, searchParams }: P) {
  const s = await need((await params).store, 'orders'), sp = await searchParams, id = s.store.id, base = `/admin/${s.store.slug}/orders`, tab = sp.tab ?? 'all'
  const [rows, counts] = await read(id, (q) => [orderList(q, id, sp, 51), q<{ status: string; n: number }[]>`select status, count(*)::int as n from orders where store_id = ${id} and status in ('new', 'confirmed', 'packed', 'shipped') group by status`] as const)
  const n = Object.fromEntries(counts.map((c) => [c.status, c.n])), more = rows.length > 50, list = rows.slice(0, 50), last = list.at(-1)
  const num: Record<string, number | undefined> = { new: n.new, pack: (n.confirmed ?? 0) + (n.packed ?? 0), way: n.shipped }
  return <div className="main"><Head title="Orders"><a className="b" href={qs(`${base}/export`, sp, { before: undefined })}><Icon n="download" size={18} />Export</a><Link className="b pri" href={`${base}/new`}><Icon n="plus" size={18} />New order</Link></Head>
    <section className="panel"><Segs at={tab} items={TABS.map(([k, l]) => [k, l, k === 'all' ? base : `${base}?tab=${k}`, num[k]])} />
      <form className="finder" action={base}>{tab !== 'all' && <input type="hidden" name="tab" value={tab} />}<label className="q"><Icon n="search" size={18} /><input className="in" name="q" defaultValue={sp.q} placeholder="Order number, name or phone" aria-label="Find orders" /></label><button className="b">Find</button><details className="dates" open={!!(sp.from || sp.to)}><summary className="b bare">Dates</summary><label className="rowx nowr small">From <input className="in" type="date" name="from" defaultValue={sp.from} /></label><label className="rowx nowr small">To <input className="in" type="date" name="to" defaultValue={sp.to} /></label></details></form>
      {list.length ? <ActionForm action={bulkOrders.bind(null, s.store.slug)}><div className="tw"><table className="tbl"><thead><tr><th><span className="sr">Pick</span></th><th>Order</th><th>Customer</th><th className="xs">Placed</th><th>Status</th><th className="xs">Payment</th><th className="num">Total</th></tr></thead><tbody>{list.map((o) => <tr key={o.id}>
        <td><label><input type="checkbox" name="order" value={o.id} aria-label={`Order ${o.number}`} /></label></td><td><Link className="go" href={`${base}/${o.number}`}>#{o.number}</Link><div className="mute small">{plural(o.items, 'item')}</div></td><td>{o.name}<div className="mute small">{o.city}</div></td><td className="xs" title={dateTime(o.created_at, s.store.timezone)}>{ago(o.created_at)}</td>
        <td><Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].label}</Badge>{o.risk >= RISKY && ['new', 'confirmed', 'packed'].includes(o.status) ? <div className="warn small strong">Check first</div> : o.mode !== 'courier' && <div className="mute small">{MODE[o.mode]}</div>}</td><td className="xs"><Paid o={o} /><div className="mute small">{METHOD[o.payment_method]}</div></td><td className="num strong">{money(o.total - o.refunded)}</td></tr>)}</tbody></table></div>
        <div className="pager"><span className="rowx"><span className="mute small xs">With ticked orders:</span><Submit className="b sm" name="to" value="accepted">Accept</Submit><Submit className="b sm" name="to" value="packed">Mark packed</Submit></span><span className="rowx">{sp.before && <Link className="b sm" href={qs(base, sp, { before: undefined })}>Newest</Link>}{more && <Link className="b sm" href={qs(base, sp, { before: cursor(last!) })}>Older</Link>}</span></div></ActionForm>
        : <None icon="bag" title={sp.q || sp.from ? 'No orders match' : tab === 'all' ? 'No orders yet' : 'Nothing here right now'}>{sp.q || sp.from ? 'Try a different name, number or date.' : tab === 'all' ? 'When someone orders, it appears here straight away and you get an alert.' : 'You are all caught up.'}</None>}
    </section></div>
}
