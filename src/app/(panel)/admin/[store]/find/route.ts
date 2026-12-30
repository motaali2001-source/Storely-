import { tenant } from '#core/db.ts'
import { hasWords, productIds } from '#core/find.ts'
import { money, phonePretty } from '#core/format.ts'
import { staff } from '#web/session.ts'
export async function GET(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await staff((await params).store), q0 = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 60), id = s.store.id, base = `/admin/${s.store.slug}`
  if (q0.length < 2) return Response.json([])
  const [o, p, c] = await tenant(id, (q) => Promise.all([
    s.can('orders') ? q`select number, name, total, status from my_orders where store_id = ${id} ${hasWords(q, 'find', q0)} order by created_at desc limit 5` : [], s.can('products') ? q`select id, title, price from products where store_id = ${id} and id in ${productIds(q, id, q0)} order by updated_at desc limit 5` : [],
    s.can('customers') ? q`select id, name, phone from my_customers where store_id = ${id} ${hasWords(q, 'find', q0)} order by last_order_at desc nulls last limit 4` : []] as any)) as any[][]
  return Response.json([...o!.map((x) => ({ label: `#${x.number} ${x.name}`, note: money(x.total), href: `${base}/orders/${x.number}` })), ...p!.map((x) => ({ label: x.title, note: money(x.price), href: `${base}/products/${x.id}` })), ...c!.map((x) => ({ label: x.name ?? 'No name', note: phonePretty(x.phone), href: `${base}/customers/${x.id}` }))])
}
