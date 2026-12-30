import Link from 'next/link'
import { notFound } from 'next/navigation'
import { db } from '#core/db.ts'
import { date, dateTime, first, moneyRound, phonePretty, plural } from '#core/format.ts'
import { platform, readTicket, TICKET } from '#core/platform.ts'
import { answerTicket, moveTicket } from '#admin/actions/platform.ts'
import { STAGE, stage } from '#admin/ops.ts'
import { Messages, Reply } from '#admin/talk.tsx'
import { ActionForm, AutoSubmit, Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Conversation' }
export default async function Conversation({ params }: { params: Promise<{ id: string }> }) {
  await ops()
  const id = Number((await params).id) || 0, t = await readTicket(id, null)
  if (!t) notFound()
  const [P, team, [s], more] = await Promise.all([platform(), db<{ id: number; name: string }[]>`select id, name from users where is_ops order by name`,
    db`select s.phone, s.created_at, p.name as plan, ${stage(db)} as stage, coalesce(s.renews_at, s.trial_ends_at) as ends, (select count(*)::int from orders where store_id = s.id and created_at > now() - interval '30 days' and status not in ('pending', 'cancelled')) as n, (select coalesce(sum(total - refunded), 0)::bigint from orders where store_id = s.id and created_at > now() - interval '30 days' and status not in ('pending', 'cancelled')) as gmv from stores s join plans p on p.id = s.plan_id where s.id = ${t.store_id}`,
    db<{ id: number; subject: string; created_at: Date }[]>`select id, subject, created_at from tickets where store_id = ${t.store_id} and id <> ${id} order by id desc limit 6`])
  const act = moveTicket.bind(null, id), st = STAGE[s!.stage]!
  return <div className="main"><Head back={['Support', '/ops/support']} title={<>{t.subject} <Badge tone={TICKET[t.status].tone}>{TICKET[t.status].label}</Badge>{t.urgent && t.status !== 'done' && <> <Badge tone="bad">Urgent</Badge></>}</>} sub={`${t.asker ?? 'Someone'} from ${t.store}, ${dateTime(t.created_at)}`}>{t.status === 'done' ? <Do action={act} fields={{ do: 'open' }} className="b">Open again</Do> : <Do action={act} fields={{ do: 'done' }} className="b" icon="check">Solved</Do>}<Link className="b pri" href={`/admin/${t.slug}`}><Icon n="key" size={18} />Help inside their admin</Link></Head>
    <div className="two"><div className="stack"><Panel><Messages list={t.messages} us /></Panel><Panel title="Answer"><Reply slug={t.slug} action={answerTicket.bind(null, id)} replies={P.replies} name={first(t.asker)} /></Panel></div>
      <div className="stack"><Panel title="Who looks after it"><ActionForm action={act}><input type="hidden" name="do" value="owner" /><AutoSubmit><select className="in" name="owner" aria-label="Who looks after it" defaultValue={t.owner_id ?? ''} key={t.owner_id}><option value="">Nobody yet</option>{team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></AutoSubmit></ActionForm><div style={{ paddingTop: '.6rem' }}><Do action={act} fields={{ do: 'urgent' }} className="b sm">{t.urgent ? 'Not urgent' : 'Mark as urgent'}</Do></div>{t.stars && <p style={{ paddingTop: '.6rem' }}>They gave our help {t.stars} of 5.</p>}</Panel>
        <Panel title={<Link className="link" href={`/ops/stores/${t.store_id}`}>{t.store}</Link>}><dl className="kv"><dt>Plan</dt><dd>{s!.plan} <Badge tone={st.tone}>{st.label}</Badge></dd><dt>{s!.stage === 'trial' ? 'Trial ends' : 'Paid until'}</dt><dd>{s!.ends ? date(s!.ends) : 'No end'}</dd><dt>Sales, 30 days</dt><dd>{moneyRound(Number(s!.gmv))}</dd><dt>Orders, 30 days</dt><dd>{s!.n}</dd><dt>With us since</dt><dd>{date(s!.created_at)}</dd></dl><p className="rowx" style={{ paddingTop: '.8rem' }}>{t.email && <a className="b sm" href={`mailto:${t.email}`}><Icon n="send" size={16} />Email</a>}{s!.phone && <><a className="b sm" href={`https://wa.me/${s!.phone}`} target="_blank" rel="noopener"><Icon n="chat" size={16} />WhatsApp</a><a className="b sm" href={`tel:+${s!.phone}`}><Icon n="phone" size={16} />{phonePretty(s!.phone)}</a></>}</p></Panel>
        {more.length > 0 && <Panel title={`${plural(more.length, 'other question')} from them`}><ul className="stack" style={{ '--gap': '.45rem' } as any}>{more.map((m) => <li key={m.id}><Link className="link" href={`/ops/support/${m.id}`}>{m.subject}</Link> <span className="mute small">{date(m.created_at)}</span></li>)}</ul></Panel>}</div></div></div>
}
