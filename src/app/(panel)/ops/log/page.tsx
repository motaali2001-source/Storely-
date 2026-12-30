import Link from 'next/link'
import { db } from '#core/db.ts'
import { dateTime } from '#core/format.ts'
import { Head, None } from '#ui/kit.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Activity log' }
export default async function Log({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  await ops()
  const before = Number((await searchParams).before) || 0, rows = await db`select a.id, a.actor, a.action, a.entity, a.entity_id, a.created_at, a.store_id, s.name as store from audit_log a left join stores s on s.id = a.store_id ${before ? db`where a.id < ${before}` : db``} order by a.id desc limit 81`
  return <div className="main slim"><Head title="Activity log" sub="Every change on the platform, newest first" /><section className="panel">{!rows.length && <None icon="list" title="Nothing yet">Changes by your team and by every store are listed here.</None>}<div className="tw"><table className="tbl"><tbody>{rows.slice(0, 80).map((r) => <tr key={r.id}><td><b className="strong">{r.actor}</b> {r.action} {r.entity} {r.entity_id}<div className="mute small">{r.store_id ? <Link className="link" href={`/ops/stores/${r.store_id}`}>{r.store}</Link> : 'Platform'}</div></td><td className="mute nowrap right">{dateTime(r.created_at)}</td></tr>)}</tbody></table></div>{rows.length > 80 && <div className="pager"><span /><Link className="b sm" href={`/ops/log?before=${rows[79]!.id}`}>Older</Link></div>}</section></div>
}
