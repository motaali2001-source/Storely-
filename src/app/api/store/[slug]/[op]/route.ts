import { UserError } from '#core/db.ts'
import { getStore } from '#web/data.ts'
import { open, shop } from '#web/shop.ts'

type C = { params: Promise<{ slug: string; op: string }> }
export async function POST(req: Request, { params }: C) {
  const { slug, op } = await params, fn = Object.hasOwn(shop, op) ? shop[op] : undefined, store = await getStore(slug)
  if (!fn || !store) return Response.json({ error: 'Not found' }, { status: 404 })
  // Browsers always say which site a request came from. Another site may not act for our shopper.
  const from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  if (from && (!URL.canParse(from) || new URL(from).host !== host)) return Response.json({ error: 'Not allowed' }, { status: 403 })
  const raw = await req.text()
  if (raw.length > 20_000) return Response.json({ error: 'Too large' }, { status: 413 })
  try { return Response.json(await fn(store, raw ? JSON.parse(raw) : {})) } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message, field: e.field }, { status: 422 })
    if (e instanceof SyntaxError) return Response.json({ error: 'Bad request' }, { status: 400 })
    console.error(`[shop:${op}]`, e)
    return Response.json({ error: 'Something went wrong on our side. Try again in a moment.' }, { status: 500 })
  }
}
export async function GET(req: Request, { params }: C) {
  const { slug, op } = await params, fn = Object.hasOwn(open, op) ? open[op] : undefined, store = fn ? await getStore(slug) : null
  if (!fn || !store) return Response.json({ error: 'Not found' }, { status: 404 })
  return Response.json(await fn(store, new URL(req.url).searchParams), { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' } })
}
