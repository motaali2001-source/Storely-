'use server'
// The shop app's counter: bills, the drawer, returns, new products, and notifications for shops and riders.
import { refresh } from 'next/cache'
import { headers } from 'next/headers'
import { limit } from '#core/auth.ts'
import { suggestions } from '#core/catalog.ts'
import { read, tenant, UserError } from '#core/db.ts'
import { addFromShelf, allowed, billFor, closeTill, counterReturn, mustBe, openTill, type SaleQuote } from '#core/desk.ts'
import { money, paise } from '#core/format.ts'
import { ownPhotos } from '#core/images.ts'
import { dropSub, saveSub } from '#core/push.ts'
import { returnable } from '#core/returns.ts'
import { storeById, usage } from '#core/stores.ts'
import type { Order, Store } from '#core/types.ts'
import { writeProduct } from '#core/writer.ts'
import { attempt, kick, str, type State } from '#web/action.ts'
import { now, purgeProducts, tag } from '#web/cache.ts'
import { lowerOk, makeSale, priceSale, rupeesIn } from '#web/counter.ts'
import { sendMoney } from '#web/refund.ts'
import { must, rider, seller } from './session.ts'

/** The full store, freshly read: money is never worked out from a cached copy. A store whose plan has ended keeps selling online, and keeps selling here. */
const desk = async (slug: string) => { const s = await must(seller(slug)), store = await storeById(s.store.id); if (!store || store.status === 'suspended') throw new UserError('This store is closed at the moment.'); return { ...s, store } }
export async function crewQuote(slug: string, raw: unknown): Promise<SaleQuote | { error: string }> { try { const s = await desk(slug); return await priceSale(s.store, s.me, raw, lowerOk(s.me)) } catch (e) { if (e instanceof UserError) return { error: e.message }; throw e } }
export async function crewSell(slug: string, _: State, raw: unknown): Promise<State> { return attempt(async () => { const s = await desk(slug), r = await makeSale(s.store, s.me, raw, s.actor, lowerOk(s.me)); refresh(); return r }) }
export async function crewDrawer(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await desk(slug); mustBe(s.me, 'bill')
    if (str(f, 'do') === 'open') { const n = rupeesIn(f, 'float', 'Enter how much change is in it.'); await tenant(s.store.id, (q) => openTill(q, s.store.id, s.me.id, n, s.actor)); refresh(); return 'The drawer is open' }
    const n = rupeesIn(f, 'counted', 'Enter how much you counted.'), r = await tenant(s.store.id, (q) => closeTill(q, s.store.id, s.me, n, str(f, 'note'), s.actor)); kick(); refresh(); return r.off ? `Closed. ${money(Math.abs(r.off))} ${r.off < 0 ? 'short' : 'over'}` : 'Closed, and it is right'
  })
}

// ───── Returns ─────
export type Back = { number: number; phone4: string; name: string; credit: boolean; money: boolean; paid: string; items: { id: number; title: string; variant: string; image: string | null; left: number; each: number; final: boolean }[] }
export async function crewFindBill(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await desk(slug), number = Number(str(f, 'number').replace(/\D/g, '')), phone4 = str(f, 'phone4'); mustBe(s.me, 'returns')
    // Ten tries in ten minutes: enough for typing mistakes, too few to guess phone numbers.
    await limit(`bill:${s.store.id}:${s.me.id}`, 30, 600); await limit(`bill:${s.store.id}:${number}`, 10, 600)
    const data = await tenant(s.store.id, async (q): Promise<Back> => {
      const o = await billFor(q, s.store.id, s.me, number, phone4), r = await returnable(q, s.store, o as unknown as Order)
      if (!r.open) throw new UserError(o.status === 'delivered' ? `Returns are open for ${s.store.settings.returnDays} days after buying. This one is older.` : 'This order has not reached the customer yet.')
      return { number, phone4, name: o.name, credit: !!o.customer_id, money: allowed(s.me, 'money'), paid: o.payment_method, items: r.items.filter((i) => i.left > 0).map((i) => ({ id: i.id, title: i.title, variant: i.variant, image: i.image, left: i.left, each: Math.round(i.total / i.qty), final: i.final })) }
    })
    if (!data.items.length) throw new UserError('Everything on this bill has already come back.', 'number')
    return { data }
  })
}
export async function crewTakeBack(slug: string, x: { number: number; phone4: string; items: { i: number; q: number }[]; reason: string; restock: boolean; as: 'refund' | 'credit' }): Promise<State> {
  return attempt(async () => {
    const s = await desk(slug); await limit(`bill:${s.store.id}:${Number(x.number)}`, 10, 600)
    const pay = sendMoney(s.store.id, false), r = await counterReturn(s.store, s.me, { number: Number(x.number) || 0, phone4: String(x.phone4 ?? ''), items: (Array.isArray(x.items) ? x.items : []).slice(0, 60).map((i) => ({ i: Number(i?.i) || 0, q: Math.floor(Number(i?.q)) || 0 })), reason: String(x.reason ?? '').slice(0, 120), restock: !!x.restock, as: x.as === 'credit' ? 'credit' : 'refund' }, s.actor, pay.send)
    purgeProducts(s.store.id, r.productIds); kick(); refresh()
    return { data: { done: r.done, amount: r.amount, online: pay.through(), unsure: r.unsure } }
  })
}

// ───── New products ─────
export async function crewWrite(slug: string, x: any): Promise<State> {
  return attempt(async () => {
    const s = await desk(slug), sid = s.store.id; mustBe(s.me, 'add'); if ((await usage(s.store)).locked) throw new UserError('The store’s plan has ended, so writing help is off.')
    await limit(`write:${sid}:shop${s.me.id}`, 30, 600); const [[k]] = await read(sid, (q) => [suggestions(q, sid)])
    return { data: await writeProduct(s.store as Store, { title: String(x?.title ?? '').slice(0, 200), notes: String(x?.notes ?? '').slice(0, 600), images: ownPhotos(sid, x?.images, 4), types: k?.types ?? [], tags: k?.tags ?? [] }) }
  })
}
export async function crewAdd(slug: string, _: State, x: any): Promise<State> {
  return attempt(async () => {
    const s = await desk(slug), sid = s.store.id, u = await usage(s.store), price = paise(x?.price), mrp = paise(x?.mrp); mustBe(s.me, 'add')
    if (u.locked) throw new UserError('The store’s plan has ended. Ask them to choose a new one.'); if (u.plan.product_limit != null && u.products >= u.plan.product_limit) throw new UserError('The store has reached the number of products in its plan. Tell them.')
    if (price == null) throw new UserError('Enter a price.', 'price'); await limit(`add:${sid}:${s.me.id}`, 60, 3600)
    const p = await addFromShelf(s.store, s.me, { title: String(x?.title ?? ''), description: String(x?.description ?? '').slice(0, 6000), type: String(x?.type ?? '').slice(0, 60), tags: (Array.isArray(x?.tags) ? x.tags : []).map((t: unknown) => String(t).slice(0, 60)).slice(0, 12), price, mrp, barcode: String(x?.barcode ?? '').trim().slice(0, 40) || null, option: String(x?.option ?? 'Size'), sizes: (Array.isArray(x?.sizes) ? x.sizes : []).slice(0, 40).map((z: any) => ({ name: String(z?.name ?? ''), qty: Number(z?.qty) || 0 })), images: ownPhotos(sid, x?.images, 8), seo_title: String(x?.seo_title ?? '').slice(0, 120), seo_description: String(x?.seo_description ?? '').slice(0, 320) }, s.actor)
    now(tag.catalog(sid), tag.product(sid, p.id)); kick(); refresh(); return { ok: p.status === 'active' ? 'Added, and shoppers can see it' : 'Added. The store checks it and makes it live', data: { title: p.title, live: p.status === 'active' } }
  })
}

// ───── Notifications ─────
const who = async (slug: string, kind: 'seller' | 'rider') => (kind === 'seller' ? must(seller(slug)) : must(rider(slug))) as Promise<{ store: { id: number }; me: { id: number } }>
export async function crewBellOn(slug: string, kind: 'seller' | 'rider', sub: unknown): Promise<State> { return attempt(async () => { const s = await who(slug, kind); await saveSub(kind, s.me.id, s.store.id, sub, (await headers()).get('user-agent')); return kind === 'rider' ? 'You will hear about new deliveries' : 'You will hear about new orders' }) }
export async function crewBellOff(slug: string, kind: 'seller' | 'rider', endpoint: string): Promise<State> { return attempt(async () => { const s = await who(slug, kind); await dropSub(kind, s.me.id, String(endpoint)) }) }
