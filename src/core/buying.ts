// Where stock comes from: suppliers, purchase orders, moving pieces between shops, counting, and "what runs out next".
import { moveStock, setStock } from './catalog.ts'
import { json, UserError, type Q } from './db.ts'
import { money, phone as normPhone, plural } from './format.ts'
import { audit } from './stores.ts'

export type Supplier = { id: number; name: string; phone: string | null; email: string | null; gstin: string | null; note: string; active: boolean; created_at: Date }
export type PurchaseStatus = 'draft' | 'ordered' | 'part' | 'received' | 'cancelled'
export type Purchase = { id: number; supplier_id: number; outlet_id: number; status: PurchaseStatus; due: string | null; note: string; total: number; actor: string; created_at: Date; ordered_at: Date | null; received_at: Date | null }
export type PurchaseItem = { variant_id: number; qty: number; got: number; cost: number; title: string; variant: string; sku: string | null; barcode: string | null; image: string | null; product_id: number; price: number }
export const PURCHASE_STATUS: Record<PurchaseStatus, { label: string; tone: 'info' | 'warn' | 'good' | 'bad' | 'mute' }> = { draft: { label: 'Draft', tone: 'mute' }, ordered: { label: 'Ordered', tone: 'info' }, part: { label: 'Partly received', tone: 'warn' }, received: { label: 'Received', tone: 'good' }, cancelled: { label: 'Cancelled', tone: 'bad' } }

export async function saveSupplier(q: Q, storeId: number, s: { name: string; phone?: string | null; email?: string | null; gstin?: string | null; note?: string; active?: boolean }, id: number | null) {
  const name = s.name.trim().slice(0, 120)
  if (!name) throw new UserError('Enter the supplier’s name.', 'name')
  if (s.phone && !normPhone(s.phone)) throw new UserError('Enter a 10-digit mobile number.', 'phone')
  const row = { name, phone: normPhone(s.phone) ?? null, email: s.email?.trim().toLowerCase() || null, gstin: s.gstin?.trim().toUpperCase() || null, note: (s.note ?? '').slice(0, 1000), active: s.active ?? true }
  const [r] = id ? await q<Supplier[]>`update suppliers set ${q(row as any)} where store_id = ${storeId} and id = ${id} returning *` : await q<Supplier[]>`insert into suppliers ${q({ store_id: storeId, ...row } as any)} returning *`
  if (!r) throw new UserError('Supplier not found.')
  return r
}
export type PurchaseInput = { supplierId: number; outletId: number; due?: string | null; note?: string; items: { v: number; qty: number; cost: number }[] }
export async function savePurchase(q: Q, storeId: number, i: PurchaseInput, id: number | null, actor: string): Promise<Purchase> {
  const items = [...new Map(i.items.filter((x) => x.qty > 0).map((x) => [x.v, { v: x.v, qty: Math.min(100_000, Math.round(x.qty)), cost: Math.max(0, Math.round(x.cost)) }])).values()]
  if (!items.length) throw new UserError('Add at least one product.', 'items')
  if (items.length > 500) throw new UserError('One order can hold up to 500 lines.')
  const [ok] = await q`select (select count(*)::int from suppliers where store_id = ${storeId} and id = ${i.supplierId}) as s, (select count(*)::int from outlets where store_id = ${storeId} and id = ${i.outletId}) as o, (select count(*)::int from variants where store_id = ${storeId} and id = any(${items.map((x) => x.v)}::bigint[])) as v`
  if (!ok!.s) throw new UserError('Choose a supplier.', 'supplier'); if (!ok!.o) throw new UserError('Choose the shop that receives the goods.', 'outlet'); if (ok!.v !== items.length) throw new UserError('One of these products was deleted. Remove it and try again.')
  const row = { supplier_id: i.supplierId, outlet_id: i.outletId, due: i.due || null, note: (i.note ?? '').slice(0, 1000), total: items.reduce((a, x) => a + x.qty * x.cost, 0) }
  const [p] = id ? await q<Purchase[]>`update purchases set ${q(row as any)} where store_id = ${storeId} and id = ${id} and status = 'draft' returning *` : await q<Purchase[]>`insert into purchases ${q({ store_id: storeId, actor, ...row } as any)} returning *`
  if (!p) throw new UserError('Only a draft can be changed.')
  if (id) await q`delete from purchase_items where store_id = ${storeId} and purchase_id = ${id}`
  await q`insert into purchase_items (store_id, purchase_id, variant_id, qty, cost) select ${storeId}, ${p.id}, x.v, x.qty, x.cost from jsonb_to_recordset(${json(items)}) x (v bigint, qty int, cost int)`
  return p
}
export async function setPurchase(q: Q, storeId: number, id: number, to: 'ordered' | 'cancelled' | 'received', actor: string) {
  const from = { ordered: ['draft'], cancelled: ['draft', 'ordered', 'part'], received: ['part'] }[to]
  const [p] = await q`update purchases set status = ${to}, ordered_at = case when ${to} = 'ordered' then now() else ordered_at end, received_at = case when ${to} = 'received' then now() else received_at end where store_id = ${storeId} and id = ${id} and status = any(${from}::text[]) returning id`
  if (!p) throw new UserError('This order has moved on. Refresh the page.')
  await audit(q, storeId, actor, to, 'purchase order', id)
}
/** Goods arrive, all at once or in parts. The price paid becomes the product's cost, which is what profit is worked out from. */
export async function receivePurchase(q: Q, storeId: number, id: number, got: Record<string, number>, actor: string): Promise<{ productIds: number[]; pieces: number; done: boolean }> {
  const [p] = await q<Purchase[]>`select * from purchases where store_id = ${storeId} and id = ${id} for update`
  if (!p || !['draft', 'ordered', 'part'].includes(p.status)) throw new UserError('This order is already closed.')
  const rows = await q`select i.*, v.product_id from purchase_items i join variants v on v.store_id = i.store_id and v.id = i.variant_id where i.store_id = ${storeId} and i.purchase_id = ${id} order by i.variant_id`
  const productIds = new Set<number>()
  let pieces = 0
  for (const r of rows) {
    const n = Math.max(0, Math.min(100_000, Math.floor(Number(got[String(r.variant_id)]) || 0)))
    if (!n) continue
    await moveStock(q, storeId, { variantId: r.variant_id, outletId: p.outlet_id, delta: n }, 'purchase', `PO-${id}`, actor)
    await q`update purchase_items set got = got + ${n} where store_id = ${storeId} and purchase_id = ${id} and variant_id = ${r.variant_id}`
    if (r.cost > 0) await q`update variants set cost = ${r.cost} where store_id = ${storeId} and id = ${r.variant_id} and cost is distinct from ${r.cost}`
    productIds.add(r.product_id); pieces += n
  }
  if (!pieces) throw new UserError('Enter how many pieces arrived.')
  const [left] = await q`select count(*)::int as n from purchase_items where store_id = ${storeId} and purchase_id = ${id} and got < qty`, done = !left!.n
  await q`update purchases set status = ${done ? 'received' : 'part'}, ordered_at = coalesce(ordered_at, now()), received_at = ${done ? new Date() : null} where store_id = ${storeId} and id = ${id}`
  await audit(q, storeId, actor, 'received', 'purchase order', id, { pieces })
  return { productIds: [...productIds], pieces, done }
}
export async function fullPurchase(q: Q, storeId: number, id: number) {
  const [p] = await q<(Purchase & { supplier: string; supplier_phone: string | null; supplier_email: string | null; supplier_gstin: string | null; outlet: string; outlet_address: any })[]>`select p.*, p.due::text as due, s.name as supplier, s.phone as supplier_phone, s.email as supplier_email, s.gstin as supplier_gstin, o.name as outlet, o.address as outlet_address from purchases p join suppliers s on s.store_id = p.store_id and s.id = p.supplier_id join outlets o on o.store_id = p.store_id and o.id = p.outlet_id where p.store_id = ${storeId} and p.id = ${id}`
  if (!p) return null
  const items = await q<PurchaseItem[]>`select i.variant_id, i.qty, i.got, i.cost, p.title, v.title as variant, v.sku, v.barcode, v.price, p.id as product_id, p.images -> 0 ->> 'src' as image from purchase_items i join variants v on v.store_id = i.store_id and v.id = i.variant_id join products p on p.store_id = v.store_id and p.id = v.product_id where i.store_id = ${storeId} and i.purchase_id = ${id} order by p.title, v.position`
  return { ...p, items: [...items] }
}
/** What to tell the supplier, ready to send on WhatsApp or by email. */
export const purchaseText = (p: NonNullable<Awaited<ReturnType<typeof fullPurchase>>>, storeName: string) => `Order PO-${p.id} from ${storeName}\n\n${p.items.map((i) => `${i.qty} × ${i.title}${i.variant !== 'Default' ? ` (${i.variant})` : ''}${i.sku ? `, ${i.sku}` : ''}${i.cost ? `, ${money(i.cost)} each` : ''}`).join('\n')}\n\nTotal: ${money(p.total)}\nDeliver to: ${[p.outlet, p.outlet_address?.line1, p.outlet_address?.city, p.outlet_address?.pincode].filter(Boolean).join(', ')}${p.due ? `\nBy: ${p.due}` : ''}${p.note ? `\n\n${p.note}` : ''}`

/** Moves pieces from one of the brand's shops to another. Both sides change together. */
export async function transferStock(q: Q, storeId: number, t: { from: number; to: number; items: { v: number; qty: number }[] }, actor: string) {
  if (t.from === t.to) throw new UserError('Choose two different shops.')
  const names = new Map((await q`select id, name from outlets where store_id = ${storeId} and id = any(${[t.from, t.to]}::bigint[])`).map((r) => [r.id as number, r.name as string]))
  if (names.size !== 2) throw new UserError('Choose both shops.')
  const items = t.items.filter((x) => x.qty > 0).sort((a, b) => a.v - b.v)
  if (!items.length) throw new UserError('Enter how many pieces to move.')
  for (const x of items) {
    const n = Math.floor(x.qty), [v] = await q`select p.title, v.title as variant, v.track, coalesce(i.qty, 0) as qty, v.product_id from variants v join products p on p.store_id = v.store_id and p.id = v.product_id left join inventory i on i.store_id = v.store_id and i.variant_id = v.id and i.outlet_id = ${t.from} where v.store_id = ${storeId} and v.id = ${x.v}`
    if (!v) throw new UserError('One of these products was deleted.')
    if (v.track && v.qty < n) throw new UserError(`${names.get(t.from)} has only ${Math.max(0, v.qty)} of "${v.title}"${v.variant !== 'Default' ? ` (${v.variant})` : ''}.`)
    await moveStock(q, storeId, { variantId: x.v, outletId: t.from, delta: -n }, 'transfer', `To ${names.get(t.to)}`, actor); await moveStock(q, storeId, { variantId: x.v, outletId: t.to, delta: n }, 'transfer', `From ${names.get(t.from)}`, actor)
  }
  return `${plural(items.reduce((a, x) => a + Math.floor(x.qty), 0), 'piece')} moved to ${names.get(t.to)}`
}
/** A stock count: the number on the shelf wins, and every difference is written down. */
export async function countStock(q: Q, storeId: number, outletId: number, items: { v: number; qty: number }[], actor: string) {
  const [o] = await q`select 1 from outlets where store_id = ${storeId} and id = ${outletId}`
  if (!o) throw new UserError('Shop not found.')
  for (const x of [...items].sort((a, b) => a.v - b.v)) await setStock(q, storeId, x.v, outletId, Math.max(0, x.qty), 'count', actor)
  return (await q`select distinct product_id from variants where store_id = ${storeId} and id = any(${items.map((x) => x.v)}::bigint[])`).map((r) => r.product_id as number)
}

export type Forecast = { variant_id: number; product_id: number; title: string; variant: string; sku: string | null; image: string | null; sold: number; have: number; coming: number; cost: number | null; days: number; order: number }
/** Sales of the last 30 days against what is on the shelf and on its way. `cover`: how many days the next order should last. */
export async function forecast(q: Q, storeId: number, o: { cover?: number; lead?: number; limit?: number } = {}): Promise<Forecast[]> {
  const cover = o.cover ?? 30, lead = o.lead ?? 7
  const rows = await q`with s as (select variant_id, -sum(delta)::int as sold from stock_moves where store_id = ${storeId} and created_at > now() - interval '30 days' and reason in ('order', 'counter', 'cancel', 'refund', 'return', 'door return') group by variant_id having -sum(delta) > 0)
    select s.variant_id, s.sold, v.product_id, p.title, v.title as variant, v.sku, v.cost, p.images -> 0 ->> 'src' as image, coalesce(i.have, 0)::int as have, coalesce(c.coming, 0)::int as coming
    from s join variants v on v.store_id = ${storeId} and v.id = s.variant_id and v.track and not v.backorder join products p on p.store_id = v.store_id and p.id = v.product_id and p.status = 'active'
      left join lateral (select sum(greatest(qty, 0)) as have from inventory i where i.store_id = v.store_id and i.variant_id = v.id) i on true
      left join lateral (select sum(greatest(x.qty - x.got, 0)) as coming from purchase_items x join purchases h on h.store_id = x.store_id and h.id = x.purchase_id and h.status in ('ordered', 'part') where x.store_id = v.store_id and x.variant_id = v.id) c on true
    order by (coalesce(i.have, 0) + coalesce(c.coming, 0)) * 30.0 / s.sold, s.sold desc limit ${o.limit ?? 100}`
  return rows.map((r) => { const rate = r.sold / 30; return { ...r, days: Math.floor(r.have / rate), order: Math.max(0, Math.ceil(rate * (cover + lead) - r.have - r.coming)) } as unknown as Forecast })
}

// ───── Barcodes ─────
// Code 128, set B: each character is 6 widths of bar and gap. Prints sharp at any size because it is drawn, not a picture.
const BARS = '212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232'
const widths = (i: number) => (i === 106 ? '2331112' : BARS.slice(i * 6, i * 6 + 6))
export function code128(text: string): { d: string; w: number } | null {
  if (!/^[\x20-\x7e]{1,40}$/.test(text)) return null
  const codes = [104, ...[...text].map((c) => c.charCodeAt(0) - 32)], sum = codes.reduce((a, c, i) => a + c * Math.max(1, i), 0) % 103
  let x = 10, d = ''
  for (const c of [...codes, sum, 106]) [...widths(c)].forEach((w, i) => { if (i % 2 === 0) d += `M${x} 0h${w}v40h-${w}z`; x += Number(w) })
  return { d, w: x + 10 }
}
/** A barcode for a product that came without one: 13 digits starting with 2, the range kept free for a shop's own use. */
export function ownBarcode(variantId: number): string {
  const s = `2${String(variantId).padStart(11, '0')}`.slice(0, 12), sum = [...s].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0)
  return s + ((10 - (sum % 10)) % 10)
}
export type Found = { id: number; product_id: number; title: string; variant: string; sku: string | null; barcode: string | null; price: number; mrp: number | null; cost: number | null; image: string | null; qty: number; track: boolean }
const found = (q: Q, outletId?: number) => q`v.id, v.product_id, p.title, v.title as variant, v.sku, v.barcode, v.price, v.mrp, v.cost, v.track, p.images -> 0 ->> 'src' as image, coalesce((select sum(i.qty) from inventory i where i.store_id = v.store_id and i.variant_id = v.id ${outletId ? q`and i.outlet_id = ${outletId}` : q``}), 0)::int as qty`
/** A scan is an exact match on the barcode or the shop's own code. Typing falls back to the name. */
export async function findVariants(q: Q, storeId: number, raw: string, o: { outletId?: number; limit?: number; exact?: boolean; shop?: { id: number; kind: string } } = {}): Promise<Found[]> {
  const s = raw.trim().slice(0, 60), mine = !o.shop ? q`` : o.shop.kind === 'partner' ? q`and p.outlet_id = ${o.shop.id}` : q`and (p.outlet_id is null or p.outlet_id = ${o.shop.id})`
  // The same code comes as 12 digits from one scanner and as 13, with a zero in front, from another.
  const same = /^\d{12}$/.test(s) ? `0${s}` : /^0\d{12}$/.test(s) ? s.slice(1) : s
  if (!s) return []
  const hit = await q<Found[]>`select ${found(q, o.outletId)} from variants v join products p on p.store_id = v.store_id and p.id = v.product_id and p.status <> 'archived' ${mine} where v.store_id = ${storeId} and v.id in (select id from variants where store_id = ${storeId} and barcode = ${s} union select id from variants where store_id = ${storeId} and barcode = ${same} union select id from variants where store_id = ${storeId} and sku = ${s}) limit 10`
  if (hit.length || o.exact) return [...hit]
  return [...(await q<Found[]>`select ${found(q, o.outletId)} from (select id, title, outlet_id, images, store_id from my_products p where store_id = ${storeId} and status ${o.shop ? q`<> 'archived'` : q`= 'active'`} ${mine} and title ilike ${'%' + s.replace(/[%_\\]/g, '\\$&') + '%'} order by sold desc, id desc limit 12) p join variants v on v.store_id = p.store_id and v.product_id = p.id order by p.title, v.position limit ${o.limit ?? 40}`)]
}
export type Label = { id: number; title: string; variant: string; price: number; mrp: number | null; code: string }
export const labelRows = async (q: Q, storeId: number, ids: number[]): Promise<Label[]> => (await q`select v.id, p.title, v.title as variant, v.price, v.mrp, v.barcode, v.sku from variants v join products p on p.store_id = v.store_id and p.id = v.product_id where v.store_id = ${storeId} and v.id = any(${ids}::bigint[]) order by p.title, v.position`).map((r) => ({ id: r.id, title: r.title, variant: r.variant === 'Default' ? '' : r.variant, price: r.price, mrp: r.mrp, code: r.barcode || r.sku || ownBarcode(r.id) }))
/** Gives every size and colour without a barcode one of its own, so labels and the scanner work straight away. */
export async function fillBarcodes(q: Q, storeId: number, ids: number[]) {
  for (const r of await q`select id from variants where store_id = ${storeId} and id = any(${ids}::bigint[]) and barcode is null and sku is null for update`) await q`update variants set barcode = ${ownBarcode(r.id)} where store_id = ${storeId} and id = ${r.id}`
}
