import { notFound } from 'next/navigation'
import { read } from '#core/db.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import { dropPage } from '#admin/actions/settings.ts'
import { PageForm } from '#admin/page-form.tsx'
import { Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Page' }
export default async function Edit({ params }: { params: Promise<{ store: string; id: string }> }) {
  const { store: slug, id: raw } = await params, s = await need(slug, 'storefront'), sid = s.store.id, fresh = raw === 'new', id = Number(raw) || 0
  const [[[p]], domain] = await Promise.all([read(sid, (q) => [q<{ id: number; title: string; handle: string; body: string; published: boolean; seo_title: string | null; seo_description: string | null }[]>`select id, title, handle, body, published, seo_title, seo_description from pages where store_id = ${sid} and id = ${id} and kind = 'page'`]), primaryDomain(sid)])
  if (!fresh && !p) notFound()
  const url = storeUrl(s.store, domain)
  return <div className="main"><Head back={['Pages', `/admin/${slug}/pages`]} title={fresh ? 'Add page' : p!.title}>{p?.published && <a className="b" href={`${url}/pages/${p.handle}`} target="_blank" rel="noopener"><Icon n="eye" size={18} />See in store</a>}</Head><PageForm key={id} slug={slug} url={url} storeName={s.store.name} page={p ? { ...p } : null} />{!fresh && <div style={{ paddingTop: '1rem' }}><Do action={dropPage.bind(null, slug, id) as any} className="b danger" icon="trash" confirm={`Delete “${p!.title}”?`}>Delete page</Do></div>}</div>
}
