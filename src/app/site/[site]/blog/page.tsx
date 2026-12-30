import type { Metadata } from 'next'
import { Suspense } from 'react'
import { crumbs } from '#core/seo.ts'
import { A } from '#store/link.tsx'
import { PostList } from '#store/posts.tsx'
import { Crumbs, ctx, Json } from '#store/server.tsx'
import { getPosts } from '#web/data.ts'

type P = { searchParams: Promise<{ page?: string }> }
export async function generateMetadata(): Promise<Metadata> { const { store } = await ctx(); return { title: 'Blog', description: `Stories, tips and news from ${store.name}.`, alternates: { canonical: `${store.url}/blog`, types: { 'application/rss+xml': `${store.url}/feeds/blog.xml` } } } }
export default async function Blog(p: P) {
  const { store, base } = await ctx()
  return <div className="wrap" style={{ paddingBottom: '4rem' }}><Crumbs base={base} items={[['Blog']]} /><div className="title"><h1>Blog</h1></div><Suspense fallback={<div style={{ minHeight: '60vh' }} />}><List {...p} /></Suspense><Json data={crumbs(store.url, [['Home', '/'], ['Blog', '/blog']])} /></div>
}
async function List({ searchParams }: P) {
  const { store, base } = await ctx(), page = Math.max(1, Math.min(500, Number((await searchParams).page) || 1)), { posts, more } = await getPosts(store.id, page)
  if (!posts.length) return <div className="empty"><h2>Nothing to read yet</h2><p>Come back soon.</p><A className="btn" href={`${base}/c/all`}>Go to the shop</A></div>
  return <><PostList posts={posts} base={base} tz={store.timezone} eager />{(page > 1 || more) && <nav className="pages" aria-label="More posts">{page > 1 && <A href={`${base}/blog${page > 2 ? `?page=${page - 1}` : ''}`}>Newer</A>}{more && <A href={`${base}/blog?page=${page + 1}`} style={{ paddingInline: '1rem' }}>Older</A>}</nav>}</>
}
