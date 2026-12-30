import type { Metadata } from 'next'
import { CartPage } from '#store/cart-page.tsx'
import { ctx } from '#store/server.tsx'
export const ensureStatic = 'navigation'
export const metadata: Metadata = { title: 'Your bag', robots: { index: false } }
export default async function Cart() { const { base } = await ctx(); return <div className="wrap" style={{ paddingBlock: '1.5rem 3rem', maxWidth: '46rem' }}><h1 style={{ fontSize: '2.2rem', marginBottom: '1rem' }}>Your bag</h1><CartPage base={base} /></div> }
