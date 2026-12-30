import Link from 'next/link'
import { redirect } from 'next/navigation'
import { db } from '#core/db.ts'
import { NewStore } from '#admin/new-store.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { mustSignIn } from '#web/session.ts'

export default async function Stores({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const user = await mustSignIn('/admin'), all = (await searchParams).all
  const mine = await db`select s.slug, s.name, s.status, m.role from members m join stores s on s.id = m.store_id where m.user_id = ${user.id} and s.status <> 'closed' order by s.name`
  if (mine.length === 1 && !all) redirect(`/admin/${mine[0]!.slug}`)
  return <div className="main slim"><Head title={`Hello, ${user.name.split(' ')[0]}`} sub={mine.length ? 'Which store are you working on?' : 'Let us open your first store.'}>{user.is_ops && <Link className="b" href="/ops">Platform control room</Link>}</Head>
    <div className="stack">{mine.length > 0 && <Panel flush><ul>{mine.map((s) => <li key={s.slug}><Link href={`/admin/${s.slug}`} className="line" style={{ padding: '.9rem 1.1rem', gridTemplateColumns: '1fr auto' }}><b className="strong">{s.name}</b>{s.status !== 'active' ? <Badge tone="warn">{s.status}</Badge> : <span className="mute">{s.role}</span>}</Link></li>)}</ul></Panel>}
      <Panel title={mine.length ? 'Open another store' : undefined}><NewStore /></Panel></div></div>
}
