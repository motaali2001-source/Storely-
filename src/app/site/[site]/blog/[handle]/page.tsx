import type { Metadata } from 'next'
import { date } from '#core/format.ts'
import { crumbs, plain, postLd, share } from '#core/seo.ts'
import { PostList } from '#store/posts.tsx'
import { Prose } from '#store/prose.tsx'
import { Crumbs, ctx, gone, Json } from '#store/server.tsx'
import { bare, Photo } from '#ui/photo.tsx'
import { getPost, getPosts } from '#web/data.ts'

export const ensureStatic = 'navigation'
export const generateStaticParams = () => [{ handle: '__' }]
type P = { params: Promise<{ handle: string }> }
const load = async ({ params }: P) => { const c = await ctx(), { handle } = await params, post = await getPost(c.store.id, handle); return post ? { ...c, post } : gone(c, `/blog/${handle}`) }
export async function generateMetadata(p: P): Promise<Metadata> { const { store, post } = await load(p), url = `${store.url}/blog/${post.handle}`, description = plain(post.seo_description || post.excerpt || post.body); return { title: post.seo_title ? { absolute: post.seo_title } : post.title, description, alternates: { canonical: url }, openGraph: { type: 'article', url, title: post.title, description, publishedTime: new Date(post.published_at).toISOString(), images: post.image ? [share(store.url, bare(post.image))!] : undefined } } }
export default async function Post(p: P) {
  const { store, base, post } = await load(p), more = (await getPosts(store.id)).posts.filter((x) => x.handle !== post.handle).slice(0, 3)
  return <div className="wrap"><Crumbs base={base} items={[['Blog', '/blog'], [post.title]]} /><article style={{ maxWidth: '46rem', paddingBottom: '3rem' }}><h1 style={{ fontSize: 'clamp(2rem, 1.4rem + 2.6vw, 3.2rem)' }}>{post.title}</h1><p className="mute" style={{ margin: '.8rem 0 1.5rem' }}>{date(post.published_at, store.timezone)}{post.author && `, by ${post.author}`}</p>{post.image && <Photo img={bare(post.image, 1280, 853)} sizes="(min-width: 48rem) 46rem, 100vw" eager alt="" className="postpic" />}<div className="prose" style={{ marginTop: '1.5rem' }}><Prose text={post.body} base={base} /></div></article>
    {more.length > 0 && <section style={{ paddingBottom: '4rem' }}><h2 style={{ fontSize: '1.6rem', marginBottom: '1.2rem' }}>More to read</h2><PostList posts={more} base={base} tz={store.timezone} /></section>}
    <Json data={[postLd(store, store.url, post), crumbs(store.url, [['Home', '/'], ['Blog', '/blog'], [post.title, `/blog/${post.handle}`]])]} /></div>
}
