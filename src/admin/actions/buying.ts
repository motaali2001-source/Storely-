'use server'
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { countStock, fillBarcodes, receivePurchase, savePurchase, saveSupplier, setPurchase, transferStock } from '#core/buying.ts'
import { tenant, UserError } from '#core/db.ts'
import { plural } from '#core/format.ts'
import { audit } from '#core/stores.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { purgeProducts } from '#web/cache.ts'
import { edit } from '#web/session.ts'

const lines = (f: FormData): { v: number; qty: number; cost: number }[] => { try { const x = JSON.parse(str(f, 'lines') || '[]'); return (Array.isArray(x) ? x : []).slice(0, 500).map((l: any) => ({ v: Number(l?.v) || 0, qty: Math.max(0, Math.floor(Number(l?.qty) || 0)), cost: Math.max(0, Math.round(Number(l?.cost) || 0)) })).filter((l) => l.v > 0) } catch { return [] } }
export async function putSupplier(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'); await tenant(s.store.id, async (q) => { const r = await saveSupplier(q, s.store.id, { name: str(f, 'name'), phone: str(f, 'phone') || null, email: str(f, 'email') || null, gstin: str(f, 'gstin') || null, note: str(f, 'note'), active: id ? flag(f, 'active') : true }, id); await audit(q, s.store.id, s.actor, id ? 'changed' : 'added', 'supplier', r.name) }); refresh(); return 'Supplier saved' })
}
export async function putPurchase(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const s = await edit(slug, 'products'), send = str(f, 'then') === 'order'
    const p = await tenant(s.store.id, async (q) => { const p = await savePurchase(q, s.store.id, { supplierId: int(f, 'supplier'), outletId: int(f, 'outlet'), due: /^\d{4}-\d\d-\d\d$/.test(str(f, 'due')) ? str(f, 'due') : null, note: str(f, 'note'), items: lines(f) }, id, s.actor); if (send) await setPurchase(q, s.store.id, p.id, 'ordered', s.actor); return p })
    if (!id || send) to = `/admin/${slug}/buying/${p.id}`; else refresh()
    return 'Draft saved'
  })
  if (to) redirect(to)
  return r
}
export async function movePurchase(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), to = str(f, 'to') as 'ordered' | 'cancelled' | 'received'; if (!['ordered', 'cancelled', 'received'].includes(to)) throw new UserError('Unknown step.'); await tenant(s.store.id, (q) => setPurchase(q, s.store.id, id, to, s.actor)); refresh(); return { ordered: 'Marked as ordered', cancelled: 'Order cancelled', received: 'Closed. What did not come is left out.' }[to] })
}
export async function gotPurchase(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), r = await tenant(s.store.id, (q) => receivePurchase(q, s.store.id, id, Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith('got:')).map(([k, v]) => [k.slice(4), Number(v) || 0])), s.actor)); purgeProducts(s.store.id, r.productIds); kick(); refresh(); return `${plural(r.pieces, 'piece')} added to stock${r.done ? '. The order is complete.' : ''}` })
}
export async function moveStockBetween(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), items = lines(f), say = await tenant(s.store.id, (q) => transferStock(q, s.store.id, { from: int(f, 'from'), to: int(f, 'to'), items }, s.actor)); const ids = await tenant(s.store.id, (q) => q`select distinct product_id as id from variants where store_id = ${s.store.id} and id = any(${items.map((i) => i.v)}::bigint[])`); purgeProducts(s.store.id, ids.map((r) => r.id)); refresh(); return say })
}
export async function putCount(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), items = lines(f); if (!items.length) throw new UserError('Scan or find at least one product.'); const ids = await tenant(s.store.id, (q) => countStock(q, s.store.id, int(f, 'outlet'), items, s.actor)); purgeProducts(s.store.id, ids); kick(); refresh(); return `${plural(items.length, 'count')} saved` })
}
/** Gives products without a code their own barcode, then opens the sheet of labels. */
export async function makeLabels(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'products'), items = lines(f).filter((l) => l.qty > 0); if (!items.length) throw new UserError('Add at least one product.'); await tenant(s.store.id, (q) => fillBarcodes(q, s.store.id, items.map((i) => i.v))); return { data: `/admin-print/${slug}/labels?size=${encodeURIComponent(str(f, 'size'))}&mrp=${flag(f, 'mrp') ? 1 : 0}&items=${items.map((i) => `${i.v}:${Math.min(200, i.qty)}`).join(',')}` } })
}
