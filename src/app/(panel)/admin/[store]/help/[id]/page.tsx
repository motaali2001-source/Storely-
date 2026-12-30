import { notFound } from 'next/navigation'
import { env } from '#core/env.ts'
import { dateTime } from '#core/format.ts'
import { readTicket, TICKET } from '#core/platform.ts'
import { endHelp, replyHelp } from '#admin/actions/help.ts'
import { Answer, Messages, Stars } from '#admin/talk.tsx'
import { Do } from '#ui/client.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { staff } from '#web/session.ts'
export const metadata = { title: 'Your question' }
export default async function Question({ params }: { params: Promise<{ store: string; id: string }> }) {
  const p = await params, s = await staff(p.store), t = await readTicket(Number(p.id) || 0, s.store.id)
  if (!t || !(s.can('settings') || t.user_id === s.user.id)) notFound()
  const slug = s.store.slug, end = endHelp.bind(null, slug, t.id)
  return <div className="main slim"><Head back={['Help', `/admin/${slug}/help`]} title={<>{t.subject} <Badge tone={t.status === 'open' ? 'info' : TICKET[t.status].tone}>{t.status === 'open' ? 'We are looking at it' : TICKET[t.status].label}</Badge></>} sub={`Asked ${dateTime(t.created_at)}`}>{t.status === 'answered' && <Do action={end} className="b" icon="check">This is solved</Do>}</Head><div className="stack">
    <Panel><Messages list={t.messages} us={false} /></Panel>
    {t.status === 'done' && !t.stars && <Panel><p className="strong">How was our help?</p><p className="mute small" style={{ paddingBottom: '.6rem' }}>5 is best. Only the {env.platformName} team sees it.</p><Stars action={end} /></Panel>}
    <Panel title={t.status === 'done' ? 'Still not right?' : undefined}><Answer slug={slug} action={replyHelp.bind(null, slug, t.id)} /></Panel></div></div>
}
