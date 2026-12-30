import { blogFeed, feed } from '#core/seo.ts'
import { file } from '#web/files.ts'
export const GET = async (_: Request, c: { params: Promise<{ site: string; name: string }> }) => { const { name } = await c.params; return file(c.params, 'application/xml', async (s) => (name === 'google.xml' || name === 'meta.xml' ? feed(s as any, s.url) : name === 'blog.xml' ? blogFeed(s as any, s.url) : null)) }
