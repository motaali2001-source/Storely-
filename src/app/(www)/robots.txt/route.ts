import { env } from '#core/env.ts'
/** For the platform's own website. Every store has its own robots.txt, in src/core/seo.ts. */
export const GET = () => new Response(`User-agent: *\nDisallow: /admin\nDisallow: /ops\nDisallow: /api/\nDisallow: /invite/\nAllow: /\n\nSitemap: ${env.appUrl}/sitemap.xml\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
