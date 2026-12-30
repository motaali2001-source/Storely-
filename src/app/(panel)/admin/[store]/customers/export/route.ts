import { toCsv } from '#core/catalog.ts'
import { tenant } from '#core/db.ts'
import { audit } from '#core/stores.ts'
import { need } from '#web/session.ts'
export async function GET(_: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'customers'), id = s.store.id
  const rows = await tenant(id, async (q) => { await audit(q, id, s.user.name, 'exported', 'customers'); return q`select * from customers where store_id = ${id} order by id limit 100000` })
  return new Response(toCsv(['Name', 'Phone', 'Email', 'City', 'State', 'PIN', 'Orders', 'Spent', 'Last order', 'WhatsApp updates', 'News and offers', 'Store credit', 'Tags', 'Notes'], rows.map((c) => [c.name, c.phone && `+${c.phone}`, c.email, c.addresses[0]?.city, c.addresses[0]?.state, c.addresses[0]?.pincode, c.orders_n, Number(c.spent) / 100, c.last_order_at?.toISOString().slice(0, 10), c.whatsapp_ok ? 'yes' : 'no', c.news_ok ? 'yes' : 'no', c.credit / 100, c.tags.join(', '), c.notes])), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.store.slug}-customers.csv"` } })
}
