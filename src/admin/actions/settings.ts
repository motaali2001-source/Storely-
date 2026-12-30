'use server'
import { redirect } from 'next/navigation'
import { refresh } from 'next/cache'
import { limit, ROLES, setTotp } from '#core/auth.ts'
import { finishPlan, planSigOk, startPlan, type Period } from '#core/billing.ts'
import { disconnect, getConn, saveConn } from '#core/connect.ts'
import { checkTotp, open, seal, sha256, token, totpSecret } from '#core/crypto.ts'
import { db, isUnique, tenant, UserError } from '#core/db.ts'
import { GST_RATES } from '#core/pricing.ts'
import { addDomain, checkDomain, removeDomain, setPrimary } from '#core/domains.ts'
import { env } from '#core/env.ts'
import { paise, phone, slugify } from '#core/format.ts'
import { stateFromPin, validPin } from '#core/geo.ts'
import { sendMail } from '#core/mail.ts'
import { provider } from '#core/payments/index.ts'
import { freeHandle, moved } from '#core/catalog.ts'
import { enqueue } from '#core/jobs.ts'
import { assertAllows, assertRoom, audit, forgetHosts, slugOk, updateStore, patchSettings } from '#core/stores.ts'
import { EVENTS, sendTemplate } from '#core/whatsapp.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { edit, me, staff } from '#web/session.ts'

const log = (s: { store: { id: number }; actor: string }, action: string, entity?: string, id?: string | number | null, d?: unknown) => tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, action, entity, id, d))
const FAKE = '••••'
/** The store page shows "pay online", "WhatsApp code" and gift cards only when they really work, so it must hear about a change. */
const shown = (s: { store: { id: number } }) => now(tag.store(s.store.id))

// ───── Payments ─────
export async function putPayment(slug: string, code: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'payments'), id = s.store.id, p = provider(code)
    if (flag(f, 'off')) { await tenant(id, (q) => disconnect(q, id, 'payment', code)); await log(s, 'disconnected', 'payment', p?.name ?? code); shown(s); refresh(); return 'Disconnected' }
    if (code === 'cod') { await tenant(id, (q) => saveConn(q, id, 'payment', 'cod', { enabled: flag(f, 'enabled'), live: true, settings: { fee: paise(f.get('fee')) ?? 0, max: paise(f.get('max')) ?? 0, label: str(f, 'label').slice(0, 60) } })) }
    else if (code === 'upi') {
      const upiId = str(f, 'upiId').toLowerCase()
      if (!/^[a-z0-9._-]{2,}@[a-z][a-z0-9.-]{1,}$/.test(upiId)) throw new UserError('A UPI ID looks like yourshop@okhdfcbank.', 'upiId')
      await tenant(id, (q) => saveConn(q, id, 'payment', 'upi', { enabled: flag(f, 'enabled'), live: true, settings: { upiId, label: str(f, 'label').slice(0, 60) } }))
    } else {
      if (!p) throw new UserError('Unknown payment company.')
      const keys = Object.fromEntries(p.fields.map((x) => [x.key, str(f, x.key)]).filter(([, v]) => !v!.startsWith(FAKE))), old = await tenant(id, (q) => getConn(q, id, 'payment', code)), all: Record<string, string> = { ...old?.keys, ...(Object.fromEntries(Object.entries(keys).filter(([, v]) => v)) as Record<string, string>) }
      const miss = p.fields.find((x) => p.required.includes(x.key) && !all[x.key])
      if (miss && flag(f, 'enabled')) throw new UserError(`Add the ${miss.label.toLowerCase()}.`, miss.key)
      const live = code === 'razorpay' ? !!all.key_id?.startsWith('rzp_live') : code === 'stripe' ? !!all.secret_key?.startsWith('sk_live') : flag(f, 'live')
      await tenant(id, (q) => saveConn(q, id, 'payment', code, { enabled: flag(f, 'enabled'), live, keys: keys as Record<string, string>, settings: { label: str(f, 'label').slice(0, 60) } }))
    }
    await log(s, flag(f, 'enabled') ? 'turned on' : 'turned off', 'payment', p?.name ?? code); shown(s); refresh(); return 'Saved'
  })
}
// ───── WhatsApp ─────
export async function putWhatsapp(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'payments'), id = s.store.id
    if (flag(f, 'off')) { await tenant(id, (q) => disconnect(q, id, 'whatsapp', 'meta')); await log(s, 'disconnected', 'WhatsApp'); shown(s); refresh(); return 'WhatsApp disconnected' }
    const old = await tenant(id, (q) => getConn(q, id, 'whatsapp', 'meta')), alert = str(f, 'alertPhone') ? phone(f.get('alertPhone')) : null
    if (str(f, 'alertPhone') && !alert) throw new UserError('Enter a 10-digit mobile number.', 'alertPhone')
    if (!old && (!str(f, 'phone_id') || !str(f, 'token'))) throw new UserError('Add the phone number ID and the access token.', 'phone_id')
    await tenant(id, (q) => saveConn(q, id, 'whatsapp', 'meta', { enabled: true, live: true, keys: { phone_id: str(f, 'phone_id'), token: str(f, 'token'), app_secret: str(f, 'app_secret') }, settings: { ...old?.settings, verifyToken: old?.settings.verifyToken ?? token(12), alertPhone: alert, lang: str(f, 'lang') || 'en' } }))
    await log(s, 'connected', 'WhatsApp'); shown(s); refresh(); return 'WhatsApp saved'
  })
}
export async function putWhatsappEvents(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'payments'), id = s.store.id
    await tenant(id, async (q) => { const c = await getConn(q, id, 'whatsapp', 'meta'); if (!c) throw new UserError('Connect WhatsApp first.'); await saveConn(q, id, 'whatsapp', 'meta', { ...c, keys: {}, settings: { ...c.settings, events: Object.fromEntries(Object.keys(EVENTS).map((k) => [k, flag(f, `on:${k}`)])), templates: Object.fromEntries([...Object.keys(EVENTS), 'login'].map((k) => [k, str(f, `t:${k}`).toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 80)])) } }) })
    refresh(); return 'Messages saved'
  })
}
export async function testWhatsapp(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'payments'), id = s.store.id, to = phone(f.get('to')); await limit(`watest:${id}`, 10, 3600)
    if (!to) throw new UserError('Enter a 10-digit mobile number.', 'to')
    const c = await tenant(id, (q) => getConn(q, id, 'whatsapp', 'meta')), e = EVENTS.placed!
    if (!c) throw new UserError('Connect WhatsApp first.')
    const r = await sendTemplate(c, { to, event: 'placed', template: c.settings.templates?.placed || e.template, lang: c.settings.lang, params: ['Asha', '#1001', '₹1,299', s.store.name, 'https://example.com'] })
    refresh(); return r.ok ? 'Test sent. Check that phone.' : { error: `WhatsApp said: ${r.error}` }
  })
}
// ───── Store details ─────
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
export async function putDetails(slug: string, _: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const s = await edit(slug, 'settings'), id = s.store.id, name = str(f, 'name').slice(0, 60), ph = str(f, 'phone') ? phone(f.get('phone')) : null, gstin = str(f, 'gstin').toUpperCase(), pin = str(f, 'pincode'), next = str(f, 'slug').toLowerCase()
    if (name.length < 2) throw new UserError('Give your store a name.', 'name'); if (str(f, 'phone') && !ph) throw new UserError('Enter a 10-digit mobile number.', 'phone')
    if (gstin && !GSTIN.test(gstin)) throw new UserError('That GSTIN does not look right. It has 15 letters and numbers.', 'gstin'); if (pin && !validPin(pin)) throw new UserError('Enter a 6-digit PIN code.', 'pincode')
    if (next && next !== slug) {
      if (!slugOk(next)) throw new UserError('Use 3 to 40 small letters, numbers or dashes.', 'slug')
      try { await db`update stores set slug = ${next} where id = ${id}` } catch (e) { if (isUnique(e)) throw new UserError('That address is taken. Try another.', 'slug'); throw e }
      forgetHosts(); now(tag.slug(slug), tag.slug(next)); await log(s, 'changed', 'address', next, { from: slug }); to = `/admin/${next}/settings`
    }
    await updateStore(id, { name, email: str(f, 'email').toLowerCase() || null, phone: ph, legal_name: str(f, 'legal_name').slice(0, 120) || null, gstin: gstin || null, address: { line1: str(f, 'line1').slice(0, 200), city: str(f, 'city').slice(0, 60), state: str(f, 'state') || stateFromPin(pin), pincode: pin }, settings: { ...s.store.settings, officer: str(f, 'officer').slice(0, 120) } })
    await log(s, 'changed', 'store details'); now(tag.store(id), tag.slug(slug)); refresh(); return 'Saved'
  })
  if (to) redirect(to)
  return r
}
export async function putTrust(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'settings'), id = s.store.id, n = (k: string, d: number, max: number) => Math.max(0, Math.min(max, int(f, k, d)))
    await patchSettings(id, { reviews: { on: flag(f, 'reviews'), check: flag(f, 'check'), ask: n('ask', 4, 60) }, exchange: flag(f, 'exchange'), cod: { strikes: n('strikes', 3, 20) } })
    await log(s, 'changed', 'reviews and exchanges'); now(tag.store(id), tag.slug(slug), tag.catalog(id)); refresh(); return 'Saved'
  })
}
export async function putRules(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'settings'), id = s.store.id
    await updateStore(id, { settings: { ...s.store.settings, taxBps: GST_RATES.some(([k]) => k === int(f, 'taxBps')) ? int(f, 'taxBps') : 0, taxIncluded: flag(f, 'taxIncluded'), lowStock: Math.max(0, int(f, 'lowStock', 3)), returnDays: Math.max(0, Math.min(90, int(f, 'returnDays', 7))), orderNote: flag(f, 'orderNote'), digest: flag(f, 'digest'), whatsappButton: flag(f, 'whatsappButton'), invoicePrefix: str(f, 'invoicePrefix').slice(0, 12), invoiceNote: str(f, 'invoiceNote').slice(0, 300) } })
    await tenant(id, (q) => q`select mark_low(${id}, ${Math.max(0, int(f, 'lowStock', 3))})`)
    await log(s, 'changed', 'selling rules'); now(tag.store(id), tag.slug(slug), tag.catalog(id)); refresh(); return 'Saved'
  })
}
export async function pauseStore(slug: string, _: State): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'settings'); if (s.store.status === 'suspended') throw new UserError('This store is suspended. Write to support.'); const status = s.store.status === 'paused' ? 'active' : 'paused'; await updateStore(s.store.id, { status }); await log(s, status === 'paused' ? 'paused' : 'opened', 'store'); now(tag.store(s.store.id), tag.slug(slug)); refresh(); return status === 'paused' ? 'Store paused' : 'Store is open' })
}
// ───── Staff ─────
export async function invite(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'staff'), id = s.store.id, mail = str(f, 'email').toLowerCase(), role = str(f, 'role'); await limit(`invite:${id}`, 20, 3600)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) throw new UserError('Check the email address.', 'email'); if (!ROLES[role]) throw new UserError('Pick a role.', 'role')
    if ((await db`select 1 from members m join users u on u.id = m.user_id where m.store_id = ${id} and lower(u.email) = ${mail}`).length) throw new UserError('They are already on your team.', 'email')
    await assertRoom(s.store, 'staff')
    const t = token(24), link = `${env.appUrl}/invite/${t}`
    await db`delete from invites where store_id = ${id} and lower(email) = ${mail}`; await db`insert into invites (token_hash, store_id, email, role, invited_by, expires_at) values (${sha256(t)}, ${id}, ${mail}, ${role}, ${s.user.name}, now() + interval '7 days')`
    await log(s, 'invited', 'staff', mail, { role })
    const sent = await sendMail({ to: mail, from: s.store.name, subject: `${s.user.name} invited you to ${s.store.name}`, text: `${s.user.name} would like you to help run ${s.store.name} as ${ROLES[role]!.label.toLowerCase()}.\n\nThe link works for 7 days.`, button: { label: 'Join the team', href: link } }).then(() => true, () => false)
    refresh(); return { ok: sent ? 'Invitation sent' : 'Invitation made. Copy the link and send it yourself.', data: { link } }
  })
}
export async function staffRole(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'staff'), id = s.store.id, uid = int(f, 'user'), role = str(f, 'role')
    if (role !== 'remove' && !ROLES[role]) throw new UserError('Pick a role.')
    await db.begin(async (q) => {
      const all = await q`select m.user_id, m.role, u.email from members m join users u on u.id = m.user_id where m.store_id = ${id} for update of m`, m = all.find((x) => x.user_id === uid)
      if (!m) throw new UserError('They are not on your team any more.')
      if (m.role === 'owner' && role !== 'owner' && all.filter((x) => x.role === 'owner').length < 2) throw new UserError('A store needs at least one owner.')
      if (role === 'remove') await q`delete from members where store_id = ${id} and user_id = ${uid}`; else await q`update members set role = ${role} where store_id = ${id} and user_id = ${uid}`
      await audit(q, id, s.actor, role === 'remove' ? 'removed' : 'changed role of', 'staff', m.email, { role })
    })
    refresh(); return role === 'remove' ? 'Removed from the team' : 'Role changed'
  })
}
export async function dropInvite(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'staff'); await db`delete from invites where store_id = ${s.store.id} and lower(email) = ${str(f, 'email').toLowerCase()}`; refresh(); return 'Invitation cancelled' }) }
// ───── Two-step sign-in (your own account) ─────
export async function startTwoStep(): Promise<State> { return attempt(async () => { const u = await me(); if (!u) throw new UserError('Sign in again.'); const secret = totpSecret(); return { data: { secret, proof: seal(secret, `totp-setup:${u.id}`), uri: `otpauth://totp/${encodeURIComponent(`${env.platformName}:${u.email}`)}?secret=${secret}&issuer=${encodeURIComponent(env.platformName)}` } } }) }
export async function finishTwoStep(_: State, f: FormData): Promise<State> {
  return attempt(async () => { const u = await me(); if (!u) throw new UserError('Sign in again.'); await limit(`totp:${u.id}`, 10, 900); const secret = open<string>(str(f, 'proof'), `totp-setup:${u.id}`); if (!secret || !checkTotp(secret, str(f, 'code'))) throw new UserError('That code is not right. Use the newest one from your app.', 'code'); await setTotp(u.id, secret); refresh(); return 'Two-step sign-in is on' })
}
export async function stopTwoStep(_: State, f: FormData): Promise<State> {
  return attempt(async () => { const u = await me(); if (!u) throw new UserError('Sign in again.'); await limit(`totp:${u.id}`, 10, 900); const [r] = await db`select totp_secret from users where id = ${u.id}`, secret = open<string>(r?.totp_secret, `user:${u.id}:totp`); if (!secret || !checkTotp(secret, str(f, 'code'))) throw new UserError('Enter the current code from your app to turn it off.', 'code'); await setTotp(u.id, null); refresh(); return 'Two-step sign-in is off' })
}
// ───── Plan ─────
export async function buyPlan(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await staff(slug); if (!s.can('staff')) throw new UserError('Only the owner can change the plan.'); await limit(`plan:${s.store.id}`, 20, 3600); return { data: { pay: { ...(await startPlan(s.store, str(f, 'plan'), str(f, 'period') === 'year' ? 'year' : ('month' as Period), str(f, 'coupon'))), prefill: { name: s.user.name, email: s.user.email, contact: s.user.phone ? `+${s.user.phone}` : '' } } } } }) }
export async function planPaid(slug: string, r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }): Promise<State> {
  return attempt(async () => { const s = await staff(slug); if (!planSigOk(r.razorpay_order_id, r.razorpay_payment_id, r.razorpay_signature)) throw new UserError('We could not verify this payment. If money left your account, it will show up here within a few minutes.'); await finishPlan(r.razorpay_order_id, r.razorpay_payment_id, s.user.name); refresh(); return 'Thank you. Your plan is active.' })
}
// ───── Online store: pages, search engines, domains ─────
export async function putPage(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'storefront'), sid = s.store.id, title = str(f, 'title').slice(0, 120), post = str(f, 'kind') === 'post', home = post ? '/blog' : '/pages', at = new Date(`${str(f, 'published_at')}:00+05:30`)
    if (!title) throw new UserError(post ? 'Give the post a title.' : 'Give the page a title.', 'title')
    const saved = await tenant(sid, async (q) => {
      const [old] = id ? await q`select handle from pages where store_id = ${sid} and id = ${id}` : [], handle = await freeHandle(q, 'pages', sid, slugify(str(f, 'handle')) || old?.handle || title, id ?? undefined)
      const row = { title, handle, body: String(f.get('body') ?? '').slice(0, 60_000), published: flag(f, 'published'), seo_title: str(f, 'seo_title').slice(0, 120) || null, seo_description: str(f, 'seo_description').slice(0, 320) || null, updated_at: new Date(), ...(post ? { kind: 'post', image: str(f, 'image') || null, excerpt: str(f, 'excerpt').slice(0, 300), author: str(f, 'author').slice(0, 80), ...(Number.isNaN(at.getTime()) ? {} : { published_at: at }) } : {}) }
      const [p] = id ? await q`update pages set ${q(row as any)} where store_id = ${sid} and id = ${id} returning id` : await q`insert into pages ${q({ store_id: sid, ...row } as any)} returning id`
      if (old && old.handle !== handle) await moved(q, sid, `${home}/${old.handle}`, `${home}/${handle}`)
      await audit(q, sid, s.actor, id ? 'changed' : 'added', post ? 'post' : 'page', title); if (row.published && !(at > new Date())) await enqueue(q, sid, 'indexnow', { paths: [`${home}/${handle}`] }); return p!.id as number
    })
    now(tag.store(sid), tag.catalog(sid)); kick(); refresh(); return id ? 'Saved' : { ok: post ? 'Post added' : 'Page added', data: { to: `/admin/${slug}${home}/${saved}` } }
  })
}
export async function dropPage(slug: string, id: number): Promise<State> { let ok = false, to = 'pages'; const r = await attempt(async () => { const s = await edit(slug, 'storefront'); await tenant(s.store.id, async (q) => { const [p] = await q`delete from pages where store_id = ${s.store.id} and id = ${id} returning title, kind`; if (p) { await audit(q, s.store.id, s.actor, 'deleted', p.kind, p.title); if (p.kind === 'post') to = 'blog' } }); now(tag.store(s.store.id)); ok = true }); if (ok) redirect(`/admin/${slug}/${to}`); return r }
const meta = (v: string) => (/content=["']([^"']+)["']/.exec(v)?.[1] ?? v).trim().slice(0, 200)
export async function putSeo(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'storefront'), id = s.store.id, ga4 = str(f, 'ga4').toUpperCase(), pixel = str(f, 'metaPixel')
    if (ga4 && !/^G-[A-Z0-9]{6,14}$/.test(ga4)) throw new UserError('A Google Analytics ID looks like G-ABC123XYZ.', 'ga4'); if (pixel && !/^\d{10,20}$/.test(pixel)) throw new UserError('A Meta pixel ID is a long number.', 'metaPixel')
    await updateStore(id, { seo: { ...s.store.seo, title: str(f, 'title').slice(0, 120), description: str(f, 'description').slice(0, 320), google: meta(str(f, 'google')), bing: meta(str(f, 'bing')), ga4, metaPixel: pixel, hidden: flag(f, 'hidden'), homeAt: new Date().toISOString() } })
    await log(s, 'changed', 'search settings'); now(tag.store(id), tag.slug(slug)); refresh(); return 'Saved'
  })
}
export async function pingAll(slug: string, _: State): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'storefront'), id = s.store.id; await limit(`ping:${id}`, 3, 86400)
    const n = await tenant(id, async (q) => { const rows = await q`select '/p/' || handle as p from products where store_id = ${id} and status = 'active' union all select '/c/' || handle from collections where store_id = ${id} and active union all select '/pages/' || handle from pages where store_id = ${id} and published`, all = ['/', ...rows.map((r) => r.p as string)]; for (let i = 0; i < all.length; i += 1000) await enqueue(q, id, 'indexnow', { paths: all.slice(i, i + 1000) }); return all.length })
    kick(); return `${n} pages sent to search engines`
  })
}
export async function putDomain(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'storefront'); await limit(`domain:${s.store.id}`, 20, 3600); await assertAllows(s.store, 'domain'); const d = await addDomain(s.store, str(f, 'hostname')); await log(s, 'added', 'domain', d.hostname); refresh(); return 'Added. Now set the two DNS records.' }) }
export async function domainStep(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'storefront'), id = s.store.id, h = str(f, 'hostname'), what = str(f, 'do'), [own] = await db`select hostname from domains where hostname = ${h} and store_id = ${id}`
    if (!own && what !== 'platform') throw new UserError('This domain is not on your store.')
    let say = 'Done'
    if (what === 'check') { await limit(`dns:${h}`, 30, 600); const d = await checkDomain(h); refresh(); if (d?.status !== 'active') return { error: d?.last_error ?? 'Not ready yet.' }; say = 'Connected. Your store is live on this address.' }
    else if (what === 'primary') { await setPrimary(id, h); say = `${h} is now your main address` } else if (what === 'platform') { await setPrimary(id, null); say = 'Using your free address again' } else if (what === 'remove') { await removeDomain(id, h); say = 'Domain removed' }
    await log(s, what, 'domain', h); now(tag.store(id), tag.slug(slug)); refresh(); return say
  })
}
