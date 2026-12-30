// What the till may ask for, wherever it is open: in the shop app or in the admin.
import 'server-only'
import { getConn } from '#core/connect.ts'
import { read, tenant, UserError } from '#core/db.ts'
import { allowed, mustBe, quoteSale, sellAt, type SaleQuote } from '#core/desk.ts'
import { paise, phone } from '#core/format.ts'
import { cleanItems } from '#core/orders.ts'
import type { Outlet, Store } from '#core/types.ts'
import type { Quick, SaleIn, TillShop } from '#admin/till.tsx'
import type { State } from './action.ts'
import { kick } from './action.ts'
import { purgeProducts } from './cache.ts'

type Shop = Pick<Outlet, 'id' | 'name' | 'kind' | 'rights' | 'upi'>
const S = (x: unknown, n: number) => String(x ?? '').trim().slice(0, n)
export function cleanSale(x: any): SaleIn {
  const key = S(x?.key, 64)
  if (!/^[a-f0-9]{16,64}$/.test(key)) throw new UserError('Reload this page and try again.')
  return { key, items: cleanItems(x?.items), phone: S(x?.phone, 20), name: S(x?.name, 80), coupon: S(x?.coupon, 40), off: Math.max(0, Math.round(Number(x?.off) || 0)), useCredit: !!x?.useCredit, paidBy: ['cash', 'upi', 'card'].includes(x?.paidBy) ? x.paidBy : 'cash', ref: S(x?.ref, 60), by: S(x?.by, 40), total: Number.isInteger(x?.total) ? x.total : -1 }
}
/** `lower`: whether this person may take money off by hand. */
export async function priceSale(store: Store, shop: Shop, raw: unknown, lower: boolean): Promise<SaleQuote | { error: string }> {
  try { const i = cleanSale(raw); mustBe(shop, 'bill'); return await quoteSale(store, shop, { items: i.items, coupon: i.coupon, extraOff: lower ? i.off : 0, phone: i.phone, useCredit: i.useCredit }) } catch (e) { if (e instanceof UserError) return { error: e.message }; console.error('[till]', e); return { error: 'The price could not be worked out. Try again.' } }
}
export async function makeSale(store: Store, shop: Shop, raw: unknown, actor: string, lower: boolean): Promise<State> {
  const i = cleanSale(raw); mustBe(shop, 'bill')
  if (i.phone && !phone(i.phone)) throw new UserError('Enter a 10-digit mobile number, or leave it empty.', 'phone')
  if (i.off && !lower) throw new UserError('The store has not switched on discounts by hand for your shop.')
  const { order: o, productIds } = await sellAt(store, shop, { key: i.key, items: i.items, coupon: i.coupon, extraOff: i.off, phone: i.phone || null, name: i.name, useCredit: i.useCredit, paidBy: i.paidBy, ref: i.ref || null, staff: i.by || actor, expectedTotal: i.total })
  purgeProducts(store.id, productIds); kick()
  return { data: { number: o.number, token: o.token, total: o.total, due: o.total - o.credit, paidBy: o.payment_method, phone: o.phone || null } }
}
/** Best sellers of this counter, for a tap instead of a scan. */
export async function quickPicks(storeId: number, shop: Pick<Outlet, 'id' | 'kind'>, n = 12): Promise<Quick[]> {
  const [rows] = await read(storeId, (q) => [q<any[]>`select p.id, p.title, p.images -> 0 ->> 'src' as image, x.vs from (select id, title, images from products where store_id = ${storeId} and status = 'active' and ${shop.kind === 'partner' ? q`outlet_id = ${shop.id}` : q`(outlet_id is null or outlet_id = ${shop.id})`} order by sold desc, id desc limit ${n}) p
    cross join lateral (select jsonb_agg(jsonb_build_object('id', v.id, 'product_id', p.id, 'title', p.title, 'variant', v.title, 'sku', v.sku, 'barcode', v.barcode, 'price', v.price, 'mrp', v.mrp, 'cost', null, 'track', v.track, 'image', p.images -> 0 ->> 'src', 'qty', coalesce((select qty from inventory i where i.store_id = ${storeId} and i.variant_id = v.id and i.outlet_id = ${shop.id}), 0)) order by v.position) as vs from variants v where v.store_id = ${storeId} and v.product_id = p.id) x`])
  return rows.filter((r) => r.vs?.length).map((r) => ({ title: r.title, image: r.image, from: Math.min(...r.vs.map((v: any) => v.price)), one: r.vs.length === 1 ? r.vs[0] : null }))
}
/** A partner is paid on its own UPI ID, never on the store's. */
export async function tillShop(store: Pick<Store, 'id' | 'name'>, shop: Shop, lower: boolean): Promise<TillShop> {
  const c = shop.upi || shop.kind === 'partner' ? null : await tenant(store.id, (q) => getConn(q, store.id, 'payment', 'upi')), id = shop.upi || (c?.enabled && (c.settings.upiId as string)) || null
  return { id: shop.id, name: shop.name, upi: id ? { id, name: shop.kind === 'partner' ? shop.name : store.name } : null, lower }
}
export const lowerOk = (shop: Pick<Outlet, 'rights'>) => allowed(shop, 'money')
export const rupeesIn = (f: FormData, k: string, what: string) => { const n = paise(f.get(k)); if (n == null || n < 0 || n > 1e9) throw new UserError(what, k); return n }
