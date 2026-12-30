import { getStore, parseSite, type PublicStore } from './data.ts'

/** Sitemaps, feeds and other files for crawlers: always current, and light enough to build on request. */
export async function file(params: Promise<{ site: string }>, type: string, make: (s: PublicStore, base: string) => Promise<string | ReadableStream<Uint8Array> | null>) {
  const { slug, base } = parseSite((await params).site), s = await getStore(slug), body = s && (await make(s, base))
  return body == null ? new Response('Not found', { status: 404 }) : new Response(body, { headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'public, max-age=300, s-maxage=3600' } })
}
