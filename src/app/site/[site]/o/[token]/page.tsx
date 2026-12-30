import type { Metadata } from 'next'
import { Suspense } from 'react'
import { tenant } from '#core/db.ts'
import { date, dateTime, first, money, phonePretty, plural } from '#core/format.ts'
import { km } from '#core/geo.ts'
import { fullOrder, type FullOrder } from '#core/orders.ts'
import { REASONS, returnable, returnList, type ReturnRow } from '#core/returns.ts'
import { reviewable } from '#core/reviews.ts'
import { dueOf, ORDER_STATUS, type Store } from '#core/types.ts'
import type { GiftCard } from '#core/wallet.ts'
import { BuyAgain, CancelOrder, KeepItems, ReturnForm } from '#store/after.tsx'
import { Live } from '#store/checkout.tsx'
import { A } from '#store/link.tsx'
import { WriteReviews } from '#store/reviews.tsx'
import { ctx, type Ctx } from '#store/server.tsx'

export const metadata: Metadata = { title: 'Your order', robots: { index: false }, referrer: 'no-referrer' }
type P = { params: Promise<{ token: string }>; searchParams: Promise<{ new?: string }> }
export default async function OrderPage(p: P) { return <div className="wrap" style={{ paddingBlock: '1.75rem 4rem', maxWidth: '62rem', minHeight: '60vh' }}><Suspense fallback={<p className="mute">Opening your order…</p>}><View {...p} /></Suspense></div> }

const STEPS = { local: [['new', 'Order placed'], ['confirmed', 'The shop is packing it'], ['shipped', 'On the way to you'], ['delivered', 'Delivered']], courier: [['new', 'Order placed'], ['packed', 'Packed'], ['shipped', 'With the courier'], ['delivered', 'Delivered']], pickup: [['new', 'Order placed'], ['packed', 'Ready to collect'], ['delivered', 'Collected']] } as const
const RANK = ['pending', 'new', 'confirmed', 'packed', 'shipped', 'delivered']
function headline(o: FullOrder, fresh: boolean) {
  if (o.mode === 'digital' && o.status === 'delivered') return 'Your gift card is on its way'
  if (o.mode === 'counter') return `Thank you for shopping with us${o.customer_id ? `, ${first(o.name)}` : ''}`
  if (o.status === 'cancelled') return 'This order was cancelled'
  if (o.status === 'returned') return 'This order was returned'
  if (o.status === 'pending') return 'Waiting for your payment'
  if (o.status === 'delivered') return `Delivered. Enjoy, ${first(o.name)}!`
  if (fresh) return `Thank you, ${first(o.name)}. Your order is in.`
  return { new: 'Your order is with the shop', confirmed: 'The shop is packing your order', packed: o.mode === 'pickup' ? 'Ready for you to collect' : 'Packed and ready to go', shipped: 'Your order is on the way' }[o.status as string] ?? ORDER_STATUS[o.status].label
}
async function View({ params, searchParams }: P) {
  const { store, base } = await ctx(), { token } = await params, fresh = !!(await searchParams).new
  const d = /^[\w-]{20,40}$/.test(token) ? await tenant(store.id, async (q) => {
    const o = await fullOrder(q, store.id, { token }), done = o?.status === 'delivered' && o.mode !== 'digital'
    return o && { o, back: done ? await returnable(q, store as unknown as Store, o) : null, returns: o.status === 'delivered' ? [...(await returnList(q, store.id, { orderId: o.id }))] : [], rate: done && store.settings.reviews.on ? [...(await reviewable(q, store.id, o.id))] : [], gifts: o.mode === 'digital' ? [...(await q<GiftCard[]>`select last4, status, to_name, to_email, to_phone, sent_at from gift_cards where store_id = ${store.id} and order_id = ${o.id}`)] : [] }
  }) : null, o = d?.o
  if (!o || !d) return <div className="empty"><h1>We could not find that order</h1><p>Check the link in your message, or look it up with your order number.</p><A className="btn" href={`${base}/track`}>Track an order</A></div>
  const at = RANK.indexOf(o.status), steps = o.mode === 'counter' || o.mode === 'digital' ? null : STEPS[o.mode], live = ['new', 'confirmed', 'packed', 'shipped', 'pending'].includes(o.status), code = o.mode !== 'courier' && at >= 1 && at < 5 ? o.parcels.find((p) => p.otp && p.status !== 'delivered') : null
  const rider = o.status === 'shipped' ? o.parcels.find((p) => p.rider && p.status === 'picked') : null, near = rider?.rider_lat != null && rider.rider_seen && Date.now() - new Date(rider.rider_seen).getTime() < 6e5 && o.lat != null ? km(rider.rider_lat, rider.rider_lng!, o.lat, o.lng!) * 1.3 : null
  const when = (s: string) => { const p = o.parcels[0], t = s === 'new' ? o.created_at : s === 'confirmed' ? p?.accepted_at : s === 'packed' ? p?.packed_at : s === 'shipped' ? p?.picked_at : o.delivered_at; return t ? dateTime(t, store.timezone) : '' }
  const r = store.settings.rewards, again = o.items.filter((i) => i.variant_id).map((i) => ({ v: i.variant_id!, q: i.qty })), closed = ['delivered', 'returned', 'cancelled'].includes(o.status), left = d.back?.items.some((i) => i.left && !i.final)
  return <>{live && <Live every={o.status === 'shipped' ? 20_000 : 30_000} />}
    <h1 style={{ fontSize: 'clamp(1.9rem, 1.4rem + 2vw, 2.9rem)' }}>{headline(o, fresh)}</h1>
    <p className="mute" style={{ margin: '.5rem 0 2rem' }}>Order #{o.number}, placed {dateTime(o.created_at, store.timezone)}{live && o.eta && o.status !== 'pending' ? `. ${o.zone_name}: ${o.eta.charAt(0).toLowerCase()}${o.eta.slice(1)}.` : '.'}</p>
    {o.status === 'pending' && <p style={{ marginBottom: '2rem' }}><A className="btn" href={`${base}/pay/${token}`}>Pay {money(dueOf(o))} now</A></p>}
    <div className="co" style={{ padding: 0 }}><div className="stack" style={{ '--gap': '2rem' } as any}>
      {d.gifts.map((g) => <div className="box" key={g.last4}><b style={{ fontWeight: 600 }}>For {g.to_name || 'your friend'}</b><p className="mute">{g.sent_at ? `Sent to ${g.to_email ?? phonePretty(g.to_phone)}, ${dateTime(g.sent_at, store.timezone)}. The card ends in ${g.last4}.` : `It goes to ${g.to_email ?? phonePretty(g.to_phone)} in a minute.`}</p></div>)}
      {steps && at >= 1 && <ol className="steps">{steps.map(([s, l], i) => { const r = RANK.indexOf(s), done = at >= r, now = done && (i === steps.length - 1 || at < RANK.indexOf(steps[i + 1]![0])); return <li key={s} className={`${done ? 'done' : ''} ${now ? 'now' : ''}`} aria-current={now ? 'step' : undefined}><div><b style={{ fontWeight: 600 }}>{l}</b>{done && when(s) && <div className="small mute">{when(s)}</div>}</div></li> })}</ol>}
      {code && <div className="box stack"><div><b style={{ fontWeight: 600 }}>Your delivery code</b><p className="mute">Give it to the rider only after you have your items.</p></div><span className="code">{code.otp}</span></div>}
      {rider && <div className="box"><b style={{ fontWeight: 600 }}>{rider.rider} is bringing it</b><p className="mute">{near != null ? `About ${near < 1 ? `${Math.round(near * 10) * 100} m` : `${near.toFixed(1)} km`} away, roughly ${Math.max(2, Math.round(near * 3))} minutes.` : 'You will get a call if they need directions.'}</p>{rider.rider_phone && <a className="link" href={`tel:+${rider.rider_phone}`}>Call {phonePretty(rider.rider_phone)}</a>}</div>}
      {o.parcels.filter((p) => p.proof && p.status === 'delivered').map((p) => <a className="box door" key={`p${p.id}`} href={`${p.proof!.src}/1280.webp`} target="_blank" rel="noopener"><img src={`${p.proof!.src}/240.webp`} alt="Your parcel at the door" width={72} height={72} loading="lazy" /><span><b style={{ fontWeight: 600 }}>At your door</b><br /><span className="mute">Photo taken {p.delivered_at ? dateTime(p.delivered_at, store.timezone) : 'on delivery'}</span></span></a>)}
      {o.parcels.filter((p) => p.awb).map((p) => <div className="box" key={p.id}><b style={{ fontWeight: 600 }}>{p.courier}</b><p className="mute">Tracking number {p.awb}</p>{p.tracking_url && <a className="link" href={p.tracking_url} rel="noopener">Track with the courier</a>}</div>)}
      <section><h2 style={{ fontSize: '1.3rem', marginBottom: '.5rem' }}>{plural(o.items.reduce((a, i) => a + i.qty, 0), 'item')}</h2><ul>{o.items.map((i) => <li className="line" key={i.id}>{i.image ? <img src={`${i.image}/240.webp`} alt="" width={80} height={100} /> : <span />}<span>{i.title}</span><span className="p">{money(i.price * i.qty)}</span><span className="mute small">{[i.variant, `${i.qty} ${i.qty === 1 ? 'piece' : 'pieces'}`, i.returned ? `${i.returned} handed back` : ''].filter(Boolean).join(', ')}</span></li>)}</ul></section>
      {d.returns.length > 0 && <section className="stack"><h2 style={{ fontSize: '1.3rem' }}>{d.returns.length > 1 ? 'Your returns' : 'Your return'}</h2>{d.returns.map((x) => <Back key={x.id} x={x} o={o} token={token} store={store} base={base} />)}</section>}
      {(again.length > 0 && closed) || left || o.status !== 'pending' ? <div className="stack">{closed && again.length > 0 && <p className="rowx"><BuyAgain items={again} />{o.status !== 'cancelled' && <A className="link" href={`${base}/o/${token}/bill`}>Download the bill</A>}</p>}
        {left && <ReturnForm token={token} reasons={REASONS} exchange={store.settings.exchange && o.mode !== 'counter'} until={date(d.back!.until!, store.timezone)} items={d.back!.items.map((i) => ({ id: i.id, title: i.title, variant: i.variant, image: i.image, left: i.left, each: Math.round(i.total / i.qty), final: i.final, swaps: i.swaps.map(({ id, title, price }) => ({ id, title, price })) }))} />}</div> : null}
      {d.rate.length > 0 && <WriteReviews token={token} items={d.rate.map(({ handle: _h, ...i }) => i)} thanks={r.on && r.review > 0 && !d.rate.some((i) => i.stars) ? `A review of a few words adds ${money(r.review)} to your store credit, whatever you think of it.` : null} />}
      {['pending', 'new'].includes(o.status) && <CancelOrder token={token} />}
    </div>
    <aside className="stack" style={{ '--gap': '1.4rem' } as any}>
      <dl className="sums"><dt>Items</dt><dd>{money(o.subtotal)}</dd>{o.discount > 0 && <><dt>Discount {o.coupon && `(${o.coupon})`}</dt><dd className="good">−{money(o.discount)}</dd></>}{steps && <><dt>Delivery</dt><dd>{o.shipping ? money(o.shipping) : 'Free'}</dd></>}{o.cod_fee > 0 && <><dt>Pay on delivery charge</dt><dd>{money(o.cod_fee)}</dd></>}{o.credit > 0 && <><dt>Store credit</dt><dd className="good">−{money(o.credit)}</dd></>}{o.refunded > 0 && <><dt>Refunded</dt><dd>−{money(o.refunded)}</dd></>}<dt className="tot">{o.payment_status === 'unpaid' ? 'To pay' : 'Paid'}</dt><dd className="tot">{money(Math.max(0, dueOf(o) - o.refunded))}</dd></dl>
      {o.payment_status === 'unpaid' && o.payment_method === 'cod' && live && <p className="mute small">Pay by cash or UPI when it arrives.{o.try_at_door ? ' Try things on first and pay only for what you keep.' : ''}</p>}
      {o.payment_status === 'unpaid' && o.payment_method === 'upi' && o.status !== 'cancelled' && <A className="btn quiet" href={`${base}/pay/${token}`}>Show UPI details</A>}
      {steps && <div><b style={{ fontWeight: 600 }}>Delivering to</b><address style={{ fontStyle: 'normal' }} className="mute">{o.name}<br />{[o.address.line1, o.address.line2, o.address.city, o.pincode].filter(Boolean).join(', ')}<br />{phonePretty(o.phone)}</address></div>}
      {store.phone && <p className="rowx">{store.settings.whatsappButton && <a className="btn quiet slim" rel="noopener" href={`https://wa.me/${store.phone}?text=${encodeURIComponent(`Hi, about my order #${o.number}: `)}`}>WhatsApp the shop</a>}<a className="link" href={`tel:+${store.phone}`}>Call</a></p>}
    </aside></div></>
}

const HOW_BACK = { asked: 'The shop has your request and will answer soon.', picked: 'Collected from you and on its way to the shop.', received: 'It reached the shop. They are finishing it now.', withdrawn: 'You kept the items.' } as const
function Back({ x, o, token, store, base }: { x: ReturnRow; o: FullOrder; token: string; store: Ctx['store']; base: string }) {
  const shop = store.outlets.find((s) => s.id === x.outlet_id), place = shop && [shop.name, shop.address.line1, shop.address.city, shop.pincode].filter(Boolean).join(', '), names = x.items.map((i) => { const it = o.items.find((y) => y.id === i.i); return it ? `${i.q} × ${it.title}${it.variant ? ` (${it.variant})` : ''}` : '' }).filter(Boolean).join(', ')
  const say = x.status === 'approved' ? { pickup: 'Someone will come to collect it. Keep it ready with its tags.', shop: `Bring it to ${place ?? 'our shop'}.`, post: `Send it to ${place ?? 'our shop'}, with your order number inside.` }[x.how ?? 'shop'] : x.status === 'closed' ? (x.settled_as === 'exchange' ? `Exchanged. Your new order is #${x.new_number}.` : x.settled_as === 'credit' ? `${money(x.settled ?? 0)} was added to your store credit.` : `${money(x.settled ?? 0)} was sent back the way you paid.`) : x.status === 'refused' ? 'The shop could not take this back.' : HOW_BACK[x.status as keyof typeof HOW_BACK]
  return <div className="box stack" style={{ '--gap': '.4rem' } as any}><p><b style={{ fontWeight: 600 }}>{say}</b></p>{x.answer && <p>{x.answer}</p>}<p className="small mute">{names}. {({ refund: 'You asked for your money back.', credit: 'You asked for store credit.', exchange: 'You asked for an exchange.' } as const)[x.wants]}</p>{['asked', 'approved'].includes(x.status) && <p><KeepItems token={token} id={x.id} /></p>}{x.settled_as === 'credit' && <p><A className="link small" href={`${base}/account`}>See your store credit</A></p>}</div>
}
