import { toCsv } from '#core/catalog.ts'
import { tenant } from '#core/db.ts'
import { taxInside } from '#core/pricing.ts'
import { orderWhere, METHOD } from '#admin/orders.ts'
import { ORDER_STATUS, PAY_STATUS, type OrderStatus } from '#core/types.ts'
import { need } from '#web/session.ts'
export async function GET(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'orders'), sp = Object.fromEntries(new URL(req.url).searchParams), id = s.store.id
  const rows = await tenant(id, (q) => q`select o.*, (select string_agg(i.qty || ' x ' || i.title || case when i.variant <> '' then ' (' || i.variant || ')' else '' end, '; ' order by i.id) from order_items i where i.store_id = o.store_id and i.order_id = o.id) as what,
    (select string_agg(coalesce(f.courier || ' ' || f.awb, ''), '; ') from fulfilments f where f.store_id = o.store_id and f.order_id = o.id) as ship from my_orders o where ${orderWhere(q, id, sp)} order by o.created_at desc limit 20000`)
  const r = (p: number) => p / 100, t = (d: Date) => new Date(d).toLocaleString('sv-SE', { timeZone: s.store.timezone })
  const csv = toCsv(['Order', 'Date', 'Status', 'Payment', 'Paid by', 'Customer', 'Phone', 'Email', 'Address', 'City', 'State', 'PIN', 'Items', 'Subtotal', 'Discount', 'Code', 'Delivery and COD charge', 'GST', 'Total', 'Refunded', 'Source', 'Courier', 'Note'],
    rows.map((o) => [o.number, t(o.created_at), ORDER_STATUS[o.status as OrderStatus].label, PAY_STATUS[o.payment_status as 'paid'].label, METHOD[o.payment_method], o.name, `+${o.phone}`, o.email, [o.address.line1, o.address.line2].filter(Boolean).join(', '), o.address.city, o.address.state, o.pincode, o.what, r(o.subtotal), r(o.discount), o.coupon, r(o.shipping + o.cod_fee), r(o.tax + taxInside(o.shipping + o.cod_fee, o.fee_bps)), r(o.total), r(o.refunded), o.source, o.ship, o.note]))
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.store.slug}-orders.csv"` } })
}
