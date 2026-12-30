import { notFound } from 'next/navigation'
import { PrintButton } from '#admin/print.tsx'
import { tenant } from '#core/db.ts'
import { fullOrder } from '#core/orders.ts'
import { Bill } from '#ui/bill.tsx'
import { need } from '#web/session.ts'

type P = { params: Promise<{ store: string; no: string }> }
export async function generateMetadata({ params }: P) { return { title: `Invoice ${(await params).no}` } }
export default async function Invoice({ params }: P) {
  const { store: slug, no } = await params, { store } = await need(slug, 'orders'), o = await tenant(store.id, (q) => fullOrder(q, store.id, { number: Number(no) || 0 }))
  if (!o) notFound()
  return <main className="bill"><p className="noprint right"><PrintButton /></p><Bill store={store} o={o} /></main>
}
