import Link from 'next/link'
import { aiReady } from '#core/claude.ts'
import { db } from '#core/db.ts'
import { env } from '#core/env.ts'
import { ago } from '#core/format.ts'
import { TICKET, type Ticket } from '#core/platform.ts'
import { usage } from '#core/stores.ts'
import { askHelp } from '#admin/actions/help.ts'
import { AskUs } from '#admin/talk.tsx'
import { Icon, type IconName } from '#ui/icon.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { staff } from '#web/session.ts'
import type { Perm } from '#core/auth.ts'
export const metadata = { title: 'Help' }
const HOW: [icon: IconName, title: string, text: string, href: string, perm: Perm][] = [
  ['tag', 'Add your products', 'Type them in, or bring a file from Shopify or Excel.', '/products/import', 'products'], ['card', 'Get paid online', 'Connect Razorpay, Cashfree, PayU or Stripe, or add your UPI ID.', '/payments', 'payments'],
  ['truck', 'Set up delivery', 'Areas, charges, your own riders and couriers.', '/delivery', 'delivery'], ['globe', 'Use your own web address', 'Two settings at the place where you bought it.', '/domains', 'storefront'],
  ['chat', 'Send updates on WhatsApp', 'Connect your number and turn messages on.', '/whatsapp', 'payments'], ['eye', 'Change how the store looks', 'Colours, letters, banners and every block of the first page.', '/theme', 'storefront'],
  ['store', 'Sell at the counter', 'Bills, barcode scanning and the cash drawer.', '/till', 'orders'], ['code', 'Connect other software', 'Keys, webhooks and the guide for developers.', '/developers', 'settings'],
]
export default async function Help({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ about?: string }> }) {
  const s = await staff((await params).store), slug = s.store.slug, about = (await searchParams).about?.slice(0, 140)
  const [list, u] = await Promise.all([db<(Ticket & { asker: string | null })[]>`select t.*, u.name as asker from tickets t left join users u on u.id = t.user_id where t.store_id = ${s.store.id} ${s.can('settings') ? db`` : db`and t.user_id = ${s.user.id}`} order by t.status = 'done', t.id desc limit 40`, usage(s.store)]), ai = aiReady() && u.plan.ai_limit !== 0
  return <div className="main slim"><Head title="Help" sub={`Someone at ${env.platformName} answers here and by email`}>{ai && <Link className="b" href={`/admin/${slug}/assistant`}><Icon n="spark" size={18} />Ask the assistant</Link>}<AskUs slug={slug} action={askHelp.bind(null, slug)} about={about} /></Head><div className="stack">
    {list.length > 0 && <Panel title="Your questions" flush><ul style={{ paddingTop: '.4rem' }}>{list.map((t) => <li key={t.id} style={{ borderTop: '1px solid var(--line)' }}><Link className="line" href={`/admin/${slug}/help/${t.id}`} style={{ padding: '.75rem 1.1rem', gridTemplateColumns: '1fr auto' }}><span><b className="strong">{t.subject}</b> <Badge tone={t.status === 'open' ? 'info' : TICKET[t.status].tone}>{t.status === 'open' ? 'We are looking at it' : TICKET[t.status].label}</Badge>{t.asker && t.user_id !== s.user.id && <span className="mute small">, asked by {t.asker}</span>}</span><span className="mute small">{ago(t.last_at)}</span></Link></li>)}</ul></Panel>}
    <Panel title="How do I …"><ul className="howto">{HOW.filter(([, , , , p]) => s.can(p)).map(([i, t, d, h]) => <li key={h}><Link href={`/admin/${slug}${h}`}><Icon n={i} size={22} /><span><b className="strong">{t}</b><br /><span className="mute">{d}</span></span></Link></li>)}</ul></Panel></div></div>
}
