import { notFound } from 'next/navigation'
import { renderSVG } from 'uqr'
import { PrintButton } from '#admin/print.tsx'
import { tenant } from '#core/db.ts'
import { fullOrder } from '#core/orders.ts'
import { primaryDomain, storeUrl } from '#core/stores.ts'
import { Receipt } from '#ui/receipt.tsx'
import { need } from '#web/session.ts'
type P = { params: Promise<{ store: string; no: string }> }
export async function generateMetadata({ params }: P) { return { title: `Bill ${(await params).no}` } }
export default async function SmallBill({ params }: P) {
  const { store: slug, no } = await params, { store } = await need(slug, 'orders'), [o, domain] = await Promise.all([tenant(store.id, (q) => fullOrder(q, store.id, { number: Number(no) || 0 })), primaryDomain(store.id)])
  if (!o) notFound()
  return <main><p className="noprint" style={{ textAlign: 'center', paddingTop: '1rem' }}><PrintButton /></p><Receipt store={store} o={o} link={renderSVG(`${storeUrl(store, domain)}/o/${o.token}`, { border: 0 })} /></main>
}
