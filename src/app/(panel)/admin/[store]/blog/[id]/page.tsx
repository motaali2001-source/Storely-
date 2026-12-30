import { notFound } from 'next/navigation'
import { aiReady } from '#core/claude.ts'
import { read } from '#core/db.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import { dropPage } from '#admin/actions/settings.ts'
import { PageForm } from '#admin/page-form.tsx'
import { Do } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Head } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Post' }
const local = (d: Date) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 16)
export default async function EditPost({ params }: { params: Promise<{ store: string; id: string }> }) {
  const { store: slug, id: raw } = await params, s = await need(slug, 'storefront'), sid = s.store.id, fresh = raw === 'new', id = Number(raw) || 0
  const [[[p]], domain] = await Promise.all([read(sid, (q) => [q<{ id: number; title: string; handle: string; body: string; published: boolean; seo_title: string | null; seo_description: string | null; image: string | null; excerpt: string; author: string; published_at: Date }[]>`select id, title, handle, body, published, seo_title, seo_description, image, excerpt, author, published_at from pages where store_id = ${sid} and id = ${id} and kind = 'post'`]), primaryDomain(sid)])
  if (!fresh && !p) notFound()
  const url = storeUrl(s.store, domain)
  return <div className="main"><Head back={['Blog', `/admin/${slug}/blog`]} title={fresh ? 'Write a post' : p!.title}>{p?.published && p.published_at <= new Date() && <a className="b" href={`${url}/blog/${p.handle}`} target="_blank" rel="noopener"><Icon n="eye" size={18} />Read it</a>}</Head><PageForm key={id} post ai={aiReady()} slug={slug} url={url} storeName={s.store.name} now={local(new Date())} page={p ? { ...p, at: local(p.published_at) } : null} />{!fresh && <div style={{ paddingTop: '1rem' }}><Do action={dropPage.bind(null, slug, id) as any} className="b danger" icon="trash" confirm={`Delete “${p!.title}”?`}>Delete post</Do></div>}</div>
}
