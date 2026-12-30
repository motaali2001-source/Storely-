// For the request proxy on Netlify, which has no database: which store an address belongs to, and that a search engine came by.
import { BOTS } from '#core/bots.ts'
import { db } from '#core/db.ts'
import { normalHost } from '#core/hosts.ts'
import { resolveHost } from '#core/stores.ts'
export async function GET(req: Request) {
  const h = normalHost(new URL(req.url).searchParams.get('h') ?? '').slice(0, 253)
  return Response.json(h ? await resolveHost(h) : null, { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate', 'Netlify-CDN-Cache-Control': 'public, durable, max-age=60, stale-while-revalidate=60', 'Netlify-Vary': 'query=h' } })
}
export async function POST(req: Request) {
  const { slug, bot } = await req.json().catch(() => ({}))
  if (typeof slug === 'string' && (bot === 'Other' || BOTS.some(([, n]) => n === bot))) await db`select bump(id, 'bot', ${bot}) from stores where slug = ${slug.slice(0, 80)}`
  return new Response(null, { status: 204 })
}
