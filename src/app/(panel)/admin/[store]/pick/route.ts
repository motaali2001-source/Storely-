import { tenant } from '#core/db.ts'
import { productIds } from '#core/find.ts'
import { staff } from '#web/session.ts'
/** Products for pickers. An empty search shows the newest ones. */
export async function GET(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await staff((await params).store), id = s.store.id, t = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 60)
  if (!s.can('products') && !s.can('storefront')) return Response.json([], { status: 403 })
  return Response.json(await tenant(id, (q) => q`select id, title, images -> 0 ->> 'src' as image, price, status from products where store_id = ${id} and status in ('active', 'draft') ${t ? q`and id in ${productIds(q, id, t)}` : q``} order by updated_at desc, id desc limit 30`))
}
