import { env } from '#core/env.ts'
import { xml } from '#core/seo.ts'
import { LEGAL_LINKS } from '#web/legal.tsx'
/** The platform's own pages. Each store has its own sitemap, on its own address. */
export const GET = () => new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/signup', '/docs/api', ...LEGAL_LINKS.map(([h]) => h)].map((p) => `<url><loc>${xml(env.appUrl + p)}</loc></url>`).join('')}</urlset>`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } })
