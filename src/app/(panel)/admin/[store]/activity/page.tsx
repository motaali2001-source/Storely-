import Link from 'next/link'
import { read } from '#core/db.ts'
import { dateTime } from '#core/format.ts'
import { Head, None } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Activity log' }
type Row = { id: number; actor: string; action: string; entity: string | null; entity_id: string | null; detail: Record<string, unknown>; created_at: Date }
export default async function Activity({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ before?: string }> }) {
  const s = await need((await params).store, 'settings'), before = Number((await searchParams).before) || 0, id = s.store.id, base = `/admin/${s.store.slug}`
  const [rows] = await read(id, (q) => [q<Row[]>`select * from audit_log where store_id = ${id} ${before ? q`and id < ${before}` : q``} order by id desc limit 61`])
  const what = (r: Row) => { const d = r.detail as any, name = d?.title ?? d?.to ?? null, n = r.entity_id; return r.entity === 'order' && n ? <>order <Link className="link" href={`${base}/orders/${n}`}>#{n}</Link></> : r.entity === 'product' && n ? <>product <Link className="link" href={`${base}/products/${n}`}>{name ?? n}</Link></> : <>{r.entity} <b className="strong">{name ?? n}</b></> }
  return <div className="main slim"><Head title="Activity log" sub="Who changed what, and when. Nobody can edit this list." /><section className="panel">{rows.length ? <><div className="tw"><table className="tbl"><tbody>{rows.slice(0, 60).map((r) => <tr key={r.id}><td><b className="strong">{r.actor}</b> {r.action} {what(r)}</td><td className="mute nowrap right">{dateTime(r.created_at, s.store.timezone)}</td></tr>)}</tbody></table></div>{rows.length > 60 && <div className="pager"><span /><Link className="b sm" href={`${base}/activity?before=${rows[59]!.id}`}>Older</Link></div>}</> : <None icon="list" title="Nothing yet">Changes by you and your staff are listed here.</None>}</section></div>
}
