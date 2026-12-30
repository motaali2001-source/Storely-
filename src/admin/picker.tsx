'use client'
import { useEffect, useRef, useState } from 'react'
import type { Found } from '#core/buying.ts'
import { count, money } from '#core/format.ts'
import { toast } from '#ui/client.tsx'
import { Icon } from '#ui/icon.tsx'
import { Thumb } from '#ui/kit.tsx'

export const named = (v: { title: string; variant: string }) => `${v.title}${v.variant && v.variant !== 'Default' ? `, ${v.variant}` : ''}`
/** Type a name, or scan a barcode: a scanner types the number and presses Enter, which adds the piece straight away. */
export function VariantPicker({ slug, onPick, outlet, label = 'Find a product, or scan a barcode', autoFocus }: { slug: string; onPick: (v: Found) => void; outlet?: number; label?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState(''), [hits, set] = useState<Found[] | null>(null), [at, setAt] = useState(0), seq = useRef(0), box = useRef<HTMLInputElement>(null)
  const look = async (s: string) => (await fetch(`/admin/${slug}/variants?q=${encodeURIComponent(s)}${outlet ? `&outlet=${outlet}` : ''}`).then((x) => x.json(), () => [])) as Found[]
  useEffect(() => { const s = q.trim(), mine = ++seq.current; if (s.length < 2) { set(null); return } const t = setTimeout(async () => { const r = await look(s); if (mine === seq.current) { set(r); setAt(0) } }, 160); return () => clearTimeout(t) }, [q, outlet]) // eslint-disable-line react-hooks/exhaustive-deps
  const take = (v: Found) => { onPick(v); setQ(''); set(null); box.current?.focus() }
  const enter = async () => { const s = q.trim(); if (!s) return; seq.current++; const r = await look(s), one = r.find((v) => v.barcode === s || v.sku === s) ?? (r.length === 1 ? r[0] : null); if (one) take(one); else if (r.length) { set(r); take(r[at] ?? r[0]!) } else toast(`Nothing matches “${s}”`, true) }
  return <div style={{ position: 'relative' }}><label className="finder" style={{ padding: 0, border: 0 }}><span className="q"><Icon n="search" size={18} /><input ref={box} className="in" value={q} autoFocus={autoFocus} onChange={(e) => setQ(e.target.value)} placeholder={label} aria-label={label} autoComplete="off" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void enter() } else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min((hits?.length ?? 1) - 1, n + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, n - 1)) } else if (e.key === 'Escape') { setQ('') } }} /></span></label>
    {hits && <div className="picker drop">{hits.map((v, i) => <button type="button" key={v.id} data-on={i === at || undefined} onClick={() => take(v)}><Thumb src={v.image} /><span>{named(v)}<br /><span className="mute small">{[v.sku, v.track ? `${count(v.qty)} in stock` : 'Not counted'].filter(Boolean).join(', ')}</span></span><span className="right strong">{money(v.price)}</span></button>)}{!hits.length && <p className="mute" style={{ padding: '.6rem' }}>Nothing found.</p>}</div>}</div>
}
export function Count({ n, set, max, label }: { n: number; set: (n: number) => void; max?: number; label: string }) {
  return <span className="rowx nowr" style={{ '--gap': '.3rem' } as any}><button type="button" className="b sq sm" style={{ width: '2rem' }} aria-label={`One less: ${label}`} onClick={() => set(n - 1)}><Icon n={n <= 1 ? 'x' : 'minus'} size={15} /></button><input className="in" style={{ width: '3.6rem', textAlign: 'center', minHeight: '2rem', padding: '.2rem' }} inputMode="numeric" value={n} aria-label={label} onChange={(e) => set(Math.min(max ?? 99999, Number(e.target.value.replace(/\D/g, '')) || 0))} /><button type="button" className="b sq sm" style={{ width: '2rem' }} aria-label={`One more: ${label}`} disabled={max != null && n >= max} onClick={() => set(n + 1)}><Icon n="plus" size={15} /></button></span>
}
