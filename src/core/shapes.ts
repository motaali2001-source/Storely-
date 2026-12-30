// How orders, products and customers look to other software. The API and the webhooks both use these, so they always agree.
// Amounts are whole paise: 129900 is ₹1,299. Times are ISO 8601 in UTC. Fields may be added later; none will be renamed or removed in v1.
import { variantsOf } from './catalog.ts'
import type { Q } from './db.ts'
import type { FullOrder } from './orders.ts'
import type { ReturnRow } from './returns.ts'
import type { ReviewRow } from './reviews.ts'
import { abs } from './seo.ts'
import type { Discount, Product, Variant } from './types.ts'

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null)
export const productOut = (p: Product, vs: Variant[], base: string) => ({
  id: p.id, handle: p.handle, title: p.title, description: p.description, brand: p.brand, type: p.type, status: p.status, tags: p.tags, options: p.options, url: `${base}/p/${p.handle}`,
  images: p.images.map((i) => ({ url: abs(base, `${i.src}/1200.webp`), alt: i.alt ?? '' })), attributes: Object.fromEntries(p.attrs), hsn: p.hsn, gst_bps: p.tax_bps, search_title: p.seo_title, search_description: p.seo_description,
  price_from: p.price, price_to: p.price_max, stock: p.stock, available: p.in_stock, sold_30_days: p.sold, rating: p.rating_n ? { average: Math.round((p.rating_sum / p.rating_n) * 100) / 100, count: p.rating_n } : null,
  variants: vs.map((v) => ({ id: v.id, title: v.title, options: [v.o1, v.o2, v.o3].filter((x) => x != null), sku: v.sku, barcode: v.barcode, price: v.price, mrp: v.mrp, cost: v.cost, weight_g: v.weight_g, tracks_stock: v.track, sells_when_empty: v.backorder, stock: v.qty })),
  created_at: iso(p.created_at), updated_at: iso(p.updated_at),
})
export async function loadProducts(q: Q, storeId: number, ids: number[], base: string) {
  if (!ids.length) return []
  const ps = await q<Product[]>`select * from products where store_id = ${storeId} and id = any(${ids}::bigint[]) order by array_position(${ids}::bigint[], id)`
  if (ps.length === 1) return [productOut(ps[0]!, [...(await variantsOf(q, storeId, ps[0]!.id))], base)]
  const vs = await q<Variant[]>`select v.*, coalesce((select sum(greatest(i.qty, 0)) from inventory i join outlets o on o.store_id = i.store_id and o.id = i.outlet_id and o.active where i.store_id = v.store_id and i.variant_id = v.id), 0)::int as qty from variants v where v.store_id = ${storeId} and v.product_id = any(${ids}::bigint[]) order by v.position, v.id`
  return ps.map((p) => productOut(p, vs.filter((v) => v.product_id === p.id), base))
}
export const orderOut = (o: FullOrder, base: string) => ({
  number: o.number, status: o.status, payment_status: o.payment_status, payment_method: o.payment_method, delivery: o.mode, placed_at: iso(o.created_at), paid_at: iso(o.paid_at), delivered_at: iso(o.delivered_at), cancelled_at: iso(o.cancelled_at), updated_at: iso(o.updated_at),
  customer: { id: o.customer_id, name: o.name, phone: o.phone ? `+${o.phone}` : null, email: o.email }, address: { ...o.address, pincode: o.pincode }, promised: o.eta,
  subtotal: o.subtotal, discount: o.discount, discount_code: o.coupon, delivery_charge: o.shipping, payment_fee: o.cod_fee, tax_included: o.tax, total: o.total, store_credit: o.credit, to_pay: o.payment_status === 'unpaid' ? Math.max(0, o.total - o.credit) : 0, refunded: o.refunded, currency: 'INR', note: o.note, staff_note: o.staff_note, tags: o.tags, source: o.source,
  items: o.items.map((i) => ({ id: i.id, product_id: i.product_id, variant_id: i.variant_id, title: i.title, option: i.variant || null, sku: i.sku, hsn: i.hsn, quantity: i.qty, returned: i.returned, price: i.price, discount: i.discount, gst_bps: i.tax_bps, tax_included: i.tax, total: i.total, parcel_id: i.fulfilment_id })),
  parcels: o.parcels.map((p) => ({ id: p.id, status: p.status, shop: { id: p.outlet_id, name: p.outlet }, courier: p.courier, tracking_number: p.awb, tracking_url: p.tracking_url, packed_at: iso(p.packed_at), sent_at: iso(p.picked_at), delivered_at: iso(p.delivered_at) })), customer_page: `${base}/o/${o.token}`,
})
export type CustomerRow = { id: number; name: string | null; phone: string | null; email: string | null; addresses: unknown[]; orders_n: number; spent: number; last_order_at: Date | null; credit: number; news_ok: boolean; tags: string[]; notes: string; created_at: Date }
export const customerOut = (c: CustomerRow) => ({ id: c.id, name: c.name, phone: c.phone ? `+${c.phone}` : null, email: c.email, address: c.addresses[0] ?? null, orders: c.orders_n, spent: Number(c.spent), last_order_at: iso(c.last_order_at), store_credit: c.credit, news: c.news_ok, tags: c.tags, note: c.notes, created_at: iso(c.created_at) })
export const returnOut = (r: ReturnRow) => ({ id: r.id, order_number: r.number, status: r.status, wants: r.wants, reason: r.reason, note: r.note, items: r.items.map((i) => ({ order_item_id: i.i, quantity: i.q, exchange_for_variant_id: i.to ?? null })), amount: r.amount, settled: r.settled, settled_as: r.settled_as, new_order_number: r.new_number, asked_at: iso(r.created_at), closed_at: iso(r.closed_at) })
export const offerOut = (d: Discount) => ({ id: d.id, code: d.code, title: d.title, kind: d.kind, percent: d.kind === 'percent' ? d.value / 100 : null, amount: d.kind === 'fixed' ? d.value : null, rule: d.kind === 'bxgy' || d.kind === 'tiers' ? d.rule : null, min_order: d.min_subtotal, max_off: d.max_off, usage_limit: d.usage_limit, used: d.used, per_customer: d.per_customer, first_order_only: d.first_order, automatic: d.automatic, collection_ids: d.collections, product_ids: d.products, starts_at: iso(d.starts_at), ends_at: iso(d.ends_at), active: d.active })
export const reviewOut = (r: ReviewRow) => ({ id: r.id, product_id: r.product_id, product: r.title, order_number: r.number, name: r.name, stars: r.stars, text: r.body, status: r.status, reply: r.reply, written_at: iso(r.created_at) })
