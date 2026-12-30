// Small files for crawlers and phones, all current on every request: sitemap, robots, app manifest, AI guide, IndexNow key.
import { ucpProfile } from '#core/agents.ts'
import { inSearch, robots, sitemapIndex } from '#core/seo.ts'
import { getStore, parseSite } from '#web/data.ts'
import { file } from '#web/files.ts'

const TYPE: Record<string, string> = { xml: 'application/xml', txt: 'text/plain', webmanifest: 'application/manifest+json' }
export const GET = async (_: Request, c: { params: Promise<{ site: string; name: string }> }) => {
  const { name } = await c.params
  // On a brand's own address even the oldest browser gets the brand's icon, never ours.
  if (name === 'favicon.ico') { const s = await getStore(parseSite((await c.params).site).slug); return new Response(null, { status: 302, headers: { Location: s?.logo ? `${s.logo}/240.webp` : '/icon.svg', 'Cache-Control': 'public, max-age=86400' } }) }
  return file(c.params, name === 'ucp' ? 'application/json' : (TYPE[name.split('.').pop()!] ?? 'text/plain'), async (s, base) => {
    switch (name) {
      case 'sitemap.xml': return sitemapIndex(s as any, s.url)
      case 'robots.txt': return robots(s as any, s.url, !base && inSearch(s as any))
      // Lets shoppers install the store on their phone, with the brand's own name, colours and icon.
      case 'manifest.webmanifest': return JSON.stringify({
        name: s.name, short_name: s.name.slice(0, 12), id: `${base}/`, start_url: `${base}/`, scope: `${base}/`, display: 'standalone', background_color: s.theme.colors.bg, theme_color: s.theme.colors.bg,
        icons: s.logo ? [{ src: `${s.logo}/480.webp`, sizes: '480x480', type: 'image/webp' }] : [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
      })
      case `${s.seo.indexNowKey}.txt`: return s.seo.indexNowKey!
      // Tells AI shopping agents what they can do here (ucp.dev).
      case 'ucp': return s.seo.hidden || !s.settings.agents ? null : JSON.stringify(ucpProfile(s.url))
      case 'llms.txt': return s.seo.hidden ? null : [`# ${s.name}`, '', `> ${s.seo.description || s.theme.footer.about || 'Online store'}`, '', '## Collections', ...s.collections.map((x) => `- [${x.title}](${s.url}/c/${x.handle})`), '', '## Help', ...s.theme.footer.links.map((l) => `- [${l.label}](${s.url}${l.href})`), '', ...(s.outlets.some((o) => o.address.line1) ? ['## Shops', ...s.outlets.map((o) => `- ${o.name}: ${[o.address.line1, o.address.city, o.pincode].filter(Boolean).join(', ')}`), ''] : []), ...(s.settings.agents ? ['## For AI apps', `- MCP server: ${s.url}/mcp (search products, check delivery to a PIN code, fill a bag, track an order)`, `- Universal Commerce Protocol profile: ${s.url}/.well-known/ucp`, ''] : []), `Full product list: ${s.url}/sitemap.xml`].join('\n')
      default: return null
    }
  })
}
