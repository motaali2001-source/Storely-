'use server'
// Writing help. It only fills in a form; saving stays with the person.
import { limit, type Perm } from '#core/auth.ts'
import { suggestions } from '#core/catalog.ts'
import { read, UserError } from '#core/db.ts'
import { READY } from '#core/marketing.ts'
import { offerText } from '#core/pricing.ts'
import { writeAnswer, writeCampaign, writePost, writeProduct } from '#core/writer.ts'
import type { Discount } from '#core/types.ts'
import { attempt, type State } from '#web/action.ts'
import { edit } from '#web/session.ts'

const T = (x: unknown, n: number) => String(x ?? '').trim().slice(0, n)
const may = async (slug: string, perm: Perm) => { const s = await edit(slug, perm); await limit(`write:${s.store.id}:${s.user.id}`, 30, 600); return s }
export async function aiProduct(slug: string, x: any): Promise<State> {
  return attempt(async () => {
    const s = await may(slug, 'products'), [[k]] = await read(s.store.id, (q) => [suggestions(q, s.store.id)]), L = (v: unknown, n: number) => (Array.isArray(v) ? v : []).slice(0, n)
    return { data: await writeProduct(s.store, { title: T(x?.title, 200), type: T(x?.type, 60), brand: T(x?.brand, 60), notes: T(x?.notes, 1500), description: T(x?.description, 4000), attrs: L(x?.attrs, 20).filter((a) => Array.isArray(a) && T(a[0], 60) && T(a[1], 200)).map((a) => [T(a[0], 60), T(a[1], 200)]), options: L(x?.options, 3).map((o) => ({ name: T(o?.name, 40), values: L(o?.values, 40).map((v) => T(v, 60)) })), images: L(x?.images, 6).map((src) => ({ src: T(src, 300) })), types: k?.types ?? [], tags: k?.tags ?? [] }) }
  })
}
export async function aiCampaign(slug: string, x: any): Promise<State> {
  return attempt(async () => {
    const s = await may(slug, 'discounts'), id = s.store.id, code = T(x?.code, 24), about = T(x?.about, 800), who = T(x?.audience, 40)
    if (about.length < 3) throw new UserError('Say in a few words what it is about.')
    const [[d], [g]] = await read(id, (q) => [q<Discount[]>`select * from discounts where store_id = ${id} and code = ${code.toUpperCase()}`, q<{ name: string }[]>`select name from customer_groups where store_id = ${id} and id = ${Number(/^g:(\d+)$/.exec(who)?.[1]) || 0}`])
    return { data: await writeCampaign(s.store, { channel: x?.channel === 'whatsapp' ? 'whatsapp' : 'email', group: READY[who]?.label ?? g?.name ?? 'Customers', about, offer: d ? offerText(d) : null, now: T(x?.now, 3000) }) }
  })
}
export async function aiAnswer(slug: string, id: number): Promise<State> {
  return attempt(async () => {
    const s = await may(slug, 'products'), [[r]] = await read(s.store.id, (q) => [q`select r.name, r.stars, r.body, p.title from reviews r join products p on p.store_id = r.store_id and p.id = r.product_id where r.store_id = ${s.store.id} and r.id = ${Number(id) || 0}`])
    if (!r) throw new UserError('This review is gone.')
    return { data: await writeAnswer(s.store, { product: r.title, stars: r.stars, name: r.name, text: r.body }) }
  })
}
export async function aiPost(slug: string, x: any): Promise<State> {
  return attempt(async () => {
    const s = await may(slug, 'storefront'), about = T(x?.about, 800)
    if (about.length < 3) throw new UserError('Say in a few words what it is about.')
    const [cs] = await read(s.store.id, (q) => [q<{ title: string; handle: string }[]>`select title, handle from collections where store_id = ${s.store.id} and active order by position limit 40`])
    return { data: await writePost(s.store, { about, title: T(x?.title, 120), now: T(x?.now, 8000), collections: [...cs] }) }
  })
}
