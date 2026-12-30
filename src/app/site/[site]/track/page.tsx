import type { Metadata } from 'next'
import { FindOrder } from '#store/bits.tsx'
import { ctx } from '#store/server.tsx'
export const ensureStatic = 'navigation'
export const metadata: Metadata = { title: 'Track your order', robots: { index: false } }
export default async function Track() { const { base } = await ctx(); return <div className="wrap" style={{ maxWidth: '28rem', paddingBlock: '2rem 4rem' }}><h1 style={{ fontSize: '2.2rem', marginBottom: '1.25rem' }}>Track your order</h1><FindOrder base={base} /></div> }
