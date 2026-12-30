import type { Metadata } from 'next'
import { storeLd } from '#core/seo.ts'
import { Sections } from '#store/sections.tsx'
import { ctx, Json } from '#store/server.tsx'

export const ensureStatic = 'navigation'
export async function generateMetadata(): Promise<Metadata> { const { store } = await ctx(); return { alternates: { canonical: `${store.url}/` }, openGraph: { url: `${store.url}/`, title: store.seo.title || store.name } } }
export default async function Home() {
  const { store, base } = await ctx()
  return <><Json data={storeLd(store as any, store.url, store.outlets as any)} /><Sections store={store} base={base} sections={store.theme.sections} /></>
}
