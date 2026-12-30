// Decides, for every request, which store (or the platform itself) it belongs to.
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server'
import { botName } from '#core/bots.ts'
import { env } from '#core/env.ts'
import type { HostHit } from '#core/stores.ts'

const platform = new Set([env.platformDomain, `www.${env.platformDomain}`, new URL(env.appUrl).hostname, 'localhost', '127.0.0.1'])
const lent = (host: string) => (env.host === 'vercel' && host.endsWith('.vercel.app')) || (env.host === 'netlify' && host.endsWith('.netlify.app'))
const FILTER = /^(sort|min|max|stock|off|brand|f\..+)$/

// Netlify runs this file near the visitor, far from the database and without its driver. There it asks a small address of
// our own, and Netlify keeps the answers for a minute. The build drops the half that is not used.
async function storeAt(host: string, from: string): Promise<HostHit> {
  if (process.env.HOSTED_ON !== 'netlify') return (await import('#core/stores.ts')).resolveHost(host)
  const r = await fetch(new URL(`/api/host?h=${encodeURIComponent(host)}`, from))
  if (!r.ok) throw new Error(`Could not look up ${host}: ${r.status}`)
  return r.json()
}
async function count(slug: string, bot: string, from: string) {
  if (process.env.HOSTED_ON !== 'netlify') { const { db } = await import('#core/db.ts'); await db`select bump(id, 'bot', ${bot}) from stores where slug = ${slug}` } else await fetch(new URL('/api/host', from), { method: 'POST', body: JSON.stringify({ slug, bot }) })
}

export async function proxy(req: NextRequest, ev: NextFetchEvent) {
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(':')[0]!.toLowerCase()
  const url = req.nextUrl.clone(), path = url.pathname
  // Internal routes, and the addresses scanners try on every website, never reach the app.
  if (/^\/(site|crew)(\/|$)|\.(php|aspx?|env|git|sql|bak|cgi|ini)\b|\/wp-|\/\.(?!well-known)/i.test(path)) return new NextResponse('Not found', { status: 404 })

  // The notification worker is the same file on every address.
  if (path === '/sw.js') return NextResponse.next()

  let site: string, rest: string
  if (platform.has(host) || lent(host)) {
    const m = /^\/s\/([a-z0-9][a-z0-9-]*)(\/.*)?$/.exec(path)
    if (!m) {
      // Sends signed-out visitors to the sign-in page without rendering anything. Every page still checks for itself.
      if (/^\/(admin|admin-print|admin-preview|ops)(\/|$)/.test(path) && !req.cookies.has('sid')) { url.pathname = '/login'; url.search = `?next=${encodeURIComponent(path)}`; return NextResponse.redirect(url) }
      return NextResponse.next()
    }
    site = `${m[1]}~p`; rest = m[2] ?? '/'
  } else {
    const hit = await storeAt(host, req.url)
    if (!hit) { url.pathname = '/no-store'; return NextResponse.rewrite(url, { status: 404 }) }
    // One address per store: Google never sees the same page on two domains.
    if (hit.primary && hit.primary !== host) return NextResponse.redirect(`https://${hit.primary}${path}${url.search}`, 301)
    site = hit.slug; rest = path
  }
  const bot = botName(req.headers.get('user-agent'))
  if (bot && req.method === 'GET' && !lent(host)) ev.waitUntil(count(site.replace('~p', ''), bot, req.url).catch(() => {}))

  if (/^\/(seller|rider)(\/|$)/.test(rest)) url.pathname = `/crew/${site}${rest}`
  // Plain collection pages are cached files. Only filtered or sorted views are rendered on demand.
  else if (rest.startsWith('/c/') && [...url.searchParams.keys()].some((k) => FILTER.test(k))) url.pathname = `/site/${site}/browse/${rest.split('/')[2]}`
  else if (/^\/([a-z0-9]{16,64}\.txt|llms\.txt|robots\.txt|sitemap\.xml|manifest\.webmanifest|favicon\.ico)$/.test(rest)) url.pathname = `/site/${site}/files${rest}`
  else if (rest === '/.well-known/ucp') url.pathname = `/site/${site}/files/ucp`
  else url.pathname = `/site/${site}${rest === '/' ? '' : rest}`
  return NextResponse.rewrite(url)
}
export const config = { matcher: ['/((?!_next/|api/|media/|fonts/|scan/|landing/|icon\\.svg).*)'] }
