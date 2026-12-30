import { notFound, redirect } from 'next/navigation'
import { renderSVG } from 'uqr'
import { tenant } from '#core/db.ts'
import { fullOrder } from '#core/orders.ts'
import { seller } from '#crew/session.ts'
import { PrintButton } from '#admin/print.tsx'
import { Receipt } from '#ui/receipt.tsx'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Bill' }
export default async function ShopBill({ params }: { params: Promise<{ site: string; no: string }> }) {
  const p = await params, { slug, base } = parseSite(p.site), s = await seller(slug)
  if (!s) redirect(`${base}/seller`)
  const o = await tenant(s.store.id, (q) => fullOrder(q, s.store.id, { number: Number(p.no) || 0 }))
  if (!o || o.mode !== 'counter' || !o.parcels.some((f) => f.outlet_id === s.me.id)) notFound()
  return <main style={{ background: '#fff', minHeight: '100dvh' }}><p className="noprint" style={{ textAlign: 'center', paddingTop: '1rem' }}><PrintButton /></p><Receipt store={s.store} o={o} shop={s.me.name} link={renderSVG(`${s.store.url}/o/${o.token}`, { border: 0 })} /></main>
}
