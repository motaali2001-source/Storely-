// Saving an offer. The offers page, the assistant and the API all come through here, so the same rules hold everywhere.
import { isUnique, json, UserError, type Q } from './db.ts'
import { audit } from './stores.ts'
import type { Discount } from './types.ts'

export type OfferInput = Pick<Discount, 'code' | 'title' | 'kind' | 'value' | 'min_subtotal' | 'max_off' | 'usage_limit' | 'per_customer' | 'first_order' | 'automatic' | 'starts_at' | 'ends_at' | 'active' | 'collections' | 'products'> & { rule?: { buy?: unknown; get?: unknown; off?: unknown; steps?: unknown }; listed?: boolean }
const whole = (x: unknown, max: number) => { const n = Math.floor(Number(x)); return n >= 1 && n <= max ? n : 0 }
export async function saveOffer(q: Q, storeId: number, i: OfferInput, id: number | null, actor: string): Promise<number> {
  const code = i.code.toUpperCase().replace(/\s+/g, ''), { kind, value } = i, raw = i.rule ?? {}
  if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw new UserError('Use 3 to 24 letters and numbers.', 'code')
  if (!['percent', 'fixed', 'free_shipping', 'bxgy', 'tiers'].includes(kind)) throw new UserError('Pick a kind of discount.', 'kind')
  if (kind === 'percent' && !(value > 0 && value <= 9000)) throw new UserError('Enter a percentage between 1 and 90.', 'value')
  if (kind === 'fixed' && !(value > 0)) throw new UserError('Enter how much to take off.', 'value')
  const rule = kind === 'bxgy' ? { buy: whole(raw.buy, 50), get: whole(raw.get, 50), off: Math.max(0, Math.min(10000, Math.round(Number(raw.off) || 0))) }
    : kind === 'tiers' ? { steps: ((Array.isArray(raw.steps) ? raw.steps : []) as [unknown, unknown][]).map(([n, o]) => [whole(n, 1000), Math.round(Number(o) || 0)] as [number, number]).filter(([n, o]) => n > 1 && o > 0 && o <= 9000).sort((a, b) => a[0] - b[0]).slice(0, 5) } : {}
  if (kind === 'bxgy' && !(rule.buy && rule.get && rule.off)) throw new UserError('Enter how many to buy and how many they get.', 'rule')
  if (kind === 'tiers' && !rule.steps!.length) throw new UserError('Add at least one step, from 2 pieces up and 1% to 90% off.', 'rule')
  if (i.starts_at && i.ends_at && i.ends_at <= i.starts_at) throw new UserError('The end must be after the start.', 'ends_at')
  if (i.automatic && (i.first_order || i.per_customer)) throw new UserError('An automatic discount applies before we know who the shopper is, so it cannot be limited per customer. Turn one of them off.', 'automatic')
  const row = { code, title: i.title.slice(0, 80), kind, value: ['percent', 'fixed'].includes(kind) ? value : 0, min_subtotal: Math.max(0, i.min_subtotal), max_off: kind === 'fixed' || kind === 'free_shipping' ? null : i.max_off, rule: json(rule), collections: i.collections, products: i.products, listed: !!i.listed && !i.automatic, usage_limit: i.usage_limit || null, per_customer: i.per_customer || null, first_order: i.first_order, automatic: i.automatic, starts_at: i.starts_at, ends_at: i.ends_at, active: i.active }
  if ((await q`select 1 from discounts where store_id = ${storeId} and code = ${code} ${id ? q`and id <> ${id}` : q``}`).length) throw new UserError('You already have a discount with this code.', 'code')
  try {
    const [r] = id ? await q`update discounts set ${q(row as any)} where store_id = ${storeId} and id = ${id} returning id` : await q`insert into discounts ${q({ store_id: storeId, ...row } as any)} returning id`
    if (!r) throw new UserError('This offer no longer exists.')
    await audit(q, storeId, actor, id ? 'changed' : 'added', 'discount', code, { kind, value })
    return r.id as number
  } catch (e) { if (isUnique(e)) throw new UserError('You already have a discount with this code.', 'code'); throw e }
}
export async function switchOffer(q: Q, storeId: number, id: number, on: boolean | null, actor: string): Promise<{ code: string; active: boolean } | null> {
  const [d] = await q`update discounts set active = ${on == null ? q`not active` : on} where store_id = ${storeId} and id = ${id} returning code, active`
  if (d) await audit(q, storeId, actor, d.active ? 'turned on' : 'turned off', 'discount', d.code)
  return (d as any) ?? null
}
