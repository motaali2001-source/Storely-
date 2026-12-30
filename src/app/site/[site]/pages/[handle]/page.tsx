import type { Metadata } from 'next'
import { crumbs, plain } from '#core/seo.ts'
import { Prose } from '#store/prose.tsx'
import { Contact, Crumbs, ctx, gone, Json } from '#store/server.tsx'
import { getPage } from '#web/data.ts'

export const ensureStatic = 'navigation'
export const generateStaticParams = () => [{ handle: '__' }]
type P = { params: Promise<{ handle: string }> }
const load = async ({ params }: P) => { const c = await ctx(), { handle } = await params, page = await getPage(c.store.id, handle); return page ? { ...c, page, handle } : gone(c, `/pages/${handle}`) }
export async function generateMetadata(p: P): Promise<Metadata> { const { store, page, handle } = await load(p); return { title: page.seo_title ? { absolute: page.seo_title } : page.title, description: plain(page.seo_description || page.body), alternates: { canonical: `${store.url}/pages/${handle}` } } }
export default async function ContentPage(p: P) {
  const { store, base, page, handle } = await load(p)
  return <div className="wrap"><Crumbs base={base} items={[[page.title]]} /><article className="prose" style={{ paddingBottom: '3rem' }}><h1 style={{ fontSize: 'clamp(2rem, 1.4rem + 2.6vw, 3.2rem)', marginBottom: '1.25rem' }}>{page.title}</h1><Prose text={page.body} base={base} />{handle === 'contact' && <Contact store={store} />}</article>
    <Json data={[{ '@context': 'https://schema.org', '@type': handle === 'contact' ? 'ContactPage' : 'WebPage', name: page.title, url: `${store.url}/pages/${handle}`, dateModified: page.updated_at, about: { '@id': `${store.url}/#store` } }, crumbs(store.url, [['Home', '/'], [page.title, `/pages/${handle}`]])]} /></div>
}
