import { findVariants } from '#core/buying.ts'
import { tenant } from '#core/db.ts'
import type { Outlet } from '#core/types.ts'
import { staff } from '#web/session.ts'
/** Sizes and colours for pickers: a barcode or code gives one exact answer, words give a list. */
export async function GET(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await staff((await params).store), p = new URL(req.url).searchParams
  if (!s.can('products') && !s.can('orders')) return Response.json([], { status: 403 })
  const outletId = Number(p.get('outlet')) || undefined
  // At a till only what that shop may sell comes up.
  return Response.json(await tenant(s.store.id, async (q) => { const [shop] = p.get('till') && outletId ? await q<Outlet[]>`select id, kind from outlets where store_id = ${s.store.id} and id = ${outletId}` : []; return findVariants(q, s.store.id, p.get('q') ?? '', { outletId, shop, exact: p.get('exact') === '1' }) }))
}
