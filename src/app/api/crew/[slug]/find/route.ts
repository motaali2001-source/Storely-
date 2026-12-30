import { findVariants } from '#core/buying.ts'
import { tenant } from '#core/db.ts'
import { seller } from '#crew/session.ts'
/** Products for the shop's till. A shop finds only what it may sell. What we paid for a piece stays with the store. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const s = await seller((await params).slug), p = new URL(req.url).searchParams
  if (!s) return Response.json([], { status: 401 })
  const list = await tenant(s.store.id, (q) => findVariants(q, s.store.id, p.get('q') ?? '', { outletId: s.me.id, shop: s.me, exact: p.get('exact') === '1' }))
  return Response.json(list.map((v) => ({ ...v, cost: null })), { headers: { 'Cache-Control': 'no-store' } })
}
