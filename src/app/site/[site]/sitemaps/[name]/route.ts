import { sitemap } from '#core/seo.ts'
import { file } from '#web/files.ts'
export const GET = async (_: Request, c: { params: Promise<{ site: string; name: string }> }) => { const { name } = await c.params; return file(c.params, 'application/xml', (s) => sitemap(s as any, s.url, name.replace(/\.xml$/, ''))) }
