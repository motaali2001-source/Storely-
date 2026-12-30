'use server'
import { redirect } from 'next/navigation'
import { refresh } from 'next/cache'
import { limit } from '#core/auth.ts'
import { getConn } from '#core/connect.ts'
import { eraseCustomer } from '#core/customers.ts'
import { isUnique, json, tenant, UserError } from '#core/db.ts'
import { first, paise, phone } from '#core/format.ts'
import { cartLink } from '#core/handlers.ts'
import { saveOffer, switchOffer } from '#core/offers.ts'
import { audit, primaryDomain, storeUrl } from '#core/stores.ts'
import type { Discount } from '#core/types.ts'
import { EVENTS, sendTemplate } from '#core/whatsapp.ts'
import { attempt, flag, int, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { edit } from '#web/session.ts'

/** "2026-12-31T18:00" typed in India → the exact moment. */
const when = (f: FormData, k: string) => { const v = str(f, k); return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v) ? new Date(`${v}:00+05:30`) : null }
export async function putDiscount(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'discounts'), kind = str(f, 'kind') as Discount['kind'], raw = str(f, 'value'), rule = (() => { try { return JSON.parse(str(f, 'rule') || '{}') } catch { return {} } })(), list = (k: string) => str(f, k).split(',').map(Number).filter((x) => Number.isSafeInteger(x) && x > 0).slice(0, 500)
    await tenant(s.store.id, (q) => saveOffer(q, s.store.id, {
      code: str(f, 'code'), title: str(f, 'title'), kind, value: kind === 'percent' ? Math.round(Number(raw) * 100) || 0 : kind === 'fixed' ? (paise(raw) ?? 0) : 0, min_subtotal: paise(f.get('min_subtotal')) ?? 0, max_off: paise(f.get('max_off')), rule, collections: list('collections'), products: list('products'),
      listed: flag(f, 'listed'), usage_limit: int(f, 'usage_limit') || null, per_customer: int(f, 'per_customer') || null, first_order: flag(f, 'first_order'), automatic: flag(f, 'automatic'), starts_at: when(f, 'starts_at'), ends_at: when(f, 'ends_at'), active: flag(f, 'active'),
    }, id, s.actor))
    now(tag.store(s.store.id)); refresh(); return 'Offer saved'
  })
}
export async function switchDiscount(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'discounts'); await tenant(s.store.id, (q) => switchOffer(q, s.store.id, int(f, 'id'), null, s.actor)); now(tag.store(s.store.id)); refresh() }) }
export async function dropDiscount(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'discounts'); await tenant(s.store.id, async (q) => { const [d] = await q`delete from discounts where store_id = ${s.store.id} and id = ${int(f, 'id')} returning code`; if (d) await audit(q, s.store.id, s.actor, 'deleted', 'discount', d.code) }); now(tag.store(s.store.id)); refresh(); return 'Offer deleted' }) }

export async function putCustomer(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'customers'), ph = phone(f.get('phone')), email = str(f, 'email').toLowerCase()
    if (!ph && (str(f, 'phone') || !email)) throw new UserError('Enter a 10-digit mobile number, or an email address.', 'phone')
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new UserError('Check the email address.', 'email')
    try { await tenant(s.store.id, (q) => q`update customers set name = ${str(f, 'name').slice(0, 80) || null}, phone = ${ph}, email = ${email || null}, tags = ${str(f, 'tags').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20)}, notes = ${str(f, 'notes').slice(0, 2000)}, whatsapp_ok = ${flag(f, 'whatsapp_ok')}, born = ${/^\d{4}-\d\d-\d\d$/.test(str(f, 'born')) ? str(f, 'born') : null}, news_at = case when news_ok = ${flag(f, 'news_ok')} then news_at else now() end, news_ok = ${flag(f, 'news_ok')} where store_id = ${s.store.id} and id = ${id}`) }
    catch (e) { if (isUnique(e)) throw new UserError('Another customer already has this number.', 'phone'); throw e }
    refresh(); return 'Saved'
  })
}
export async function forgetCustomer(slug: string, id: number): Promise<State> {
  let ok = false
  const r = await attempt(async () => {
    const s = await edit(slug, 'customers')
    await tenant(s.store.id, (q) => eraseCustomer(q, s.store.id, id, s.actor))
    ok = true
  })
  if (ok) redirect(`/admin/${slug}/customers`)
  return r
}
export async function remindBag(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'orders'); await limit(`remind:${s.store.id}`, 60, 3600)
    const base = storeUrl(s.store, await primaryDomain(s.store.id))
    const { b, c } = await tenant(s.store.id, async (q) => {
      const c = await getConn(q, s.store.id, 'whatsapp', 'meta')
      if (!c?.enabled) throw new UserError('Connect WhatsApp first, or copy the link and send it yourself.')
      const [b] = await q`update carts set reminded_at = now() where store_id = ${s.store.id} and token = ${str(f, 'token')} and stage = 'checkout' and phone is not null and whatsapp_ok returning token, name, phone`
      if (!b) throw new UserError('This shopper did not agree to WhatsApp messages.')
      return { b, c }
    })
    const r = await sendTemplate(c, { to: b.phone, event: 'cart_reminder', template: c.settings.templates?.cart_reminder || EVENTS.cart_reminder!.template, lang: c.settings.lang, params: [first(b.name) || 'there', s.store.name, cartLink(base, s.store.id, b.token)] })
    refresh(); return r.ok ? 'Reminder sent' : { error: r.error }
  })
}
