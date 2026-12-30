'use server'
import { refresh } from 'next/cache'
import { tenant, UserError } from '#core/db.ts'
import { closeTill, openTill, type SaleQuote } from '#core/desk.ts'
import { money } from '#core/format.ts'
import type { Outlet } from '#core/types.ts'
import { attempt, kick, str, type State } from '#web/action.ts'
import { makeSale, priceSale, rupeesIn } from '#web/counter.ts'
import { edit } from '#web/session.ts'

/** Staff may do everything at any counter, whatever the shop's own people may do. */
const at = async (slug: string, shopId: number) => {
  const s = await edit(slug, 'orders'), [shop] = await tenant(s.store.id, (q) => q<Outlet[]>`select * from outlets where store_id = ${s.store.id} and id = ${shopId} and active`)
  if (!shop) throw new UserError('This shop is gone. Pick another one.')
  return { ...s, shop: { ...shop, rights: [...new Set([...shop.rights, 'bill' as const])] } }
}
export async function tillQuote(slug: string, shopId: number, raw: unknown): Promise<SaleQuote | { error: string }> { try { const s = await at(slug, shopId); return await priceSale(s.store, s.shop, raw, true) } catch (e) { if (e instanceof UserError) return { error: e.message }; throw e } }
export async function tillSell(slug: string, shopId: number, _: State, raw: unknown): Promise<State> { return attempt(async () => { const s = await at(slug, shopId), r = await makeSale(s.store, s.shop, raw, s.actor, true); refresh(); return r }) }
export async function tillDrawer(slug: string, shopId: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await at(slug, shopId)
    if (str(f, 'do') === 'open') { const n = rupeesIn(f, 'float', 'Enter how much change is in it.'); await tenant(s.store.id, (q) => openTill(q, s.store.id, s.shop.id, n, s.actor)); refresh(); return 'The drawer is open' }
    const n = rupeesIn(f, 'counted', 'Enter how much you counted.'), r = await tenant(s.store.id, (q) => closeTill(q, s.store.id, s.shop, n, str(f, 'note'), s.actor)); kick(); refresh(); return r.off ? `Closed. ${money(Math.abs(r.off))} ${r.off < 0 ? 'short' : 'over'}` : 'Closed, and it is right'
  })
}
