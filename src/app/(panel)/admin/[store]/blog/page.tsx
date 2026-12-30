import Link from 'next/link'
import { read } from '#core/db.ts'
import { dateTime } from '#core/format.ts'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None, Thumb } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Blog' }
export default async function Blog({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'storefront'), id = s.store.id, base = `/admin/${s.store.slug}/blog`, [rows] = await read(id, (q) => [q<{ id: number; title: string; handle: string; image: string | null; published: boolean; published_at: Date; author: string }[]>`select id, title, handle, image, published, published_at, author from pages where store_id = ${id} and kind = 'post' order by published_at desc, id desc limit 300`])
  return <div className="main slim"><Head title="Blog" sub="Answers and stories that bring people from Google"><Link className="b pri" href={`${base}/new`}><Icon n="plus" size={18} />Write a post</Link></Head><section className="panel">{rows.length ? <div className="tw"><table className="tbl"><tbody>{rows.map((p) => <tr key={p.id}><td style={{ width: '3.4rem', minWidth: 0 }}><Thumb src={p.image} /></td><td><Link className="go" href={`${base}/${p.id}`}>{p.title}</Link><div className="mute small">/blog/{p.handle}</div></td><td>{!p.published ? <Badge>Hidden</Badge> : new Date(p.published_at) > new Date() ? <Badge tone="info">Planned</Badge> : null}</td><td className="mute right">{dateTime(p.published_at, s.store.timezone)}</td></tr>)}</tbody></table></div> : <None icon="list" title="No posts yet" action={<Link className="b pri" href={`${base}/new`}>Write the first post</Link>}>Write what customers ask you most: how to choose a size, how to care for silk, what to wear to a puja. People search for exactly that.</None>}</section></div>
}
