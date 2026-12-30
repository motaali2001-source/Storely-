import type { Metadata } from 'next'
import { Suspense } from 'react'
import { NewsChoice, NewsForm } from '#store/news.tsx'
import { ctx } from '#store/server.tsx'
export const metadata: Metadata = { title: 'News and offers', robots: { index: false }, referrer: 'no-referrer' }
type P = { searchParams: Promise<{ e?: string; c?: string; s?: string }> }
export default async function News(p: P) { return <div className="wrap" style={{ maxWidth: '32rem', paddingBlock: '3rem 5rem', minHeight: '55vh' }}><Suspense><View {...p} /></Suspense></div> }
async function View({ searchParams }: P) { const { store } = await ctx(), sp = await searchParams; return !sp.e && !sp.c ? <div className="stack"><h1 style={{ fontSize: '2.2rem' }}>News and offers</h1><p className="mute">{store.mail ? `What is new at ${store.name}, by email. Every email has a link to stop.` : 'To change what we send you, open the link in one of our messages.'}</p>{store.mail && <NewsForm name={store.name} plain />}</div> : <NewsChoice e={sp.e?.slice(0, 120)} c={sp.c?.slice(0, 20)} s={sp.s?.slice(0, 80) ?? ''} name={store.name} /> }
