import Link from 'next/link'
import { read } from '#core/db.ts'
import { ago } from '#core/format.ts'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Pages' }
export default async function Pages({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'storefront'), id = s.store.id, base = `/admin/${s.store.slug}/pages`
  const [rows] = await read(id, (q) => [q<{ id: number; title: string; handle: string; published: boolean; updated_at: Date }[]>`select id, title, handle, published, updated_at from pages where store_id = ${id} and kind = 'page' order by title limit 300`])
  return <div className="main slim"><Head title="Pages" sub="About us, shipping, returns and anything else you want to say"><Link className="b pri" href={`${base}/new`}><Icon n="plus" size={18} />Add page</Link></Head><section className="panel"><div className="tw"><table className="tbl"><tbody>{rows.map((p) => <tr key={p.id}><td><Link className="go" href={`${base}/${p.id}`}>{p.title}</Link><div className="mute small">/pages/{p.handle}</div></td><td>{!p.published && <Badge>Hidden</Badge>}</td><td className="mute right">Changed {ago(p.updated_at)}</td></tr>)}</tbody></table></div></section></div>
}
