import { toCsv } from '#core/catalog.ts'
import { tenant } from '#core/db.ts'
import { env } from '#core/env.ts'
import type { Img, Option } from '#core/types.ts'
import { need } from '#web/session.ts'
/** Same columns as Shopify's product file, so it can be edited in Excel and imported here or anywhere else. */
export async function GET(_: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'products'), id = s.store.id, r = (p: number | null) => (p == null ? '' : p / 100)
  const rows = await tenant(id, (q) => q`select p.handle, p.title, p.description, p.brand, p.type, p.tags, p.status, p.options, p.images, p.hsn, p.seo_title, p.seo_description, v.o1, v.o2, v.o3, v.sku, v.barcode, v.price, v.mrp, v.cost, v.weight_g, v.backorder, v.position, row_number() over (partition by p.id order by v.position, v.id)::int as n,
    coalesce((select sum(i.qty) from inventory i where i.store_id = v.store_id and i.variant_id = v.id), 0)::int as qty from products p join variants v on v.store_id = p.store_id and v.product_id = p.id where p.store_id = ${id} order by p.id, v.position, v.id limit 60000`)
  const src = (i?: Img) => (i ? (i.src.startsWith('/') ? `${env.appUrl}${i.src}` : i.src) + '/1280.webp' : ''), out: unknown[][] = []
  for (const [k, v] of rows.entries()) {
    const f = v.n === 1, o = v.options as Option[], im = v.images as Img[]
    out.push([v.handle, f ? v.title : '', f ? v.description : '', f ? v.brand : '', f ? v.type : '', f ? v.tags.join(', ') : '', f ? v.status : '', f ? (o[0]?.name ?? 'Title') : '', v.o1 ?? 'Default Title', f ? (o[1]?.name ?? '') : '', v.o2, f ? (o[2]?.name ?? '') : '', v.o3, v.sku, v.weight_g, v.qty, v.backorder ? 'continue' : 'deny', r(v.price), r(v.mrp), r(v.cost), v.barcode, src(im[v.n - 1]), im[v.n - 1]?.alt ?? '', f ? v.seo_title : '', f ? v.seo_description : '', f ? v.hsn : ''])
    if (rows[k + 1]?.handle !== v.handle) for (const i of im.slice(v.n)) out.push([v.handle, ...Array(20).fill(''), src(i), i.alt ?? '', '', '', ''])
  }
  return new Response(toCsv(['Handle', 'Title', 'Description', 'Vendor', 'Type', 'Tags', 'Status', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value', 'Variant SKU', 'Variant Grams', 'Variant Inventory Qty', 'Variant Inventory Policy', 'Variant Price', 'Variant Compare At Price', 'Cost per item', 'Variant Barcode', 'Image Src', 'Image Alt Text', 'SEO Title', 'SEO Description', 'HSN'], out), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.store.slug}-products.csv"` } })
}
