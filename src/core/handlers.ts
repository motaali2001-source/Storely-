// What each background job does. Small, separate jobs: if one message fails, only that message is retried.
import { takeAlerts } from './alerts.ts'
import { dayBrief } from './analytics.ts'
import { getConn, type Conn } from './connect.ts'
import { syncCourier } from './couriers.ts'
import { sign } from './crypto.ts'
import { db, json, tenant, type Q } from './db.ts'
import { checkDomain } from './domains.ts'
import { env } from './env.ts'
import { first, money, plural } from './format.ts'
import { cleanSends, fanHook, sendHook, type Topic } from './hooks.ts'
import { due, enqueue, type Handler } from './jobs.ts'
import { mailOn, sendMail } from './mail.ts'
import { marketingTick, runAuto, sendRound, type AutoKind } from './marketing.ts'
import { fetchImage, saveImage } from './media.ts'
import { notice, ringTeam } from './notices.ts'
import { cancelOrder, fullOrder } from './orders.ts'
import { snapshot, tellNews } from './platform.ts'
import { pushTo, sendPush } from './push.ts'
import { returnList } from './returns.ts'
import { reviewable } from './reviews.ts'
import { indexNow } from './seo.ts'
import { primaryDomain, storeById, storeUrl } from './stores.ts'
import type { Img, Store } from './types.ts'
import { giftCode, rewardOrder, type GiftCard, type MoveKind } from './wallet.ts'
import { EVENTS, sendTemplate } from './whatsapp.ts'

/** Set by the web app: tells the page cache which products changed. */
export type Purge = (storeId: number, productIds: number[]) => void
const baseOf = async (s: Store) => storeUrl(s, await primaryDomain(s.id))
const PAID_BY: Record<string, string> = { credit: 'store credit', cash: 'cash', card: 'card', cod: 'pay on delivery', upi: 'UPI', razorpay: 'paid online', cashfree: 'paid online', payu: 'paid online', stripe: 'paid online' }
export const cartLink = (base: string, storeId: number, token: string) => `${base}/cart?restore=${token}&s=${sign(`cart:${storeId}:${token}`)}`


type Say = { event: string; key: string; phone?: string | null; email?: string | null; params: string[]; orderId?: number | null; mail?: { subject: string; text: string; button?: { label: string; href: string } } }
/** One thing to say, to one person: WhatsApp when the shop has it connected, and email when we have their address. */
async function reach(q: Q, s: Store, wa: Conn | null, m: Say) {
  const def = EVENTS[m.event]!
  if (wa?.enabled && wa.settings.events?.[m.event] !== false && m.phone) await enqueue(q, s.id, 'wa.send', { to: m.phone, event: m.event, template: wa.settings.templates?.[m.event] || def.template, lang: wa.settings.lang, params: m.params, orderId: m.orderId ?? null }, { dedupe: `wa:${m.key}:${m.event}` })
  if (m.mail && m.email && mailOn()) await enqueue(q, s.id, 'mail.send', { to: m.email, from: s.name, replyTo: def.to === 'customer' ? s.email : null, ...m.mail }, { dedupe: `mail:${m.key}:${m.event}` })
}
const waOf = (q: Q, storeId: number) => getConn(q, storeId, 'whatsapp', 'meta')
const adminUrl = (s: Store, path: string) => `${env.appUrl}/admin/${s.slug}/${path}`

export const handlers = (purge: Purge = () => {}): Record<string, Handler> => ({
  /** One order event fans out into one job per channel. */
  notify: async (j) => {
    const s = (await storeById(j.store_id!))!, { orderId, event } = j.payload, base = await baseOf(s)
    const shops = await tenant(s.id, async (q) => {
      const o = await fullOrder(q, s.id, { id: orderId })
      if (!o) return null
      const def = EVENTS[event]!, link = `${base}/o/${o.token}`, no = `#${o.number}`, name = first(o.name), total = money(o.total)
      const by = o.parcels.map((p) => p.rider ?? (p.courier ? `${p.courier}${p.awb ? ` (${p.awb})` : ''}` : null)).filter(Boolean).join(', ') || 'our delivery partner'
      const params = ({ placed: [name, no, total, s.name, link], shipped: [name, no, by, link], delivered: [name, no, s.name], cancelled: [name, no, s.name], pay_reminder: [name, no, total, `${base}/pay/${o.token}`], merchant_new: [no, o.name, total, PAID_BY[o.payment_method] ?? o.payment_method], receipt: [name, s.name, no, total, link] } as Record<string, string[]>)[event] ?? []
      const wa = await getConn(q, s.id, 'whatsapp', 'meta'), to = def.to === 'merchant' ? (wa?.settings.alertPhone || s.phone) : o.whatsapp_ok ? o.phone : null
      if (wa?.enabled && wa.settings.events?.[event] !== false && to) await enqueue(q, s.id, 'wa.send', { to, event, template: wa.settings.templates?.[event] || def.template, lang: wa.settings.lang, params, orderId: def.to === 'merchant' ? null : orderId }, { dedupe: `wa:${orderId}:${event}` })
      const mailTo = def.to === 'merchant' ? s.email : o.email
      if (mailTo && mailOn()) {
        const say: Record<string, [string, string]> = {
          placed: [`Order ${no} confirmed`, `Hi ${name},\n\nThank you for your order. Here is what you bought:\n\n${o.items.map((i) => `${i.qty} × ${i.title}${i.variant ? ` (${i.variant})` : ''}, ${money(i.total)}`).join('\n')}\n\nTotal: ${total}`],
          shipped: [`Order ${no} is on its way`, `Hi ${name},\n\nYour order is on its way with ${by}.`], delivered: [`Order ${no} delivered`, `Hi ${name},\n\nYour order has been delivered. Thank you for shopping with ${s.name}.`],
          cancelled: [`Order ${no} cancelled`, `Hi ${name},\n\nYour order has been cancelled. If you paid online, the refund goes back to the same account.${o.credit ? '\n\nYour store credit is back in your account.' : ''}`], receipt: [`Your bill from ${s.name}`, `Hi ${name},\n\nThank you for shopping with us. Your bill ${no} is for ${total}.`], pay_reminder: [`Finish paying for order ${no}`, `Hi ${name},\n\nYour order for ${total} is waiting for payment. We are holding your items for a short while.`],
          merchant_new: [`New order ${no}: ${total}`, `${o.name} from ${o.address.city ?? o.pincode} ordered ${o.items.length} ${o.items.length === 1 ? 'item' : 'items'} for ${total} (${PAID_BY[o.payment_method] ?? o.payment_method}).`],
        }
        const m = say[event]
        if (m) await enqueue(q, s.id, 'mail.send', { to: mailTo, subject: m[0], text: m[1], from: s.name, replyTo: def.to === 'customer' ? s.email : null, button: def.to === 'merchant' ? { label: 'Open the order', href: adminUrl(s, `orders/${o.number}`) } : { label: event === 'pay_reminder' ? 'Pay now' : event === 'receipt' ? 'See your bill' : 'Track your order', href: event === 'pay_reminder' ? `${base}/pay/${o.token}` : link } }, { dedupe: `mail:${orderId}:${event}` })
      }
      if (event !== 'merchant_new' || j.attempts > 1) return null
      await notice(q, s.id, { kind: 'order', title: `New order ${no}: ${total}`, body: `${o.name}${o.address.city ? `, ${o.address.city}` : ''}. ${plural(o.items.reduce((a, i) => a + i.qty, 0), 'piece')}, ${PAID_BY[o.payment_method] ?? o.payment_method}.`, href: `/orders/${o.number}` })
      return o.mode === 'digital' ? null : { no, ids: o.parcels.filter((p) => p.status === 'new').map((p) => p.outlet_id), n: o.items.length }
    })
    // The shop that packs it hears it too, even with the app closed.
    if (shops?.ids.length) await pushTo('seller', shops.ids, { title: `New order ${shops.no}`, body: `${plural(shops.n, 'item')} to pack.`, url: `${base}/seller`, tag: `order-${orderId}` })
  },
  'return.tell': async (j) => {
    const s = (await storeById(j.store_id!))!, base = await baseOf(s), { id, what } = j.payload as { id: number; what: string }
    await tenant(s.id, async (q) => {
      const [r] = await returnList(q, s.id, { id }), [o] = r ? await q`select email, whatsapp_ok from orders where store_id = ${s.id} and id = ${r.order_id}` : []
      if (!r || !o) return
      const wa = await waOf(q, s.id), no = `#${r.number}`, key = `return:${s.id}:${id}:${what}`, back = { pickup: 'Someone will come to collect it.', shop: `Bring it to ${r.outlet ?? 'our shop'}.`, post: `Send it to ${r.outlet ?? 'our shop'}. The address is on your order page.` }[r.how ?? 'shop']
      const line = { asked: 'We have your request and will answer soon.', approved: `It is approved. ${back}${r.answer ? ` ${r.answer}` : ''}`, refused: `We cannot take this back. ${r.answer}`, received: 'Your items reached us. We are finishing it now.', refunded: `${money(r.settled ?? r.amount)} is on its way back to you.`, credited: `${money(r.settled ?? r.amount)} is now in your store credit.`, exchanged: `Your exchange is being packed as order #${r.new_number}.` }[what] ?? ''
      await reach(q, s, wa, { event: 'return_update', key, phone: o.whatsapp_ok ? r.phone : null, email: o.email, params: [first(r.name), no, line, `${base}/o/${r.token}`], orderId: r.order_id, mail: { subject: `Your return for order ${no}`, text: `Hi ${first(r.name)},\n\n${line}`, button: { label: 'Open your order', href: `${base}/o/${r.token}` } } })
      if (what === 'asked') await notice(q, s.id, { kind: 'return', title: `${r.name} wants to send something back`, body: `Order ${no}, ${money(r.amount)}. ${r.reason}`, href: `/returns/${r.id}` })
      if (what === 'asked') await reach(q, s, wa, { event: 'merchant_return', key, phone: wa?.settings.alertPhone || s.phone, email: s.email, params: [no, r.name, money(r.amount), r.reason], mail: { subject: `Return asked for order ${no}`, text: `${r.name} wants to send back ${r.pieces === 1 ? '1 piece' : `${r.pieces} pieces`} worth ${money(r.amount)}.\n\nReason: ${r.reason}${r.note ? `\n${r.note}` : ''}`, button: { label: 'Answer the request', href: adminUrl(s, `returns/${r.id}`) } } })
    })
  },
  'stock.back': async (j) => {
    const s = (await storeById(j.store_id!))!, hit = await takeAlerts(s.id, j.payload.variantId)
    if (!hit?.contacts.length) return
    const base = await baseOf(s), link = `${base}/p/${hit.handle}`, name = `${hit.title}${hit.variant && hit.variant !== 'Default' ? ` (${hit.variant})` : ''}`
    await tenant(s.id, async (q) => {
      const wa = await waOf(q, s.id)
      for (const c of hit.contacts) await reach(q, s, wa, { event: 'back_in_stock', key: `back:${s.id}:${j.payload.variantId}:${c}:${j.id}`, phone: c.includes('@') ? null : c, email: c.includes('@') ? c : null, params: [name, s.name, link], mail: { subject: `${hit.title} is back`, text: `You asked us to tell you when ${name} is back. It is in stock now, and we let other people know too, so do not wait long if you want it.`, button: { label: 'See it', href: link } } })
    })
  },
  'hook.fan': async (j) => { await fanHook(j.store_id!, j.payload.topic as Topic, j.payload.id) },
  'hook.send': async (j) => { await sendHook(j.store_id!, j.payload.id, j.attempts >= j.max_attempts) },
  'notice.push': async (j) => { await ringTeam(j.store_id!, j.payload.id) },
  'push.send': async (j) => { await sendPush(j.payload.sub, j.payload.note) },
  /** A parcel for this rider, or one that is packed and waits for any rider who is on duty. */
  'rider.tell': async (j) => {
    const s = (await storeById(j.store_id!))!, base = await baseOf(s)
    if (j.payload.return) {
      const [r] = await tenant(s.id, (q) => q`select r.rider_id, o.number, o.name, o.address ->> 'line1' as line1, o.address ->> 'city' as city from returns r join orders o on o.store_id = r.store_id and o.id = r.order_id where r.store_id = ${s.id} and r.id = ${j.payload.return} and r.status = 'approved' and r.rider_id is not null`)
      if (r) await pushTo('rider', [r.rider_id], { title: `Collect a return, order #${r.number}`, body: `${r.name}, ${[r.line1, r.city].filter(Boolean).join(', ')}`, url: `${base}/rider`, tag: `return-${j.payload.return}` })
      return
    }
    const hit = await tenant(s.id, async (q) => {
      const [f] = await q`select f.id, f.rider_id, f.status, o.number, o.address ->> 'line1' as line1, o.address ->> 'city' as city, x.name as shop from fulfilments f join orders o on o.store_id = f.store_id and o.id = f.order_id join outlets x on x.store_id = f.store_id and x.id = f.outlet_id where f.store_id = ${s.id} and f.id = ${j.payload.parcel}`
      if (!f || !['new', 'accepted', 'packed'].includes(f.status)) return null
      return { f, ids: f.rider_id ? [f.rider_id as number] : (await q`select id from riders where store_id = ${s.id} and status = 'active' and online`).map((r) => r.id as number) }
    })
    if (hit) await pushTo('rider', hit.ids, { title: hit.f.rider_id ? (hit.f.status === 'packed' ? `Order #${hit.f.number} is ready` : `Order #${hit.f.number} is yours`) : `A delivery waits at ${hit.f.shop}`, body: `${hit.f.shop} to ${[hit.f.line1, hit.f.city].filter(Boolean).join(', ')}`, url: `${base}/rider`, tag: `parcel-${hit.f.id}` })
  },
  /** Yesterday in a few lines, for shops that are really selling. */
  'day.brief': async (j) => {
    const s = await storeById(j.store_id!)
    if (!s || s.status !== 'active') return
    const b = await dayBrief(s)
    if (!b) return
    await tenant(s.id, async (q) => { await notice(q, s.id, { kind: 'day', title: b.title, body: b.lines.join(' '), href: '/analytics', perm: 'analytics' }); if (s.settings.digest && s.email && mailOn()) await enqueue(q, s.id, 'mail.send', { to: s.email, subject: b.title, text: `Good morning,\n\n${b.lines.join('\n')}`, button: { label: 'Open the admin', href: adminUrl(s, '') } }) })
  },
  'order.reward': async (j) => { await rewardOrder((await storeById(j.store_id!))!, j.payload.orderId) },
  'credit.tell': async (j) => {
    const s = (await storeById(j.store_id!))!, base = await baseOf(s), { customerId, amount, kind } = j.payload as { customerId: number; amount: number; kind: MoveKind }
    await tenant(s.id, async (q) => {
      const [c] = await q`select name, phone, email, credit, whatsapp_ok from customers where store_id = ${s.id} and id = ${customerId}`
      if (c) await reach(q, s, await waOf(q, s.id), { event: 'store_credit', key: `credit:${s.id}:${j.id}`, phone: c.whatsapp_ok ? c.phone : null, email: c.email, params: [first(c.name) || 'there', money(amount), s.name, money(c.credit), base], mail: { subject: `${money(amount)} of store credit is yours`, text: `Hi ${first(c.name) || 'there'},\n\n${kind === 'friend' ? 'A friend ordered with your code, so we added' : 'Thank you for your order. We added'} ${money(amount)} to your store credit at ${s.name}. Your balance is ${money(c.credit)}. Sign in at the checkout to use it.`, button: { label: 'Go to the shop', href: base } } })
    })
  },
  'gift.send': async (j) => {
    const s = (await storeById(j.store_id!))!, base = await baseOf(s)
    await tenant(s.id, async (q) => {
      const [g] = await q<GiftCard[]>`update gift_cards set sent_at = now() where store_id = ${s.id} and id = ${j.payload.id} and status = 'active' returning *`
      if (!g) return
      const code = giftCode(s.id, g), link = `${base}/gift/${encodeURIComponent(code)}`, from = g.from_name || s.name, to = first(g.to_name) || 'there'
      await reach(q, s, await waOf(q, s.id), { event: 'gift_card', key: `gift:${s.id}:${g.id}:${j.id}`, phone: g.to_phone, email: g.to_email, params: [to, from, money(g.amount), s.name, link], mail: { subject: `${from} sent you a gift card for ${s.name}`, text: `Hi ${to},\n\n${from} sent you ${money(g.amount)} to spend at ${s.name}.${g.message ? `\n\n"${g.message}"` : ''}\n\nYour code is ${code}`, button: { label: 'Open your gift card', href: link } } })
    })
  },
  'review.ask': async (j) => {
    const s = (await storeById(j.store_id!))!, base = await baseOf(s)
    if (!s.settings.reviews.on || !s.settings.reviews.ask) return
    await tenant(s.id, async (q) => {
      const [o] = await q`select id, token, name, phone, email, status, whatsapp_ok from orders where store_id = ${s.id} and id = ${j.payload.orderId}`, items = o?.status === 'delivered' ? await reviewable(q, s.id, o.id) : [], left = items.filter((i) => !i.stars)
      // Someone who is sending it back is not in the mood to review it.
      if (!o || !left.length || (await q`select 1 from returns where store_id = ${s.id} and order_id = ${o.id} and status not in ('withdrawn') limit 1`).length) return
      const link = `${base}/o/${o.token}#review`, what = left.length > 1 ? `${left[0]!.title} and more` : left[0]!.title
      await reach(q, s, await waOf(q, s.id), { event: 'review_request', key: `review:${o.id}`, phone: o.whatsapp_ok ? o.phone : null, email: o.email, orderId: o.id, params: [first(o.name), what, s.name, link], mail: { subject: `How do you like it?`, text: `Hi ${first(o.name)},\n\nYou have had ${what} for a few days now. What should other shoppers know before they buy it?`, button: { label: 'Write a review', href: link } } })
    })
  },
  'campaign.send': async (j) => { await sendRound(j.store_id!, j.payload.id, j.payload.round ?? 0) },
  'automation.run': async (j) => { await runAuto(j.store_id!, j.payload.kind as AutoKind) },
  'automation.one': async (j) => { await runAuto(j.store_id!, j.payload.kind as AutoKind, j.payload.customerId) },
  'wa.send': async (j) => {
    const c = await tenant(j.store_id!, (q) => getConn(q, j.store_id!, 'whatsapp', 'meta'))
    if (!c?.enabled) return
    const r = await sendTemplate(c, j.payload)
    // A wrong template or token will not fix itself, so it is recorded for the merchant instead of retried.
    if (!r.ok && /did not answer|temporar|rate|again|\b5\d\d\b/i.test(r.error)) throw new Error(r.error)
  },
  'mail.send': async (j) => sendMail(j.payload),
  'cart.remind': async (j) => {
    const s = (await storeById(j.store_id!))!
    const base = await baseOf(s), hit = await tenant(s.id, async (q) => {
      const wa = await getConn(q, s.id, 'whatsapp', 'meta'), by = wa?.enabled && wa.settings.events?.cart_reminder !== false
      const [c] = await q`update carts set reminded_at = now() where store_id = ${s.id} and token = ${j.payload.token} and stage = 'checkout' and reminded_at is null and whatsapp_ok ${by ? q`` : q`and email is not null`} returning token, name, phone, email`
      if (c && !by && mailOn()) await enqueue(q, s.id, 'mail.send', { to: c.email, from: s.name, replyTo: s.email, subject: 'Your bag is still here', text: `Hi ${first(c.name) || 'there'},\n\nYou left something in your bag at ${s.name}, and asked us to remind you once. It is saved for you.`, button: { label: 'Open my bag', href: cartLink(base, s.id, c.token) } }, { dedupe: `bag:${s.id}:${c.token}` })
      return c && by ? { wa: wa!, c } : null
    })
    if (hit) await sendTemplate(hit.wa, { to: hit.c.phone, event: 'cart_reminder', template: hit.wa.settings.templates?.cart_reminder || EVENTS.cart_reminder!.template, lang: hit.wa.settings.lang, params: [first(hit.c.name) || 'there', s.name, cartLink(base, s.id, hit.c.token)] })
  },
  'order.expire': async (j) => { purge(j.store_id!, (await cancelOrder(j.store_id!, { id: j.payload.orderId }, 'Payment was not completed in time.', 'system', true)).productIds) },
  'courier.sync': async (j) => { purge(j.store_id!, await syncCourier(j.store_id!, j.payload.awb)) },
  'domain.check': async (j) => { await checkDomain(j.payload.hostname) },
  indexnow: async (j) => {
    const s = await storeById(j.store_id!)
    if (!s || s.status !== 'active' || s.seo.hidden) return
    await indexNow(s, await baseOf(s), j.payload.paths)
  },
  'image.import': async (j) => {
    const { productId, urls } = j.payload as { productId: number; urls: string[] }, imgs: Img[] = []
    const [p] = await tenant(j.store_id!, (q) => q`select title from products where store_id = ${j.store_id} and id = ${productId}`)
    if (!p) return
    let err: unknown
    for (const u of urls.slice(0, 12)) try { imgs.push(await saveImage(j.store_id!, await fetchImage(u), p.title)) } catch (e) { err = e }
    if (!imgs.length) throw err ?? new Error('No photo could be read.')
    await tenant(j.store_id!, (q) => q`update products set images = ${json(imgs)}, updated_at = now() where store_id = ${j.store_id} and id = ${productId}`)
    purge(j.store_id!, [productId])
  },
})

/** Everything that depends on the clock. Call it as often as you like: each part knows when it was last done, and looks only at a small index of rows that need it. */
export async function tick() {
  if (!(await due('tick', '50 seconds'))) return
  await db`insert into jobs (store_id, kind, payload, dedupe) select store_id, 'cart.remind', jsonb_build_object('token', token), 'cart:' || store_id || ':' || token from carts
    where stage = 'checkout' and reminded_at is null and phone is not null and whatsapp_ok and updated_at < now() - interval '1 hour' and updated_at > now() - interval '1 day'
      and (exists (select 1 from integrations i where i.store_id = carts.store_id and i.kind = 'whatsapp' and i.enabled) or (${mailOn()}::boolean and carts.email is not null))
      and exists (select 1 from stores s join plans p on p.id = s.plan_id where s.id = carts.store_id and s.status = 'active' and ('reminders' = any(p.allows) or s.extras -> 'allows' ? 'reminders')) limit 200 on conflict do nothing`
  await db`insert into jobs (store_id, kind, payload, dedupe) select store_id, 'notify', jsonb_build_object('orderId', id, 'event', 'pay_reminder'), 'notify:' || id || ':pay_reminder' from orders o
    where status = 'pending' and expires_at between now() + interval '15 minutes' and now() + interval '35 minutes' and not exists (select 1 from jobs j where j.store_id = o.store_id and j.dedupe = 'notify:' || o.id || ':pay_reminder') limit 200 on conflict do nothing`
  await db`insert into jobs (store_id, kind, payload, dedupe) select store_id, 'domain.check', jsonb_build_object('hostname', hostname), 'domain:' || hostname from domains
    where status = 'pending' and created_at > now() - interval '14 days' and (checked_at is null or checked_at < now() - interval '10 minutes') order by checked_at nulls first limit 50 on conflict do nothing`
  await db`insert into jobs (store_id, kind, payload, dedupe) select store_id, 'courier.sync', jsonb_build_object('awb', awb), 'awb:' || awb from fulfilments
    where provider = 'shiprocket' and status in ('packed', 'picked') and awb is not null and (synced_at is null or synced_at < now() - interval '30 minutes') order by synced_at nulls first limit 100 on conflict do nothing`
  await marketingTick()
  // From nine in the morning where the shop is, for shops that sold something in the last two weeks.
  if (await due('brief', '5 minutes')) await db`insert into jobs (store_id, kind, dedupe) select s.id, 'day.brief', 'brief:' || s.id || ':' || (now() at time zone s.timezone)::date from stores s where s.status = 'active' and extract(hour from now() at time zone s.timezone) between 9 and 11
    and exists (select 1 from orders o where o.store_id = s.id and o.created_at > now() - interval '14 days') and not exists (select 1 from jobs j where j.store_id = s.id and j.dedupe = 'brief:' || s.id || ':' || (now() at time zone s.timezone)::date) on conflict do nothing`
  await db`delete from live_visitors where seen_at < now() - interval '15 minutes'`
  if (await due('clean', '1 hour')) {
    await db`delete from sessions where expires_at < now()`; await db`delete from otps where expires_at < now()`; await db`delete from rate_limits where resets_at < now()`; await db`delete from invites where expires_at < now()`
    await db`delete from jobs where done_at < now() - interval '7 days'`; await db`delete from carts where stage = 'cart' and updated_at < now() - interval '30 days'`
    await cleanSends(); await db`delete from api_replies where created_at < now() - interval '1 day'`; await db`delete from notices where created_at < now() - interval '60 days'`; await db`delete from ai_chats where updated_at < now() - interval '90 days'`
  }
  if (await due('sold', '1 hour')) await refreshSold()
  if (await due('snapshot', '1 hour')) await snapshot()
  if (await due('news', '5 minutes')) await tellNews()
  // A rider who forgot to go off duty: no word from the phone for three hours ends the shift where it went quiet.
  if (await due('shifts', '1 hour')) await db`with gone as (update riders set online = false where online and seen_at < now() - interval '3 hours' returning store_id, id, seen_at) update rider_shifts s set ended_at = greatest(s.started_at, gone.seen_at) from gone where s.store_id = gone.store_id and s.rider_id = gone.id and s.ended_at is null`
}
/** Units sold in the last 30 days, which drives "Best selling". */
export const refreshSold = () => db`with s as (select i.store_id, i.product_id, sum(i.qty - i.returned)::int as n from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.id
      where o.created_at > now() - interval '30 days' and o.status not in ('pending', 'cancelled') and i.product_id is not null group by 1, 2)
    update products p set sold = coalesce(s.n, 0) from products x left join s on s.store_id = x.store_id and s.product_id = x.id where p.store_id = x.store_id and p.id = x.id and p.sold <> coalesce(s.n, 0)`
