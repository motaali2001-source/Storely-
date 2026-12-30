import { read } from '#core/db.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import { ThemeEditor } from '#admin/theme-editor.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Online store' }
export default async function ThemePage({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'storefront'), id = s.store.id
  const [[cs, ps], domain] = await Promise.all([read(id, (q) => [q<{ handle: string; title: string }[]>`select handle, title from collections where store_id = ${id} and active order by position, id limit 100`, q<{ handle: string; title: string }[]>`select handle, title from pages where store_id = ${id} and published order by title limit 100`] as const), primaryDomain(id)])
  return <ThemeEditor slug={s.store.slug} url={storeUrl(s.store, domain)} start={s.store.theme_draft ?? s.store.theme} live={s.store.theme} hasDraft={!!s.store.theme_draft} logo={s.store.logo} collections={[...cs]} links={[['/', 'Home page'], ...cs.map((c) => [`/c/${c.handle}`, c.title] as [string, string]), ...ps.map((p) => [`/pages/${p.handle}`, p.title] as [string, string]), ['/track', 'Track an order'], ['/search', 'Search']]} />
}
