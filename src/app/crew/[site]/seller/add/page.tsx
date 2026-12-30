import { redirect } from 'next/navigation'
import { aiReady } from '#core/claude.ts'
import { storeById, usage } from '#core/stores.ts'
import { AddProduct } from '#crew/forms.tsx'
import { Crew, sellerTabs } from '#crew/frame.tsx'
import { seller } from '#crew/session.ts'
import { parseSite } from '#web/data.ts'
export const metadata = { title: 'Add product' }
export default async function Add({ params }: { params: Promise<{ site: string }> }) {
  const { slug, base } = parseSite((await params).site), s = await seller(slug)
  if (!s || !s.me.rights.includes('add')) redirect(`${base}/seller`)
  const u = await usage((await storeById(s.store.id))!)
  return <Crew title="Add product" sub={s.me.name} tabs={sellerTabs(base, s.me)} at={`${base}/seller/stock`}><AddProduct slug={slug} ai={aiReady() && u.plan.ai_limit !== 0 && !u.locked} live={s.me.rights.includes('live')} /></Crew>
}
