import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { limit } from '#core/auth.ts'
import { env } from '#core/env.ts'
import { date, money, moneyRound, plural } from '#core/format.ts'
import { partnerPage } from '#core/platform.ts'
import { STAGE } from '#admin/ops.ts'
import { CopyBox } from '#ui/client.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { ip } from '#web/session.ts'
import { Sign } from '#web/www.tsx'
export const metadata: Metadata = { title: 'Your partner page', robots: { index: false, follow: false }, referrer: 'no-referrer' }
type P = { params: Promise<{ key: string }> }
export const generateStaticParams = () => [{ key: '__' }]
export default function PartnerHome({ params }: P) { return <><header className="wtop"><Sign /></header><main className="main slim"><Suspense fallback={<div className="sk" style={{ height: '24rem' }} />}><Inner params={params} /></Suspense></main></> }
/** What a partner brought and earned. Only store names and amounts: nothing about the stores' own business. */
async function Inner({ params }: P) {
  const { key } = await params; if (key === '__') notFound()
  await limit(`partner:${await ip()}`, 60, 3600); const x = await partnerPage(decodeURIComponent(key))
  if (!x) notFound()
  return <><Head title={`Hello, ${x.p.name}`} sub={`You earn ${x.p.share_bps / 100}% of what your stores pay ${env.platformName} for their plan, for ${plural(x.p.months, 'month')} from the day they open.`} /><div className="stack">
    <section className="panel tiles"><div className="fig"><span>Stores you brought</span><b>{x.stores.length}</b><small>{x.stores.filter((s) => s.stage === 'paying').length} paying</small></div><div className="fig"><span>Earned so far</span><b>{moneyRound(x.earned)}</b></div><div className="fig"><span>Waiting to be paid</span><b>{money(x.open)}</b></div></section>
    <Panel title="Your link"><CopyBox text={`${env.appUrl}/signup?ref=${x.p.code}`} />{!x.p.active && <p className="warn" style={{ paddingTop: '.5rem' }}>Your link is switched off at the moment.</p>}</Panel>
    {x.stores.length > 0 && <Panel title="Your stores" flush><div className="tw" style={{ paddingTop: '.4rem' }}><table className="tbl"><tbody>{x.stores.map((s, i) => <tr key={i}><td><b className="strong">{s.name}</b><div className="mute small">since {date(s.created_at)}</div></td><td><Badge tone={STAGE[s.stage]!.tone}>{STAGE[s.stage]!.label}</Badge></td><td className="num">{Number(s.earned) ? money(Number(s.earned)) : <span className="mute">Nothing yet</span>}</td></tr>)}</tbody></table></div></Panel>}
    {x.log.length > 0 && <Panel title="Your earnings" flush><div className="tw" style={{ paddingTop: '.4rem' }}><table className="tbl"><tbody>{x.log.map((e, i) => <tr key={i}><td>{e.store_name}<div className="mute small">{date(e.created_at)}</div></td><td>{e.paid_at ? <span className="mute">Paid {date(e.paid_at)}</span> : <Badge tone="warn">Waiting</Badge>}</td><td className="num strong">{money(e.amount)}</td></tr>)}</tbody></table></div></Panel>}</div></>
}
