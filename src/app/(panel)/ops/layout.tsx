import type { Metadata } from 'next'
import { db } from '#core/db.ts'
import { env } from '#core/env.ts'
import { Frame, type NavItem } from '#admin/frame.tsx'
import { Refresh } from '#ui/client.tsx'
import { ops } from '#web/session.ts'
export const metadata: Metadata = { title: { default: 'Control room', template: `%s | ${env.platformName}` } }
export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  await ops()
  const [j] = await db`select (select count(*)::int from jobs where failed_at is not null) as failed, (select count(*)::int from tickets where status = 'open') as open`
  const items: NavItem[] = [{ p: '/', label: 'Overview', icon: 'home' }, { p: '/growth', label: 'Growth', icon: 'chart' }, { p: '/stores', label: 'Stores', icon: 'store', kids: [['/stores/care', 'Needs a hand']] }, { p: '/support', label: 'Support', icon: 'help', n: j!.open }, { p: '/plans', label: 'Plans', icon: 'tag', gap: true, kids: [['/plans/coupons', 'Coupons']] }, { p: '/partners', label: 'Partners', icon: 'people' }, { p: '/news', label: 'Announcements', icon: 'megaphone' }, { p: '/jobs', label: 'Background work', icon: 'clock', gap: true, n: j!.failed }, { p: '/team', label: 'Team', icon: 'key' }, { p: '/settings', label: 'Settings', icon: 'gear', kids: [['/log', 'Activity log']] }]
  return <Frame base="/ops" name={env.platformName} link={{ href: '/', label: 'Platform website' }} find="/ops/find" dock={[['/', 'home', 'Overview'], ['/stores', 'store', 'Stores'], ['/support', 'help', 'Support'], ['/growth', 'chart', 'Growth']]} items={items}><Refresh every={60_000} />{children}</Frame>
}
