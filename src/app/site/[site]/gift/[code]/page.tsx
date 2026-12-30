import type { Metadata } from 'next'
import { Suspense } from 'react'
import { GiftView } from '#store/gift.tsx'
import { ctx } from '#store/server.tsx'

export const metadata: Metadata = { title: 'Your gift card', robots: { index: false }, referrer: 'no-referrer' }
type P = { params: Promise<{ code: string }> }
export default async function Gift(p: P) { return <div className="wrap" style={{ maxWidth: '30rem', paddingBlock: '2rem 4rem', minHeight: '60vh' }}><Suspense fallback={<p className="mute">Opening your gift…</p>}><View {...p} /></Suspense></div> }
/** The code is in the address, so the page only repeats it. The amount shows once it is added to an account. */
async function View({ params }: P) { const { store, base } = await ctx(), code = decodeURIComponent((await params).code).slice(0, 40); return <GiftView code={code} base={base} name={store.name} whatsapp={store.whatsapp} /> }
