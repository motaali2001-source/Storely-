import type { Metadata } from 'next'
import { SavedList } from '#store/saved.tsx'
import { ctx } from '#store/server.tsx'
export const ensureStatic = 'navigation'
export const metadata: Metadata = { title: 'Saved', robots: { index: false } }
export default async function Saved() { const { base } = await ctx(); return <div className="wrap" style={{ paddingBlock: '1.5rem 4rem' }}><h1 style={{ fontSize: '2.2rem', marginBottom: '1.25rem' }}>Saved</h1><SavedList base={base} /></div> }
