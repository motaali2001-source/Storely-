import Link from 'next/link'
import { read, tenant } from '#core/db.ts'
import { hasWords } from '#core/find.ts'
import { rulesOf, where } from '#core/marketing.ts'
import { ago, count, money, phonePretty, plural } from '#core/format.ts'
import { cursor, fromCursor, qs } from '#admin/cursor.ts'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None, Segs } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Customers' }
type SP = { q?: string; tab?: string; before?: string; group?: string }
type Row = { id: number; name: string | null; phone: string | null; email: string | null; orders_n: number; spent: number; last_order_at: Date | null; tags: string[]; city: string | null; cur: string; created_at: Date }
export default async function Customers({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<SP> }) {
  const s = await need((await params).store, 'customers'), sp = await searchParams, id = s.store.id, base = `/admin/${s.store.slug}/customers`, tab = sp.tab ?? 'new', find = sp.q?.trim()
  // "Biggest spenders" pages by amount, the others by date.
  const c = fromCursor(sp.before), top = tab === 'top', [sv, sid] = top ? (sp.before ?? '').split('_').map(Number) : []
  const group = sp.group ? await tenant(id, (q) => rulesOf(q, id, sp.group!)) : null
  const [rows, [n]] = await read(id, (q) => [q<Row[]>`select id, name, phone, email, orders_n, spent, last_order_at, tags, addresses -> 0 ->> 'city' as city, created_at, created_at::text as cur from my_customers c where store_id = ${id} ${tab === 'back' ? q`and orders_n > 1` : q``} ${group ? q`and ${where(q, id, group.rules)}` : q``}
      ${find ? hasWords(q, 'find', find) : q``} ${top ? (sid ? q`and (spent, id) < (${sv!}, ${sid})` : q``) : c ? q`and (created_at, id) < (${c.at}::timestamptz, ${c.id})` : q``} order by ${top ? q`spent desc` : q`created_at desc`}, id desc limit 51`,
    q<{ all: number; back: number }[]>`select (select count(*)::int from customers where store_id = ${id}) as all, (select count(*)::int from customers where store_id = ${id} and orders_n > 1) as back`])
  const list = rows.slice(0, 50), last = list.at(-1)
  return <div className="main"><Head title="Customers" sub={n!.all ? `${plural(n!.all, 'person', 'people')}, ${Math.round((n!.back / n!.all) * 100)}% have ordered more than once` : undefined}><Link className="b" href={`${base}/groups`}><Icon n="people" size={18} />Groups</Link>{n!.all > 0 && <a className="b" href={`${base}/export`}><Icon n="download" size={18} />Export</a>}</Head>
    {group && <p className="note" style={{ marginBottom: '1rem' }}>Showing the group <b>{group.name}</b>. <Link href={base}>Show everyone</Link></p>}
    <section className="panel"><Segs at={tab} items={[['new', 'Newest', base], ['top', 'Biggest spenders', `${base}?tab=top`], ['back', 'Came back', `${base}?tab=back`, n!.back]]} /><form className="finder" action={base}>{tab !== 'new' && <input type="hidden" name="tab" value={tab} />}<label className="q"><Icon n="search" size={18} /><input className="in" name="q" defaultValue={sp.q} placeholder="Name, phone or email" aria-label="Find customers" /></label><button className="b">Find</button></form>
      {list.length ? <><div className="tw"><table className="tbl"><thead><tr><th>Name</th><th className="xs">Phone</th><th className="num">Orders</th><th className="num">Spent</th><th className="xs">Last order</th></tr></thead><tbody>{list.map((c) => <tr key={c.id}><td><Link className="go" href={`${base}/${c.id}`}>{c.name || phonePretty(c.phone)}</Link> {c.tags.slice(0, 2).map((t) => <Badge key={t}>{t}</Badge>)}<div className="mute small">{c.city}</div></td><td className="xs nowrap">{phonePretty(c.phone)}</td><td className="num">{count(c.orders_n)}</td><td className="num strong">{money(Number(c.spent))}</td><td className="xs mute">{c.last_order_at ? ago(c.last_order_at) : 'Not yet'}</td></tr>)}</tbody></table></div>
        {(sp.before || rows.length > 50) && <div className="pager"><span />{<span className="rowx">{sp.before && <Link className="b sm" href={qs(base, sp, { before: undefined })}>First page</Link>}{rows.length > 50 && <Link className="b sm" href={qs(base, sp, { before: top ? `${last!.spent}_${last!.id}` : cursor(last!) })}>Next page</Link>}</span>}</div>}</>
        : <None icon="people" title={sp.q ? 'Nobody matches' : 'No customers yet'}>{sp.q ? 'Try part of the name or the last digits of the number.' : 'Everyone who orders is saved here with their history.'}</None>}</section></div>
}
