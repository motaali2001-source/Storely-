import Link from 'next/link'
import { getConn } from '#core/connect.ts'
import { tenant } from '#core/db.ts'
import { plural } from '#core/format.ts'
import { mailOn } from '#core/mail.ts'
import { AUTOS, autoList } from '#core/marketing.ts'
import { EVENTS } from '#core/whatsapp.ts'
import { putAuto } from '#admin/actions/marketing.ts'
import { FormDialog, type Spec } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Automatic messages' }
/** The ones every order already sends, in the order a customer meets them. */
const ALWAYS: [string, string][] = [['cart_reminder', 'An hour after someone leaves a full bag, if they asked for it'], ['pay_reminder', 'When an online payment is not finished'], ['placed', 'When the order comes in'], ['shipped', 'When it leaves the shop'], ['delivered', 'When it arrives'], ['review_request', 'Some days later, to ask how they like it'], ['store_credit', 'When they earn store credit'], ['back_in_stock', 'When something they asked for is back']]
export default async function Automations({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'discounts'), id = s.store.id, slug = s.store.slug, d = await tenant(id, async (q) => ({ list: await autoList(q, id), codes: (await q`select code from discounts where store_id = ${id} and active and not automatic order by id desc limit 100`).map((r) => r.code as string), wa: await getConn(q, id, 'whatsapp', 'meta') }))
  return <div className="main"><Head title="Automatic messages" sub="Set them up once. They go out by themselves, at eleven in the morning, once per person." /><div className="stack">{!mailOn() && !d.wa?.enabled && <p className="note warn">Nothing goes out yet. <Link className="link" href={`/admin/${slug}/whatsapp`}>Connect WhatsApp</Link> to start.</p>}<div className="half">{d.list.map((a) => { const t = AUTOS[a.kind], specs: Spec[] = [{ k: 'enabled', label: 'On', type: 'switch', full: true }, ...(t.days ? [{ k: 'days', label: t.days.label, type: 'number' as const, post: 'days' }] : []), { k: 'code', label: 'With an offer', type: 'select', options: [['', 'No code'], ...d.codes.map((c) => [c, c] as const)] }, { k: 'subject', label: 'Subject', full: true, hint: 'Used for email' }, { k: 'body', label: 'Message', type: 'textarea', full: true, rows: 5, hint: '{name} becomes their first name, {store} your shop’s name', max: 600 }]
      return <Panel key={a.kind} title={t.label} action={<Badge tone={a.enabled ? 'good' : ''}>{a.enabled ? 'On' : 'Off'}</Badge>}><p className="mute">{t.hint}{t.days && a.enabled ? `: after ${plural(a.days, 'day')}` : ''}.</p><p className="note" style={{ margin: '.8rem 0' }}>{a.body}{a.code && <> <b>{a.code}</b></>}</p><div className="rowx apart"><FormDialog label={a.enabled ? 'Change' : 'Set up'} className={a.enabled ? 'b' : 'b pri'} title={t.label} action={putAuto.bind(null, slug, a.kind)} specs={specs} values={{ ...a, enabled: a.enabled || !a.sent, code: a.code ?? '' }} /><span className="mute small">{a.sent ? `${plural(a.sent, 'message')} in 30 days` : 'Nothing sent yet'}</span></div></Panel> })}</div>
    <Panel title="Sent with every order" action={<Link className="link" href={`/admin/${slug}/whatsapp`}>Change these</Link>}><ul>{ALWAYS.map(([k, h]) => { const on = !!d.wa?.enabled && d.wa.settings.events?.[k] !== false; return <li key={k} className="line" style={{ gridTemplateColumns: 'auto 1fr auto' }}><Icon n={on ? 'check' : 'minus'} size={19} className={on ? 'good' : 'mute'} /><span><b className="strong">{EVENTS[k]!.label}</b><br /><span className="mute small">{h}</span></span><span className="mute small">{on ? (mailOn() ? 'WhatsApp and email' : 'WhatsApp') : mailOn() ? 'Email only' : 'Not sent'}</span></li> })}</ul></Panel></div></div>
}
