import { db } from '#core/db.ts'
import { dateTime, plural } from '#core/format.ts'
import type { News } from '#core/platform.ts'
import type { Plan } from '#core/types.ts'
import { dropNews, putNews } from '#admin/actions/platform.ts'
import { NewsForm } from '#admin/ops-forms.tsx'
import { Do } from '#ui/client.tsx'
import { Badge, Head, None } from '#ui/kit.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Announcements' }
export default async function Announcements() {
  await ops()
  const [rows, plans] = await Promise.all([db<(News & { closed: number })[]>`select a.*, (select count(*)::int from announcement_closed where announcement_id = a.id) as closed from announcements a order by a.starts_at desc limit 60`, db<Plan[]>`select id, name from plans order by position`]), t = Date.now(), P = plans.map((p) => [p.id, p.name] as const)
  const state = (a: News) => (a.starts_at.getTime() > t ? ['Planned', 'info'] : a.ends_at && a.ends_at.getTime() < t ? ['Over', ''] : ['Showing now', 'good'])
  return <div className="main slim"><Head title="Announcements" sub="A line above every page of the admin, and a ring of the bell"><NewsForm action={putNews.bind(null, null)} plans={P} /></Head><section className="panel">{rows.length ? <ul style={{ padding: '.25rem 1.1rem' }}>{rows.map((a) => { const [l, tone] = state(a); return <li key={a.id} className="line acts"><div><b className="strong">{a.title}</b> <Badge tone={tone}>{l}</Badge>{a.tone === 'warn' && <> <Badge tone="warn">Warning</Badge></>}<p className="mute">{a.body}</p><p className="mute small">{a.starts_at.getTime() > t ? `Starts ${dateTime(a.starts_at)}` : dateTime(a.starts_at)}{a.ends_at && `, until ${dateTime(a.ends_at)}`}. {a.plans.length ? `For ${a.plans.map((p) => plans.find((x) => x.id === p)?.name ?? p).join(' and ')}` : 'For everyone'}{a.closed > 0 && `, read by ${plural(a.closed, 'person', 'people')}`}.</p></div><span className="rowx nowr" style={{ '--gap': '.35rem' } as any}><NewsForm action={putNews.bind(null, a.id)} plans={P} news={a} /><Do action={dropNews.bind(null, a.id)} className="b sm bare" confirm="Remove this announcement? It disappears from every store at once.">Remove</Do></span></li> })}</ul> : <None icon="megaphone" title="Nothing announced yet">Tell every store about something new, or warn them before maintenance.</None>}</section></div>
}
