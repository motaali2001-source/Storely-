import type { Metadata } from 'next'
import Link from 'next/link'
import { after } from 'next/server'
import { db, read } from '#core/db.ts'
import { primaryDomain, storeUrl, usage } from '#core/stores.ts'
import { Frame, type NavItem } from '#admin/frame.tsx'
import { aiReady } from '#core/claude.ts'
import { freshCount } from '#core/notices.ts'
import { newsFor } from '#core/platform.ts'
import { NewsBar } from '#admin/news-bar.tsx'
import { pushKey } from '#core/push.ts'
import { Refresh } from '#ui/client.tsx'
import { staff } from '#web/session.ts'

type P = { children: React.ReactNode; params: Promise<{ store: string }> }
export async function generateMetadata({ params }: P): Promise<Metadata> { const { store } = await staff((await params).store); return { title: { default: store.name, template: `%s | ${store.name}` } } }
export default async function StoreAdmin({ children, params }: P) {
  const { store, can, support, user } = await staff((await params).store)
  // Every support visit leaves a line in the merchant's own activity log, at most one an hour.
  if (support) after(() => db`insert into audit_log (store_id, actor, action, entity) select ${store.id}, ${`${user.name} (support)`}, 'opened', 'the admin' where not exists (select 1 from audit_log where store_id = ${store.id} and actor = ${`${user.name} (support)`} and action = 'opened' and created_at > now() - interval '1 hour')`.then(() => {}, () => {}))
  const [news, [[c, [bell]], u, domain]] = await Promise.all([newsFor(store.plan_id, user.id), Promise.all([read(store.id, (q) => [q<{ fresh: number; bags: number; back: number; words: number }[]>`select (select count(*)::int from orders where store_id = ${store.id} and status = 'new') as fresh, (select count(*)::int from returns where store_id = ${store.id} and status in ('asked', 'received')) as back, (select count(*)::int from reviews where store_id = ${store.id} and status = 'waiting') as words, (select count(*)::int from carts where store_id = ${store.id} and stage = 'checkout' and updated_at > now() - interval '2 days') as bags`, freshCount(q, store.id, user.id, can)]), usage(store), primaryDomain(store.id)])])
  const items = ([
    { p: '/', label: 'Home', icon: 'home' }, aiReady() && u.plan.ai_limit !== 0 && { p: '/assistant', label: 'Assistant', icon: 'spark' }, can('orders') && { p: '/orders', label: 'Orders', icon: 'bag', n: c[0]!.fresh, kids: [['/returns', 'Returns', c[0]!.back], ['/bags', 'Left-behind bags']] }, can('orders') && { p: '/till', label: 'Counter', icon: 'scan' },
    can('products') && { p: '/products', label: 'Products', icon: 'tag', kids: [['/collections', 'Collections'], ['/stock', 'Stock'], ['/buying', 'Buying stock'], ['/reviews', 'Reviews', c[0]!.words], ['/products/import', 'Import and export']] }, can('customers') && { p: '/customers', label: 'Customers', icon: 'people', kids: [['/customers/groups', 'Groups']] },
    can('discounts') && { p: '/discounts', label: 'Marketing', icon: 'gift', kids: [['/discounts', 'Offers'], ['/campaigns', 'Campaigns'], ['/automations', 'Automatic messages'], ['/rewards', 'Rewards and gift cards']] }, can('analytics') && { p: '/analytics', label: 'Analytics', icon: 'chart', kids: [['/analytics/profit', 'Profit'], ['/analytics/loyalty', 'Who comes back']] },
    can('delivery') && { p: '/delivery', label: 'Delivery', icon: 'truck', gap: true, kids: [['/shops', 'Shops'], ['/riders', 'Riders']] }, can('storefront') && { p: '/theme', label: 'Online store', icon: 'store', kids: [['/pages', 'Pages'], ['/blog', 'Blog'], ['/search-engines', 'Google and search'], ['/domains', 'Web address']] },
    can('payments') && { p: '/payments', label: 'Payments', icon: 'card' }, can('payments') && { p: '/whatsapp', label: 'WhatsApp', icon: 'chat' },
    can('settings') && { p: '/settings', label: 'Settings', icon: 'gear', gap: true, kids: [...(can('staff') ? [['/staff', 'Staff'], ['/plan', 'Plan and billing']] : []), ['/developers', 'For developers'], ['/activity', 'Activity log']] }, { p: '/help', label: 'Help', icon: 'help', gap: !can('settings') },
  ] as (NavItem | false)[]).filter(Boolean) as NavItem[]
  return <Frame base={`/admin/${store.slug}`} name={store.name} link={{ href: storeUrl(store, domain), label: 'See my store' }} find={`/admin/${store.slug}/find`} bell={{ slug: store.slug, n: bell!.n, vapid: pushKey() }} ai={aiReady() && u.plan.ai_limit !== 0} dock={[['/', 'home', 'Home'], ['/orders', 'bag', 'Orders'], ['/products', 'tag', 'Products'], ['/customers', 'people', 'Customers']]} items={items}><Refresh every={45_000} />
    {(support || news.length > 0 || u.locked || store.status !== 'active' || (u.trialDaysLeft != null && u.trialDaysLeft <= 5)) && <div className="main" style={{ paddingBottom: 0 }}>
      {!support && news.map((n) => <NewsBar key={n.id} slug={store.slug} id={n.id} title={n.title} body={n.body} href={n.href} warn={n.tone === 'warn'} />)}
      {support && <p className="note" style={{ marginBottom: '.6rem' }}>You are helping {store.name} as platform support. Everything you change is recorded.</p>}
      {store.status === 'suspended' ? <p className="note bad">This store is suspended and shoppers cannot see it. <Link href={`/admin/${store.slug}/help?about=${encodeURIComponent('Our store is suspended')}`}>Write to us</Link> to sort it out.</p> : store.status === 'paused' ? <p className="note warn">Your store is paused, so shoppers cannot order. <Link href={`/admin/${store.slug}/settings`}>Open it again</Link></p>
        : u.locked ? <p className="note bad">Your plan has ended. <Link href={`/admin/${store.slug}/plan`}>Choose a plan</Link> to keep making changes.</p> : u.trialDaysLeft != null && u.trialDaysLeft <= 5 ? <p className="note warn">{u.trialDaysLeft ? `${u.trialDaysLeft} days left in your free trial.` : 'Your free trial ends today.'} <Link href={`/admin/${store.slug}/plan`}>Choose a plan</Link></p> : null}
    </div>}{children}</Frame>
}
