import { tenant } from '#core/db.ts'
import { rider } from '#crew/session.ts'
/** Where the rider is, every 20 seconds while online. Customers see it on their order page. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const s = await rider((await params).slug), from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  if (!s || (from && new URL(from).host !== host)) return new Response(null, { status: 401 })
  const { lat, lng } = await req.json().catch(() => ({}))
  if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) return new Response(null, { status: 422 })
  await tenant(s.store.id, (q) => q`update riders set lat = ${lat}, lng = ${lng}, seen_at = now() where store_id = ${s.store.id} and id = ${s.me.id} and online`)
  return new Response(null, { status: 204 })
}
