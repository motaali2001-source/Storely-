import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { renderSVG } from 'uqr'
import { getConn } from '#core/connect.ts'
import { tenant } from '#core/db.ts'
import { money } from '#core/format.ts'
import { upiLink } from '#core/payments/index.ts'
import { dueOf, type Order } from '#core/types.ts'
import { PaidUpi, PayNow } from '#store/checkout.tsx'
import { ctx } from '#store/server.tsx'

export const metadata: Metadata = { title: 'Pay', robots: { index: false }, referrer: 'no-referrer' }
type P = { params: Promise<{ token: string }>; searchParams: Promise<{ failed?: string }> }
export default async function PayPage(p: P) { return <div className="wrap" style={{ maxWidth: '26rem', paddingBlock: '2rem 4rem', minHeight: '60vh' }}><Suspense fallback={<p className="mute">Opening your order…</p>}><Pay {...p} /></Suspense></div> }
async function Pay({ params, searchParams }: P) {
  const { store, base } = await ctx(), { token } = await params, failed = !!(await searchParams).failed
  const { o, upi } = await tenant(store.id, async (q) => ({ o: (await q<Order[]>`select * from orders where store_id = ${store.id} and token = ${token}`)[0], upi: await getConn(q, store.id, 'payment', 'upi') }))
  if (!o) return <div className="empty"><h1>Order not found</h1></div>
  if (o.payment_status !== 'unpaid' || o.status === 'cancelled' || (o.payment_method !== 'upi' && o.status !== 'pending')) redirect(`${base}/o/${token}`)
  if (o.payment_method !== 'upi') return <div className="stack"><h1 style={{ fontSize: '2rem' }}>Pay for order #{o.number}</h1><p className="mute">{o.mode === 'digital' ? 'Your gift card is sent the moment the payment arrives.' : 'Your items are held for you while you pay.'}</p><PayNow token={token} base={base} back={`/api/store/${store.slug}/return/*/${base ? 'p' : 'h'}`} failed={failed} total={dueOf(o)} /></div>
  const link = upiLink({ upiId: upi?.settings.upiId ?? '', name: upi?.settings.payee || store.name, amount: dueOf(o), note: `${store.name} order ${o.number}` })
  return <div className="stack" style={{ '--gap': '1.25rem' } as any}><h1 style={{ fontSize: '2rem' }}>Pay {money(dueOf(o))} by UPI</h1><p className="mute">Scan with any UPI app, or tap the button if you are on your phone. Order #{o.number} is already placed.</p>
    <div role="img" aria-label="UPI QR code" style={{ background: '#fff', padding: '1rem', borderRadius: 'var(--r)', border: '1px solid var(--line)' }} dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 1 }) }} />
    <a className="btn wide" href={link}>Open UPI app</a><p className="mute small">UPI ID: <b>{upi?.settings.upiId}</b></p><PaidUpi token={token} to={`${base}/o/${token}?new=1`} /></div>
}
