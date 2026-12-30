import { openapi, rest } from '#core/rest.ts'
import { drop, purgeProducts, tag } from '#web/cache.ts'
import { kick } from '#web/action.ts'
import { whoseKey, bearer } from '#core/keys.ts'

type C = { params: Promise<{ path?: string[] }> }
async function answer(req: Request, { params }: C) {
  const path = `/${((await params).path ?? []).join('/')}`
  if (path === '/openapi.json' && req.method === 'GET') return Response.json(openapi(), { headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' } })
  const products = new Set<number>(); let shop = false
  const r = await rest(req, path, (t) => { t.products?.forEach((p) => products.add(p)); shop ||= !!t.store })
  if (products.size || shop) { const who = await whoseKey(bearer(req.headers)); if (who) { if (products.size <= 50) purgeProducts(who.store.id, [...products]); else drop(tag.catalog(who.store.id)); if (shop) drop(tag.store(who.store.id)) } }
  if (req.method !== 'GET' && r.status < 300) kick()
  return Response.json(r.body, { status: r.status, headers: { 'Cache-Control': 'no-store', ...r.headers } })
}
export { answer as GET, answer as POST, answer as PATCH, answer as PUT, answer as DELETE }
