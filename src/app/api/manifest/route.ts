import { env } from '#core/env.ts'
/** Lets people put the admin on their home screen. On an iPhone that is also what allows notifications. */
export const GET = () => Response.json({ name: env.platformName, short_name: env.platformName, id: '/admin', start_url: '/admin', scope: '/', display: 'standalone', background_color: '#2b0e30', theme_color: '#2b0e30', icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }] }, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } })
