import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { tenant } from '#core/db.ts'
import { fullOrder } from '#core/orders.ts'
import { A } from '#store/link.tsx'
import { PrintPage } from '#store/bits.tsx'
import { ctx } from '#store/server.tsx'
import { Bill } from '#ui/bill.tsx'
import '../../../../../(print)/print.css'

export const metadata: Metadata = { title: 'Your bill', robots: { index: false }, referrer: 'no-referrer' }
type P = { params: Promise<{ token: string }> }
export default async function BillPage(p: P) { return <div className="wrap" style={{ minHeight: '60vh' }}><Suspense fallback={<p className="mute">Opening your bill…</p>}><View {...p} /></Suspense></div> }
async function View({ params }: P) {
  const { store, base } = await ctx(), { token } = await params, o = await tenant(store.id, (q) => fullOrder(q, store.id, { token }))
  if (!o || ['pending', 'cancelled'].includes(o.status)) notFound()
  return <main className="bill" style={{ color: 'inherit' }}><p className="noprint rowx apart"><A className="link" href={`${base}/o/${token}`}>Back to the order</A><PrintPage /></p><Bill store={store} o={o} /></main>
}
