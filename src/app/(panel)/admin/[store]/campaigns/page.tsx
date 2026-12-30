import Link from 'next/link'
import { tenant } from '#core/db.ts'
import { count, dateTime, moneyRound } from '#core/format.ts'
import { CAMPAIGN_STATUS, campaignList, sizeOf } from '#core/marketing.ts'
import { Refresh } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, None } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Campaigns' }
export default async function Campaigns({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'discounts'), id = s.store.id, base = `/admin/${s.store.slug}/campaigns`, { rows, n } = await tenant(id, async (q) => ({ rows: [...(await campaignList(q, id))], n: await sizeOf(q, id, []) })), sales = rows.reduce((a, r) => a + Number(r.sales), 0)
  return <div className="main">{rows.some((r) => r.status === 'sending') && <Refresh every={5000} />}<Head title="Campaigns" sub={sales ? `${moneyRound(sales)} of orders came from campaigns so far` : 'News by email or WhatsApp, to the right people'}><Link className="b pri" href={`${base}/new`}><Icon n="plus" size={18} />New campaign</Link></Head>
    <section className="panel tiles" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', marginBottom: '1rem' }}><div className="fig"><span>Can get email</span><b>{count(n.email)}</b><small>said yes to news</small></div><div className="fig"><span>Can get WhatsApp</span><b>{count(n.whatsapp)}</b><small>said yes to news</small></div></section>
    <section className="panel">{rows.length ? <div className="tw"><table className="tbl"><thead><tr><th>Campaign</th><th>Status</th><th className="num">Sent</th><th className="num xs">Opened the link</th><th className="num xs">Orders</th><th className="num">Sales</th></tr></thead><tbody>{rows.map((c) => <tr key={c.id}><td><Link className="go" href={`${base}/${c.id}`}>{c.name}</Link><div className="mute small">{c.channel === 'email' ? 'Email' : 'WhatsApp'}, {c.send_at && !c.started_at ? `planned for ${dateTime(c.send_at, s.store.timezone)}` : dateTime(c.started_at ?? c.created_at, s.store.timezone)}</div></td><td><Badge tone={CAMPAIGN_STATUS[c.status].tone}>{CAMPAIGN_STATUS[c.status].label}</Badge></td><td className="num">{c.people ? `${count(c.sent)}${c.status === 'sending' ? ` of ${count(c.people)}` : ''}` : ''}{c.failed > 0 && <div className="bad small">{count(c.failed)} failed</div>}</td><td className="num xs">{c.sent ? `${count(c.clicks)} (${Math.round((c.clicks / c.sent) * 100)}%)` : ''}</td><td className="num xs">{c.orders || ''}</td><td className="num strong">{Number(c.sales) ? moneyRound(Number(c.sales)) : ''}</td></tr>)}</tbody></table></div> : <None icon="chat" title="No campaigns yet" action={<Link className="b pri" href={`${base}/new`}>Write the first one</Link>}>Tell people when something new comes in. You see how many opened it and what they bought.</None>}</section></div>
}
