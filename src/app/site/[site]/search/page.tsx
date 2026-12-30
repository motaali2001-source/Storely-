import type { Metadata } from 'next'
import { Suspense } from 'react'
import { search } from '#core/catalog.ts'
import { tenant } from '#core/db.ts'
import { plural } from '#core/format.ts'
import { SearchBox } from '#store/bits.tsx'
import { A } from '#store/link.tsx'
import { ctx, Grid } from '#store/server.tsx'

export const metadata: Metadata = { title: 'Search', robots: { index: false, follow: true } }
type P = { searchParams: Promise<{ q?: string; page?: string }> }
export default async function SearchPage({ searchParams }: P) { return <div className="wrap" style={{ paddingBlock: '1.25rem 3rem' }}><h1 className="sr">Search</h1><Suspense fallback={<div style={{ minHeight: '60vh' }} />}><Results searchParams={searchParams} /></Suspense></div> }
async function Results({ searchParams }: P) {
  const { store, base } = await ctx(), sp = await searchParams, q0 = String(sp.q ?? '').slice(0, 60).trim(), page = Math.max(1, Math.min(50, Number(sp.page) || 1))
  if (!q0) return <SearchBox base={base} slug={store.slug}><div className="stack" style={{ paddingTop: '1.75rem' }}><h2 style={{ fontSize: '1.4rem' }}>Browse instead</h2><div className="chips">{store.collections.map((c) => <A key={c.id} href={`${base}/c/${c.handle}`}>{c.title}</A>)}</div></div></SearchBox>
  const r = await tenant(store.id, (q) => search(q, store.id, q0, 24, (page - 1) * 24))
  return <SearchBox base={base} slug={store.slug} initial={q0} key={q0}><div style={{ paddingTop: '1.5rem' }}>
    {r.cards.length ? <><p className="mute" style={{ marginBottom: '1.25rem' }} role="status">{r.fuzzy ? `Nothing matches “${q0}” exactly. These are close.` : `${plural(r.total, 'result')} for “${q0}”`}</p><Grid cards={r.cards} base={base} />{r.total > page * 24 && <p style={{ textAlign: 'center', paddingTop: '2rem' }}><A className="btn quiet" href={`${base}/search?q=${encodeURIComponent(q0)}&page=${page + 1}`}>Next page</A></p>}</>
      : <div className="empty"><h2>Nothing matches “{q0}”</h2><p>Try fewer words, or one of these.</p><div className="chips" style={{ justifyContent: 'center' }}>{store.collections.map((c) => <A key={c.id} href={`${base}/c/${c.handle}`}>{c.title}</A>)}</div></div>}
  </div></SearchBox>
}
