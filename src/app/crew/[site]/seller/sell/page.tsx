import { redirect } from 'next/navigation'
import { phone as normPhone } from '#core/format.ts'
import { crewQuote, crewSell } from '#crew/desk.ts'
import { Crew, sellerTabs } from '#crew/frame.tsx'
import { seller } from '#crew/session.ts'
import { Till } from '#admin/till.tsx'
import { lowerOk, quickPicks, tillShop } from '#web/counter.ts'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Sell' }
export default async function Sell({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ for?: string }> }) {
  const { slug, base } = parseSite((await params).site), s = await seller(slug)
  if (!s || !s.me.rights.includes('bill')) redirect(`${base}/seller`)
  const [shop, quick, sp] = await Promise.all([tillShop(s.store, s.me, lowerOk(s.me)), quickPicks(s.store.id, s.me), searchParams])
  return <Crew title="Sell" sub={s.me.name} tabs={sellerTabs(base, s.me)} at={`${base}/seller/sell`}><Till shop={shop} store={s.store.name} quick={quick} start={normPhone(sp.for)?.slice(-10)} find={`/api/crew/${slug}/find?q=`} bill={`${s.store.url}/o/`} print={`${base}/seller/bill/`} quote={crewQuote.bind(null, slug)} sell={crewSell.bind(null, slug)} /></Crew>
}
