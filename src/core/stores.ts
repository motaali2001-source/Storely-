import { db, isUnique, json, tenant, UserError, type Q } from './db.ts'
import { env } from './env.ts'
import { twin } from './hosts.ts'
import { token } from './crypto.ts'
import { slugify } from './format.ts'
import { BUSINESS, cleanTheme, makeTheme, section } from './themes.ts'
import { DEFAULT_SETTINGS, FEATURES, type Extras, type Feature, type Plan, type Store } from './types.ts'

const RESERVED = new Set('www app admin ops api stores store shop mail smtp ftp help support blog status cdn assets static media docs dev staging test seller rider account login signup billing'.split(' '))

export const hydrate = (r: any): Store | null =>
  r && { ...r, theme: cleanTheme(r.theme), theme_draft: r.theme_draft ? cleanTheme(r.theme_draft) : null, settings: { ...DEFAULT_SETTINGS, ...r.settings } }

export async function storeById(id: number) { return hydrate((await db`select * from stores where id = ${id}`)[0]) }
export async function storeBySlug(slug: string) { return hydrate((await db`select * from stores where slug = ${slug}`)[0]) }
export async function primaryDomain(storeId: number): Promise<string | null> {
  return (await db`select hostname from domains where store_id = ${storeId} and is_primary and status = 'active'`)[0]?.hostname ?? null
}

/** Public address of a store. `host` stores: https://slug.brand.com or their own domain. `path` stores: brand.com/s/slug. */
export function storeUrl(store: Pick<Store, 'slug'>, domain?: string | null) {
  const u = new URL(env.appUrl)
  if (domain) return `https://${domain}`
  if (env.storeUrls === 'path') return `${env.appUrl}/s/${store.slug}`
  return `${u.protocol}//${store.slug}.${env.platformDomain}${u.port ? `:${u.port}` : ''}`
}

// ───── Host → store, on every request ─────
// Kept in this process for a minute, so a warm server answers without touching the database.
export type HostHit = { slug: string; primary: string | null } | null
const hosts = new Map<string, { at: number; hit: HostHit }>()
const TTL = 60_000
export function forgetHosts() { hosts.clear() }

export async function resolveHost(host: string): Promise<HostHit> {
  const c = hosts.get(host)
  if (c && Date.now() - c.at < TTL) return c.hit
  const sub = host.endsWith(`.${env.platformDomain}`) ? host.slice(0, -env.platformDomain.length - 1) : null
  let hit: HostHit = null
  if (sub !== null) {
    if (!sub.includes('.')) {
      const [r] = await db`select s.slug, d.hostname as primary from stores s left join domains d on d.store_id = s.id and d.is_primary and d.status = 'active' where s.slug = ${sub}`
      if (r) hit = { slug: r.slug, primary: r.primary ?? null }
    }
  } else {
    const [r] = await db`select s.slug, p.hostname as primary from domains d join stores s on s.id = d.store_id
      left join domains p on p.store_id = d.store_id and p.is_primary and p.status = 'active' where d.hostname = any(${[host, twin(host) ?? host]}::text[]) and d.status = 'active' order by d.hostname = ${host} desc limit 1`
    if (r) hit = { slug: r.slug, primary: r.primary ?? null }
  }
  if (hosts.size > 20_000) hosts.clear()
  hosts.set(host, { at: Date.now(), hit })
  return hit
}

// ───── Plans ─────
export const plans = async () => (await db`select * from plans where active order by position`) as unknown as Plan[]
/** What the price list says about a plan. The assistant is listed only where it is switched on. */
export const planLines = (p: Pick<Plan, 'features' | 'ai_limit'>, ai: boolean) => [...p.features, ...(!ai || p.ai_limit === 0 ? [] : [p.ai_limit == null ? 'An assistant that knows your store' : `An assistant that knows your store, ${new Intl.NumberFormat('en-IN').format(p.ai_limit)} answers a month`])]
/** The plan with this store's extras on top. */
export const withExtras = (p: Plan, x: Extras | null | undefined): Plan => ({ ...p, ...Object.fromEntries((['product_limit', 'staff_limit', 'outlet_limit', 'ai_limit'] as const).filter((k) => x && Object.hasOwn(x, k)).map((k) => [k, x![k] ?? null])), allows: [...new Set([...p.allows, ...(x?.allows ?? [])])] })
export type Usage = { plan: Plan; products: number; staff: number; outlets: number; trialDaysLeft: number | null; locked: boolean }
export async function usage(store: Store): Promise<Usage> {
  const [r] = await db`select row_to_json(p) as plan,
      (select count(*)::int from products where store_id = ${store.id} and status <> 'archived') as products,
      (select count(*)::int from members where store_id = ${store.id}) as staff,
      (select count(*)::int from outlets where store_id = ${store.id} and active) as outlets
    from plans p where p.id = ${store.plan_id}`
  const end = store.renews_at ?? store.trial_ends_at
  const paid = !!store.renews_at
  const days = store.trial_ends_at && !paid ? Math.max(0, Math.ceil((store.trial_ends_at.getTime() - Date.now()) / 864e5)) : null
  // Three days of grace after a plan or trial ends before the admin goes read-only.
  return { ...(r as any), plan: withExtras(r!.plan, store.extras), trialDaysLeft: days, locked: !!end && end.getTime() + 3 * 864e5 < Date.now() }
}
export async function assertRoom(store: Store, what: 'products' | 'staff' | 'outlets', adding = 1) {
  const u = await usage(store)
  const max = { products: u.plan.product_limit, staff: u.plan.staff_limit, outlets: u.plan.outlet_limit }[what]
  if (max != null && u[what] + adding > max) throw new UserError(`Your ${u.plan.name} plan allows ${max} ${what === 'staff' ? 'staff members' : what}. Upgrade in Plan and billing to add more.`)
}

export async function assertAllows(store: Store, f: Feature) {
  const [all, [mine]] = await Promise.all([plans(), db`select allows from plans where id = ${store.plan_id}` as unknown as Promise<[Plan?]>])
  if (mine?.allows.includes(f) || store.extras?.allows?.includes(f)) return
  const up = all.find((p) => p.allows.includes(f))
  throw new UserError(`${FEATURES[f]}: ${up ? `this comes with the ${up.name} plan. Upgrade in Plan and billing.` : 'not part of your plan.'}`)
}

// ───── A new store, ready to sell ─────
export async function freeSlug(name: string) {
  let base = slugify(name, 32)
  if (base.length < 3) base = `${base || 'shop'}-store`.slice(0, 32)
  if (RESERVED.has(base)) base = `${base}-shop`
  const taken = new Set((await db`select slug from stores where slug = ${base} or slug like ${base + '-%'}`).map((r) => r.slug))
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`
}
export const slugOk = (s: string) => /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s) && !RESERVED.has(s)

export async function createStore(o: { ownerId: number | null; name: string; slug?: string; business?: string; phone?: string | null; email?: string | null; trialDays?: number; planId?: string; partnerId?: number | null }): Promise<Store> {
  const name = o.name.trim()
  if (name.length < 2 || name.length > 60) throw new UserError('Give your store a name between 2 and 60 characters.', 'name')
  const slug = o.slug ?? (await freeSlug(name))
  if (!slugOk(slug)) throw new UserError('Use 3 to 40 small letters, numbers or dashes.', 'slug')
  const preset = BUSINESS[o.business ?? 'other']?.preset ?? 'neel'
  const theme = makeTheme(preset)
  // Shoppers read this, and most owners never change it. So it has to be true on the first day and a year later.
  theme.sections[0] = section('hero', { title: `Welcome to ${name}`, text: 'Have a look around, and write to us if you have a question.' })
  try {
    return await db.begin(async (q) => {
      const plan = o.planId ?? (await q`select id from plans where active order by position desc limit 1`)[0]!.id
      const [s] = await q`insert into stores (slug, name, plan_id, trial_ends_at, email, phone, theme, seo, settings, partner_id)
        values (${slug}, ${name}, ${plan}, now() + ${(o.trialDays ?? 14) + ' days'}::interval, ${o.email ?? null}, ${o.phone ?? null}, ${json(theme)}, ${json({ indexNowKey: token(16).replace(/[-_]/g, '0').toLowerCase() })}, ${json(DEFAULT_SETTINGS)}, ${o.partnerId ?? null}) returning *`
      if (o.ownerId) await q`insert into members (store_id, user_id, role) values (${s!.id}, ${o.ownerId}, 'owner')`
      await provision(q, s!.id, name, o.email ?? null)
      return hydrate(s)!
    })
  } catch (e) {
    if (isUnique(e, 'stores_slug_key')) throw new UserError('That address is taken. Try another.', 'slug')
    throw e
  }
}

/** Everything a store needs so checkout works on day one. */
async function provision(q: Q, storeId: number, name: string, email: string | null) {
  await q`insert into outlets (store_id, handle, name) values (${storeId}, 'main', 'Main shop')`
  await q`insert into zones (store_id, name, kind, mode, fee, free_above, eta) values (${storeId}, 'Standard delivery', 'india', 'courier', 6000, 99900, '3 to 6 days')`
  await q`insert into integrations (store_id, kind, provider, enabled, live, settings) values (${storeId}, 'payment', 'cod', true, true, ${json({ fee: 0, max: 500000 })})`
  await q`insert into collections (store_id, handle, title, kind, rules, sort, position) values (${storeId}, 'all', 'All products', 'smart', ${json({ match: 'all', rules: [] })}, 'new', 0)`
  const contact = email ? `Write to us at ${email}.` : 'Message us on WhatsApp or call the number on our site.'
  const pages: [string, string, string][] = [
    // The address, phone and complaints officer are added below this text from Settings, so they never go out of date.
    ['contact', 'Contact us', 'Questions about a size, an order or a return? Write to us or call, and a person will help you.'],
    ['shipping', 'Shipping', `We pack orders within one working day. Delivery usually takes 3 to 6 days, depending on your PIN code. You get a tracking link as soon as your order leaves our shop.\n\n${contact}`],
    ['returns', 'Returns and refunds', `You can return an unused item with its tags within 7 days of delivery. We refund the amount to your original payment method within 5 to 7 working days of receiving it. For cash on delivery orders we refund by UPI.\n\n${contact}`],
    ['privacy', 'Privacy policy', `${name} collects the details needed to deliver your order: your name, phone number, address and, if you give it, your email. We share them only with the courier or rider who delivers your order and the payment company you choose. We never sell your data. You can ask us to correct or delete your details at any time.\n\n${contact}`],
    ['terms', 'Terms of service', `By ordering from ${name} you agree to give correct contact and address details. Prices include GST unless we say otherwise. We may cancel an order if an item is out of stock or a price was shown by mistake, and we refund you in full if we do.\n\n${contact}`],
  ]
  for (const [handle, title, body] of pages) await q`insert into pages (store_id, handle, title, body) values (${storeId}, ${handle}, ${title}, ${body})`
}

export async function updateStore(id: number, patch: Partial<Record<'name' | 'email' | 'phone' | 'legal_name' | 'gstin' | 'logo' | 'status' | 'timezone', string | null>> & { address?: unknown; theme?: unknown; theme_draft?: unknown; seo?: unknown; settings?: unknown }) {
  const row = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v && typeof v === 'object' ? json(v) : v]))
  if (!Object.keys(row).length) return
  await tenant(id, (q) => q`update stores set ${q(row as any)} where id = ${id}`)
}

/** Changes some settings and leaves the rest alone, so two people saving different screens do not undo each other. */
export const patchSettings = (id: number, patch: Partial<Store['settings']>) => tenant(id, (q) => q`update stores set settings = settings || ${json(patch)} where id = ${id}`)

/** One line per change: who, what, when. */
export async function audit(q: Q, storeId: number | null, actor: string, action: string, entity?: string, entityId?: string | number | null, detail: unknown = {}) {
  await q`insert into audit_log (store_id, actor, action, entity, entity_id, detail) values (${storeId}, ${actor}, ${action}, ${entity ?? null}, ${entityId == null ? null : String(entityId)}, ${json(detail)})`
}
